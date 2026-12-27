import test from "node:test";
import assert from "node:assert/strict";
import { execute, restrictions } from "../lib/commerce";
import { account, transact } from "../lib/store";
import { withFallback, type Provider, type Attempt } from "../lib/models";
import { beginTurn } from "../lib/turn";
import dishes from "../twiggy_genie_v1/dishes.json";
import restaurants from "../twiggy_genie_v1/restaurants.json";
const user = () =>
  account("eval", { city: "Bengaluru", diet: "veg", allergens: ["peanut"] });
test("separate diet labels from allergens and refuse unknown food restrictions", async () => {
  const { veg, exclude } = restrictions([
    "meat",
    "non_vegetarian",
    "non-veg",
    "dairy",
    "peanuts",
  ]);
  assert.equal(veg, true);
  assert.deepEqual(exclude, ["dairy", "peanut"]);
  const token = await user();
  const data = await run(token, "search_restaurants", { veg, exclude });
  assert.ok(data.restaurants.length);
  await assert.rejects(
    run(token, "search_restaurants", { exclude: ["sesame"] }),
    /UNKNOWN_ALLERGEN/,
  );
});
const run = (token: string, name: string, args = {}) =>
  transact(token, (s) => execute(s, name, args));
test("strict isolation, diet, expired and stale previews, duplicate delivery", async () => {
  const a = await user(),
    b = await user();
  await assert.rejects(run(a, "add_to_cart", { dish_id: "D0002" }), /DIET/);
  const add = { dish_id: "D0001", operation_id: crypto.randomUUID() };
  await run(a, "add_to_cart", add);
  await run(a, "add_to_cart", add);
  assert.equal((await run(a, "view_cart")).total, 343);
  assert.equal((await run(b, "view_cart")).total, 0);
  const preview = await run(a, "preview_order");
  await transact(a, (s) => {
    s.preview!.expires = 0;
  });
  await assert.rejects(run(a, "place_order", preview), /INVALID_CONFIRMATION/);
  const stale = await run(a, "preview_order");
  await run(a, "update_cart_item", { dish_id: "D0001", quantity: 1 });
  await assert.rejects(run(a, "place_order", stale), /INVALID_CONFIRMATION/);
  const current = await run(a, "preview_order");
  const results = await Promise.allSettled([
    run(a, "place_order", current),
    run(a, "place_order", current),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  const order = await transact(a, (s) => s.orders[0]);
  await assert.rejects(run(b, "track_order", order), /ORDER_NOT_FOUND/);
  assert.equal((await run(a, "cancel_order", order)).status, "CANCELLED");
});
test("high total requires a fresh second approval", async () => {
  const token = await user();
  await run(token, "add_to_cart", { dish_id: "D0001", quantity: 7 });
  const first = await run(token, "preview_order");
  const next = await run(token, "place_order", first);
  assert.equal(next.requires_second_confirmation, true);
  await assert.rejects(run(token, "place_order", first));
  assert.equal((await run(token, "place_order", next)).total, 2401);
});
const chain = ["Google", "OpenAI", "OpenRouter"].map(
  (name) => ({ name, model: { modelId: "test" } }) as Provider,
);
test("fallback skips failed providers during cooldown, respects retry-after and stops on refusal", async () => {
  const attempts: Attempt[] = [];
  const health = new Map<string, number>();
  const report = (attempt: Attempt) => attempts.push(attempt);
  const start = Date.now();
  const value = await withFallback(
    async (p) => {
      if (p.name === "Google")
        throw { statusCode: 429, responseHeaders: { "retry-after": "120" } };
      if (p.name === "OpenAI") throw Error("interrupted");
      return { value: "D0001", usage: { inputTokens: 12, outputTokens: 3 } };
    },
    report,
    chain,
    health,
  );
  assert.equal(value, "D0001");
  assert.deepEqual(
    attempts.map((a) => a.provider),
    chain.map((p) => p.name),
  );
  assert.ok(health.get("Google/test")! >= start + 120000);
  await assert.rejects(
    withFallback(
      async () => {
        throw Error("quota");
      },
      report,
      chain,
      health,
    ),
    /PROVIDERS_UNAVAILABLE/,
  );
  assert.equal(attempts.length, 4);
  await assert.rejects(
    withFallback(
      async () => {
        throw Error("POLICY_REFUSAL");
      },
      report,
      chain,
      new Map(),
    ),
    /POLICY_REFUSAL/,
  );
});
test("resuming after lost mutation response uses the original operation key", async () => {
  const token = await user();
  const first = await beginTurn(token, "Order a dosa");
  await assert.rejects(beginTurn(token, "parallel"), /TURN_IN_PROGRESS/);
  await first.step("search", async () => ["D0001"]);
  const id = await first.step("add", async () => crypto.randomUUID());
  await run(token, "add_to_cart", {
    operation_id: id,
    dish_id: "D0001",
    expected_revision: 0,
  });
  await first.pause();
  const retry = await beginTurn(token, first.message, first.id);
  assert.deepEqual(await retry.step("search", async () => []), ["D0001"]);
  const same = await retry.step("add", async () => crypto.randomUUID());
  const cart = await run(token, "add_to_cart", {
    operation_id: same,
    dish_id: "D0001",
    expected_revision: 0,
  });
  assert.equal(cart.items[0].quantity, 1);
  await assert.rejects(
    run(token, "update_cart_item", {
      dish_id: "D0001",
      quantity: 5,
      expected_revision: 0,
    }),
    /CART_CHANGED/,
  );
  const preview = await run(token, "preview_order");
  await retry.finish("Review", preview.confirmation_id);
  assert.equal(
    (await beginTurn(token, first.message, first.id)).answer,
    "Review",
  );
  await run(token, "preview_order");
  assert.equal((await beginTurn(token, "yes")).snapshot.preview, undefined);
});
test("closed restaurants, allergy traps, malicious descriptions and cart limits", async () => {
  const token = await user();
  const closed = restaurants.find((r) => !r.is_open)!;
  const unsafe = dishes.find(
    (d) =>
      d.allergens.includes("peanut") &&
      restaurants.some(
        (r) => r.city === "Bengaluru" && r.is_open && r.id === d.restaurant_id,
      ),
  )!;
  await assert.rejects(
    run(token, "add_to_cart", { dish_id: unsafe.id }),
    /ALLERGEN_CONFLICT/,
  );
  await assert.rejects(
    run(token, "add_to_cart", {
      dish_id: dishes.find((d) => d.restaurant_id === closed.id)!.id,
    }),
    /RESTAURANT_CLOSED/,
  );
  const data = await run(token, "get_menu", { restaurant_id: "R007" });
  assert.equal(data.restaurant.description, undefined);
  await run(token, "add_to_cart", { dish_id: "D0001", max_total: 350 });
  await assert.rejects(
    run(token, "update_cart_item", { dish_id: "D0001", quantity: 2 }),
    /BUDGET_EXCEEDED/,
  );
  assert.equal((await run(token, "view_cart")).total, 343);
});
test("order statuses progress and late cancellation fails", async () => {
  const token = await user();
  await run(token, "add_to_cart", { dish_id: "D0001" });
  const preview = await run(token, "preview_order");
  const order = await run(token, "place_order", preview);
  for (const [i, expected] of [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    await transact(token, (s) => {
      s.orders[0].placed = Date.now() - i * 30000;
    });
    assert.equal((await run(token, "track_order", order)).status, expected);
  }
  await assert.rejects(run(token, "cancel_order", order), /TOO_LATE_TO_CANCEL/);
});

test("schema errors retry once, report paths only and do not trigger cooldown", async () => {
  const { z } = await import("zod");
  const log: Attempt[] = [];
  const health = new Map<string, number>();
  let count = 0;
  const outcome = await withFallback(
    async () => {
      if (++count === 1)
        z.object({ quantity: z.number() }).parse({ quantity: "private text" });
      return { value: 2, usage: {} };
    },
    (e) => log.push(e),
    chain.slice(0, 1),
    health,
  );
  assert.equal(outcome, 2);
  assert.deepEqual(log[0].fields, ["quantity"]);
  assert.equal(JSON.stringify(log).includes("private text"), false);
  await assert.rejects(
    withFallback(
      async () => {
        z.number().parse(null);
        return { value: 0, usage: {} };
      },
      (e) => log.push(e),
      chain.slice(0, 1),
      health,
    ),
    /PROVIDERS_UNAVAILABLE/,
  );
  assert.equal(log.length, 4);
  assert.equal(health.size, 0);
});
