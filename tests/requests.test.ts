import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/mcp/route";
import { account, readState, transact } from "../lib/store";
import { execute } from "../lib/commerce";
import { beginTurn } from "../lib/turn";
import { chat } from "../lib/agent";
import { modelContext } from "../lib/memory";
import { manageGroup, visitGroup } from "../lib/group";
import { resolveRemoval } from "../lib/removal";

const ids = ["D1817", "D1806", "D1815"];
async function fixture(t: TestContext, cards = ids, max_total?: number) {
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      assert.equal(new URL(request.url).pathname, "/mcp");
      return request.method === "POST"
        ? POST(request)
        : new Response(null, { status: 405 });
    },
  );
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "veg",
    budget: 1800,
    address: "123 Private St",
  });
  if (cards.length) {
    const dishes = await readState(token, (s) =>
      ["R073", "R025"].flatMap(
        (restaurant_id) => execute(s, "get_menu", { restaurant_id }).dishes,
      ),
    );
    const choices = cards.map((id) => dishes.find((d) => d.id === id));
    assert.ok(choices.every(Boolean));
    const turn = await beginTurn(token, "What should I eat?");
    await turn.finish("Here are my picks in Bengaluru.", undefined, {
      choices,
      constraints: { max_total },
    });
  }
  async function send(message: string, id?: string) {
    const response = await chat(token, message, id);
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x));
    return events.map((e) => e.text).join("");
  }
  return { token, send, state: () => readState(token, (s) => s) };
}

test("remove by unit price uses the cart, ignores cards and retries safely", async (t) => {
  const { token, send, state } = await fixture(t);
  for (const dish_id of ["D1806", "D1823", "D1815"])
    await transact(token, (s) => execute(s, "add_to_cart", { dish_id }));
  const id = crypto.randomUUID();
  const message = "remove jeera rice 409 from my cart";
  const reply = await send(message, id);
  assert.equal(reply, "1 × Jeera Rice (Regular) removed from cart.");
  assert.equal((await state()).preview, undefined);
  assert.equal(await send(message, id), reply);
  assert.match(await send("Remove Jeera Rice ₹409"), /couldn’t match/);
  assert.deepEqual((await state()).cart, { D1806: 1, D1815: 1 });
  assert.equal((await state()).orders.length, 0);
});

test("ambiguous cart removal waits for a price and preserves the requested quantity", async (t) => {
  const { token, send, state } = await fixture(t, []);
  for (const dish_id of ["D1806", "D1823"])
    await transact(token, (s) =>
      execute(s, "add_to_cart", { dish_id, quantity: 2 }),
    );
  assert.match(await send("Remove one Jeera Rice"), /Which.*₹272.*₹409/);
  assert.deepEqual((await state()).cart, { D1806: 2, D1823: 2 });
  assert.equal(
    await send("₹409"),
    "1 × Jeera Rice (Regular) removed from cart.",
  );
  assert.equal((await state()).preview, undefined);
  assert.deepEqual((await state()).cart, { D1806: 2, D1823: 1 });
  await send("Remove Jeera Rice");
  await transact(token, (s) =>
    execute(s, "update_cart_item", { dish_id: "D1806", quantity: 0 }),
  );
  assert.match(await send("#1"), /cart changed/);
  assert.match(
    await send("Remove Jeera Rice ₹409 from my cart."),
    /cart is empty/,
  );
});

async function sharedRice(t: TestContext, quantity = 1) {
  const session = await fixture(t);
  const { token } = session;
  await transact(token, (s) => {
    s.profile.diet = "nonveg";
    execute(s, "add_to_cart", { dish_id: "D1823" });
    execute(s, "add_to_cart", { dish_id: "D1806", quantity });
  });
  const { invite } = await manageGroup(token, "start", {
    expected_revision: 2,
  });
  const joined = await visitGroup(
    "join",
    { invite, name: "Raju", diet: "nonveg", allergens: [] },
    undefined,
  );
  assert.ok("session" in joined && typeof joined.session === "string");
  for (const [version, dish_id] of ["D1806", "D1802"].entries())
    await visitGroup(
      "edit",
      { invite, dish_id, quantity: 1, version },
      joined.session,
    );
  return session;
}

test("shared removal keeps Raju’s rice, rejects guest-only edits and supports both price positions", async (t) => {
  const { token, state, send } = await sharedRice(t);
  assert.match(await send("remove Raju's jeera rice 272"), /Raju.*protected/);
  assert.match(await send("remove rogan josh"), /Raju added Rogan Josh/);
  const before = await state();
  assert.deepEqual(before.cart, { D1823: 1, D1806: 2, D1802: 1 });
  const id = crypto.randomUUID();
  const request = "remove jeera rice 272 from cart";
  const answer = await send(request, id);
  assert.equal(answer, "1 × Jeera Rice removed from cart.");
  assert.equal((await state()).preview, undefined);
  assert.equal(await send(request, id), answer);
  assert.match(
    await send("remove jeera rice from cart 272"),
    /Raju added Jeera Rice/,
  );
  const after = await state();
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(after.cart, { D1823: 1, D1806: 1, D1802: 1 });
  assert.deepEqual(after.group?.members, before.group?.members);
  await manageGroup(token, "close", { expected_revision: after.revision });
  assert.match(await send("remove Raju’s jeera rice"), /isn’t split/);
  assert.equal(
    await send("remove jeera rice from cart 272"),
    "1 × Jeera Rice removed from cart.",
  );
  assert.deepEqual((await state()).cart, { D1823: 1, D1802: 1 });
});

test("shared clarification counts my portions only and guest edits never change my last addition", async (t) => {
  const { state, send } = await sharedRice(t, 3);
  assert.match(await send("remove one jeera rice"), /₹272 each, ×3/);
  assert.equal(await send("272"), "1 × Jeera Rice removed from cart.");
  assert.equal((await state()).cart.D1806, 3);
  assert.match(
    await send("remove the last thing I added"),
    /How many Jeera Rice should I remove\? \(you have 2\)/,
  );
  assert.match(await send("5"), /from 1 to 2/);
  assert.equal(await send("remove two"), "2 × Jeera Rice removed from cart.");
  assert.equal((await state()).preview, undefined);
  assert.equal((await state()).cart.D1806, 1);
  assert.equal(
    await send("jeera rice 409 hata do"),
    "1 × Jeera Rice (Regular) removed from cart.",
  );
  assert.deepEqual((await state()).cart, { D1806: 1, D1802: 1 });
});

test("a shared swap resolves both choices and keeps the guest’s portion", async (t) => {
  const { send, state } = await sharedRice(t);
  assert.match(
    await send("remove jeera rice and add paratha"),
    /Which jeera rice/,
  );
  assert.match(await send("272"), /Which paratha/);
  assert.equal((await state()).cart.D1806, 2);
  await send("409");
  assert.deepEqual((await state()).cart, {
    D1823: 1,
    D1806: 1,
    D1802: 1,
    D1801: 1,
  });
});

test("ambiguous edits and food exclusions cannot delete a cart line", async (t) => {
  const { send, state } = await sharedRice(t);
  const before = await state();
  assert.match(
    await send("remove jeera rice and add paratha"),
    /haven’t changed your cart/,
  );
  await send("remove peanuts");
  await send("remove dairy and show rice");
  const after = await state();
  assert.deepEqual(after.cart, before.cart);
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.suggestions?.at(-1)?.constraints.exclude, ["dairy"]);
});

test("focused removal sends only cart facts and validates the returned ID", async (t) => {
  const { token } = await sharedRice(t);
  const { snapshot } = await beginTurn(token, "drop the spicy one");
  let called = false;
  const result = await resolveRemoval(
    "drop the spicy one",
    snapshot,
    async (raw, ids) => {
      called = true;
      assert.deepEqual(ids, ["D1823", "D1806"]);
      assert.doesNotMatch(
        raw,
        /Raju|Private|history|last_shown|D1817|summary|address/,
      );
      const data = JSON.parse(raw);
      assert.equal(data.my_items[1].quantity, 1);
      assert.equal(data.friend_items.length, 2);
      assert.equal(data.last_added_id, "D1806");
      return "D1802";
    },
  );
  assert.ok(called && result && "question" in result);
  for (const message of [
    "remove peanuts",
    "remove the price limit",
    "remove dairy and show dosa",
    "remove jeera rice and add paratha",
  ])
    assert.equal(
      await resolveRemoval(message, snapshot, async () =>
        assert.fail("unexpected model call"),
      ),
      undefined,
    );
});

test("all displayed IDs, original order, explicit preview and replay through MCP", async (t) => {
  const { token, send, state } = await fixture(t);
  const id = crypto.randomUUID();
  const reply = await send("Add one of all of these.", id);
  assert.match(reply, /Shall I place/);
  assert.equal(await send("Add one of all of these.", id), reply);
  const s = await state();
  assert.deepEqual(s.cart, { D1817: 1, D1806: 1, D1815: 1 });
  assert.equal(s.orders.length, 0);
  assert.equal(s.revision, 1);
  const turn = await beginTurn(token, "yes");
  const context = modelContext(turn.snapshot, "yes");
  assert.deepEqual(
    context.last_shown.map((d) => d.id),
    ids,
  );
  assert.match(context.history[1], /\[2\] Jeera Rice/);
  assert.ok(context.pending_preview);
  assert.ok(!JSON.stringify(context).includes("123 Private St"));
  assert.ok(!JSON.stringify(context).includes(s.preview!.id));
  await turn.pause();
  assert.match(await send("yes", turn.id), /Order placed/);
  const next = await beginTurn(token, "the usual");
  assert.equal(next.snapshot.recentOrders?.[0].items.length, 3);
});

test("ordinals and named corrections preserve unrelated dishes and do not double-add", async (t) => {
  const { send, state } = await fixture(t);
  await send("Add the second one");
  assert.deepEqual((await state()).cart, { D1806: 1 });
  await send("Add Kadai Paneer and Jeera Rice.");
  assert.deepEqual((await state()).cart, { D1806: 2, D1815: 1 });
  await send("I said Kadai Paneer and Jeera Rice.");
  assert.deepEqual((await state()).cart, { D1806: 1, D1815: 1 });
  await send("Add the first one.");
  await send("I meant two Kadai Paneer and one Jeera Rice");
  assert.deepEqual((await state()).cart, { D1817: 1, D1806: 1, D1815: 2 });
});

test("a correction adds only the missing line even without displayed cards", async (t) => {
  const { token, send, state } = await fixture(t, []);
  await transact(token, (s) => execute(s, "add_to_cart", { dish_id: "D1815" }));
  assert.match(
    await send("I said Kadai Paneer and Jeera Rice."),
    /Shall I place/,
  );
  const s = await state();
  assert.equal(s.cart.D1815, 1);
  assert.equal(Object.keys(s.cart).length, 2);
});

test("named order without cards finds one restaurant and honours separate quantities", async (t) => {
  const { send, state } = await fixture(t, []);
  assert.match(
    await send("Add 2 Kadai Paneer and 1 Jeera Rice."),
    /Shall I place/,
  );
  const cart = execute(await state(), "view_cart", {});
  assert.equal(cart.items.length, 2);
  assert.equal(cart.items[0].quantity, 2);
  assert.equal(cart.items[1].quantity, 1);
  assert.equal(cart.items[0].restaurant_id, cart.items[1].restaurant_id);
});

test("cross-restaurant and ambiguous references ask before writing", async (t) => {
  const { send, state } = await fixture(t, ["D1806", "D0601"]);
  assert.match(await send("Add one of these"), /Which dishes/);
  assert.match(await send("Add all of these"), /Which restaurant/);
  assert.deepEqual((await state()).cart, {});
});

test("explicit cap on cards rejects a combined edit atomically", async (t) => {
  const { send, state } = await fixture(t, ids, 500);
  assert.match(await send("Add all of these"), /price limit/);
  const s = await state();
  assert.deepEqual(s.cart, {});
  assert.equal(s.revision, 0);
  assert.equal(s.limits, undefined);
});
