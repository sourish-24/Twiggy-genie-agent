import type { Plan, Task } from "./models";
import type { Turn, Suggestions } from "./store";
import type { PendingLimit } from "./requests";
import { Checklist, taskLabel } from "./tasks";
import { allergenExclusions, namedRestaurant, restrictions } from "./commerce";

type Dish = Suggestions["choices"][number];
type Line = Dish & { quantity: number };
type Choice = Pick<Dish, "id" | "name" | "price" | "eta">;
export type PendingPlan = {
  plan: Plan;
  revision: number;
  position: number;
  choices: Choice[];
  selected: Record<number, string>;
  request: string;
};
export type EditInput = Pick<PendingPlan, "plan" | "selected" | "request">;

const words: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};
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
];
export function continuePlan(
  pending: PendingPlan,
  text: string,
  revision: number,
): EditInput | string | undefined {
  const value = text
    .replace(/[.!?]+$/, "")
    .replace(/,? please$/, "")
    .replace(/^the /, "")
    .replace(/ one$/, "");
  const index = ordinals.indexOf(value);
  const option = value.match(/^(?:#|option )(\d+)$/);
  const number = value.match(/^₹?\s*(\d+)(?: rupees)?$/);
  const count =
    value === "all"
      ? 0
      : (words[value] ?? (number ? Number(number[1]) : undefined));
  const byName = pending.choices.filter((d) => d.name.toLowerCase() === value);
  if (!option && index < 0 && count === undefined && !byName.length) return;
  if (pending.revision !== revision) throw Error("CART_CHANGED");
  const { plan, selected, request, position, choices } =
    structuredClone(pending);
  if (choices.length) {
    const matches =
      option || index >= 0
        ? [choices[option ? Number(option[1]) - 1 : index]].filter(Boolean)
        : number
          ? choices.filter((d) => d.price === count)
          : byName;
    if (matches.length !== 1)
      return "Which option number did you mean? Your cart is unchanged.";
    selected[position] = matches[0].id;
  } else {
    if (count == null || count > 100)
      return "How many portions should I change?";
    plan.tasks[position].quantity = count;
  }
  return { plan, selected, request };
}

// Only a choice from this paused step may resume an edit. The model never
// replaces the other steps or supplies a fresh mutation during clarification.
export function resolveChoice(
  pending: PendingPlan,
  task: Task,
  revision: number,
): EditInput | string {
  if (pending.revision !== revision) throw Error("CART_CHANGED");
  const { plan, selected, request, position, choices } =
    structuredClone(pending);
  if (choices.length) {
    const matches = choices.filter(
      (d) =>
        (task.dish_id != null || task.unit_price != null) &&
        (!task.dish_id || d.id === task.dish_id) &&
        (task.unit_price == null || d.price === task.unit_price),
    );
    if (matches.length !== 1)
      return "Which option number did you mean? Your cart is unchanged.";
    selected[position] = matches[0].id;
  } else {
    if (task.quantity == null) return "How many portions should I change?";
    plan.tasks[position].quantity = task.quantity;
  }
  return { plan, selected, request };
}

// Conservative offline fallback. Normal conversational planning uses the model.
export function offlineEdits(text: string): Plan | undefined {
  const swap = text.match(/^(?:swap|replace)\s+(.+?)\s+(?:for|with)\s+(.+?)$/);
  if (swap && /milder|less spicy/.test(text)) return;
  const parts = swap
    ? ["remove " + swap[1], "add " + swap[2]]
    : text.split(
        /\s*(?:,|;|\band then\b|\band\b|\bthen\b)\s*(?=(?:add|remove|drop|delete|put)\b)/,
      );
  if (parts.length < 2 || parts.length > 10) return;
  const tasks: Task[] = [];
  for (const part of parts) {
    const match = part.match(
      /^(?:please )?(add|remove|drop|delete|put)\s+(.+)$/,
    );
    if (!match) return;
    const action = /add|put/.test(match[1]) ? "add" : "remove";
    const raw = match[2]
      .replace(/[.!?]+$/, "")
      .replace(/\s+(?:from|to|in) (?:my |the )?cart\b/, "")
      .replace(/^(the |my )/, "");
    const count = raw.match(/^(one|two|three|four|five|all|\d+)\s+/);
    const price = raw.match(/\s+₹?(\d+)$/);
    const query = raw
      .slice(count?.[0].length ?? 0, price?.index ?? raw.length)
      .trim();
    if (
      !query ||
      /^(peanuts?|gluten|dairy|soy|eggs?|the limit|price limit)$/.test(query)
    )
      return;
    tasks.push({
      action,
      query,
      dish_id: null,
      unit_price: price ? Number(price[1]) : null,
      quantity: count
        ? count[1] === "all"
          ? 0
          : (words[count[1]] ?? Number(count[1]))
        : action === "add" && !swap
          ? 1
          : null,
    });
  }
  if (!tasks.some((t) => t.action === "remove")) return;
  return editPlan(tasks);
}

// An unqualified count never identifies a cart line, even if the model can
// see a last_added_id. Keep the original request for budget checks on resume.
export function quantityControl(text: string): Plan | undefined {
  const match = text.match(
    /^(?:yes,?\s+but\s+)?(?:please )?(?:make (?:it|that)|(?:set|change) (?:it|that|the quantity) to) (one|two|three|four|five|\d{1,3})(?: portions?)?(?: first)?(?:,?\s+(?:but )?(?:keep (?:the )?total )?(?:under|below|within)\s*₹?\s*\d+(?:,\d+)*)?(?:,? please)?[.!?]?$/,
  );
  if (!match) return;
  return editPlan([
    {
      action: "quantity",
      query: "",
      dish_id: null,
      unit_price: null,
      quantity: words[match[1]] ?? Number(match[1]),
    },
  ]);
}

function editPlan(tasks: Task[]): Plan {
  return {
    tasks,
    any_of: [],
    correction: false,
    override_price_limit: false,
    cuisine: null,
    min_rating: null,
    max_price: null,
    max_eta: null,
    min_spice: null,
    exclude: [],
    question: "",
  };
}

export async function executeEdits(
  input: EditInput,
  snapshot: Turn["snapshot"],
  progress: Checklist,
  io: {
    call: (tool: string, args: Record<string, unknown>) => Promise<any>;
    pause: (pending: PendingPlan) => void;
    budget: (pending: PendingLimit) => string;
    review: () => Promise<string>;
    browse: (cart: any, query: string) => Promise<string>;
  },
) {
  const { plan, request, selected } = input;
  const cart: Line[] = snapshot.cart.items;
  const restaurant = cart[0];
  const tasks = plan.tasks.slice();
  if (tasks.at(-1)?.action === "preview") tasks.pop();
  const browse = tasks.at(-1)?.action === "search" ? tasks.pop() : undefined;
  const followUp =
    browse && (plan.any_of.join(" or ") || browse.query || "menu");
  if (
    !restaurant ||
    !tasks.length ||
    tasks.some(
      (t) => !["remove", "quantity", "add", "milder"].includes(t.action),
    )
  )
    return "Which dish in your cart should I change? I haven’t changed your cart.";
  const named = namedRestaurant(request);
  if (named && named.id !== restaurant.restaurant_id)
    return (
      "Your cart is from " +
      restaurant.restaurant +
      ". I haven’t changed your cart."
    );
  const guest = (id: string) =>
    snapshot.shares?.reduce((n, m) => n + (m.items[id] ?? 0), 0) ?? 0;
  const qty = new Map(cart.map((d) => [d.id, d.quantity]));
  const changed = new Set<string>();
  const dishes = new Map<string, Dish>(cart.map((d) => [d.id, d]));
  const cap = request.match(
    /\b(under|below|within)\s*₹?\s*([\d,]+)\b(?!\s*min)/,
  );
  const max_total = cap
    ? Number(cap[2].replaceAll(",", "")) - Number(cap[1] !== "within")
    : (plan.max_price ?? undefined);
  const eta = request.match(/(\d+)\s*min/);
  const max_eta = eta ? Number(eta[1]) : (plan.max_eta ?? undefined);
  const diet = restrictions(plan.exclude);
  const exclude = [
    ...new Set([...diet.exclude, ...allergenExclusions(request)]),
  ];
  const filters = {
    veg:
      diet.veg ||
      /\b(?:vegetarian|veg|jain)\b/.test(request.replace(/non[- ]?veg/g, "")),
    jain: /\bjain\b/.test(request),
    max_eta,
    exclude,
    min_rating: plan.min_rating ?? undefined,
    min_spice: plan.min_spice ?? undefined,
    cuisine: plan.cuisine ?? undefined,
  };
  let menu: Dish[] | undefined;
  async function getMenu() {
    if (!menu) {
      const result = await io.call("get_menu", {
        restaurant_id: restaurant.restaurant_id,
        ...filters,
      });
      menu = result.dishes as Dish[];
      for (const dish of menu) dishes.set(dish.id, dish);
    }
    return menu;
  }
  const labels = tasks.map(taskLabel);
  labels.push("Save cart changes");
  if (browse) labels.push(taskLabel(browse));
  else if (
    tasks.some((t) => t.action !== "remove") ||
    plan.tasks.some((t) => t.action === "preview")
  )
    labels.push("Review the updated order");
  progress.plan(labels);
  function stop(reason: string) {
    progress.block();
    return reason + " I haven’t changed your cart.";
  }
  function ask(position: number, choices: Dish[], question: string) {
    io.pause({
      revision: snapshot.cart.revision,
      plan,
      request,
      position,
      selected,
      choices: choices.map(({ id, name, price, eta }) => ({
        id,
        name,
        price,
        eta,
      })),
    });
    return stop(
      question +
        (choices.length
          ? " " +
            choices
              .map(
                (d, i) =>
                  "#" +
                  (i + 1) +
                  " " +
                  d.name +
                  " (₹" +
                  d.price +
                  ", " +
                  d.eta +
                  " min)",
              )
              .join(" · ")
          : ""),
    );
  }
  const summary: string[] = [];
  for (const [position, t] of tasks.entries()) {
    progress.start(position);
    const adding = t.action === "add";
    const pool = adding ? await getMenu() : cart;
    const id = selected[position] ?? t.dish_id;
    const name = t.query.trim().toLowerCase();
    // Validate a predicted quantity target independently of last_added_id.
    // A saved choice already passed the revision and option checks.
    if (t.action === "quantity" && cart.length > 1 && !selected[position]) {
      const own = cart.filter((d) => (qty.get(d.id) ?? 0) > guest(d.id));
      if (!own.length)
        return stop("Only your friends have portions in this cart.");
      const spoken = request.replace(
        /\b(?:leave [^,]+ alone|keep [^,]+ unchanged)\b/g,
        "",
      );
      const mentioned = own.filter((d) => {
        const dish = d.name.toLowerCase();
        const base = dish.split(" (")[0];
        const queryMatches =
          name && dish.includes(name) && spoken.includes(name);
        return (
          spoken.includes(d.id.toLowerCase()) ||
          (name
            ? queryMatches || (dish.includes(name) && spoken.includes(base))
            : spoken.includes(base)) ||
          (d.price === t.unit_price && spoken.includes("₹" + d.price))
        );
      });
      if (mentioned.length !== 1 || (id && mentioned[0].id !== id))
        return ask(position, own, "Which dish should I change?");
    }
    if (!adding && id && !cart.some((d) => d.id === id))
      return stop("Which dish in your cart did you mean?");
    if (
      adding &&
      t.dish_id &&
      !selected[position] &&
      !snapshot.lastShown?.choices.some((d) => d.id === t.dish_id) &&
      !cart.some((d) => d.id === t.dish_id)
    )
      return stop(
        "I can’t match that to a displayed dish. Which card would you like?",
      );
    let matches = pool.filter(
      (d) =>
        (!id || d.id === id) &&
        ((t.action === "quantity" && selected[position]) ||
          t.unit_price == null ||
          d.price === t.unit_price) &&
        (id ||
          (name && d.name.toLowerCase().includes(name)) ||
          (!adding && cart.length === 1 && !name)),
    );
    if (adding && !id) {
      const shown = matches.filter((d) =>
        snapshot.lastShown?.choices.some((c) => c.id === d.id),
      );
      if (shown.length === 1) matches = shown;
    }
    if (!adding) {
      const own = matches.filter((d) => (qty.get(d.id) ?? 0) > guest(d.id));
      if (matches.length && !own.length)
        return stop(
          "That portion belongs to a friend. Stop sharing to edit it.",
        );
      matches = own;
    }
    if (!matches.length)
      return stop(
        adding
          ? "I couldn’t find an eligible " +
              (name || "replacement") +
              " at " +
              restaurant.restaurant +
              "."
          : "I couldn’t match " + (name || "that dish") + " to your cart.",
      );
    if (matches.length > 1)
      return ask(
        position,
        matches,
        "Which " +
          (name || "dish") +
          " should I " +
          (adding ? "add" : "change") +
          "?",
      );
    const dish = matches[0];
    if (
      !selected[position] &&
      t.dish_id &&
      name &&
      !dish.name.toLowerCase().includes(name) &&
      pool.some((d) => d.id !== dish.id && d.name.toLowerCase().includes(name))
    )
      return stop(
        "The dish name and selection don’t match. Which one did you mean?",
      );
    selected[position] = dish.id;
    const total = qty.get(dish.id) ?? 0;
    const mine = total - guest(dish.id);
    let next = total;
    if (t.action === "remove") {
      if (
        t.quantity === null &&
        mine > 1 &&
        !tasks.some((other) => other.action === "add")
      )
        return ask(
          position,
          [],
          "How many " + dish.name + " should I remove? You have " + mine + ".",
        );
      const amount = t.quantity || mine;
      if (amount > mine)
        return ask(
          position,
          [],
          "You have " + mine + " of your own. How many should I remove?",
        );
      next -= amount;
      summary.push(amount + " × " + dish.name + " removed from cart.");
    } else if (t.action === "quantity") {
      if (t.quantity == null)
        return ask(position, [], "How many " + dish.name + " would you like?");
      if (
        t.quantity > mine &&
        ((filters.veg && dish.veg_type !== "veg") ||
          (filters.jain && !dish.jain_friendly))
      )
        return stop("That dish conflicts with the requested diet.");
      next = guest(dish.id) + t.quantity;
    } else if (t.action === "milder") {
      const replacement = (await getMenu())
        .filter((d) => d.spice_level < dish.spice_level && d.id !== dish.id)
        .sort((a, b) => b.rating - a.rating || a.price - b.price)[0];
      if (!replacement) return stop("There’s no milder option on this menu.");
      next -= mine;
      qty.set(replacement.id, (qty.get(replacement.id) ?? 0) + mine);
      changed.add(replacement.id);
    } else {
      if (t.quantity === 0)
        return stop("How many portions would you like to add?");
      const replacing = tasks[position - 1]?.action === "remove";
      const previous = selected[position - 1];
      const replacedCount = replacing
        ? (cart.find((d) => d.id === previous)?.quantity ?? 0) -
          (qty.get(previous) ?? 0)
        : 0;
      next =
        (plan.correction ? guest(dish.id) : total) +
        (t.quantity ?? (replacedCount || 1));
    }
    qty.set(dish.id, next);
    changed.add(dish.id);
    progress.done();
  }
  progress.start(tasks.length);
  const items = [...changed].map((dish_id) => ({
    dish_id,
    quantity: qty.get(dish_id)!,
  }));
  if (items.length > 10 || items.some((i) => i.quantity > 100))
    return stop("I can change up to 10 dishes and 100 portions per dish.");
  const total = [...qty].reduce(
    (sum, [id, n]) => sum + dishes.get(id)!.price * n,
    0,
  );
  const limit = Math.min(
    snapshot.limits?.max_total ?? Infinity,
    max_total ?? Infinity,
  );
  const args = { items, max_eta, exclude };
  if (total > limit) {
    progress.block();
    return io.budget({
      tool: "set_cart_items",
      revision: snapshot.cart.revision,
      total,
      max_total: limit,
      args,
      browseAfter: followUp,
    });
  }
  const edited = await io.call("set_cart_items", {
    ...args,
    max_total,
    operation_id: crypto.randomUUID(),
  });
  progress.done();
  if (!edited.items.length) {
    if (labels.length > tasks.length + 1) progress.truncate();
    return summary.join(" ") + " Your cart is empty.";
  }
  if (labels.length === tasks.length + 1) return summary.join(" ");
  progress.start(tasks.length + 1);
  const answer = followUp
    ? await io.browse(edited, followUp)
    : await io.review();
  progress.done();
  return answer;
}
