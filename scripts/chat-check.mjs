import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const origin = process.argv[2] || "http://localhost:3000";
let cookie = "";
async function post(path, body = {}) {
  const response = await fetch(origin + "/api/" + path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, path);
  const issued = response.headers.get("set-cookie");
  if (issued) cookie = issued.split(";")[0];
  return path === "chat"
    ? (await response.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : response.json();
}
const credentials = {
  email: randomUUID() + "@example.test",
  password: randomUUID(),
};
await post("signup", {
  ...credentials,
  diet: "veg",
  city: "Bengaluru",
  budget: 500,
});
const old = cookie;
await post("logout");
assert.equal(
  (await fetch(origin + "/api/events", { headers: { cookie: old } })).status,
  401,
);
await post("login", credentials);
const abort = new AbortController();
const timeout = setTimeout(() => abort.abort(), 60000);
try {
  const events = await fetch(origin + "/api/events", {
    headers: { cookie },
    signal: abort.signal,
  });
  assert.equal(events.status, 200);
  const feed = events.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  async function next(matches = () => true) {
    // The feed also sends preview changes, chat progress and heartbeats.
    // A network chunk can contain several messages or only part of one.
    while (true) {
      const boundary = buffer.indexOf("\n\n");
      if (boundary === -1) {
        const chunk = await feed.read();
        assert.ok(!chunk.done, "SSE closed before the expected update");
        buffer += chunk.value;
        continue;
      }
      const message = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      if (!message.startsWith("data: ")) continue;
      const event = JSON.parse(message.slice(6));
      if (matches(event)) return event;
    }
  }
  assert.equal((await next()).revision, 0);
  await post("add_to_cart", { dish_id: "D0001", quantity: 7 });
  assert.equal((await next()).revision, 1);
  await post("preview_order");
  await post("chat", { message: "yes" });
  assert.equal((await post("state")).orders.length, 0);
  await post("chat", { message: "review order" });
  const approval = { message: "yes", turn_id: randomUUID() };
  await post("chat", approval);
  await post("chat", approval);
  const pending = await post("state");
  assert.ok(pending.preview);
  assert.equal(pending.orders.length, 0);
  const second = { message: "yes", turn_id: randomUUID() };
  await post("chat", second);
  await post("chat", second);
  const placed = await post("state");
  assert.equal(placed.orders.length, 1);
  assert.equal(placed.orders[0].total, 2401);
  const isCurrentOrder = (event) => event.orders[0]?.[0] === placed.orders[0].order_id;
  assert.equal((await next(isCurrentOrder)).orders[0][1], "PLACED");
  await post("cancel_order", { order_id: placed.orders[0].order_id });
  await next((event) => isCurrentOrder(event) && event.orders[0][1] === "CANCELLED");
  console.log(
    "Passed signup, login, logout invalidation, SSE cart and order events, cross-client preview, double confirmation and turn replay.",
  );
} finally {
  clearTimeout(timeout);
  abort.abort();
}
