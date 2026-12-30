"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Users, Minus, Plus, Search, ShoppingBag, Clock3 } from "lucide-react";
import type { GroupView } from "../../lib/group";
import { DishMeta, DishPrice, DishFooter, DishThumb } from "../dish-card";
import { BrandLogo } from "../brand-logo";
import "./group.css";

const messages: Record<string, string> = {
  GROUP_FULL: "This group is full. Ask your host for help.",
  NAME_TAKEN: "That name is taken. Try adding your last initial.",
  UNKNOWN_ALLERGEN:
    "We can only check peanut, tree nut, dairy, egg, shellfish, gluten and soy. Ask the restaurant about other allergies.",
  TURN_IN_PROGRESS: "The host is updating the order. Try again in a moment.",
  BUDGET_EXCEEDED: "That would go over the host’s cart limit.",
  ETA_EXCEEDED: "That dish would take longer than the host’s delivery limit.",
  PORTION_CHANGED:
    "Your portions changed in another tab. Check the updated quantities.",
  DISH_UNAVAILABLE: "That dish is no longer available for this group.",
  QUANTITY_LIMIT: "This dish has reached its quantity limit.",
};
type Participant = NonNullable<GroupView["participant"]>;
type Dish = Participant["dishes"][number];

export default function GroupOrder() {
  const [view, setView] = useState<GroupView | null>(null);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
  const [offline, setOffline] = useState(false);
  const invite = useRef("");
  const generation = useRef(0);
  const writing = useRef(false);
  const lastStamp = useRef<string | undefined>(undefined);
  const participant = view?.participant;

  async function request(action: string, body: Record<string, unknown> = {}) {
    if (writing.current) return;
    const version = ++generation.current;
    if (action !== "view") {
      writing.current = true;
      setBusy(String(body.dish_id ?? action));
      setError("");
    }
    try {
      const res = await fetch("/api/group/" + action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          invite: invite.current,
          stamp: action === "view" ? lastStamp.current : undefined,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json();
      if (version !== generation.current) return;
      if (res.status === 410 || (res.ok && !data)) {
        setView(null);
        setClosed(true);
        return;
      }
      if (!res.ok) {
        if (res.status === 403 || data.error === "PORTION_CHANGED") {
          writing.current = false;
          setBusy("");
          lastStamp.current = undefined;
          void request("view");
        }
        setError(messages[data.error] ?? "Check your details and try again.");
        return;
      }
      if (!data.unchanged) {
        lastStamp.current = data.participant?.stamp;
        setView(data);
      }
      setOffline(false);
    } catch {
      if (version === generation.current) setOffline(true);
    } finally {
      if (action !== "view" && version === generation.current) {
        writing.current = false;
        setBusy("");
      }
    }
  }
  useEffect(() => {
    function load() {
      generation.current++;
      writing.current = false;
      setBusy("");
      setOffline(false);
      invite.current = location.hash.slice(1);
      lastStamp.current = undefined;
      setView(null);
      setError("");
      setMine(false);
      setQuery("");
      const valid = /^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(invite.current);
      setClosed(!valid);
      if (valid) void request("view");
    }
    load();
    window.addEventListener("hashchange", load);
    return () => {
      generation.current++;
      window.removeEventListener("hashchange", load);
    };
  }, []);
  useEffect(() => {
    if (!participant) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!document.hidden) await request("view");
      if (!stopped) timer = setTimeout(poll, 5000);
    }
    timer = setTimeout(poll, 5000);
    const refresh = () => {
      if (!document.hidden) void request("view");
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [!!participant]);

  function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    void request("join", {
      name: data.get("name"),
      diet: data.get("diet"),
      allergens: String(data.get("allergens") || "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    });
  }
  function edit(dish: Dish, delta: number) {
    void request("edit", {
      dish_id: dish.id,
      quantity: dish.quantity + delta,
      version: participant?.version,
    });
  }
  const dishes = participant?.dishes.filter(
    (d) =>
      (!mine || d.quantity > 0) &&
      d.name.toLowerCase().includes(query.toLowerCase().trim()),
  );
  const count = participant?.dishes.reduce((n, d) => n + d.quantity, 0) ?? 0;

  return (
    <div className="guest-order">
      <header>
        <strong className="brand">
          <BrandLogo size={32} />
          <b className="brand-wordmark">
            Twiggy <span className="brand-sub">Genie</span>
          </b>
        </strong>
        <div className="grow" />
        <div className="guest-tag">
          <Users size={16} />
          Group order
        </div>
      </header>
      <div className={participant ? "guest-menu" : "guest-join"}>
        {closed ? (
          <>
            <h1>This invite has ended</h1>
            <p>
              The link may have expired or the host stopped sharing. Ask your
              host for an active link.
            </p>
            <a href="/">Open Twiggy</a>
          </>
        ) : !view && !offline ? (
          <p role="status">Opening your invitation…</p>
        ) : (
          view && (
            <>
              <small className="guest-meta">
                <Clock3 size={15} />
                {view.city} · Open until{" "}
                {new Date(view.expires).toLocaleTimeString([], {
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </small>
              <h1>{view.restaurant}</h1>
              {!participant ? (
                <form onSubmit={join}>
                  <p>
                    Choose your dishes. The host will review the group’s cart
                    and place the order.
                  </p>
                  <label>
                    Your name
                    <input
                      required
                      name="name"
                      maxLength={32}
                      autoComplete="given-name"
                      placeholder="Shown to the host"
                    />
                  </label>
                  <label>
                    Diet
                    <select name="diet" defaultValue="veg">
                      <option value="veg">Vegetarian</option>
                      <option value="nonveg">Non-veg · includes veg and egg</option>
                      <option value="jain">Jain vegetarian</option>
                      <option value="eggetarian">Eggetarian · veg and egg</option>
                    </select>
                  </label>
                  <label>
                    Allergens <span>· optional</span>
                    <input
                      name="allergens"
                      maxLength={180}
                      placeholder="e.g. dairy, peanuts"
                    />
                  </label>
                  <small>
                    We filter your choices using your restrictions and the
                    host’s. We can’t verify kitchen cross-contact.
                  </small>
                  <button className="primary" disabled={!!busy || offline}>
                    {busy ? "Joining…" : "Join group order"}
                  </button>
                </form>
              ) : (
                <>
                  <div className="guest-totals" aria-live="polite">
                    <div>
                      <small>
                        {participant.name} · {count}{" "}
                        {count === 1 ? "item" : "items"}
                      </small>
                      <b>₹{participant.subtotal}</b>
                    </div>
                    <div>
                      <small>Group · {participant.count} people</small>
                      <b>₹{participant.total}</b>
                    </div>
                  </div>
                  <div className="guest-tools">
                    <label>
                      <Search size={18} />
                      <input
                        aria-label="Search menu"
                        type="search"
                        placeholder="Search this menu"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    <button
                      aria-pressed={mine}
                      onClick={() => {
                        setMine(!mine);
                        setQuery("");
                      }}
                    >
                      <ShoppingBag />
                      {mine ? "Full menu" : "My items"}
                    </button>
                  </div>
                  <small>
                    Changes go straight to the host’s cart. Only the host can
                    check out.
                  </small>
                </>
              )}
            </>
          )
        )}
        {(error || offline) && (
          <div className="guest-error" role="alert">
            {offline
              ? "Couldn’t sync your items. Refresh before making another change."
              : error}
            {offline && (
              <button onClick={() => request("view")}>Retry sync</button>
            )}
          </div>
        )}
        {participant && dishes && (
          <>
            {dishes.length === 0 && (
              <p>
                {mine && !count
                  ? "You haven’t added any dishes yet."
                  : query
                    ? "No matching dishes."
                    : "No dishes match the group’s restrictions."}
              </p>
            )}
            {dishes.map((d) => {
              const hasFooter = !!d.allergens?.length || !!d.jain_friendly;
              const body = (
                <>
                  <div className="grow">
                    <b className="dish-title">{d.name}</b>
                    <DishMeta
                      veg_type={d.veg_type}
                      spice_level={d.spice_level}
                      restaurant={d.restaurant}
                      restaurant_rating={d.restaurant_rating}
                      cuisine={d.cuisine}
                      eta={d.eta}
                    />
                    {!d.available && (
                      <small>Cart or quantity limit reached</small>
                    )}
                  </div>
                  <DishPrice
                    price={d.price}
                    rating={d.rating}
                    action={
                      <div className="guest-counter" aria-busy={busy === d.id}>
                        {d.quantity > 0 && (
                          <>
                            <button
                              className="icon dish-add-btn"
                              aria-label={"Remove one " + d.name}
                              disabled={!!busy || offline}
                              onClick={() => edit(d, -1)}
                            >
                              <Minus />
                            </button>
                            <b>{d.quantity}</b>
                          </>
                        )}
                        <button
                          className="icon dish-add-btn"
                          aria-label={
                            "Add " + d.name + ", ₹" + d.price + ", " + d.eta + " min"
                          }
                          disabled={!!busy || offline || !d.available}
                          onClick={() => edit(d, 1)}
                        >
                          <Plus />
                        </button>
                      </div>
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
            })}
          </>
        )}
      </div>
    </div>
  );
}
