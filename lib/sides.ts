import type { State, Suggestions } from "./store";

type Dish = Suggestions["choices"][number];
export type EditedCart = {
  items: (Dish & { quantity: number })[];
  revision: number;
  total: number;
  eta: number;
  limits?: State["limits"];
};
type Call = (name: string, args: Record<string, unknown>) => Promise<any>;

// Split only at a new question or browsing command. Commas between order lines stay intact.
export function splitAddBrowse(text: string) {
  const parts = text.match(
    /^((?:please )?(?:add|order|get me|put)\b.+?)(?:\s*[,;.?!]\s*|\s+)(?:(?:and|then|also)\s+)*(?:is there|are there|do you have|do they have|does (?:it|this restaurant) have|show(?: me)?|find(?: me)?|suggest|what about|what else|can i get|can you show me)\s+(.+)$/,
  );
  if (!parts) return;
  return { add: parts[1].trim(), browse: parts[2].trim() };
}

export async function browseAfterEdit(
  cart: EditedCart,
  question: string,
  budget: number,
  call: Call,
) {
  const first = cart.items[0];
  const summary =
    "Your cart at " +
    first.restaurant +
    " has " +
    cart.items.map((d) => d.quantity + " × " + d.name).join(", ") +
    " · ₹" +
    cart.total +
    " · " +
    cart.eta +
    " min.";
  const broad =
    /\b(?:etc|similar|anything else|sides?|options|something else)\b/.test(
      question,
    );
  const veg =
    !/\b(?:non[- ]?veg|egg|chicken|mutton|meat|fish|prawn)\b/.test(question) &&
    (first.veg_type === "veg" ||
      /\b(?:veg|vegetarian|bread|roti|paratha|naan)\b/.test(question));
  const price = question.match(
    /\b(under|within|below)\s*₹?\s*(\d+(?:,\d+)*)\b(?!\s*min)/,
  );
  const max_price = price
    ? Number(price[2].replaceAll(",", "")) - (price[1] === "within" ? 0 : 1)
    : undefined;
  const eta = question.match(/(\d+)\s*min/);
  const max_eta = eta ? Number(eta[1]) : undefined;
  const exclude = [
    ...question.matchAll(
      /\b(?:no|without|avoid|allergic to)\s+(tree nuts?|\w+)/g,
    ),
  ].map((m) => m[1]);
  const terms = [
    ...new Set(
      question
        .replace(
          /\b(?:under|below|within|in)\s*₹?\s*\d+(?:,\d+)*\s*(?:min(?:utes?)?)?/g,
          " ",
        )
        .replace(
          /\b(?:no|without|avoid|allergic to)\s+(?:tree nuts?|\w+)/g,
          " ",
        )
        .replace(
          /\b(?:any|some|also|please|veg|vegetarian|etc|similar|sides?|options|anything else|something else|to go with (?:this|it)|available)\b/g,
          " ",
        )
        .replace(/[.?!]/g, "")
        .split(/\s+(?:or|and)\s+|[,/]/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ].slice(0, 8);
  const filters = {
    veg,
    exclude,
    max_price,
    max_eta,
    jain: /\bjain\b/.test(question),
  };
  const menu = await call("get_menu", {
    restaurant_id: first.restaurant_id,
    ...filters,
  });
  const local: Dish[] = menu.dishes.filter(
    (d: Dish) => !cart.items.some((item) => item.id === d.id),
  );
  const matches = (d: Dish) =>
    terms.some((term) => d.name.toLowerCase().includes(term));
  const requested = local.filter(matches);
  const missing = terms.filter(
    (term) => !local.some((d) => d.name.toLowerCase().includes(term)),
  );
  const lines = [summary];
  if (missing.length)
    lines.push(
      "I found no matching " +
        missing.join(" or ") +
        " at " +
        first.restaurant +
        ".",
    );
  const choices = broad || !terms.length ? local : requested;
  if (!choices.length)
    return {
      answer:
        lines.join(" ") +
        " Would you like to see other dishes at " +
        first.restaurant +
        "?",
    };
  const remaining = (cart.limits?.max_total ?? Infinity) - cart.total;
  const fits = (d: Dish) =>
    d.price <= remaining && d.eta <= (cart.limits?.max_eta ?? Infinity);
  const rank = (d: Dish) =>
    (fits(d) ? 0 : 8) +
    (matches(d)
      ? 0
      : /paratha|naan|roti|bread/.test(question) && /paratha/i.test(d.name)
        ? 2
        : 4) +
    (cart.total + d.price > budget ? 1 : 0);
  choices.sort(
    (a, b) => rank(a) - rank(b) || a.price - b.price || a.eta - b.eta,
  );
  if (veg && broad) {
    lines.push("Here are the vegetarian options at " + first.restaurant + ".");
  }
  if (choices.some(fits)) {
    if (choices.filter(fits).every((d) => cart.total + d.price > budget))
      lines.push(
        "Adding a side would exceed your default ₹" +
          budget +
          " budget, so I’ll ask for extra confirmation at checkout.",
      );
    lines.push("Which one should I add?");
  } else if (choices.every((d) => d.price > remaining)) {
    const cheapest = Math.min(...choices.map((d) => d.price));
    lines.push(
      "Your ₹" +
        cart.limits!.max_total +
        " cart limit leaves ₹" +
        remaining +
        ". The cheapest option brings the total to ₹" +
        (cart.total + cheapest) +
        ". No side was added.",
    );
  } else
    lines.push(
      "None of these fits your cart’s price and delivery limits. No side was added.",
    );
  const suggestions: Suggestions = {
    choices,
    forCartRevision: cart.revision,
    constraints: { exclude, max_eta },
  };
  return { answer: lines.join(" "), suggestions };
}
