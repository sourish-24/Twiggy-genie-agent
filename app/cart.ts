import type { State, Suggestions } from "../lib/store";

type Dish = Suggestions["choices"][number];
export type Cart = {
  revision: number;
  limits?: State["limits"];
  items: (Dish & { quantity: number })[];
  total: number;
  eta: number;
  over_budget: boolean;
  address: string;
};
export type Edit =
  | { kind: "add"; dish: Dish; constraints: Suggestions["constraints"] }
  | { kind: "quantity"; id: string; delta: number };

type Write = (path: string, body: Record<string, unknown>) => Promise<Cart>;

function project(cart: Cart, edit: Edit, budget: number) {
  const id = edit.kind === "add" ? edit.dish.id : edit.id;
  const item = cart.items.find((line) => line.id === id);
  if (!item && edit.kind === "quantity") return;
  const quantity =
    (item?.quantity ?? 0) + (edit.kind === "add" ? 1 : edit.delta);
  if (quantity < 0 || quantity > 100) return;
  const items = cart.items.flatMap((line) => {
    if (line.id !== id) return [line];
    return quantity ? [{ ...line, quantity }] : [];
  });
  if (!item && edit.kind === "add") items.push({ ...edit.dish, quantity });
  const total = items.reduce(
    (sum, line) => sum + line.price * line.quantity,
    0,
  );
  return {
    cart: {
      ...cart,
      items,
      limits: items.length ? cart.limits : undefined,
      total,
      eta: Math.max(0, ...items.map((line) => line.eta)),
      over_budget: total > budget,
    },
    path: edit.kind === "add" ? "add_to_cart" : "update_cart_item",
    body: {
      dish_id: id,
      ...(edit.kind === "add" ? edit.constraints : { quantity }),
      operation_id: crypto.randomUUID(),
    },
  };
}

// Only the server advances the revision. A rejected write invalidates every
// subsequent quantity calculated from that optimistic cart.
export function createCartQueue(
  write: Write,
  display: (cart: Cart, saving: boolean) => void,
  settle: (error?: Error) => void,
) {
  const edits: NonNullable<ReturnType<typeof project>>[] = [];
  async function drain(confirmed: Cart) {
    try {
      while (edits.length) {
        const { path, body } = edits[0];
        confirmed = await write(path, {
          ...body,
          expected_revision: confirmed.revision,
        });
        edits.shift();
      }
    } catch (error) {
      edits.length = 0;
      display(confirmed, false);
      settle(error as Error);
      return;
    }
    display(confirmed, false);
    settle();
  }
  return {
    get busy() {
      return edits.length > 0;
    },
    enqueue(cart: Cart, edit: Edit, budget: number) {
      const next = project(cart, edit, budget);
      if (!next) return;
      edits.push(next);
      display(next.cart, true);
      if (edits.length === 1) void drain(cart);
    },
  };
}

type LiveState = {
  group?: { members: unknown[] } | null;
  cart: Cart;
  chatVersion: number;
  preview: boolean;
  waiting: string | null;
  orders: { order_id: string; status: string }[];
};
export type Notice = {
  groupSize?: number | null;
  revision: number;
  chatVersion?: number;
  preview: boolean;
  waiting: boolean;
  orders: [string, string][];
};

export function needsRefresh(state: LiveState, notice: Notice) {
  if (notice.groupSize !== undefined && (state.group?.members.length ?? null) !== notice.groupSize)
    return true;
  if (
    notice.revision > state.cart.revision ||
    (notice.chatVersion ?? 0) > state.chatVersion
  )
    return true;
  if (
    notice.revision === state.cart.revision &&
    (notice.chatVersion ?? 0) === state.chatVersion &&
    (notice.preview !== state.preview || notice.waiting !== !!state.waiting)
  )
    return true;
  return (
    notice.orders.length !== Math.min(3, state.orders.length) ||
    notice.orders.some(
      ([id, status], index) =>
        state.orders[index]?.order_id !== id ||
        state.orders[index].status !== status,
    )
  );
}
