import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import restaurants from "../twiggy_genie_v1/restaurants.json" with { type: "json" };
import dishes from "../twiggy_genie_v1/dishes.json" with { type: "json" };

const args = process.argv.slice(2);
const origin =
  args.find((arg) => !arg.startsWith("--")) || "http://localhost:3000";
async function post(token, path, body = {}, error) {
  const response = await fetch(new URL("/api/" + path, origin), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token && { authorization: "Bearer " + token }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (error) {
    assert.equal(response.ok, false, path + " should reject " + error);
    assert.equal(data.error, error, path);
  } else assert.equal(response.status, 200, path + " " + (data.error ?? ""));
  return data;
}
async function user(city, extra = {}) {
  const { token } = await post(null, "eval/token", {
    city,
    diet: "nonveg",
    budget: 1500,
    allergens: [],
    ...extra,
  });
  assert.ok(token);
  return post.bind(null, token);
}

assert.equal(restaurants.length, 120);
assert.equal(dishes.length, 3000);
const cities = new Set(restaurants.map((r) => r.city));
assert.equal(cities.size, 6);
for (const city of cities) {
  const api = await user(city);
  const result = await api("search_restaurants");
  assert.ok(result.restaurants.length);
  assert.ok(result.restaurants.every((r) => r.city === city && r.is_open));
  for (const r of restaurants.filter((r) => r.city === city && !r.is_open)) {
    await api("get_menu", { restaurant_id: r.id }, "RESTAURANT_UNAVAILABLE");
    await api(
      "add_to_cart",
      { dish_id: dishes.find((d) => d.restaurant_id === r.id).id },
      "RESTAURANT_CLOSED",
    );
  }
  assert.equal((await api("view_cart")).total, 0);
}
console.log(
  "PASS six cities, closed menus and direct adds rejected at all closed restaurants",
);

const api = await user("Bengaluru");
const other = await user("Bengaluru", { lat: 13.04221, lng: 77.61355 });
const filters = {
  cuisine: "South Indian",
  veg: true,
  min_rating: 4.7,
  max_price: 343,
  max_eta: 35,
};
const { restaurants: hits } = await api("search_restaurants", filters);
assert.deepEqual(
  hits.map((r) => r.id),
  ["R001"],
);
assert.ok(hits[0].dishes.length);
assert.ok(
  hits[0].dishes.every(
    (d) => d.veg_type === "veg" && d.price <= 343 && d.eta <= 35,
  ),
);
const menu = { restaurant_id: "R001" };
const dish = async (client) =>
  (await client("get_menu", menu)).dishes.find((d) => d.id === "D0001");
const dosa = await dish(api);
assert.equal(dosa.eta, 35);
assert.equal(dosa.prep_minutes, 10);
assert.equal((await dish(other)).eta, 10);
for (const filter of [
  { cuisine: "Chinese" },
  { min_rating: 4.8 },
  { max_price: 342 },
  { max_eta: 34 },
]) {
  const matches = await api("search_restaurants", {
    query: dosa.name,
    ...filter,
  });
  assert.ok(
    !matches.restaurants.some((r) => r.dishes.some((d) => d.id === dosa.id)),
    JSON.stringify(filter),
  );
}
const chicken = { query: "Chettinad Chicken" };
assert.ok((await api("search_restaurants", chicken)).restaurants.length);
assert.equal(
  (await api("search_restaurants", { ...chicken, veg: true })).restaurants
    .length,
  0,
);
console.log(
  "PASS cuisine, vegetarian, price, restaurant rating and ETA filters",
);
console.log(
  "PASS D0001 at R001: 10 min prep + 25 min travel = 35 min, 10 min at the restaurant",
);

await api("add_to_cart", { dish_id: dosa.id });
assert.equal(
  (await api("update_cart_item", { dish_id: dosa.id, quantity: 2 })).total,
  686,
);
await api("add_to_cart", { dish_id: "D0004" });
const cart = await api("view_cart");
assert.equal(cart.total, 972);
assert.equal(cart.eta, 43);
assert.equal((await other("view_cart")).total, 0);
const preview = await api("preview_order");
assert.equal(preview.total, cart.total);
await api(
  "place_order",
  { confirmation_id: "invalid" },
  "INVALID_CONFIRMATION",
);
const order = await api("place_order", {
  confirmation_id: preview.confirmation_id,
});
const ref = { order_id: order.order_id };
assert.ok(ref.order_id);
assert.equal(order.status, "PLACED");
assert.equal((await api("view_cart")).total, 0);
await other("track_order", ref, "ORDER_NOT_FOUND");
await api("add_to_cart", { dish_id: dosa.id });
await api(
  "place_order",
  { confirmation_id: preview.confirmation_id },
  "INVALID_CONFIRMATION",
);
await api("update_cart_item", { dish_id: dosa.id, quantity: 0 });
console.log(
  "PASS cart edits, slowest prep, preview, single-use confirmation and user isolation",
);
const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
for (const [index, stage] of stages.entries()) {
  if (index && args.includes("--quick")) break;
  if (index) await wait(30100);
  const tracked = await api("track_order", ref);
  assert.equal(tracked.status, stage);
  console.log("PASS", index * 30 + "s", stage);
  if (stage === "PREPARING")
    await api("cancel_order", ref, "TOO_LATE_TO_CANCEL");
}
if (args.includes("--quick"))
  console.log("Quick mode skipped the remaining four timed stages.");
else console.log("PASS full M2 lifecycle and late cancellation rejection");
