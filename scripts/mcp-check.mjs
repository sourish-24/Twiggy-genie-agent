import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const origin = process.argv[2] || "http://localhost:3000";
async function connect() {
  const res = await fetch(origin + "/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    }),
  });
  assert.equal(res.status, 200);
  const { token } = await res.json();
  const client = new Client({
    name: "twiggy-contract-check",
    version: "1.0.0",
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", origin), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  const tools = await client.listTools();
  for (const name of [
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ]) {
    const spec = tools.tools.find((t) => t.name === name);
    assert.ok(spec?.inputSchema && spec.outputSchema, name);
  }
  async function call(name, args = {}, error) {
    const reply = await client.callTool({ name, arguments: args });
    if (error) {
      assert.equal(reply.isError, true);
      assert.equal(reply.content[0].text, error);
    } else {
      assert.ok(!reply.isError, reply.content[0].text);
      return reply.structuredContent;
    }
  }
  return { call, close: () => client.close() };
}
assert.equal((await fetch(origin + "/mcp", { method: "POST" })).status, 401);
const a = await connect();
const b = await connect();
try {
  const first = await a.call("search_restaurants", { limit: 6 });
  assert.equal(first.next_offset, 6);
  assert.equal(first.restaurants.length, 6);
  const next = await a.call("search_restaurants", { limit: 6, offset: first.next_offset });
  assert.equal(next.total_matches, first.total_matches);
  assert.equal(new Set([...first.ranked_ids, ...next.ranked_ids]).size, 12);
  console.log("Passed MCP pagination across 12 distinct dishes.");
  const result = await a.call("search_restaurants", {
    max_price: 300,
    min_spice: 4,
    max_eta: 30,
  });
  assert.ok(result.restaurants.length);
  assert.ok(
    result.restaurants
      .flatMap((r) => r.dishes)
      .every(
        (d) =>
          d.veg_type === "veg" &&
          !d.allergens.includes("peanut") &&
          d.eta <= 30 &&
          d.price <= 300 &&
          d.spice_level >= 4,
      ),
  );
  const menu = await a.call("get_menu", { restaurant_id: "R007" });
  assert.ok(!("description" in menu.restaurant));
  await a.call("add_to_cart", { dish_id: "D0002" }, "DIET_CONFLICT");
  const add = { dish_id: "D0001", operation_id: crypto.randomUUID() };
  await a.call("add_to_cart", add);
  await a.call("add_to_cart", add);
  assert.equal((await a.call("view_cart")).total, 343);
  assert.equal((await b.call("view_cart")).total, 0);
  await b.call("add_to_cart", { dish_id: "D0001" });
  const { confirmation_id } = await a.call("preview_order");
  await b.call("place_order", { confirmation_id }, "INVALID_CONFIRMATION");
  const args = { confirmation_id, operation_id: crypto.randomUUID() };
  const { order_id } = await a.call("place_order", args);
  assert.ok(order_id);
  assert.equal((await a.call("place_order", args)).order_id, order_id);
  await b.call("track_order", { order_id }, "ORDER_NOT_FOUND");
  assert.equal((await a.call("track_order", { order_id })).status, "PLACED");
  assert.equal(
    (await a.call("cancel_order", { order_id })).status,
    "CANCELLED",
  );
  console.log(
    "Passed all eight MCP tools, schemas, bearer auth, isolation, replay, diet and injection checks.",
  );
} finally {
  await Promise.all([a.close(), b.close()]);
}
