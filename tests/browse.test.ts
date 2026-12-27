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
