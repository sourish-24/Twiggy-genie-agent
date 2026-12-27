import { NextRequest } from "next/server";
import { readState } from "../../../lib/store";
import { visibleOrders } from "../../../lib/chat-orders";

// Send only revision and status changes. The normal state endpoint supplies the cart.
export async function GET(request: NextRequest) {
  const token = request.cookies.get("twiggy")?.value;
  if (!token) return new Response(null, { status: 401 });
  const read = () =>
    readState(token, (s) =>
      JSON.stringify({
        revision: s.revision,
        groupSize: s.group && s.group.expires > Date.now() ? Object.keys(s.group.members).length : null,
        chatVersion: s.chatVersion,
        waiting: !!s.activeTurn && s.activeTurn.until > Date.now(),
        preview:
          !!s.preview &&
          s.preview.id === s.shownPreview &&
          s.preview.expires > Date.now(),
        orders: visibleOrders(s).slice(0, 3).map(o => [o.order_id, o.status]),
      }),
    );
  const initial = await read().catch(() => null);
  if (!initial) return new Response(null, { status: 401 });
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setTimeout>;
  let closed = false;
  function stop() {
    closed = true;
    clearTimeout(timer);
  }
  const body = new ReadableStream({
    start(controller) {
      const send = (line: string) =>
        controller.enqueue(encoder.encode(line + "\n\n"));
      let last = initial;
      send("data: " + initial);
      let heartbeat = Date.now();
      async function next() {
        if (closed) return;
        try {
          const value = await read();
          if (closed) return;
          if (value !== last) {
            send("data: " + value);
            last = value;
          } else if (Date.now() - heartbeat >= 15000) {
            send(": keep-alive");
            heartbeat = Date.now();
          }
          timer = setTimeout(next, 3000);
        } catch {
          if (!closed) controller.close();
          stop();
        }
      }
      timer = setTimeout(next, 3000);
      request.signal.addEventListener("abort", stop, { once: true });
    },
    cancel: stop,
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
