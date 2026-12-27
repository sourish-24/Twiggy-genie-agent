import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "../app/api/[...path]/route";
import { GET } from "../app/api/events/route";
import { account, transact, type State } from "../lib/store";
import { beginTurn } from "../lib/turn";
import { execute } from "../lib/commerce";
import { visibleOrders } from "../lib/chat-orders";

function place(s: State) {
  execute(s, "add_to_cart", { dish_id: "D0001" });
  return execute(s, "place_order", execute(s, "preview_order", {}));
}

test("Clear chat removes old orders from state, SSE and Genie across reloads", async () => {
  const token = await account("eval", { city: "Bengaluru", diet: "veg" });
  const headers = { cookie: "twiggy=" + token };
  async function post(path: string) {
    const res = await POST(
      new NextRequest("http://localhost/api/" + path, {
        method: "POST",
        headers,
        body: "{}",
      }),
    );
    assert.equal(res.status, 200);
    return res.json();
  }
  const turn = await beginTurn(token, "my earlier message");
  await turn.finish("my earlier reply");
  const id = await transact(token, (s) => {
    place(s);
    s.orders[0].placed -= 150000;
    const cancelled = place(s);
    execute(s, "cancel_order", cancelled);
    s.memory = { summary: "Likes dosa", throughIndex: 0 };
    return cancelled.order_id;
  });
  assert.equal((await post("state")).orders[0].status, "CANCELLED");
  const cleared = await post("chat/clear");
  assert.deepEqual(cleared.orders, []);
  assert.deepEqual(cleared.history, []);
  assert.deepEqual(await post("state"), cleared);
  const feed = await GET(
    new NextRequest("http://localhost/api/events", { headers }),
  );
  const reader = feed.body!.getReader();
  const initial = await reader.read();
  await reader.cancel();
  assert.deepEqual(
    JSON.parse(new TextDecoder().decode(initial.value).slice(6)).orders,
    [],
  );
  const next = await beginTurn(token, "track my order");
  assert.equal(next.snapshot.order, undefined);
  assert.deepEqual(next.snapshot.recentOrders, []);
  assert.equal(next.snapshot.summary, undefined);
  assert.deepEqual(next.snapshot.history, []);
  await next.finish("No recent order.");
  const newOrder = await transact(token, (s) => {
    assert.equal(
      execute(s, "track_order", { order_id: id }).status,
      "CANCELLED",
    );
    return place(s);
  });
  const later = await beginTurn(token, "track my order");
  assert.equal(later.snapshot.order?.order_id, newOrder.order_id);
  assert.equal(later.snapshot.recentOrders?.length, 1);
  assert.equal((await post("state")).orders.length, 1);
});

test("pre-clear deliveries remain manageable outside the chat until completed", async () => {
  const token = await account("eval", { city: "Bengaluru", diet: "veg" });
  await transact(token, (s) => {
    place(s);
    s.ordersAtClear = s.orders.length;
    assert.equal(visibleOrders(s)[0].inChat, false);
    s.orders[0].placed -= 150000;
    assert.deepEqual(visibleOrders(s), []);
    delete s.ordersAtClear;
    s.chatVersion = 4;
    assert.deepEqual(visibleOrders(s), []);
  });
});
