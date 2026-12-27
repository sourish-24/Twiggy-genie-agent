import test from "node:test";
import assert from "node:assert/strict";
import {
  createCartQueue,
  needsRefresh,
  type Cart,
  type Edit,
} from "../app/cart";
import { execute } from "../lib/commerce";
import { account, readState, transact } from "../lib/store";
import { beginTurn } from "../lib/turn";

async function fixture() {
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "veg",
    budget: 600,
  });
  const initial = (await readState(token, (s) =>
    execute(s, "view_cart", {}),
  )) as Cart;
  const dish = await readState(token, (s) =>
    execute(s, "get_menu", { restaurant_id: "R001" }).dishes.find(
      (d: { id: string }) => d.id === "D0001",
    ),
  );
  let visible = initial;
  const revisions: number[] = [];
  const ids = new Set();
  const ended = Promise.withResolvers<Error | undefined>();
  const queue = createCartQueue(
    async (path, body) => {
      revisions.push(Number(body.expected_revision));
      ids.add(body.operation_id);
      return transact(token, (s) => execute(s, path, body));
    },
    (cart) => {
      visible = cart;
    },
    ended.resolve,
  );
  return {
    token,
    queue,
    revisions,
    ids,
    done: ended.promise,
    get visible() {
      return visible;
    },
    add(max_total?: number) {
      queue.enqueue(
        visible,
        { kind: "add", dish, constraints: { max_total } },
        600,
      );
    },
    change(delta: number) {
      const edit: Edit = { kind: "quantity", id: dish.id, delta };
      queue.enqueue(visible, edit, 600);
    },
  };
}

test("rapid suggestion adds and quantity clicks use one ordered stream of revisions", async () => {
  const f = await fixture();
  f.add();
  f.change(1);
  f.add();
  f.change(-1);
  assert.equal(f.visible.total, 686);
  assert.equal(f.visible.over_budget, true);
  assert.equal(f.queue.busy, true);
  assert.deepEqual(f.revisions, [0]);
  assert.equal(await f.done, undefined);
  assert.deepEqual(f.revisions, [0, 1, 2, 3]);
  assert.equal(f.ids.size, 4);
  assert.equal(f.visible.revision, 4);
  assert.equal(f.queue.busy, false);
  assert.deepEqual(
    f.visible,
    await readState(f.token, (s) => execute(s, "view_cart", {})),
  );
});
test("budget rejection rolls back to the last committed cart and drops dependent edits", async () => {
  const f = await fixture();
  f.add(400);
  f.change(1);
  f.change(-1);
  f.change(-1);
  assert.equal(f.visible.total, 0);
  assert.equal((await f.done)?.message, "BUDGET_EXCEEDED");
  assert.deepEqual(f.revisions, [0, 1]);
  assert.equal(f.visible.total, 343);
  assert.equal(f.visible.revision, 1);
  assert.equal(f.visible.items[0].quantity, 1);
});
test("SSE skips acknowledged edits but retains changes to checkout and delivery", async () => {
  const f = await fixture();
  f.add();
  await f.done;
  const local = {
    cart: f.visible,
    chatVersion: 0,
    preview: false,
    waiting: null,
    orders: [{ order_id: "x", status: "PLACED" }],
  };
  const notice = {
    revision: 1,
    preview: false,
    waiting: false,
    orders: [["x", "PLACED"] as [string, string]],
  };
  assert.equal(needsRefresh(local, notice), false);
  assert.equal(needsRefresh(local, { ...notice, revision: 2 }), true);
  assert.equal(needsRefresh(local, { ...notice, preview: true }), true);
  assert.equal(needsRefresh(local, { ...notice, chatVersion: 1 }), true);
  assert.equal(
    needsRefresh(local, { ...notice, orders: [["x", "CANCELLED"]] }),
    true,
  );
});
test("stale chat approvals cannot authorize a newer cart or another approval stage", async () => {
  const f = await fixture();
  f.add();
  await f.done;
  const review = await beginTurn(f.token, "Review order");
  const preview = await transact(f.token, (s) =>
    execute(s, "preview_order", {}),
  );
  await review.finish("Confirm?", preview.confirmation_id);
  await assert.rejects(
    beginTurn(f.token, "Yes", undefined, { expected_revision: 0 }),
    /CART_CHANGED/,
  );
  await assert.rejects(
    beginTurn(f.token, "Yes", undefined, {
      expected_revision: 1,
      expected_chat_version: 0,
    }),
    /CART_CHANGED/,
  );
  const accepted = await beginTurn(f.token, "Yes", undefined, {
    expected_revision: 1,
    expected_chat_version: 2,
  });
  assert.equal(accepted.snapshot.preview?.id, preview.confirmation_id);
});
