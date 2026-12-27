import test from "node:test";
import assert from "node:assert/strict";
import { account } from "../lib/store";
import { POST } from "../app/mcp/route";
import { chat } from "../lib/agent";
import { transact } from "../lib/store";
import { clearChat } from "../lib/turn";
import { execute } from "../lib/commerce";
import { activityStep } from "../app/activity";
import { conversation, modelContext } from "../lib/memory";
import { readState } from "../lib/store";

test("provider retries stay out of the visible activity trace", () => {
  assert.equal(
    activityStep({ attempt: { provider: "Google", error: "429" } }),
    undefined,
  );
  assert.equal(activityStep({ attempt: { provider: "OpenAI" } }), undefined);
});

function useLocalMcp(t: import("node:test").TestContext) {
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
}

async function chickenCards(
  t: import("node:test").TestContext,
  budget = 1500,
  search = "nonveg",
) {
  useLocalMcp(t);
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "nonveg",
    budget,
  });
  const send = async (message: string) => {
    const response = await chat(token, message);
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    return events.map((e) => e.text).join("");
  };
  // Pin the duplicate-name fixture to one restaurant. Generic searches now
  // intentionally spread their first page across different restaurants.
  await send(search + " from Chaat Hub 1");
  const state = () => readState(token, (s) => s);
  const cards = (await state()).suggestions?.at(-1)?.choices;
  assert.deepEqual(
    cards?.map((d) => [d.id, d.price, d.eta]),
    [
      ["D0014", 343, 40],
      ["D0016", 286, 55],
      ["D0002", 286, 43],
    ],
  );
  return { state, send, token };
}

test("one of each adds three distinct Chaat Hub IDs, including duplicate names", async (t) => {
  const { send, state } = await chickenCards(t);
  const reply = await send("Add one of each.");
  assert.match(reply, /₹915/);
  assert.match(reply, /Shall I place/);
  const s = await state();
  assert.deepEqual(s.cart, { D0014: 1, D0016: 1, D0002: 1 });
  assert.equal(s.orders.length, 0);
  const context = modelContext(
    {
      ...conversation(s),
      profile: s.profile,
      cart: execute(s, "view_cart", {}),
    },
    "what's in my cart?",
  );
  assert.equal(context.cart.items[1].id, "D0016");
  assert.match(context.history[1], /D0014/);
  assert.deepEqual(
    context.last_shown.map((d) => [
      d.restaurant,
      d.restaurant_id,
      d.veg_type,
      d.prep_minutes,
      d.eta,
    ]),
    [
      ["Chaat Hub 1", "R001", "nonveg", 15, 40],
      ["Chaat Hub 1", "R001", "nonveg", 30, 55],
      ["Chaat Hub 1", "R001", "nonveg", 18, 43],
    ],
  );
});

test("a price tie keeps just the two ₹286 IDs for both of these", async (t) => {
  const { send, state } = await chickenCards(t);
  const question = await send("286 price");
  assert.match(question, /55 min/);
  assert.match(question, /43 min/);
  assert.doesNotMatch(question, /343/);
  assert.deepEqual((await state()).pendingChoice?.ids, ["D0016", "D0002"]);
  assert.deepEqual((await state()).cart, {});
  assert.match(await send("Both of these, one of each."), /₹572/);
  const s = await state();
  assert.deepEqual(s.cart, { D0016: 1, D0002: 1 });
  assert.equal(s.pendingChoice, undefined);
  assert.equal(s.limits?.max_total, undefined);
});

test("faster delivery resolves duplicate specials, preserving the original quantity", async (t) => {
  const { send, state } = await chickenCards(t);
  const question = await send("Add two Chettinad Chicken (Special).");
  assert.match(question, /343/);
  assert.match(question, /286/);
  assert.match(await send("The one with lesser delivery time."), /₹686/);
  assert.deepEqual((await state()).cart, { D0014: 2 });
});

test("exceeding a card price cap persists the prompt and lets the user override only max_total", async (t) => {
  const { send, state } = await chickenCards(t, 500, "nonveg under 400");
  const blocked = await send("Add one of each.");
  assert.match(blocked, /₹915/);
  assert.match(blocked, /₹399/);
  assert.match(blocked, /price limit/);
  const before = await state();
  assert.deepEqual(before.cart, {});
  assert.equal(before.revision, 0);
  assert.equal(before.limits, undefined);
  assert.equal(before.pendingLimit?.total, 915);
  assert.equal(before.pendingLimit?.max_total, 399);
  assert.equal(before.history.at(-2), "You · Add one of each.");
  assert.equal(before.history.at(-1), blocked);

  const previewReply = await send("no, add anyway");
  assert.match(previewReply, /₹915/);
  assert.match(previewReply, /Shall I place/);
  const after = await state();
  assert.deepEqual(after.cart, { D0014: 1, D0016: 1, D0002: 1 });
  assert.equal(after.pendingLimit, undefined);
  assert.equal(after.limits?.max_total, undefined);
  assert.equal(after.orders.length, 0);

  // Default budget (₹500) still requires a second confirmation before placing.
  const confirm = await send("yes");
  assert.match(confirm, /confirm again/i);
  assert.equal((await state()).orders.length, 0);
});

test("clear_max_total preserves ETA and allergen exclusions", async () => {
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
  });
  await transact(token, (s) =>
    execute(s, "add_to_cart", {
      dish_id: "D0001",
      max_total: 350,
      max_eta: 60,
      exclude: ["dairy"],
    }),
  );
  await assert.rejects(
    transact(token, (s) =>
      execute(s, "update_cart_item", { dish_id: "D0001", quantity: 2 }),
    ),
    /BUDGET_EXCEEDED/,
  );
  const updated = await transact(token, (s) =>
    execute(s, "update_cart_item", {
      dish_id: "D0001",
      quantity: 2,
      clear_max_total: true,
    }),
  );
  assert.equal(updated.total, 686);
  const limits = await readState(token, (s) => s.limits);
  assert.equal(limits?.max_total, undefined);
  assert.equal(limits?.max_eta, 60);
  assert.deepEqual(limits?.exclude, ["dairy"]);
  await assert.rejects(
    transact(token, (s) =>
      execute(s, "add_to_cart", { dish_id: "D0002", clear_max_total: true }),
    ),
    /DIET_CONFLICT/,
  );
});

test("a price reference does not become a cap or bypass an explicit cap", async (t) => {
  const { send, state } = await chickenCards(t);
  assert.match(await send("Add the ₹343 one under ₹300"), /price limit/);
  assert.deepEqual((await state()).cart, {});
  await send("343 price");
  assert.deepEqual((await state()).cart, { D0014: 1 });
  assert.equal((await state()).limits?.max_total, undefined);
});

test("comma-formatted rupee limits like 1,000 parse the full amount", async (t) => {
  useLocalMcp(t);
  const user = await account("eval", { city: "Bengaluru", diet: "nonveg" });
  const response = await chat(user, "Anything veg under 1,000 and rating 4+");
  const events = (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const group = events.find((event) => event.choices);
  assert.ok(group?.choices.length);
  assert.equal(group.constraints.max_total, 999);
  assert.ok(
    group.choices.every(
      (d: any) =>
        d.veg_type === "veg" && d.price < 1000 && d.restaurant_rating >= 4,
    ),
  );
});

test("Genie sends all five commerce filters through MCP and displays the restaurant rating", async (t) => {
  useLocalMcp(t);
  const user = await account("eval", { city: "Bengaluru", diet: "nonveg" });
  for (const rating of [4.7, 4.8]) {
    const response = await chat(
      user,
      `Show vegetarian South Indian food under ₹350 from restaurants rated ${rating}+ within 35 minutes`,
    );
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const choices = events.flatMap((event) => event.choices ?? []);
    assert.equal(choices.length > 0, rating === 4.7);
    assert.ok(
      choices.every(
        (d) =>
          d.restaurant_rating >= rating &&
          d.cuisine === "South Indian" &&
          d.veg_type === "veg" &&
          d.price < 350 &&
          d.eta <= 35,
      ),
    );
    if (rating === 4.8)
      assert.ok(events.some((event) => event.outcome === "unavailable"));
  }
});

test("Delhi non-veg search respects explicit category, price and profile through MCP", async (t) => {
  useLocalMcp(t);
  const user = await account("eval", { city: "Delhi", diet: "nonveg" });
  for (const message of [
    "nonveg under 400",
    "non-veg under ₹400",
    "non vegetarian below 400",
  ]) {
    const response = await chat(user, message);
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const choices = events.flatMap((event) => event.choices ?? []);
    assert.deepEqual(events.map(activityStep).filter(Boolean), [
      { label: "Connecting to Twiggy MCP" },
      { label: "Reading your request" },
      { label: "Checking diet and allergens" },
      { label: "Searching restaurants", tool: "search_restaurants" },
    ]);
    assert.ok(choices.length, JSON.stringify(events));
    assert.ok(choices.every((d) => d.veg_type === "nonveg" && d.price < 400));
    console.log(
      message,
      choices.map((d) => d.name + " ₹" + d.price),
    );
  }
  const saved = await transact(user, (s) => s.suggestions);
  assert.equal(saved?.length, 3);
  const last = saved!.at(-1)!;
  assert.equal(last.constraints.max_total, 399);
  assert.equal(last.choices.length, 12);
  await transact(user, (s) =>
    execute(s, "add_to_cart", {
      dish_id: last.choices[0].id,
      ...last.constraints,
    }),
  );
  await transact(user, (s) => execute(s, "preview_order", {}));
  await transact(user, clearChat);
  const cleared = await transact(user, (s) => s);
  assert.equal(cleared.history.length, 0);
  assert.equal(cleared.suggestions, undefined);
  assert.equal(cleared.turns, undefined);
  assert.equal(cleared.preview, undefined);
  assert.equal(cleared.cart[last.choices[0].id], 1);
  const veg = await account("eval", { city: "Delhi", diet: "veg" });
  const reply = await chat(veg, "nonveg under 400");
  assert.match(await reply.text(), /excludes/);
});
