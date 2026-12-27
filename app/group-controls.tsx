"use client";
import { useEffect, useState } from "react";
import { Users, Copy, Share2, Check } from "lucide-react";
import type { HostGroup } from "../lib/group";
import type { Cart } from "./cart";

export function GroupControls({
  group,
  cart,
  disabled,
  manage,
}: {
  group: HostGroup | null;
  cart: Cart;
  disabled: boolean;
  manage: (action: "start" | "close") => Promise<string | null>;
}) {
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!group) {
      setLink("");
      setCopied(false);
    }
  }, [group?.id]);
  async function action(mode: "start" | "close" | "copy" | "share") {
    if (busy || disabled) return;
    if (
      mode === "close" &&
      !window.confirm(
        "Stop sharing this cart? Everyone’s dishes will stay, and only you can edit them.",
      )
    )
      return;
    setBusy(true);
    setCopied(false);
    setError("");
    try {
      if (mode === "close") {
        await manage("close");
        setLink("");
        return;
      }
      let url = link;
      if (!url) {
        const invite = await manage("start");
        if (!invite) return;
        url = location.origin + "/group#" + invite;
        setLink(url);
      }
      if (mode === "share")
        await navigator.share({ title: "Join my Twiggy order", url });
      if (mode === "copy") {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        } catch {
          setError("Select the link above to copy it manually.");
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        setError("Couldn’t update sharing. Check your cart and try again.");
    } finally {
      setBusy(false);
    }
  }
  if (!group)
    return (
      <div className="group-start">
        <button
          className="group-start-btn"
          disabled={disabled || busy || !cart.items.length}
          onClick={() => action("start")}
        >
          <Users />
          Start group order
        </button>
        <div className="group-card-body">
          <small>
            {cart.items.length
              ? "Invite friends to add dishes from " +
                cart.items[0].restaurant +
                ". You check out."
              : "Add a dish to invite friends to this restaurant."}
          </small>
          {error && <small role="alert">{error}</small>}
        </div>
      </div>
    );
  return (
    <div className="group-host">
      <div className="group-host-head">
        <strong>
          <Users />
          Group order{" "}
          <span className="group-count">{group.members.length + 1}</span>
        </strong>
        <small>
          {group.restaurant} · Open until{" "}
          {new Date(group.expires).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          })}
        </small>
      </div>
      <div className="group-card-body">
        <small>
          {group.members.length
            ? "Joined by " + group.members.map((m) => m.name).join(", ")
            : "Anyone with the link can add their own dishes. Only you can check out."}
        </small>
        {group.members.length > 0 && (
          <small>
            Cart changes reset approval. Stop sharing to lock in everyone’s
            dishes.
          </small>
        )}
        {link && (
          <input
            readOnly
            aria-label="Group invite link"
            value={link}
            onFocus={(e) => e.target.select()}
            onClick={(e) => e.currentTarget.select()}
          />
        )}
        <div className="group-actions">
          <button
            className="primary grow"
            onClick={() => action("copy")}
            disabled={disabled || busy}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : "Copy link"}
          </button>
          {link && typeof navigator.share === "function" && (
            <button
              className="icon"
              aria-label="Share link"
              disabled={disabled || busy}
              onClick={() => action("share")}
            >
              <Share2 />
            </button>
          )}
          <button disabled={disabled || busy} onClick={() => action("close")}>
            Stop sharing
          </button>
        </div>
        {error && <small role="alert">{error}</small>}
      </div>
    </div>
  );
}
