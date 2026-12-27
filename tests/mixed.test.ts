import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/mcp/route";
import { account, readState } from "../lib/store";
import { execute } from "../lib/commerce";
import { beginTurn } from "../lib/turn";
import { chat } from "../lib/agent";

const mixed = "add paneer to cart, is there any bread or rice or roti etc";
async function fixture(
  t: TestContext,
  ids?: string[],
  allergens: string[] = [],
) {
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
    diet: "nonveg",
    budget: 500,
    allergens,
  });
  const state = () => readState(token, (s) => s);
  async function send(message: string, id?: string) {
    const response = await chat(token, message, id);
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    return {
      reply: events.map((e) => e.text).join(""),
      tools: events.flatMap((e) => (e.tool ? [e.tool] : [])),
      cards: events.flatMap((e) => e.choices ?? []),
    };
  }
  if (ids) {
    const menu = execute(await state(), "get_menu", { restaurant_id: "R073" });
    const turn = await beginTurn(token, "Show me dinner");
    await turn.finish("Here are my picks.", undefined, {
      choices: ids.map((id) => menu.dishes.find((d: any) => d.id === id)),
      constraints: {},
    });
  }
  return { state, send };
}

test("mixed add and browse uses the screenshot card once, explains the original cap, and never checks out", async (t) => {
  const { state, send } = await fixture(t);
  const picks = await send("Something spicy under ₹300");
  assert.ok(picks.cards.some((d) => d.id === "D1815"));
  // A 12-card page contains both the regular paneer and a combo.
  const prompt = await send(mixed);
  assert.match(prompt.reply, /Which should I add/);
  assert.deepEqual((await state()).cart, {});
  const id = crypto.randomUUID();
  const result = await send("the first one", id);
  assert.deepEqual(result.tools, ["set_cart_items", "get_menu"]);
  assert.match(result.reply, /Kadai Paneer \(Regular\)/);
  assert.match(result.reply, /₹27\./);
  assert.match(result.reply, /₹544/);
  assert.equal(result.cards.filter((d) => /rice/i.test(d.name)).length, 4);
  assert.equal(result.cards.filter((d) => /paratha/i.test(d.name)).length, 4);
  assert.ok(
    result.cards.every(
      (d) => d.restaurant_id === "R073" && d.veg_type === "veg",
    ),
  );
  assert.equal((await send("the first one", id)).reply, result.reply);
  assert.deepEqual((await state()).cart, { D1815: 1 });
  assert.equal((await state()).limits?.max_total, 299);
  assert.equal((await state()).shownPreview, undefined);
  assert.match((await send("yes")).reply, /review/i);
  assert.equal((await state()).orders.length, 0);
});
test("uncapped mixed request asks before adding a safe side and resolves the next ordinal", async (t) => {
  const { state, send } = await fixture(t, ["D1815"], ["gluten"]);
  const result = await send(mixed);
  assert.match(result.reply, /Which one should I add/);
  assert.match(result.reply, /default ₹500/);
  assert.equal(result.cards[0].id, "D1806");
  assert.ok(result.cards.every((d) => !d.allergens.includes("gluten")));
  assert.deepEqual((await state()).cart, { D1815: 1 });
  const next = await send("the first one");
  assert.deepEqual(next.tools, ["set_cart_items", "preview_order"]);
  assert.deepEqual((await state()).cart, { D1815: 1, D1806: 1 });
});
test("a named side reply resolves against the new cards and keeps the main", async (t) => {
  const { state, send } = await fixture(t, ["D1815"]);
  await send(mixed);
  const next = await send("Jeera Rice (Regular) please");
  assert.deepEqual(next.tools, ["set_cart_items", "preview_order"]);
  assert.deepEqual((await state()).cart, { D1815: 1, D1823: 1 });
});
test("ambiguous earlier cards preserve the browse question until the chosen dish is known", async (t) => {
  const { state, send } = await fixture(t, ["D1815", "D1804"]);
  const ambiguous = await send("add paneer and show me rice");
  assert.deepEqual(ambiguous.tools, []);
  assert.deepEqual((await state()).cart, {});
  const selected = await send("the second one");
  assert.deepEqual(selected.tools, ["set_cart_items", "get_menu"]);
  assert.deepEqual((await state()).cart, { D1804: 1 });
  assert.ok(
    selected.cards.length && selected.cards.every((d) => /rice/i.test(d.name)),
  );
});
test("missing sides stay within the cart restaurant and never trigger a city search", async (t) => {
  const { state, send } = await fixture(t, ["D1815"]);
  const result = await send("add paneer, do they have dosa?");
  assert.deepEqual(result.tools, ["set_cart_items", "get_menu"]);
  assert.match(result.reply, /no matching dosa at Tadka Cafe 73/i);
  assert.deepEqual(result.cards, []);
  assert.deepEqual((await state()).cart, { D1815: 1 });
});
