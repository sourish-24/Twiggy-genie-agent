import { status } from "./commerce";
import type { State } from "./store";

// Orders are prepended and retained for commerce and idempotent retries.
export function ordersBeforeChat(s: State) {
  if (s.ordersAtClear !== undefined) return s.ordersAtClear;
  // Older Clear chat responses left an empty, versioned conversation.
  const empty = !s.history.length && !s.turns && !s.conversationId;
  return empty && (s.chatVersion ?? 0) > 0 ? s.orders.length : 0;
}

export function visibleOrders(s: State) {
  const count = s.orders.length - ordersBeforeChat(s);
  return s.orders.flatMap((order, index) => {
    const current = status(order);
    const inChat = index < count;
    if (!inChat && (current === "CANCELLED" || current === "DELIVERED"))
      return [];
    return [{ ...order, status: current, inChat }];
  });
}
