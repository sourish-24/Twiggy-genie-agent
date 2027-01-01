import { transact, type Turn, type State, type Suggestions } from "./store";
import { execute } from "./commerce";
import { z } from "zod";
import { conversation, memoryJob, redact } from "./memory";
import { createHash } from "node:crypto";
import { ordersBeforeChat } from "./chat-orders";
import { scopeCards } from "./results";
import { hostGroup } from "./group";
import { parseVoice } from "./voice";

export function clearChat(s: State) {
  if (s.activeTurn && s.activeTurn.until > Date.now())
    throw Error("TURN_IN_PROGRESS");
  s.history = [];
  s.ordersAtClear = s.orders.length;
  if (!Object.keys(s.cart).length) delete s.limits;
  delete s.messageCount;
  delete s.memory;
  delete s.conversationId;
  delete s.suggestions;
  delete s.pendingChoice;
  delete s.pendingPlan;
  delete s.lastTasks;
  delete s.pendingRemoval;
  delete s.pendingQuantity;
  delete s.lastAddedId;
  delete s.pendingLimit;
  delete s.activeTurn;
  delete s.turns;
  delete s.preview;
  delete s.shownPreview;
  s.chatVersion = (s.chatVersion ?? 0) + 1;
  s.lastClearVersion = s.chatVersion;
}

export type ExpectedState = {
  voice?: unknown;
  expected_revision?: number;
  expected_chat_version?: number;
};

export async function beginTurn(
  token: string,
  message: string,
  requestId: string = crypto.randomUUID(),
  expected: ExpectedState = {},
) {
  const id = z.string().uuid().parse(requestId);
  const voice = parseVoice(expected.voice);
  const voiceDigest =
    voice && createHash("sha256").update(JSON.stringify(voice)).digest("hex");
  // The client-supplied display text must never authorize a voice action.
  if (voice) message = `Voice · ${voice.durationSec}s`;
  const lease = crypto.randomUUID();
  const turn = await transact(token, (s) => {
    s.ordersAtClear ??= ordersBeforeChat(s);
    s.turns ??= {};
    const prior = s.turns[id];
    if (
      prior &&
      (prior.message !== message || prior.voiceDigest !== voiceDigest)
    )
      throw Error("TURN_CONFLICT");
    if (prior?.answer) return prior;
    if (s.activeTurn && s.activeTurn.until > Date.now())
      throw Error("TURN_IN_PROGRESS");
    if (prior && s.activeTurn?.id !== id) throw Error("TURN_SUPERSEDED");
    // A different client can change the cart or rotate a second approval while
    // this tab still shows the original total.
    if (
      !prior &&
      ((expected.expected_revision !== undefined &&
        expected.expected_revision !== s.revision) ||
        (expected.expected_chat_version !== undefined &&
          expected.expected_chat_version !== (s.chatVersion ?? 0)))
    )
      throw Error("CART_CHANGED");
    s.activeTurn = { id, lease, until: Date.now() + 120000 };
    s.chatVersion = (s.chatVersion ?? 0) + 1;
    if (prior) return prior;
    // Superseded turns cannot be resumed. Only the digest is needed for replay.
    for (const old of Object.values(s.turns)) delete old.voice;
    const preview = s.preview?.id === s.shownPreview ? s.preview : undefined;
    delete s.shownPreview;
    for (const old of Object.keys(s.turns).slice(0, -9)) delete s.turns[old];
    const next: Turn = {
      message,
      voice,
      voiceDigest,
      steps: {},
      snapshot: {
        profile: s.profile,
        cart: execute(s, "view_cart", {}),
        pendingPlan: s.pendingPlan,
        pendingRemoval: s.pendingRemoval,
        pendingQuantity:
          s.pendingQuantity?.revision === s.revision
            ? s.pendingQuantity
            : undefined,
        shares: hostGroup(s)?.members,
        lastAddedId: s.lastAddedId,
        ...conversation(s, message),
        preview,
        order: s.orders.length > s.ordersAtClear ? s.orders[0] : undefined,
      },
    };
    next.snapshot.lastShown = scopeCards(
      next.snapshot.lastShown,
      next.snapshot.cart.items[0]?.restaurant_id,
    );
    s.turns[id] = next;
    return next;
  });
  let tasks = turn.tasks;
  function save<T>(fn: (state: State, current: Turn) => T) {
    return transact(token, (s) => {
      if (s.activeTurn?.lease !== lease) throw Error("TURN_SUPERSEDED");
      s.turns![id].tasks = tasks;
      return fn(s, s.turns![id]);
    });
  }
  async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
    if (Object.hasOwn(turn.steps, label)) return turn.steps[label] as T;
    const value = await run();
    await save((s, current) => {
      current.steps[label] = value;
      s.activeTurn!.until = Date.now() + 120000;
    });
    turn.steps[label] = value;
    return value;
  }
  return {
    id,
    ...turn,
    step,
    reportTasks(rows: State["lastTasks"]) {
      tasks = rows;
    },
    async finish(
      answer: string,
      shown?: string,
      suggestions?: Suggestions,
      pendingChoice?: State["pendingChoice"],
      pendingLimit?: State["pendingLimit"],
      pendingRemoval?: State["pendingRemoval"],
      pendingQuantity?: State["pendingQuantity"],
      pendingPlan?: State["pendingPlan"],
    ) {
      return save((s, current) => {
        if (shown && s.preview?.id !== shown) throw Error("CART_CHANGED");
        s.shownPreview = shown;
        s.pendingChoice = pendingChoice;
        s.pendingLimit = pendingLimit;
        s.pendingRemoval = pendingRemoval;
        s.pendingQuantity = pendingQuantity;
        s.pendingPlan = pendingPlan;
        s.lastTasks = tasks;
        const previous =
          s.suggestions ?? Array(s.history.length / 2).fill(null);
        s.conversationId ??= crypto.randomUUID();
        s.messageCount = (s.messageCount ?? s.history.length) + 2;
        // Retain unprocessed chunks across outages, even past the UI window.
        const keep = Math.max(
          40,
          s.messageCount - (s.memory?.throughIndex ?? 0),
        );
        s.suggestions = [...previous, suggestions ?? null].slice(-keep / 2);
        s.chatVersion = (s.chatVersion ?? 0) + 1;
        const rendered =
          current.voice &&
          (current.steps.plan as { spoken_request?: string } | undefined)
            ?.spoken_request;
        const label = rendered
          ? message + " · " + redact(rendered, s.profile.address)
          : message;
        s.history = [...s.history, "You · " + label, answer].slice(-keep);
        delete current.voice;
        current.answer = answer;
        delete current.snapshot.shares;
        current.steps = {};
        delete s.activeTurn;
        return memoryJob(s);
      });
    },
    async pause() {
      await save((s) => {
        s.activeTurn!.until = 0;
        s.chatVersion = (s.chatVersion ?? 0) + 1;
      });
    },
  };
}
