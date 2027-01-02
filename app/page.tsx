"use client";
import { Fragment, useState, useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createCartQueue, needsRefresh, type Edit, type Notice } from "./cart";
import type { Suggestions } from "../lib/store";
import { pageSize, scopeCards } from "../lib/results";
import {
  ArrowUp,
  Trash2,
  ShoppingBag,
  SlidersHorizontal,
  Plus,
  Minus,
  Clock3,
  X,
  UserRound,
  ChevronDown,
} from "lucide-react";
import { BrandLogo } from "./brand-logo";
import { activityStep, type ActivityStep } from "./activity";
import { TaskChecklist } from "./task-checklist";
import type { TaskRow } from "../lib/tasks";
import { GroupControls } from "./group-controls";
import { VoiceComposer } from "./voice-composer";
import type { Voice } from "../lib/voice";
import { DishMeta, DishPrice, DishFooter, DishThumb } from "./dish-card";
import type { HostGroup } from "../lib/group";
async function api(path: string, body: any = {}) {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
const MIN_CART_WIDTH = 340;
function SearchableMenu({choices,cards}:{choices:Suggestions["choices"];cards:React.ReactNode[]}) {
  const [query,setQuery] = useState("");
  const matches = cards.filter((_,i)=>choices[i].name.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="chat-menu">
    <input type="search" aria-label="Search this menu" placeholder="Search this menu" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="menu-results">{matches.length ? matches : <small role="status">No matching dishes.</small>}</div>
  </div>;
}
function getMaxCartWidth() {
  return Math.max(
    MIN_CART_WIDTH,
    Math.min(Math.floor(window.innerWidth * 0.65), window.innerWidth - 360),
  );
}
export default function Page() {
  const [cartWidth, setCartWidth] = useState(MIN_CART_WIDTH);
  const [maxCartWidth, setMaxCartWidth] = useState(MIN_CART_WIDTH);
  useEffect(() => {
    const syncBounds = () => {
      const limit = getMaxCartWidth();
      setMaxCartWidth(limit);
      setCartWidth((w) => Math.max(MIN_CART_WIDTH, Math.min(limit, w)));
    };
    syncBounds();
    window.addEventListener("resize", syncBounds);
    return () => window.removeEventListener("resize", syncBounds);
  }, []);
  function startCartResize(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = cartWidth;
    const limit = getMaxCartWidth();
    document.body.classList.add("resizing");
    const onMove = (ev: PointerEvent) => {
      const next = Math.round(startWidth + (startX - ev.clientX));
      setCartWidth(Math.max(MIN_CART_WIDTH, Math.min(limit, next)));
    };
    const stop = () => {
      document.body.classList.remove("resizing");
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      handle.removeEventListener("lostpointercapture", stop);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
    handle.addEventListener("lostpointercapture", stop);
  }
  const [state, set] = useState<any>();
  const [input, type] = useState("");
  const [panel, show] = useState("");
  const [pending, setPending] = useState("");
  const [trace, log] = useState<ActivityStep[]>([]);
  const [liveTasks, setLiveTasks] = useState<TaskRow[]>([]);
  const tasks: TaskRow[] = pending ? liveTasks : state?.tasks ?? [];
  const [clearing, setClearing] = useState(false);
  const waiting = pending || state?.waiting;
  const [retry, setRetry] = useState<{ message: string; id: string; voice?: Voice } | null>(
    null,
  );
  const [error, warn] = useState("");
  const [draft, stream] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const latestResults = useRef<HTMLDivElement>(null);
  const stateRef = useRef<any>(null);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);
  const blocked = !state || !!waiting || clearing || acting || syncFailed;
  const requestVersion = useRef(0);
  const deferredNotice = useRef<Notice | null>(null);
  const applyState = (next: any) => {
    if (stateRef.current && next.lastClearVersion > stateRef.current.lastClearVersion) {
      deferredNotice.current = null;
      type("");
      log([]);
      setLiveTasks([]);
      stream("");
      setRetry(null);
      warn("");
    }
    requestVersion.current++;
    stateRef.current = next;
    set(next);
  };
  async function refresh() {
    const version = ++requestVersion.current;
    let next;
    try {
      next = await api("state");
    } catch (error) {
      if (version !== requestVersion.current) return;
      throw error;
    }
    const current = stateRef.current;
    if (version !== requestVersion.current || cartQueue.busy) return;
    if (current && (next.cart.revision < current.cart.revision ||
      next.chatVersion < current.chatVersion)) return;
    applyState(next);
    deferredNotice.current = null;
    setSyncFailed(false);
  }
  function sync() {
    refresh().catch(() => {
      setSyncFailed(true);
      warn("Could not sync your cart. Please retry.");
    });
  }
  const [cartQueue] = useState(() => createCartQueue(
    api,
    (cart, busy) => {
      setSaving(busy);
      applyState({ ...stateRef.current, preview: false, cart,
        group: !busy && !cart.items.length ? null : stateRef.current.group });
    },
    (error) => {
      const notice = deferredNotice.current;
      deferredNotice.current = null;
      if (error) {
        const messages: Record<string,string> = {
          BUDGET_EXCEEDED: "That change would exceed your price limit.",
          ETA_EXCEEDED: "That dish would exceed your cart’s delivery time limit.",
          DIFFERENT_RESTAURANT: "Choose dishes from one restaurant per order.",
          GROUP_PORTION: "Stop sharing before removing a friend’s portion.",
          CART_CHANGED: "Your cart changed elsewhere. Check the updated quantities.",
        };
        warn(messages[error.message] ?? error.message.replaceAll("_", " "));
        setSyncFailed(true);
        sync();
      } else if (notice && needsRefresh(stateRef.current, notice)) {
        sync();
      }
    },
  ));
  function editCart(edit: Edit) {
    if (blocked) return;
    warn("");
    const current = stateRef.current;
    cartQueue.enqueue(current.cart, edit, current.profile.budget);
  }
  async function manageGroup(action: "start" | "close") {
    if (blocked || cartQueue.busy) return null;
    setActing(true);
    try {
      const result = await api("group/" + action, {
        expected_revision: stateRef.current.cart.revision,
      });
      await refresh();
      return result.invite;
    } catch (e) {
      sync();
      throw e;
    } finally {
      setActing(false);
    }
  }
  async function clearConversation() {
    if (
      blocked ||
      cartQueue.busy ||
      !window.confirm(
        "Erase all chats and Genie’s conversation memory? Your profile, cart and actual orders will stay. Active deliveries will remain in the cart panel.",
      )
    )
      return;
    setClearing(true);
    try {
      applyState(await api("chat/clear"));
    } catch {
      warn("Could not clear the chat. Please try again.");
    } finally {
      setClearing(false);
    }
  }
  useEffect(() => {
    refresh().catch(() => show("welcome"));
  }, []);
  useEffect(() => {
    if (!state) return;
    const events = new EventSource("/api/events");
    events.onmessage = (event) => {
      const notice: Notice = JSON.parse(event.data);
      if (cartQueue.busy) {
        deferredNotice.current = notice;
      } else if (needsRefresh(stateRef.current, notice)) {
        deferredNotice.current = notice;
        sync();
      }
    };
    return () => events.close();
  }, [!!state]);
  useEffect(() => {
    const scroller = articleRef.current;
    if (!scroller) return;
    if (!waiting && latestResults.current) {
      const top =
        latestResults.current.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop -
        16;
      scroller.scrollTo({ top: Math.max(0, top), behavior: "auto" });
    } else if (waiting || state?.history.length) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [waiting, state?.history.length, tasks.length]);
  const p = state?.profile;
  const latestPicks = state?.suggestions?.findLastIndex(Boolean);
  const cart = state?.cart;
  const group: HostGroup | null = state?.group ?? null;
  const tracked = state?.orders[0];
  const showTracking = !!state?.history.length && tracked?.inChat && tracked.status !== "CANCELLED";
  async function act(path: string, data: any = {}) {
    if (acting || cartQueue.busy || clearing || waiting) return;
    setActing(true);
    warn("");
    try {
      const result = await api(path, data);
      if (path === "logout") {
        location.reload();
        return;
      }
      if (path === "profile") {
        applyState(result);
        log([]);
        setRetry(null);
      } else if (path === "cancel_order") {
        const current = stateRef.current;
        applyState({
          ...current,
          orders: current.orders.map((order: any) =>
            order.order_id === result.order_id ? { ...order, ...result } : order,
          ),
        });
      } else {
        await refresh();
      }
      show("");
    } catch (e) {
      warn((e as Error).message.replaceAll("_", " "));
      if (path === "cancel_order") sync();
    } finally {
      setActing(false);
    }
  }
  async function send(message: string, id: string = crypto.randomUUID(), keepDraft = false, voice?: Voice) {
    if (!message.trim() || blocked || cartQueue.busy) return;
    warn("");
    if (!keepDraft) type("");
    setPending(message);
    setRetry(null);
    log([]);
    setLiveTasks([]);
    stream("");
    show("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message, turn_id: id, voice,
          expected_revision: stateRef.current.cart.revision,
          expected_chat_version: stateRef.current.chatVersion,
        }),
      });
      if (!res.ok) {
        if ((await res.json()).error === "CART_CHANGED") {
          warn("Your cart or conversation changed. Review the current cart before continuing.");
          sync();
          return;
        }
        throw Error("Please try again.");
      }
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "",
        reply = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const data = JSON.parse(line);
          if (data.tasks) setLiveTasks(data.tasks);
          const step = activityStep(data);
          if (step) log((t) => [...t, step]);
          if (data.retryable) setRetry({ message, id, voice });
          if (data.text) {
            reply += data.text;
            stream(reply);
          }
        }
      }
      const next = await api("state");
      if (next.chatVersion >= stateRef.current.chatVersion &&
          next.cart.revision >= stateRef.current.cart.revision) applyState(next);
      if (next.history.at(-1) !== reply) warn(reply);
    } catch (e) {
      setRetry({ message, id, voice });
      warn((e as Error).message);
    } finally {
      setPending("");
      stream("");
    }
  }
  return (
    <>
      <header>
        <strong className="brand">
          <BrandLogo />
          <b className="brand-wordmark">
            Twiggy <span className="brand-sub">Genie</span>
          </b>
        </strong>
        <div className="grow" />
        <div className="header-actions">
          <button className="mobile" onClick={() => show("cart")}>
            <ShoppingBag />
            {cart?.items.length}
          </button>
          {(!!state?.history.length || retry || state?.interrupted || error) && (
            <button
              className="icon clear-chat"
              title="Clear chat"
              aria-label="Clear chat"
              disabled={blocked || saving}
              onClick={clearConversation}
            >
              <Trash2 />
            </button>
          )}
          <button
            className="icon"
            title="Preferences"
            aria-label="Preferences"
            onClick={() => show("profile")}
          >
            <SlidersHorizontal />
          </button>
          <button
            className="icon"
            title="Account"
            aria-label="Account"
            onClick={() => show("account")}
          >
            <UserRound />
          </button>
        </div>
      </header>
      <main style={{ "--cart-width": cartWidth + "px" } as CSSProperties}>
        <section>
          <article ref={articleRef} aria-busy={!state || undefined}>
            {!state ? (
              <div className="skel-chat" role="status" aria-label="Loading">
                <div className="skel skel-bubble" />
                <div className="skel skel-line" />
                <div className="skel skel-card" />
                <div className="skel skel-card" />
              </div>
            ) : (() => {
              const showTrace =
                !!trace.length &&
                (!!waiting || !!state?.history.length || !!error);
              const statusBoxes =
                tasks.length > 0 || showTrace ? (
                  <div className="status-boxes">
                    <TaskChecklist tasks={tasks} />
                    {showTrace && (
                      <details className="trace">
                        <summary>
                          Activity ·{" "}
                          {waiting && !draft
                            ? trace.at(-1)?.label
                            : `${trace.length} ${trace.length === 1 ? "step" : "steps"}`}
                        </summary>
                        <ol>
                          {trace.map((item, idx) => (
                            <li key={idx}>
                              {item.label}{" "}
                              {item.tool && <code>MCP · {item.tool}</code>}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                  </div>
                ) : null;
              const attachAfterHistory =
                !waiting &&
                (!state?.history.length || state.history.length % 2 === 1);
              return (
                <>
                  {!state?.history.length && !waiting && !state?.interrupted ? (
                    <div className="intro">
                      <h1>What are you craving?</h1>
                      <p>
                        Meet Genie, your personal AI food ordering assistant,
                        <br />
                        with voice chat powered by TinyASR.
                      </p>
                      <div className="intro-prompts">
                        <div className="intro-label">Try asking</div>
                        <div className="prompt-grid">
                          <button
                            className="prompt-card"
                            disabled={blocked || saving}
                            onClick={() =>
                              send(
                                "Is there anything veg under ₹500 with rating 4+?",
                              )
                            }
                          >
                            <span className="prompt-copy">
                              <span className="prompt-text">
                                Is there anything veg under ₹500 with rating 4+?
                              </span>
                              <span className="prompt-hint">
                                Diet, budget &amp; rating
                              </span>
                            </span>
                          </button>
                          <button
                            className="prompt-card"
                            disabled={blocked || saving}
                            onClick={() =>
                              send(
                                "Something spicy under ₹300 arriving in 30 minutes",
                              )
                            }
                          >
                            <span className="prompt-copy">
                              <span className="prompt-text">
                                Something spicy under ₹300 arriving in 30 mins
                              </span>
                              <span className="prompt-hint">
                                Spice, price &amp; delivery
                              </span>
                            </span>
                          </button>
                          <button
                            className="prompt-card"
                            disabled={blocked || saving}
                            onClick={() =>
                              send(
                                "Top-rated dinner without dairy or peanuts",
                              )
                            }
                          >
                            <span className="prompt-copy">
                              <span className="prompt-text">
                                Top-rated dinner without dairy or peanuts
                              </span>
                              <span className="prompt-hint">
                                Rating &amp; allergen filter
                              </span>
                            </span>
                          </button>
                          <button
                            className="prompt-card"
                            disabled={blocked || saving}
                            onClick={() =>
                              send(
                                "Quick meal under 25 mins, sorted by lowest price",
                              )
                            }
                          >
                            <span className="prompt-copy">
                              <span className="prompt-text">
                                Quick meal under 25 mins, lowest price first
                              </span>
                              <span className="prompt-hint">
                                Fastest &amp; cheapest
                              </span>
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {state?.history.map((m: string, i: number) => {
                    const active = cart.items[0];
                    const suggestion: Suggestions | null = scopeCards(
                      i % 2 ? state.suggestions?.[(i - 1) / 2] : null, active?.restaurant_id);
                    const legacyPicks =
                      i % 2 === 1 &&
                      !suggestion &&
                      /^Here are (my picks|non-veg options) in /.test(m);
                    const search = suggestion?.search;
                    const remaining = search?.next_offset != null ? search.total_matches-search.next_offset : 0;
                    const remainingBudget = cart.limits?.max_total == null ? Infinity : cart.limits.max_total - cart.total;
                    const isLatestReply =
                      !waiting && i === state.history.length - 1 && i % 2 === 1;
                    const cards = suggestion?.choices.map((d) => {
                      const reason = d.price > remainingBudget
                          ? "Over cart limit"
                          : d.eta > (cart.limits?.max_eta ?? Infinity)
                            ? "Over delivery time limit" : "";
                      const hasFooter = !!d.allergens?.length || !!d.jain_friendly;
                      const body = (
                        <>
                          <div className="grow">
                            <b className="dish-title">{d.name}</b>
                            <DishMeta
                              veg_type={d.veg_type}
                              spice_level={d.spice_level}
                              restaurant={suggestion.menu ? d.restaurant : <button type="button" className="menu-link"
                                disabled={blocked || saving} aria-label={"View menu for " + d.restaurant}
                                onClick={()=>send("Show menu for " + d.restaurant,undefined,true)}>{d.restaurant}</button>}
                              restaurant_rating={d.restaurant_rating}
                              cuisine={d.cuisine}
                              eta={d.eta}
                            />
                            {reason && <small>{reason}</small>}
                          </div>
                          <DishPrice
                            price={d.price}
                            rating={d.rating}
                            action={
                              <button
                                className="icon dish-add-btn"
                                aria-label={"Add " + d.name + ", ₹" + d.price + ", " + d.eta + " min"}
                                disabled={blocked || !!reason}
                                onClick={() => editCart({kind:"add",dish:d,constraints:suggestion.constraints})}
                              >
                                <Plus />
                              </button>
                            }
                          />
                          <DishThumb />
                        </>
                      );
                      return hasFooter ? (
                        <div className="dish-card dish-card-footered" key={d.id}>
                          <div className="dish-card-body">{body}</div>
                          <DishFooter allergens={d.allergens} jain_friendly={d.jain_friendly} />
                        </div>
                      ) : (
                        <div className="dish-card" key={d.id}>{body}</div>
                      );
                    });
                    const text = i % 2 ? m : m.slice(6);
                    const voiceMatch =
                      !(i % 2) &&
                      text.match(/^(Voice · \d+s)(?: · ([\s\S]+))?$/);
                    const replyEl = (
                      <div
                        className={i % 2 ? "reply" : "bubble"}
                        ref={!isLatestReply && suggestion && i===state.history.length-1 ? latestResults : null}
                      >
                        {suggestion?.numbers && search
                          ? (cards?.length ? "Matches at " + active.restaurant + "." : "No dishes from " + active.restaurant + " on this page.")
                          : voiceMatch
                            ? <><b>{voiceMatch[1]}</b>{voiceMatch[2] && <><br />{voiceMatch[2]}</>}</>
                            : text}
                      </div>
                    );
                    return (
                      <Fragment key={i}>
                        {isLatestReply ? (
                          <div
                            className="response-head"
                            ref={suggestion ? latestResults : null}
                          >
                            {statusBoxes}
                            {replyEl}
                          </div>
                        ) : (
                          replyEl
                        )}
                        {legacyPicks && (
                          <button
                            disabled={blocked || saving}
                            onClick={() => send(state.history[i - 1].slice(6))}
                          >
                            Search again
                          </button>
                        )}
                        {suggestion && cards?.length && (suggestion.menu || (!search && cards.length>pageSize))
                          ? <SearchableMenu key={i+"-"+cards[0]?.key} choices={suggestion.choices} cards={cards}/> : cards}
                        {remaining>0 && latestPicks===(i-1)/2 && (
                          <button className="more-dishes" disabled={blocked || saving}
                            onClick={()=>send("Show more",undefined,true)}>
                            {active && search?.filters.restaurant_id!==active.restaurant_id
                              ? "Show matches at " + active.restaurant
                              : <>Show more <span>· {remaining} {remaining===1?"dish":"dishes"} left</span></>}<ChevronDown/>
                          </button>
                        )}
                      </Fragment>
                    );
                  })}
                  {waiting && (
                    <>
                      <div className="bubble">{waiting}</div>
                      {statusBoxes}
                      <div className="reply">
                        {draft || (
                          <div
                            className="typing"
                            role="status"
                            aria-label="Genie is responding"
                          >
                            <i />
                            <i />
                            <i />
                          </div>
                        )}
                      </div>
                    </>
                  )}
                  {attachAfterHistory && statusBoxes}
                </>
              );
            })()}
            {state?.preview && !blocked && !saving && (
              <div className="chips">
                <button className="primary" onClick={() => send("Yes")}>
                  Yes, confirm ₹{cart.total}
                </button>
                <button onClick={() => send("No")}>Pause</button>
              </div>
            )}
            {state?.pendingLimit && !state?.preview && !blocked && !saving && (
              <div className="chips">
                <button className="primary" onClick={() => send("Add anyway")}>
                  Add anyway · ₹{state.pendingLimit.total}
                </button>
                <button onClick={() => send("Keep limit")}>Keep limit</button>
              </div>
            )}
            {showTracking && (
              <div className="tracking" role="status">
                <Clock3 />
                <div>
                  <b>
                    {tracked.status.replaceAll("_", " ").toLowerCase()}
                  </b>
                  <small>
                    {tracked.items[0].name} · ₹{tracked.total}
                  </small>
                </div>
              </div>
            )}
            <div ref={end} />
          </article>
          {error && !panel && <p role="alert">{error}</p>}
          {syncFailed && !panel && <button onClick={sync}>Retry sync</button>}
          {!waiting && !retry && state?.interrupted && (
            <button
              onClick={() =>
                send(state.interrupted.message, state.interrupted.id, true, state.interrupted.voice)
              }
            >
              Resume interrupted message
            </button>
          )}
          {!waiting && retry && (
            <button onClick={() => send(retry.message, retry.id, true, retry.voice)}>
              Retry message
            </button>
          )}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <VoiceComposer
              revision={`${state?.chatVersion}-${cart?.revision}`}
              disabled={blocked || saving}
              names={[...(cart?.items ?? []), ...(state?.suggestions?.[latestPicks]?.choices ?? []).slice(0, 8)].map(d => d.name)}
              onSend={voice => send(`Voice · ${voice.durationSec}s`, undefined, true, voice)}
            >
              <input
                aria-label="Message Genie"
                placeholder="Ask Genie for food…"
                value={input}
                onChange={(e) => type(e.target.value)}
              />
              <button
                className="primary icon"
                disabled={blocked || saving || !input.trim()}
                aria-label="Send"
              >
                <ArrowUp />
              </button>
            </VoiceComposer>
          </form>
        </section>
        <div
          className="cart-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize cart panel"
          aria-valuemin={MIN_CART_WIDTH}
          aria-valuemax={maxCartWidth}
          aria-valuenow={cartWidth}
          tabIndex={0}
          onPointerDown={startCartResize}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft")
              setCartWidth((w) => Math.min(getMaxCartWidth(), w + 16));
            else if (e.key === "ArrowRight")
              setCartWidth((w) => Math.max(MIN_CART_WIDTH, w - 16));
          }}
        />
        <aside className={panel === "cart" ? "open" : ""} aria-label="Your cart">
          <div className="cart-title">
            <button className="mobile icon" onClick={() => show("")} aria-label="Close cart">
              <X />
            </button>
          </div>
          {panel==="cart" && error && <p role="alert">{error}</p>}
          {panel==="cart" && syncFailed && <button onClick={sync}>Retry sync</button>}
          {cart && <GroupControls group={group} cart={cart} disabled={blocked || saving} manage={manageGroup}/>}
          {!state ? (
            <div className="skel-cart" aria-hidden="true">
              <div className="skel skel-group" />
              <div className="skel skel-item" />
              <div className="skel skel-item" />
              <div className="skel skel-line wide" />
            </div>
          ) : !cart?.items.length ? (
            <div className="empty">
              <ShoppingBag size={30} />
              <p>Your cart is empty</p>
              <small>Added dishes will appear here.</small>
            </div>
          ) : (
            <>
              {(() => {
                const byId = new Map<string, any>(
                  cart.items.map((d: any) => [d.id, d]),
                );
                const myItems = cart.items
                  .map((d: any) => {
                    const shared = (group?.members ?? []).reduce(
                      (n, m) => n + (m.items[d.id] ?? 0),
                      0,
                    );
                    return { d, mine: d.quantity - shared };
                  })
                  .filter((entry: { mine: number }) => entry.mine > 0);
                const friendGroups = (group?.members ?? [])
                  .map((m) => ({
                    member: m,
                    items: Object.entries(m.items)
                      .filter(([id, qty]) => qty > 0 && byId.has(id))
                      .map(([id, qty]) => ({ d: byId.get(id)!, qty })),
                  }))
                  .filter((g) => g.items.length > 0);
                const duplicateName = (d: any, list: any[]) =>
                  list.some((other) => other.id !== d.id && other.name === d.name);
                return (
                  <>
                    {myItems.map(({ d, mine }: { d: any; mine: number }) => (
                      <div className="cart-item" key={d.id}>
                        <div className="cart-item-head">
                          <span className="cart-item-name">
                            {d.name}
                            {duplicateName(d, myItems.map((e: any) => e.d)) && (
                              <small>₹{d.price} each · {d.eta} min</small>
                            )}
                          </span>
                          <span className="cart-item-price">₹{d.price * mine}</span>
                        </div>
                        <div className="cart-item-controls">
                          <span className="cart-qty">x{mine}</span>
                          <button
                            className="icon"
                            aria-label={"Decrease quantity of " + d.name}
                            disabled={blocked}
                            onClick={() => editCart({kind:"quantity",id:d.id,delta:-1})}
                          >
                            <Minus />
                          </button>
                          <button
                            className="icon"
                            aria-label={"Increase quantity of " + d.name}
                            disabled={blocked || d.quantity >= 100}
                            onClick={() => editCart({kind:"quantity",id:d.id,delta:1})}
                          >
                            <Plus />
                          </button>
                        </div>
                      </div>
                    ))}
                    {friendGroups.map(({ member, items }, i) => (
                      <div
                        className="cart-item cart-item-group"
                        key={member.name + "-" + i}
                      >
                        <div className="cart-item-owner">{member.name}</div>
                        <div className="cart-item-body">
                          {items.map(({ d, qty }) => (
                            <div className="group-item-row" key={d.id}>
                              <div className="cart-item-head">
                                <span className="cart-item-name">
                                  {d.name}
                                  {duplicateName(d, items.map((e) => e.d)) && (
                                    <small>₹{d.price} each · {d.eta} min</small>
                                  )}
                                </span>
                                <span className="cart-item-price">₹{d.price * qty}</span>
                              </div>
                              <span className="cart-qty">x{qty}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </>
                );
              })()}
              <div className="cart-summary">
                <div className="cart-total-row">
                  <b className="grow">Total</b>₹{cart.total}
                </div>
                <dl className="cart-summary-meta">
                  <div>
                    <dt>Restaurant</dt>
                    <dd>{cart.items[0].restaurant}</dd>
                  </div>
                  <div>
                    <dt>Delivery address</dt>
                    <dd>{cart.address}</dd>
                  </div>
                  <div>
                    <dt>ETA</dt>
                    <dd>
                      {cart.eta} {cart.eta === 1 ? "min" : "mins"}
                    </dd>
                  </div>
                </dl>
              </div>
              <button
                className="primary wide"
                disabled={blocked || saving}
                onClick={() => send("Review order")}
              >
                {saving ? "Saving cart…" : "Review order"}
              </button>
            </>
          )}
          {state?.orders.filter((o: any) => o.status !== "CANCELLED").slice(0, 3).map((o: any) => (
            <div className="line" key={o.order_id}>
              <div className="grow">
                {o.status.replaceAll("_", " ")}
                <small>
                  {o.items[0].name} · ₹{o.total}
                </small>
              </div>
              {["PLACED", "ACCEPTED"].includes(o.status) && (
                <button
                  disabled={blocked || saving}
                  onClick={() => act("cancel_order", { order_id: o.order_id })}
                >
                  Cancel
                </button>
              )}
            </div>
          ))}
        </aside>
      </main>
      {panel && panel !== "cart" && (
        <div className="overlay">
          <form
            className={
              "modal" +
              (panel === "profile" || panel === "signup" || panel === "account"
                ? " modal-prefs"
                : "")
            }
            onSubmit={(e) => {
              e.preventDefault();
              if (panel === "account" || panel === "welcome") return;
              const data = Object.fromEntries(new FormData(e.currentTarget));
              act(panel, {
                ...data,
                budget: Number(data.budget) || 500,
                allergens: String(data.allergens || "")
                  .split(",")
                  .map((x) => x.trim())
                  .filter(Boolean),
              });
            }}
          >
            <strong>
              {panel === "welcome"
                ? "Welcome to Twiggy"
                : panel === "profile"
                  ? "Preferences"
                  : panel === "account"
                    ? "Account"
                    : panel === "signup"
                      ? "Create account"
                      : "Sign in"}
              <div className="grow" />
              {state && (
                <button className="icon" type="button" onClick={() => show("")} aria-label="Close">
                  <X />
                </button>
              )}
            </strong>
            {panel === "welcome" ? (
              <button
                className="primary"
                type="button"
                onClick={() => act("demo")}
              >
                Try Genie as a guest
              </button>
            ) : panel === "account" ? (
              <div className="pref-card" role="group" aria-labelledby="account-card-head">
                <div className="pref-card-head" id="account-card-head">
                  Signed in as
                </div>
                <div className="pref-card-body">
                  <div className="account-value">
                    {state?.email || "Guest account"}
                  </div>
                  {!state?.email && (
                    <small>Sign out to sign in or create an account.</small>
                  )}
                </div>
              </div>
            ) : (
              <>
                {panel !== "profile" && (
                  <>
                    <input
                      name="email"
                      type="email"
                      placeholder="Email"
                      required
                    />
                    <input
                      name="password"
                      type="password"
                      placeholder="Password · 8+ characters"
                      minLength={8}
                      required
                    />
                  </>
                )}
                {panel !== "login" && (
                  <>
                    <div className="pref-card" role="group" aria-labelledby="pref-diet-head">
                      <div className="pref-card-head" id="pref-diet-head">
                        Diet &amp; Delivery
                      </div>
                      <div className="pref-card-body">
                        <div className="pref-row">
                          <label htmlFor="pref-diet">Diet</label>
                          <select id="pref-diet" name="diet" defaultValue={p?.diet}>
                            <option value="veg">Veg</option>
                            <option value="nonveg">Non-veg · veg &amp; egg</option>
                            <option value="jain">Jain vegetarian</option>
                            <option value="eggetarian">Eggetarian · veg &amp; egg</option>
                          </select>
                        </div>
                        <div className="pref-row">
                          <label htmlFor="pref-allergens">Allergens</label>
                          <input
                            id="pref-allergens"
                            name="allergens"
                            placeholder="Comma separated"
                            defaultValue={p?.allergens.join(", ")}
                          />
                        </div>
                        <div className="pref-row">
                          <label htmlFor="pref-city">Location</label>
                          <select id="pref-city" name="city" defaultValue={p?.city}>
                            {[
                              "Bengaluru",
                              "Chennai",
                              "Mumbai",
                              "Pune",
                              "Delhi",
                              "Hyderabad",
                            ].map((x) => (
                              <option key={x}>{x}</option>
                            ))}
                          </select>
                        </div>
                        <div className="pref-row">
                          <label htmlFor="pref-address">Address</label>
                          <input
                            id="pref-address"
                            name="address"
                            placeholder="Delivery address"
                            defaultValue={p?.address}
                            required
                          />
                        </div>
                        <small>Diet and allergen restrictions always apply.</small>
                      </div>
                    </div>
                    <div className="pref-card">
                      <label htmlFor="pref-budget" className="pref-card-head">
                        Default budget in ₹
                      </label>
                      <div className="pref-card-body">
                        <input
                          id="pref-budget"
                          name="budget"
                          type="number"
                          min="1"
                          defaultValue={p?.budget || 500}
                        />
                        <small>We’ll ask you to confirm again before ordering above this amount.</small>
                      </div>
                    </div>
                  </>
                )}
                {panel === "profile" && state ? (
                  <>
                    {error && <small role="alert">{error}</small>}
                    <button disabled={acting || saving || !!waiting}>
                      Save
                    </button>
                  </>
                ) : (
                  <button className="primary" disabled={acting || saving || !!waiting}>
                    Continue
                  </button>
                )}
              </>
            )}
            {panel !== "profile" && (
              <>
                {error && <small role="alert">{error}</small>}
                {state ? (
                  <button type="button" onClick={() => act("logout")}>
                    Sign out
                  </button>
                ) : (
                  <div className="chips">
                    {panel !== "login" && (
                      <button type="button" onClick={() => show("login")}>
                        Sign in
                      </button>
                    )}
                    {panel !== "signup" && (
                      <button type="button" onClick={() => show("signup")}>
                        Create account
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
