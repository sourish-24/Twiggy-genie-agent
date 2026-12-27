import assert from "node:assert/strict";
const origin = process.argv[2] || "http://localhost:3000";
let token;
async function post(path, body = {}) {
  const result = await fetch(origin + "/api/" + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  assert.ok(result.ok);
  if (path !== "chat") return result.json();
  const events = (await result.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  console.log(body.message, events.map((e) => e.text).join(""));
  return post("state");
}
token = (
  await post("eval/token", {
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    budget: 1500,
  })
).token;
const first = await post("chat", { message: "Order a spicy dosa" });
assert.ok(first.preview);
assert.equal(first.orders.length, 0);
const edited = await post("chat", { message: "make it two" });
assert.equal(edited.cart.items[0].quantity, 2);
assert.equal(edited.cart.total, 2 * first.cart.total);
assert.ok(edited.preview);
const swapped = await post("chat", {
  message: "Swap it for something less spicy",
});
assert.equal(swapped.orders.length, 0);
assert.equal(swapped.cart.items[0].quantity, 2);
assert.ok(swapped.cart.items[0].spice_level < edited.cart.items[0].spice_level);
assert.equal(
  swapped.cart.items[0].restaurant_id,
  edited.cart.items[0].restaurant_id,
);
assert.ok(swapped.preview);
const placed = await post("chat", { message: "yes" });
assert.equal(placed.orders.length, 1);
assert.deepEqual(placed.orders[0].items, swapped.cart.items);
console.log("Verified one order matching the last preview.");
