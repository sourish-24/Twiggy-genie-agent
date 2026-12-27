import type { State, Turn } from "./store";

type Line = {
  id: string;
  name: string;
  price: number;
  quantity: number;
  spice_level: number;
};
type Portion = Line & { mine: number };
type Resolution =
  | { dish: Portion; removed: number }
  | { question: string; pending?: State["pendingRemoval"] }
  | undefined;

const noMatch =
  "I couldn’t match that to your cart. Which dish and unit price should I remove?";
const protectedShare = "Stop sharing first to remove a friend’s portion.";
const wordCounts: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const countPattern =
  /^(all(?: of)?|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+(?:of\s+)?/;
const commandPattern =
  /^(?:(?:can|could|would) you )?(?:please )?(?:remove|delete|take out|drop)\s+(.+)$/;
const allergen =
  /^(?:the )?(peanuts?|tree nuts?|dairy|milk|gluten|eggs?|soy|soya|shellfish|prawns?|shrimp)(?:$| (?:and|from|then)\b)/;

function parseCount(raw: string): number | "all" | undefined {
  if (/^all(?:\s+of)?$/.test(raw)) return "all";
  return wordCounts[raw] ?? (/^\d+$/.test(raw) ? Number(raw) : undefined);
}

function finishMatch(
  dish: Portion,
  count: number | "all" | undefined,
  revision: number,
): Resolution {
  if (count === "all") return { dish, removed: dish.mine };
  if (typeof count === "number") {
    if (count < 1 || count > dish.mine)
      return {
        question: `You only have ${dish.mine} × ${dish.name} in your cart. How many should I remove?`,
        pending: { revision, ids: [dish.id], step: "quantity" },
      };
    return { dish, removed: count };
  }
  if (dish.mine === 1) return { dish, removed: 1 };
  return {
    question: `How many ${dish.name} should I remove? (you have ${dish.mine})`,
    pending: { revision, ids: [dish.id], step: "quantity" },
  };
}

export function removalRoute(text: string) {
  const clean = text
    .replace(/[.!?]+$/, "")
    .replace(/,? please$/, "")
    .trim();
  const command =
    clean.match(commandPattern)?.[1] ??
    clean.match(/^(.+?)\s+hata(?:o| do)$/)?.[1];
  const target = command
    ?.replace(/\s+from (?:my |the )?(?:cart|order|basket)\b/, "")
    .trim();
  const exclusion = target?.match(allergen)?.[1];
  const limit = !!target && /\b(?:limit|cap|budget)\b/.test(target);
  const mixed =
    !!target &&
    !exclusion &&
    !limit &&
    /\b(?:add|order|swap|replace|search|show|find)\b/.test(target);
  return { clean, target, exclusion, mixed, limit };
}

// The cart is aggregated by dish. Keep the real quantity for the MCP write,
// but use only host quantities when choosing and describing removal targets.
export async function resolveRemoval(
  text: string,
  snapshot: Turn["snapshot"],
  select: (context: string, ids: string[]) => Promise<string | null>,
): Promise<Resolution> {
  const { cart, shares = [], pendingRemoval: pending, lastAddedId } = snapshot;
  const { clean, target, mixed, limit, exclusion } = removalRoute(text);
  if (mixed || limit || exclusion) return;
  const qtyReply =
    pending?.step === "quantity"
      ? (target ?? clean).match(
          /^(?:just\s+)?(all(?: of them)?|everything|both|none|cancel|never mind|one|two|three|four|five|six|seven|eight|nine|ten|\d+)(?:\s+(?:of them|portions?|items?|plates?))?$/,
        )
      : null;
  const option = clean.match(/^(?:option\s*|#)(\d+)$/);
  const reply = clean.match(/^(?:the )?₹?\s*(\d+)(?: one| rupees)?$/);
  const answeringDish =
    pending && pending.step !== "quantity" && (option || reply);
  if (!target && !qtyReply && !answeringDish) return;
  if ((!target || qtyReply) && pending?.revision !== cart.revision)
    return { question: "Your cart changed. Which dish should I remove now?" };

  if (!cart.items.length) return { question: "Your cart is empty." };

  const portions: Portion[] = cart.items.map((dish: Line) => ({
    ...dish,
    mine:
      dish.quantity -
      shares.reduce((sum, m) => sum + (m.items[dish.id] ?? 0), 0),
  }));
  const mine = portions.filter((d) => d.mine > 0);
  if (qtyReply && pending?.step === "quantity") {
    const dish = mine.find((d) => d.id === pending.ids[0]);
    if (!dish) return { question: "That dish is no longer in your cart." };
    const raw = qtyReply[1];
    if (/^(?:none|cancel|never mind|0)$/.test(raw))
      return { question: `Okay, keeping ${dish.name} in your cart.` };
    const parsed = /^(?:all|everything)/.test(raw)
      ? dish.mine
      : raw === "both"
        ? dish.mine === 2
          ? 2
          : 0
        : (wordCounts[raw] ?? Number(raw));
    if (!parsed || parsed < 1 || parsed > dish.mine)
      return {
        question: `Please reply with a quantity from 1 to ${dish.mine}, or say all.`,
        pending,
      };
    return { dish, removed: parsed };
  }
  let matches = mine;
  let count: number | "all" | undefined = pending?.count;
  if (target) {
    const normalized = " " + target.replace(/’/g, "'") + " ";
    const named = shares.find((m) => {
      const name = m.name.toLowerCase().replace(/’/g, "'");
      return (
        normalized.includes(" " + name + "'s ") ||
        normalized.includes(" " + name + " ")
      );
    });
    if (named)
      return {
        question: named.name + "’s portions are protected. " + protectedShare,
      };
    if (/['’]s\b|\b(?:friend|guest|their|everyone|both our)\b/.test(target))
      return {
        question: shares.length
          ? protectedShare
          : "The cart isn’t split by person. Which dish and unit price should I remove?",
      };
    if (/\b(?:and|or|except|but|not|don't|instead)\b|[,;+]/.test(target))
      return { question: "Which single dish should I remove first?" };
    const leading = target.match(countPattern);
    count = leading ? parseCount(leading[1]) : undefined;
    const query = target.replace(countPattern, "").replace(/^(?:the |my )/, "");
    const prefix = query.match(/^(?:₹|rs\.?)\s*(\d+)\s+(.+)$/);
    const price =
      prefix ??
      query.match(
        /(?:^|\s)(?:(?:for|at|worth|priced at) )?(?:₹|rs\.?)?\s*(\d+)(?: rupees)?$/,
      );
    const name =
      prefix?.[2] ?? query.slice(0, price?.index ?? query.length).trim();
    if (!name && !price) return { question: "Which dish should I remove?" };
    const candidates = portions.filter(
      (d) => !price || d.price === Number(price[1]),
    );
    if (
      /^last (?:thing|item|dish)(?: i added)?$|^last added(?: item| dish)?$/.test(
        name,
      )
    ) {
      matches = candidates.filter((d) => d.mine > 0 && d.id === lastAddedId);
    } else {
      const exact = candidates.filter(
        (d) =>
          !name ||
          (" " + d.name.toLowerCase() + " ").includes(" " + name + " "),
      );
      matches = exact.filter((d) => d.mine > 0);
      if (exact.length && !matches.length) {
        const owners = shares
          .filter((m) => exact.some((d) => m.items[d.id]))
          .map((m) => m.name);
        return {
          question:
            owners.join(", ") +
            " added " +
            exact[0].name +
            ". " +
            protectedShare,
        };
      }
      if (!exact.length && !price && !/\d/.test(name) && mine.length) {
        // Only expose catalogue facts needed for a removal. Names of guests,
        // address, history, search results and provider state stay private.
        const items = (own: boolean) =>
          portions
            .map(({ id, name, price, spice_level, quantity, mine }) => ({
              id,
              name,
              price,
              spice_level,
              quantity: own ? mine : quantity - mine,
            }))
            .filter((d) => d.quantity > 0);
        const id = await select(
          JSON.stringify({
            message: text,
            my_items: items(true),
            friend_items: items(false),
            last_added_id: lastAddedId,
            pending_removal:
              pending?.revision === cart.revision ? pending : undefined,
          }),
          mine.map((d) => d.id),
        );
        matches = mine.filter((d) => d.id === id);
      }
    }
    if (!matches.length) return { question: noMatch };
  } else if (pending) {
    const eligible = mine.filter((d) => pending.ids.includes(d.id));
    matches = eligible.filter((d) =>
      option
        ? d.id === pending.ids[Number(option[1]) - 1]
        : d.price === Number(reply![1]),
    );
    if (!matches.length)
      return {
        question: "Please choose one of the listed prices or option numbers.",
        pending,
      };
  }
  if (matches.length === 1)
    return finishMatch(matches[0], count, cart.revision);
  const choices = matches.map(
    (d, i) =>
      "#" +
      (i + 1) +
      " " +
      d.name +
      " (₹" +
      d.price +
      " each, ×" +
      d.mine +
      ")",
  );
  return {
    question:
      "Which should I remove? " +
      choices.join(" · ") +
      ". Reply with the price or option number, like #1.",
    pending: {
      revision: cart.revision,
      ids: matches.map((d) => d.id),
      count,
      step: "dish",
    },
  };
}
