import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/mcp/route";
import { chat } from "../lib/agent";
import { account, readState, transact } from "../lib/store";
import { clearChat } from "../lib/turn";
import { execute } from "../lib/commerce";
import { rankedDishes } from "../lib/results";
import { conversation, modelContext } from "../lib/memory";
import restaurants from "../twiggy_genie_v1/restaurants.json";
import dishes from "../twiggy_genie_v1/dishes.json";

const user = () =>
  account("eval", {
    city: "Bengaluru",
    diet: "nonveg",
    allergens: ["peanut"],
    budget: 1500,
  });
async function fixture(t: TestContext) {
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
  const token = await user();
  const state = () => readState(token, (s) => s);
  async function send(message: string, id?: string) {
    const res = await chat(token, message, id);
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x));
    assert.ok(!events.some((e) => e.attempt));
    return {
      reply: events.map((e) => e.text).join(""),
      tools: events.flatMap((e) => (e.tool ? [e.tool] : [])),
      picks: events.find((e) => e.choices) as
        import("../lib/store").Suggestions | undefined,
    };
  }
  return { token, state, send };
}

test("every eligible dish can be paged exactly once, independently of page size", async () => {
  const token = await user();
  const s = await readState(token, (s) => s);
  const open = new Set(
    restaurants
      .filter((r) => r.city === s.profile.city && r.is_open)
      .map((r) => r.id),
  );
  const eligible = dishes
    .filter((d) => open.has(d.restaurant_id) && !d.allergens.includes("peanut"))
    .map((d) => d.id);
  const search = (args: object) => execute(s, "search_restaurants", args);
  assert.equal(search({}).ranked_ids.length, 20);
  const all = (limit: number) => {
    const ids: string[] = [];
    let offset: number | null = 0;
    while (offset != null) {
      const page = search({ limit, offset });
      assert.equal(page.total_matches, eligible.length);
      assert.ok(page.ranked_ids.length <= limit && page.ranked_ids.length);
      assert.equal(
        rankedDishes(page).every((d) => d && open.has(d.restaurant_id)),
        true,
      );
      ids.push(...page.ranked_ids);
      assert.ok(page.next_offset === null || page.next_offset > offset);
      offset = page.next_offset;
    }
    return ids;
  };
  const ids = all(6);
  assert.deepEqual(ids, all(20));
  assert.equal(ids.length, eligible.length);
  assert.deepEqual(new Set(ids), new Set(eligible));
  assert.throws(() => search({ offset: -1 }));
  assert.throws(() => search({ limit: 51 }));
  assert.equal(search({ offset: eligible.length }).ranked_ids.length, 0);
  for (const sort_by of ["price", "eta"] as const) {
    const sorted = rankedDishes(search({ sort_by })).map((d) => d[sort_by]);
    assert.deepEqual(
      sorted,
      [...sorted].sort((a, b) => a - b),
    );
  }
  const together = search({ dish_queries: ["rice", "paratha"], limit: 1 });
  assert.equal(together.restaurants.length, 1);
  for (const term of ["rice", "paratha"])
    assert.ok(
      rankedDishes(together).some((d) => d.name.toLowerCase().includes(term)),
    );
});

test("Show more uses one MCP read, preserves filters and resolves a later card after replay", async (t) => {
  const { send, state } = await fixture(t);
  const first = await send("nonveg under 400");
  assert.equal(first.picks?.choices.length, 12);
  assert.equal(
    new Set(first.picks?.choices.map((d) => d.restaurant_id)).size,
    Math.min(12, first.picks!.search!.total_restaurants),
  );
  const id = crypto.randomUUID();
  const second = await send("Show more", id);
  assert.deepEqual(second.tools, ["search_restaurants"]);
  assert.equal(second.picks?.search?.offset, 12);
  assert.equal(second.picks?.constraints.max_total, 399);
  assert.match(second.reply, /13–24/);
  const cards = [...first.picks!.choices, ...second.picks!.choices];
  assert.equal(new Set(cards.map((d) => d.id)).size, 24);
  assert.ok(
    cards.every(
      (d) =>
        d.price < 400 &&
        d.veg_type === "nonveg" &&
        !d.allergens.includes("peanut"),
    ),
  );
  assert.equal((await send("Show more", id)).reply, second.reply);
  assert.deepEqual((await state()).cart, {});
  assert.equal((await state()).history.length, 4);
  assert.match((await send("Add #13")).reply, /Shall I place/);
  assert.deepEqual((await state()).cart, { [cards[12].id]: 1 });
});

test("recommendations, earlier numbered cards, search boundaries and clearing", async (t) => {
  const { send, token, state } = await fixture(t);
  const first = await send("Suggest nonveg");
  assert.equal(first.picks!.choices.length, 4);
  const next = await send("Next page");
  assert.equal(next.picks?.search?.offset, 4);
  await send("Add #2");
  assert.deepEqual((await state()).cart, { [first.picks!.choices[1].id]: 1 });
  await transact(token, clearChat);
  assert.deepEqual((await send("Show more")).tools, []);
  await transact(token, (s) =>
    execute(s, "update_cart_item", {
      dish_id: first.picks!.choices[1].id,
      quantity: 0,
    }),
  );
  const single = await send("nonveg from Chaat Hub 1");
  assert.equal(single.picks?.search?.next_offset, null);
  assert.match((await send("Show more")).reply, /seen all/);
});

test("cart changes scope new searches, older continuations and menus until the last item is removed", async (t) => {
  const { send, token, state } = await fixture(t);
  const city = await send("Vegetarian dishes");
  assert.equal(city.picks!.choices.length, 12);
  await transact(token, (s) => execute(s, "add_to_cart", { dish_id: "D0001" }));
  const first = await send("Show more");
  assert.equal(first.picks!.search!.offset, 0);
  assert.equal(first.picks!.search!.total_restaurants, 1);
  assert.equal(first.picks!.choices.length, 12);
  const next = await send("Show more");
  assert.equal(next.picks!.search!.offset, 12);
  for (const page of [
    first,
    next,
    await send("rice or dosa"),
    await send("show menu"),
  ]) {
    assert.ok(page.picks?.choices.length);
    assert.ok(
      page.picks.choices.every(
        (d) => d.restaurant_id === "R001" && !d.allergens.includes("peanut"),
      ),
    );
  }
  const missing = await send("paratha");
  assert.equal(missing.picks, undefined);
  assert.match(missing.reply, /Chaat Hub 1/);
  assert.equal((await send("Show menu for Tadka Cafe 73")).picks, undefined);
  const local = await send("nonveg");
  assert.ok(local.picks!.choices.every((d) => d.restaurant_id === "R001"));
  await send("Add #1");
  const added = local.picks!.choices[0].id;
  assert.deepEqual((await state()).cart, { D0001: 1, [added]: 1 });
  for (const dish_id of ["D0001", added])
    await transact(token, (s) =>
      execute(s, "update_cart_item", { dish_id, quantity: 0 }),
    );
  assert.ok((await send("nonveg")).picks!.search!.total_restaurants > 1);
});

test("a fresh price browse drops the old dessert search and keeps the ₹816 cart", async (t) => {
  const { send, state, token } = await fixture(t);
  await send("Any desserts?");
  const cart = { D1815: 1, D1812: 1, D1806: 1 };
  await transact(token, (s) => {
    for (const dish_id of Object.keys(cart))
      execute(s, "add_to_cart", { dish_id });
  });
  await send("Review order");
  assert.ok((await state()).shownPreview);
  const miss = await send("Any desserts?");
  assert.match(miss.reply, /Tadka Cafe 73/);
  assert.equal(miss.picks, undefined);
  assert.deepEqual((await send("Show more")).tools, []);
  assert.deepEqual((await state()).suggestions?.findLast(Boolean)?.choices, []);
  // These unambiguous requests must also work when a provider is configured.
  const previous = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "offline-test";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous;
  });
  for (const message of [
    "Anything under 300.",
    "Yes. I'm not asking for a dessert, literally any dish under 300. Show me my options.",
    "No dessert, literally any item under ₹300.",
  ]) {
    const result = await send(message);
    assert.deepEqual(result.tools, ["search_restaurants"]);
    const picks = result.picks!;
    assert.equal(picks.search?.filters.restaurant_id, "R073");
    assert.equal(picks.search?.filters.query, "");
    assert.equal(picks.search?.filters.cuisine, undefined);
    assert.equal(picks.search?.filters.max_price, 299);
    assert.equal(picks.constraints.max_total, undefined);
    assert.equal(picks.choices.length, 11);
    assert.ok(
      picks.choices.every((d) => d.restaurant_id === "R073" && d.price === 272),
    );
    assert.deepEqual((await state()).cart, cart);
    assert.equal((await state()).orders.length, 0);
  }
  const chosen = await send("Add #1");
  assert.match(chosen.reply, /₹1088/);
  assert.equal((await state()).limits?.max_total, undefined);
  assert.equal((await state()).orders.length, 0);
});

test("a browse correction never approves checkout or relaxes stored limits", async (t) => {
  const { send, token, state } = await fixture(t);
  await transact(token, (s) =>
    execute(s, "add_to_cart", {
      dish_id: "D1815",
      max_total: 500,
      exclude: ["gluten"],
    }),
  );
  await send("Review order");
  const result = await send(
    "Yes. I'm not asking for a dessert, literally any dish under 300. Show me my options.",
  );
  assert.deepEqual(result.tools, ["search_restaurants"]);
  assert.ok(
    result.picks!.choices.every((d) => !d.allergens.includes("gluten")),
  );
  assert.match((await send("Add #1")).reply, /₹500 price limit/);
  assert.equal((await state()).limits?.max_total, 500);
  assert.deepEqual((await state()).cart, { D1815: 1 });
  assert.equal((await state()).orders.length, 0);
  const capped = await send("Any dish under 300 total");
  assert.equal(capped.picks, undefined);
});

test("no desserts filters category across pages, without becoming a permanent allergy", async (t) => {
  const { send } = await fixture(t);
  for (const message of ["No desserts, any dish under 300", "Show more"]) {
    const { picks } = await send(message);
    assert.deepEqual(picks!.search?.filters.exclude_terms, ["dessert"]);
    assert.ok(
      picks!.choices.every((d) => d.cuisine !== "Desserts" && d.price < 300),
    );
    assert.deepEqual(picks!.constraints.exclude, []);
  }
  assert.ok(
    (await send("Any desserts?")).picks!.choices.every(
      (d) => d.cuisine === "Desserts",
    ),
  );
});

test("named menus expose every safe dish but keep model context bounded", async (t) => {
  const { send, state } = await fixture(t);
  const result = await send("Show menu for Chaat Hub 1");
  assert.deepEqual(result.tools, ["get_menu"]);
  const s = await state();
  const menu = execute(s, "get_menu", { restaurant_id: "R001" });
  assert.ok(result.picks?.menu && result.picks.choices.length > 12);
  assert.deepEqual(result.picks.choices, menu.dishes);
  const context = modelContext(
    {
      ...conversation(s),
      profile: s.profile,
      cart: execute(s, "view_cart", {}),
    },
    "what is fastest?",
  );
  assert.equal(context.last_shown.length, 12);
  await send("Add #15");
  assert.deepEqual((await state()).cart, { [menu.dishes[14].id]: 1 });
});
