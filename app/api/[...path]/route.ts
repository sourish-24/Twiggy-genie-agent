import { account, transact, readState, readEmail, profile, revoke, type State } from "../../../lib/store";
import { execute, readOnlyTools } from "../../../lib/commerce";
import { after, NextRequest, NextResponse } from "next/server";
import { chat } from "../../../lib/agent";
import { clearChat } from "../../../lib/turn";
import { visibleOrders } from "../../../lib/chat-orders";
import { groupCookie, hostGroup, manageGroup, visitGroup } from "../../../lib/group";
export async function POST(req: NextRequest) {
  const path = req.nextUrl.pathname.slice(5);
  const origin = req.headers.get("origin");
  const frontend = process.env.FRONTEND_ORIGIN?.trim();
  const secure = !!process.env.RAILWAY_SERVICE_ID || req.nextUrl.protocol === "https:";
  const ownOrigin = (secure ? "https://" : "http://") + req.headers.get("host");
  if (origin && origin !== ownOrigin && origin !== frontend && origin !== req.nextUrl.origin)
    return new Response(null, { status: 403 });
  try {
    const body = await req.json();
    if (["eval/token", "signup", "login", "demo"].includes(path)) {
      const token = await account(
        path === "eval/token" || path === "demo" ? "eval" : path,
        path === "demo" ? { city: "Bengaluru", diet: "veg" } : body,
      );
      if (path === "eval/token") return Response.json({ token });
      const out = NextResponse.json({ ok: true });
      out.cookies.set("twiggy", token, {
        httpOnly: true,
        sameSite: "lax",
        secure,
        path: "/",
      });
      return out;
    }
    if (path === "logout") {
      await revoke(req.cookies.get("twiggy")?.value ?? "");
      const out = NextResponse.json({ ok: true });
      out.cookies.delete("twiggy");
      return out;
    }
    const token =
      req.headers.get("authorization")?.replace(/^Bearer /, "") ||
      req.cookies.get("twiggy")?.value ||
      "";
    if (path.startsWith("group/")) {
      const action = path.slice(6);
      const headers = { "Cache-Control": "private, no-store" };
      if (action === "start" || action === "close")
        return Response.json(await manageGroup(token, action, body), { headers });
      const cookie = groupCookie(body.invite);
      const result = await visitGroup(action, body, req.cookies.get(cookie)?.value, token);
      const out = NextResponse.json(result.view, { headers });
      if ("session" in result && typeof result.session === "string")
        out.cookies.set(cookie, result.session, {
          httpOnly: true, sameSite: "strict", secure,
          path: "/api/group", maxAge: 7200,
        });
      return out;
    }
    if (path === "chat") {
      let background: (() => Promise<void>) | undefined;
      const response = await chat(token, body.message, body.turn_id, body, task => { background = task; });
      after(async () => { await background?.(); });
      return response;
    }
    const snapshot = (s: State) => {
      const active = s.activeTurn;
      return {
        suggestions: s.suggestions?.slice(-20) ?? [],
        tasks: active ? s.turns?.[active.id]?.tasks ?? [] : s.lastTasks ?? [],
        chatVersion: s.chatVersion ?? 0,
        lastClearVersion: s.lastClearVersion ?? 0,
        waiting:
          active && active.until > Date.now()
            ? s.turns?.[active.id]?.message
            : null,
        interrupted:
          active && active.until > 0 && active.until <= Date.now()
            ? { id: active.id, message: s.turns?.[active.id]?.message, voice: s.turns?.[active.id]?.voice }
            : null,
        profile: s.profile,
        group: hostGroup(s),
        cart: execute(s, "view_cart", {}),
        orders: visibleOrders(s),
        history: s.history.slice(-40),
        preview:
          !!s.preview &&
          s.preview.id === s.shownPreview &&
          s.preview.expires > Date.now(),
        pendingLimit:
          s.pendingLimit && s.pendingLimit.revision === s.revision
            ? {
                total: s.pendingLimit.total,
                max_total: s.pendingLimit.max_total,
              }
            : null,
      };
    };
    if (path === "state") {
      const snap = await readState(token, snapshot);
      return Response.json({ ...snap, email: await readEmail(token) });
    }
    if (readOnlyTools.has(path))
      return Response.json(await readState(token, (s) => execute(s, path, body)));
    const result = await transact(token, (s) => {
        if (path === "profile") {
          if (s.activeTurn && s.activeTurn.until > Date.now())
            throw Error("TURN_IN_PROGRESS");
          const updated = profile.parse({ ...s.profile, ...body });
          const locationChanged =
            updated.city !== s.profile.city ||
            updated.address !== s.profile.address;
          if (locationChanged && (body.lat == null || body.lng == null)) {
            delete updated.lat;
            delete updated.lng;
          }
          const filtersChanged =
            locationChanged ||
            updated.lat !== s.profile.lat ||
            updated.lng !== s.profile.lng ||
            updated.diet !== s.profile.diet ||
            JSON.stringify(updated.allergens) !==
              JSON.stringify(s.profile.allergens);
          if (filtersChanged && Object.keys(s.cart).length)
            throw Error(
              "Empty your cart before changing delivery or dietary preferences.",
            );
          // Keep the conversation. Only the previous checkout and unfinished work are stale.
          delete s.preview;
          delete s.shownPreview;
          delete s.pendingLimit;
          if (s.activeTurn && s.turns) delete s.turns[s.activeTurn.id];
          delete s.activeTurn;
          if (filtersChanged) delete s.suggestions;
          if (s.profile.address && updated.address !== s.profile.address) {
            const old = s.profile.address;
            s.history = s.history.map(line => line.replaceAll(old, "[address]"));
            s.conversationId = crypto.randomUUID();
          }
          s.profile = updated;
          s.revision++;
          s.chatVersion = (s.chatVersion ?? 0) + 1;
        }
        if (path === "chat/clear") clearChat(s);
        if (path === "profile" || path === "chat/clear") return snapshot(s);
        return execute(s, path, body);
      });
    if (path === "profile" || path === "chat/clear")
      return Response.json({ ...result, email: await readEmail(token) });
    return Response.json(result);
  } catch (e) {
    const message = (e as Error).message;
    return Response.json(
      {
        error:
          /^[A-Z_]+$/.test(message) || message.startsWith("Empty your")
            ? message
            : "Check your details or try a different email.",
      },
      { status: message === "UNAUTHORIZED" ? 401 : message === "GROUP_CLOSED" ? 410 :
          message === "JOIN_REQUIRED" ? 403 :
          ["PORTION_CHANGED","CART_CHANGED","TURN_IN_PROGRESS","TURN_CONFLICT","NAME_TAKEN","GROUP_FULL"].includes(message) ? 409 : 400 },
    );
  }
}
