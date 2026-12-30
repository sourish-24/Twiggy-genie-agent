import type { State, Suggestions, Turn } from "./store";
import catalogue from "../twiggy_genie_v1/dishes.json";
import type { EditedCart } from "./sides";
import type { Checklist } from "./tasks";

type Dish = Suggestions["choices"][number];
type RequestItem = {
  query: string;
  quantity: number;
  dish_id?: string | null;
  unit_price?: number | null;
  candidates?: string[];
};
type Request = {
  items: RequestItem[];
  correction: boolean;
  selector?: boolean;
};
export type PendingLimit = {
  revision: number;
  tool: "set_cart_items" | "add_to_cart" | "update_cart_item";
  args: Record<string, unknown>;
  total: number;
  max_total: number;
  browseAfter?: string;
};
export type PendingChoice = {
  browseAfter?: string;
  ids: string[];
  revision: number;
  request: Request;
  position: number;
  limits: State["limits"];
  filters: Record<string, unknown>;
};
const base = (name: string) => name.toLowerCase().split(" (")[0];
const names = new Set(
  catalogue.flatMap((d) => [base(d.name), d.name.toLowerCase()]),
);
const counts: Record<string, number> = { one: 1, two: 2, three: 3, four: 4 };
const ordinals = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "eleventh",
  "twelfth",
];

// Only bypass interpretation for a complete, unambiguous command.
export function directRequest(
  text: string,
  cards: Dish[] = [],
  pending?: PendingChoice,
  offset = 0,
  numbers?: number[],
): Request | string | undefined {
  const clean = text
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, "");
  const command = clean.match(
    /^(?:please )?(add|order|get me|i said|i meant)\s+(.+)$/,
  );
  const correction = !!command?.[1].startsWith("i ");
  const body = (command?.[2] ?? clean).replace(
    / (?:to (?:my |the )?cart|please)$/,
    "",
  );
  const options = pending
    ? cards.filter((d) => pending.ids.includes(d.id))
    : cards;
  const pendingQty = pending?.request.items[pending.position]?.quantity ?? 1;
  if (pending && /^(?:option )?[1-8]$/.test(body)) {
    const option = options[Number(body.at(-1)) - 1];
    if (!option) return "Which listed option should I add?";
    return {
      correction,
      items: [{ dish_id: option.id, query: option.name, quantity: pendingQty }],
    };
  }
  const each = body.match(
    /^(?:(both|all)(?: of (?:these|those|them))?,?\s+)?(one|two|three|four|\d+) (?:of )?each$/,
  );
  if (each || /^(?:both|both of (?:these|them|those))$/.test(body)) {
    if (!options.length || (body.startsWith("both") && options.length !== 2))
      return "Which dishes should I add?";
    const quantity = each ? (counts[each[2]] ?? Number(each[2])) : 1;
    return {
      correction,
      items: options.map((d) => ({ dish_id: d.id, query: d.name, quantity })),
    };
  }
  const price = body.match(
    /^(?:the )?(?:one (?:at|for|priced at|with price) )?₹?\s*(\d+(?:,\d+)*)(?: price| one| rupees)?$/,
  );
  const eta = body.match(/^(?:the )?(\d+)[ -]?min(?:ute)?s?(?: one)?$/);
  const fastest =
    /^(?:the )?(?:one with (?:the )?)?(?:lesser|lower|shorter|shortest|least|fastest|quickest|lowest)(?: delivery time| delivery| eta| one| (?:cook|cooking|prep|preparation) time)?$/.test(
      body,
    );
  const cheapest = /^(?:the )?(?:cheaper|cheapest)(?: one)?$/.test(body);
  if (options.length && (price || eta || fastest || cheapest)) {
    const field =
      price || cheapest
        ? "price"
        : /(?:cook|prep)/.test(body)
          ? "prep_minutes"
          : "eta";
    const target =
      price || eta
        ? Number((price ?? eta)![1].replaceAll(",", ""))
        : Math.min(...options.map((d) => d[field]));
    const matched = options.filter((d) => d[field] === target);
    if (!matched.length)
      return "None of those cards matches. Which dish should I add?";
    return {
      correction,
      selector: true,
      items: [
        {
          query: matched[0].name,
          quantity: pendingQty,
          ...(matched.length === 1
            ? { dish_id: matched[0].id }
            : { candidates: matched.map((d) => d.id) }),
        },
      ],
    };
  }
  if (!command && !pending) return;
  if (/^(?:one|\d+) of (these|those|them)$/.test(body))
    return "Which dishes should I add?";
  const all = body.match(
    /^(?:(one|two|three|four|\d+) (?:each )?(?:of )?)?(?:all(?: (?:of )?(?:these|them|those|three|the above))?|these|them|both)(?: each)?$/,
  );
  if (all) {
    if (
      !options.length ||
      (body.includes("both") && options.length !== 2) ||
      (body.includes("all three") && options.length !== 3)
    )
      return "Which dishes should I add?";
    const quantity = all[1] ? (counts[all[1]] ?? Number(all[1])) : 1;
    return {
      correction,
      items: options.map((d) => ({ dish_id: d.id, query: d.name, quantity })),
    };
  }
  const items: RequestItem[] = [];
  for (const part of body.split(/\s*,\s*(?:and )?|\s+(?:and|&|\+)\s+/)) {
    const match = part.match(/^(?:(one|two|three|four|\d+)\s+)?(?:the )?(.+)$/);
    if (!match) return;
    const quantity = match[1] ? (counts[match[1]] ?? Number(match[1])) : 1;
    const query = match[2];
    const ordinal = query.match(
      /^(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|last|\d+(?:st|nd|rd|th)|#\d+)(?: one| dish| option)?$/,
    );
    if (ordinal) {
      const key = ordinal[1];
      const position =
        key === "last"
          ? options.length - 1
          : /\d/.test(key)
            ? parseInt(key.replace("#", "")) - 1
            : ordinals.indexOf(key);
      const index =
        !pending && numbers && key.startsWith("#")
          ? numbers.indexOf(position + 1)
          : !pending &&
              (key.startsWith("#") || (position >= offset && key !== "last"))
            ? position - offset
            : position;
      if (!options[index]) return "Which displayed dish number should I add?";
      items.push({
        dish_id: options[index].id,
        query: options[index].name,
        quantity: !match[1] ? pendingQty : quantity,
      });
    } else if (names.has(query)) items.push({ query, quantity });
    else {
      // A short reference like "paneer" must resolve to the displayed variant.
      const candidates = options.filter((d) =>
        base(d.name).split(" ").includes(query),
      );
      if (
        !candidates.length ||
        /^(?:veg|nonveg|regular|special|large|combo)$/.test(query)
      )
        return;
      items.push({ query, quantity, candidates: candidates.map((d) => d.id) });
    }
  }
  if (
    items.length > 1 ||
    correction ||
    items[0]?.dish_id != null ||
    items[0]?.candidates ||
    cards.some((d) => base(d.name) === base(items[0].query))
  )
    return { items, correction };
}

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
export async function applyRequest(
  request: Request,
  snapshot: Turn["snapshot"],
  limits: State["limits"],
  filters: Record<string, unknown>,
  call: Call,
  afterEdit: (cart: EditedCart) => Promise<string>,
  remember: (choice: PendingChoice) => void,
  onBudgetExceeded?: (pending: PendingLimit) => string,
  checklist?: { progress: Checklist; followUp?: string },
) {
  const cart: (Dish & { quantity: number })[] = snapshot.cart.items;
  const cards = snapshot.lastShown?.choices ?? [];
  const pending = snapshot.pendingChoice;
  if (
    pending &&
    request.items.length &&
    request.items.every((i) => i.dish_id || i.candidates)
  ) {
    const ids = request.items.flatMap((i) => i.candidates ?? [i.dish_id!]);
    if (!ids.every((id) => pending.ids.includes(id))) {
      remember(pending);
      return "Which of the options I just listed should I add?";
    }
    const items = [...pending.request.items];
    items.splice(pending.position, 1, ...request.items);
    request = { ...pending.request, items };
    filters = pending.filters;
    limits = {
      max_total: cap(limits?.max_total, pending.limits?.max_total),
      max_eta: cap(limits?.max_eta, pending.limits?.max_eta),
      exclude: [...(limits?.exclude ?? []), ...(pending.limits?.exclude ?? [])],
    };
  }
  const plan: {
    query: string;
    quantity: number;
    unit_price?: number | null;
    dish?: Dish;
  }[] = [];
  let useShown = false;
  const restaurants = new Set(cart.map((d) => d.restaurant_id));
  if (!request.items.length || request.items.length > 10)
    return "Which dishes should I add together (up to 10)?";
  const progress = checklist?.progress;
  progress?.plan([
    ...request.items.map((item) => {
      const name =
        cards.find((d) => d.id === item.dish_id)?.name ||
        item.query ||
        "selected dish";
      return (
        "Check " +
        item.quantity +
        " × " +
        name +
        (item.unit_price ? " (₹" + item.unit_price + ")" : "")
      );
    }),
    "Save cart changes",
    checklist?.followUp
      ? "Check the restaurant menu"
      : "Review the updated order",
  ]);
  for (const [position, item] of request.items.entries()) {
    progress?.start(position);
    const query = item.query.trim().toLowerCase();
    const rightPrice = (d: Dish) =>
      item.unit_price == null || item.unit_price === d.price;
    const matches = (d: Dish) =>
      rightPrice(d) &&
      (d.name.toLowerCase() === query || base(d.name) === query);
    const existing = cart.filter(matches);
    const ids = item.dish_id != null ? [item.dish_id] : item.candidates;
    const candidates = ids
      ? cards.filter((d) => ids.includes(d.id) && rightPrice(d))
      : request.correction && existing.length
        ? existing
        : cards.filter(matches);
    if (ids && candidates.length !== ids.length)
      return "I can’t match that to a displayed dish. Which card would you like?";
    if (candidates.length > 1) {
      const ids = candidates.map((d) => d.id);
      if (ids.every((id) => cards.some((d) => d.id === id)))
        remember({
          ids,
          revision: snapshot.cart.revision,
          request,
          position,
          limits,
          filters,
        });
      const descriptions = candidates.map(
        (d, i) =>
          i +
          1 +
          ") " +
          d.name +
          " from " +
          d.restaurant +
          " (₹" +
          d.price +
          ", " +
          d.eta +
          " min)",
      );
      return "Which should I add — " + descriptions.join(" or ") + "?";
    }
    const dish = candidates[0];
    if (dish) {
      restaurants.add(dish.restaurant_id);
      if (cards.some((c) => c.id === dish.id)) useShown = true;
    }
    plan.push({
      query,
      quantity: item.quantity,
      unit_price: item.unit_price,
      dish,
    });
    progress?.done();
  }
  progress?.followTools();
  if (restaurants.size > 1)
    return "These dishes are from different restaurants. Which restaurant should I use for this cart?";
  const constraints = useShown ? snapshot.lastShown?.constraints : undefined;
  function cap(a?: number, b?: number) {
    return a == null ? b : b == null ? a : Math.min(a, b);
  }
  const max_total = cap(limits?.max_total, constraints?.max_total);
  const max_eta = cap(limits?.max_eta, constraints?.max_eta);
  const exclude = [
    ...new Set([...(limits?.exclude ?? []), ...(constraints?.exclude ?? [])]),
  ];
  const missing = plan.filter((p) => !p.dish);
  if (missing.length) {
    const restaurant_id = [...restaurants][0];
    const args = {
      ...filters,
      max_eta,
      exclude,
      max_price: max_total,
      match_cart: true,
    };
    const menus: { dishes: Dish[] }[] = restaurant_id
      ? [await call("get_menu", { ...args, restaurant_id })]
      : (
          await call("search_restaurants", {
            ...args,
            dish_queries: missing.map((p) => p.query),
          })
        ).restaurants;
    const options = menus
      .map((menu) =>
        missing.map(
          (p) =>
            menu.dishes
              .filter(
                (d) =>
                  d.name.toLowerCase().includes(p.query) &&
                  (p.unit_price == null || d.price === p.unit_price),
              )
              .sort((a, b) => a.price - b.price || b.rating - a.rating)[0],
        ),
      )
      .filter((group) => group.every(Boolean));
    if (!options.length)
      return "I couldn’t find all those dishes together at one eligible restaurant. Which dish should I change?";
    const cost = (group: Dish[]) =>
      group.reduce((sum, d, i) => sum + d.price * missing[i].quantity, 0);
    const best = options.sort((a, b) => cost(a) - cost(b))[0];
    missing.forEach((p, i) => {
      p.dish = best[i];
    });
  }
  const items = plan.map((p) => {
    const dish_id = p.dish!.id;
    const current = cart.find((d) => d.id === dish_id)?.quantity ?? 0;
    const guests =
      snapshot.shares?.reduce((n, m) => n + (m.items[dish_id] ?? 0), 0) ?? 0;
    return {
      dish_id,
      quantity: p.quantity + (request.correction ? guests : current),
    };
  });
  if (new Set(items.map((i) => i.dish_id)).size !== items.length)
    return "How many of each dish would you like?";
  if (plan.some((p) => p.quantity < 1) || items.some((i) => i.quantity > 100))
    return "Please choose between 1 and 100 of each dish.";
  let edited;
  try {
    edited = await call("set_cart_items", {
      items,
      max_total,
      max_eta,
      exclude,
      operation_id: crypto.randomUUID(),
    });
  } catch (error) {
    if ((error as Error).message === "BUDGET_EXCEEDED" && onBudgetExceeded) {
      const limit = cap(snapshot.limits?.max_total, max_total);
      if (limit != null) {
        const prices = new Map<string, number>();
        for (const d of cart) prices.set(d.id, d.price);
        for (const p of plan) prices.set(p.dish!.id, p.dish!.price);
        const qty = new Map(cart.map((d) => [d.id, d.quantity]));
        for (const line of items) qty.set(line.dish_id, line.quantity);
        let total = 0;
        for (const [id, count] of qty) total += (prices.get(id) ?? 0) * count;
        return onBudgetExceeded({
          revision: snapshot.cart.revision,
          tool: "set_cart_items",
          args: { items, max_eta, exclude },
          total,
          max_total: limit,
        });
      }
    }
    throw error;
  }
  return afterEdit(edited);
}
