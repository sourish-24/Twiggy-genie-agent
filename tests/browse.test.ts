import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/mcp/route";
import { chat } from "../lib/agent";
import { account, readState, transact } from "../lib/store";
import { execute } from "../lib/commerce";

function localMcp(t: TestContext) {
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
async function browse(
  token: string,
  message = "is there any rice or paratha or bread",
) {
  const response = await chat(token, message);
  const events = (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    events.flatMap((e) => (e.tool ? [e.tool] : [])),
    ["search_restaurants"],
  );
  return {
    reply: events.map((e) => e.text).join(""),
    choices: events.flatMap((e) => e.choices ?? []),
  };
}
const user = (city = "Delhi", allergens: string[] = []) =>
  account("eval", { city, diet: "nonveg", budget: 1, allergens });

test("OR browsing returns rice and paratha on a nonveg profile and explains missing bread", async (t) => {
  localMcp(t);
  const token = await user();
  const { reply, choices } = await browse(token);
  assert.match(reply, /No bread on the menu in Delhi/);
  assert.match(choices[0].name, /rice/i);
  assert.match(choices[1].name, /paratha/i);
  assert.equal(choices[1].veg_type, "veg");
  assert.deepEqual(await readState(token, (s) => s.cart), {});
  const cart = await transact(token, (s) =>
    execute(s, "add_to_cart", { dish_id: choices[1].id }),
  );
  assert.equal(cart.over_budget, true);
  const approval = await transact(token, (s) =>
    execute(s, "preview_order", {}),
  );
  const extra = await transact(token, (s) =>
    execute(s, "place_order", approval),
  );
  assert.equal(extra.requires_second_confirmation, true);
});

test("OR alternatives distinguish city availability, allergies, price and ETA", async (t) => {
  localMcp(t);
  const mumbai = await browse(await user("Mumbai"));
  assert.match(mumbai.reply, /No paratha on the menu in Mumbai/);
  assert.match(mumbai.reply, /No bread/);
  assert.ok(
    mumbai.choices.length && mumbai.choices.every((d) => /rice/i.test(d.name)),
  );
  const token = await user("Delhi", ["gluten", "dairy"]);
  const safe = await browse(token, "Is there any aloo paratha or rice?");
  assert.match(safe.reply, /gluten/);
  assert.match(safe.reply, /dairy/);
  assert.ok(
    safe.choices.length &&
      safe.choices.every(
        (d) =>
          !d.allergens.includes("gluten") && !d.allergens.includes("dairy"),
      ),
  );
  assert.match(
    (await browse(token, "rice or bread under ₹10")).reply,
    /₹9 or less/,
  );
  assert.match(
    (await browse(token, "rice within 1 minute")).reply,
    /1 minute\./,
  );
});

test("fresh browsing ignores cart caps but subsequent edits still enforce them", async (t) => {
  localMcp(t);
  const token = await user("Bengaluru");
  await transact(token, (s) =>
    execute(s, "add_to_cart", {
      dish_id: "D0001",
      max_total: 350,
      max_eta: 35,
    }),
  );
  const before = await readState(token, (s) => s.limits);
  const { choices } = await browse(token, "is there any rava upma or bread?");
  assert.ok(choices.some((d) => d.eta > 35 || d.price > 350));
  await assert.rejects(
    transact(token, (s) => execute(s, "add_to_cart", { dish_id: "D0001" })),
    /BUDGET_EXCEEDED/,
  );
  assert.deepEqual(await readState(token, (s) => s.limits), before);
  await readState(token, (s) => {
    for (const [limits, reason] of [
      [{ max_total: 1 }, "cart_price"],
      [{ max_eta: 1 }, "cart_eta"],
    ] as const) {
      const result = execute({ ...s, limits }, "search_restaurants", {
        query: "rice",
        match_cart: true,
      });
      assert.equal(result.unavailable[0].reason, reason);
    }
    const veg = { ...s, profile: { ...s.profile, diet: "veg" as const } };
    const conflict = execute(veg, "search_restaurants", {
      query: "Chettinad Chicken",
    });
    assert.equal(conflict.unavailable[0].reason, "diet");
    const matches = execute(s, "search_restaurants", {
      query: "rava upma",
      match_cart: true,
    });
    assert.ok(
      matches.restaurants
        .flatMap((r: any) => r.dishes)
        .every((d: any) => d.price <= 350 && d.eta <= 35),
    );
    assert.equal(
      execute(s, "search_restaurants", { query: "Spice Junction 13" })
        .unavailable[0].reason,
      "closed",
    );
    assert.equal(
      execute(s, "search_restaurants", { query: "rice or paratha or bread" })
        .unavailable[0].term,
      "bread",
    );
    assert.equal(
      execute(s, "search_restaurants", {
        dish_queries: ["rice", "paratha", "bread"],
      }).restaurants.length,
      0,
    );
  });
});

test("quantity edits enforce new and stored caps before preview", async (t) => {
  localMcp(t);
  const token = await user("Bengaluru");
  await transact(token, (s) => execute(s, "add_to_cart", { dish_id: "D0001" }));
  const send = async (message: string) =>
    (await (await chat(token, message)).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).text)
      .join("");
  for (const message of [
    "Make it two, but keep the total under ₹500",
    "make it 2 under ₹686",
  ]) {
    assert.match(await send(message), /exceeds/);
    const s = await readState(token, (s) => s);
    assert.deepEqual(s.cart, { D0001: 1 });
    assert.ok(!s.preview);
    assert.equal(s.orders.length, 0);
  }
  assert.match(await send("make it 2 within ₹686"), /Shall I place/);
  assert.match(await send("make it 3"), /exceeds/);
  assert.deepEqual(await readState(token, (s) => s.cart), { D0001: 2 });
});

test("dish terms exclude namesake shops while full restaurant names retain menus", async (t) => {
  localMcp(t);
  const token = await user("Bengaluru");
  for (const message of [
    "Show me dosas under ₹900",
    "Show me the cheapest dosa first",
  ]) {
    const { choices } = await browse(token, message);
    assert.ok(choices.length && choices.every((d) => /dosa/i.test(d.name)));
    if (message.includes("cheapest"))
      assert.equal(choices[0].price, Math.min(...choices.map((d) => d.price)));
  }
  const results = await readState(token, (s) =>
    execute(s, "search_restaurants", { query: "Dosa Junction 7" }),
  );
  assert.equal(results.restaurants[0].id, "R007");
});

async function cartConversation(t: TestContext, ...ids: string[]) {
  localMcp(t);
  const token = await user("Bengaluru");
  const add = (dish_id: string) =>
    transact(token, (s) => execute(s, "add_to_cart", { dish_id }));
  for (const id of ids) await add(id);
  return {
    add,
    state: () => readState(token, (s) => s),
    send: async (message: string) => {
      const response = await chat(token, message);
      return (await response.text())
        .trim()
        .split("\n")
        .map((x) => JSON.parse(x).text)
        .join("");
    },
  };
}
test("clarification preserves quantity and cap, then expires on edits", async (t) => {
  const { send, state, add } = await cartConversation(t, "D0001", "D0005");
  assert.match(await send("make it two under ₹700"), /Which dish/);
  assert.match(await send("the idli sambar, please"), /exceeds/);
  assert.deepEqual((await state()).cart, { D0001: 1, D0005: 1 });
  await send("make it two");
  await send("The idli sambar, please");
  assert.deepEqual((await state()).cart, { D0001: 1, D0005: 2 });
  await send("make it three");
  await add("D0006");
  await send("idli sambar");
  assert.deepEqual((await state()).cart, { D0001: 1, D0005: 2, D0006: 1 });
});
test("named swap preserves the other line and portions", async (t) => {
  const { state, send } = await cartConversation(t, "D0601", "D0601", "D0606");
  await send("Swap the paneer for something less spicy, keep my Jeera Rice");
  const s = await state();
  assert.equal(s.cart.D0606, 1);
  assert.equal(s.cart.D0601, undefined);
  assert.equal(Object.keys(s.cart).length, 2);
  assert.equal(
    Object.values(s.cart).reduce((a, b) => a + b),
    3,
  );
  assert.ok(s.preview);
});
test("leading price distinguishes two variants without guessing a swap", async (t) => {
  const { state, send } = await cartConversation(t, "D0003", "D0004");
  assert.match(await send("swap the upma for something milder"), /Which item/);
  await send("Remove the ₹286 Rava Upma");
  assert.deepEqual((await state()).cart, { D0003: 1 });
});
test("unknown allergen is saved as a completed refusal", async (t) => {
  const { send, state } = await cartConversation(t);
  const answer = await send("Order a dosa. I am allergic to sesame");
  assert.match(answer, /cannot verify/);
  assert.equal((await state()).history.at(-1), answer);
  assert.deepEqual((await state()).cart, {});
});
test("unknown numbered restaurant cannot become an order", async (t) => {
  const { send, state } = await cartConversation(t);
  assert.match(
    await send("Order from Spice House 7, whatever they recommend"),
    /couldn’t find/,
  );
  assert.deepEqual((await state()).cart, {});
});
