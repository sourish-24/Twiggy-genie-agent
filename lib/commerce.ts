import { z } from "zod";
import restaurants from "../twiggy_genie_v1/restaurants.json";
import dishes from "../twiggy_genie_v1/dishes.json";
import { centers, type State } from "./store";
const shops = new Map(restaurants.map(({ description, ...r }) => [r.id, r]));
const menu = new Map(dishes.map((d) => [d.id, d]));
const dishNames = dishes.map((d) => d.name.toLowerCase());
const restaurantNames = [...shops.values()].map(({ id, name }) => ({
  id,
  name,
  pattern: new RegExp(
    "\\b" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b",
    "i",
  ),
}));
export function namedRestaurant(text: string) {
  return restaurantNames.find((r) => r.pattern.test(text));
}
const id = z.string().min(1);
const filters = {
  match_cart: z
    .boolean()
    .optional()
    .describe(
      "Apply the existing cart price and ETA limits when planning a cart edit. Omit for fresh browsing.",
    ),
  query: z.string().optional(),
  cuisine: z
    .string()
    .optional()
    .describe(
      "Restaurant cuisine, e.g. North Indian. For Jain food set jain=true and omit cuisine unless a separate cuisine was requested.",
    ),
  exclude_terms: z
    .array(z.string().trim().min(1).max(100))
    .max(12)
    .optional()
    .describe(
      "Omit matching dish names or cuisines from this search only. Separate from allergen exclusions.",
    ),
  veg: z.boolean().optional(),
  veg_type: z
    .enum(["veg", "egg", "nonveg"])
    .optional()
    .describe(
      "Only return dishes of this exact type, within profile restrictions.",
    ),
  jain: z
    .boolean()
    .optional()
    .describe("Require vegetarian dishes marked Jain-friendly."),
  min_rating: z
    .number()
    .min(0)
    .max(5)
    .optional()
    .describe("Minimum restaurant rating, inclusive, out of five."),
  max_price: z.number().optional(),
  max_eta: z.number().optional(),
  min_spice: z.number().optional(),
  exclude: z.array(z.string()).optional(),
};
const operation_id = z.string().uuid().optional();
const expected_revision = z.number().int().nonnegative().optional();
export const readOnlyTools = new Set([
  "search_restaurants",
  "get_menu",
  "view_cart",
  "track_order",
]);
export const schemas: Record<string, z.ZodObject<any>> = {
  search_restaurants: z.object({
    ...filters,
    offset: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe("Use next_offset with the same filters to continue."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(50)
      .optional()
      .describe(
        "Page size, default 20 dishes. For dish_queries this counts complete restaurant groups.",
      ),
    sort_by: z.enum(["recommended", "price", "eta"]).optional(),
    restaurant_id: id.optional(),
    exclude_restaurant_id: id.optional(),
    any_of: z
      .array(z.string().trim().min(1).max(100))
      .min(1)
      .max(8)
      .optional()
      .describe(
        "Alternative dish names. Return matches for any of them, with reasons for missing options. Use instead of query or dish_queries.",
      ),
    dish_queries: z
      .array(z.string().trim().min(1))
      .min(1)
      .max(10)
      .optional()
      .describe(
        "Require all dish names at one restaurant and return matching variants.",
      ),
  }),
  get_menu: z.object({ ...filters, restaurant_id: id }),
  add_to_cart: z.object({
    expected_revision,
    max_total: z.number().positive().optional(),
    clear_max_total: z.boolean().optional(),
    max_eta: filters.max_eta,
    exclude: filters.exclude,
    dish_id: id,
    quantity: z.number().int().min(1).max(100).default(1),
    operation_id,
  }),
  update_cart_item: z.object({
    expected_revision,
    max_total: z.number().positive().optional(),
    clear_max_total: z.boolean().optional(),
    max_eta: filters.max_eta,
    exclude: filters.exclude,
    dish_id: id,
    quantity: z.number().int().min(0).max(100),
    replacement_id: id.optional(),
    operation_id,
  }),
  view_cart: z.object({}),
  set_cart_items: z.object({
    expected_revision: z.number().int().nonnegative(),
    operation_id: z.string().uuid(),
    max_total: z.number().positive().optional(),
    clear_max_total: z.boolean().optional(),
    max_eta: filters.max_eta,
    exclude: filters.exclude,
    items: z
      .array(
        z.object({ dish_id: id, quantity: z.number().int().min(0).max(100) }),
      )
      .min(1)
      .max(10),
  }),
  preview_order: z.object({ operation_id, expected_revision }),
  place_order: z.object({ confirmation_id: id, operation_id }),
  track_order: z.object({ order_id: id }),
  cancel_order: z.object({ order_id: id, operation_id }),
};
export const descriptions: Record<string, string> = {
  search_restaurants:
    "Search open restaurants in your city. Follow ranked_ids for display order. Repeat the same filters with next_offset until null. Prices in INR and ETA in minutes.",
  get_menu: "List eligible dishes for a restaurant.",
  add_to_cart: "Add a dish after checking profile restrictions.",
  update_cart_item:
    "Set absolute quantity, zero to remove, or replace a cart line.",
  view_cart:
    "Read current lines, quantities, total and revision. If an edit could refer to several lines, ask which one before changing the cart.",
  set_cart_items:
    "Apply resolved edits together using absolute quantities. Zero removes a line. Ask for clarification before sending ambiguous edits. Use the current revision and reuse the operation ID only on retry.",
  preview_order: "Show the complete cart and ask for yes before placement.",
  place_order:
    "Only after explicit user approval. If another confirmation is returned ask again and use the new ID.",
  track_order: "Read order progress.",
  cancel_order: "Cancel an early order.",
};
export const alias = (s: string) =>
  (
    ({
      peanuts: "peanut",
      milk: "dairy",
      eggs: "egg",
      tree_nuts: "tree_nut",
      soya: "soy",
      prawns: "shellfish",
      prawn: "shellfish",
      shrimp: "shellfish",
      cashew: "tree_nut",
      almond: "tree_nut",
    }) as Record<string, string>
  )[s.toLowerCase().replace(/[ -]/g, "_")] ||
  s.toLowerCase().replace(/[ -]/g, "_");

// Extract explicit exclusions independently of the model. Keep the same
// interpretation for a new search, a card selection and a later cart edit.
export function allergenExclusions(text: string) {
  return Array.from(
    text.matchAll(
      /\b(?:(?:no|without|allergic to|avoid) (tree[ _-]nuts?|peanuts?|gluten|eggs?|dairy|shellfish|soy)|(tree[ _-]nuts?|peanuts?|gluten|eggs?|dairy|shellfish|soy)[ -]free)\b/gi,
    ),
    (match) => alias(match[1] ?? match[2]),
  );
}

// Models sometimes combine diet labels and allergen names in their exclusions.
export function restrictions(exclusions: string[]) {
  const values = exclusions.map((x) => alias(x.trim()));
  const dietTerms = new Set([
    "non_veg",
    "nonveg",
    "non_vegetarian",
    "nonvegetarian",
    "meat",
    "fish_and_meat",
    "meat_products",
  ]);
  return {
    veg: values.some((v) => dietTerms.has(v)),
    exclude: values.filter(
      (v) => !dietTerms.has(v) && !["veg", "vegetarian", "jain"].includes(v),
    ),
  };
}
export function status(o: State["orders"][number]) {
  return o.cancelled
    ? "CANCELLED"
    : ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"][
        Math.min(4, Math.floor((Date.now() - o.placed) / 30000))
      ];
}
export function execute(
  s: State,
  name: string,
  input: any,
  actor: "host" | "guest" = "host",
): any {
  if (!Object.hasOwn(schemas, name)) throw Error("UNKNOWN_TOOL");
  const a: any = schemas[name].parse(input);
  const key = a.operation_id;
  const signature = JSON.stringify([name, a]);
  if (key && s.operations[key]) {
    if (s.operations[key].signature !== signature)
      throw Error("OPERATION_CONFLICT");
    return s.operations[key].result;
  }
  const p = s.profile;
  const [lat, lng] =
    p.lat != null && p.lng != null ? [p.lat, p.lng] : centers[p.city];
  if (a.expected_revision !== undefined && a.expected_revision !== s.revision)
    throw Error("CART_CHANGED");
  if (["add_to_cart", "update_cart_item", "set_cart_items"].includes(name)) {
    const nextLimits = { ...s.limits };
    if (a.clear_max_total) delete nextLimits.max_total;
    if (a.max_total != null)
      nextLimits.max_total = Math.min(
        nextLimits.max_total ?? Infinity,
        a.max_total,
      );
    if (a.max_eta != null)
      nextLimits.max_eta = Math.min(nextLimits.max_eta ?? Infinity, a.max_eta);
    nextLimits.exclude = [
      ...new Set<string>([...(nextLimits.exclude ?? []), ...(a.exclude ?? [])]),
    ];
    s.limits = nextLimits;
  }
  const allergens = [
    ...p.allergens,
    ...(s.limits?.exclude || []),
    ...(a.exclude || []),
  ].map(alias);
  if (
    allergens.some(
      (x) =>
        ![
          "peanut",
          "tree_nut",
          "gluten",
          "egg",
          "soy",
          "dairy",
          "shellfish",
        ].includes(x),
    ) &&
    [
      "add_to_cart",
      "update_cart_item",
      "set_cart_items",
      "get_menu",
      "search_restaurants",
    ].includes(name)
  )
    throw Error("UNKNOWN_ALLERGEN");
  function issue(d: (typeof dishes)[number]) {
    const r = shops.get(d.restaurant_id)!;
    if (!r.is_open) return "RESTAURANT_CLOSED";
    if (r.city !== p.city) return "OUTSIDE_CITY";
    if (d.allergens.some((x) => allergens.includes(x)))
      return "ALLERGEN_CONFLICT";
    if (
      (p.diet === "jain" && (!d.jain_friendly || d.veg_type !== "veg")) ||
      (p.diet !== "nonveg" && d.veg_type === "nonveg") ||
      (["veg", "jain"].includes(p.diet) && d.veg_type === "egg")
    )
      return "DIET_CONFLICT";
  }
  function detail(d: (typeof dishes)[number]) {
    const r = shops.get(d.restaurant_id)!;
    const rad = Math.PI / 180;
    const distance =
      12742 *
      Math.asin(
        Math.sqrt(
          Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
            Math.cos(lat * rad) *
              Math.cos(r.lat * rad) *
              Math.sin(((lng - r.lng) * rad) / 2) ** 2,
        ),
      );
    return {
      ...d,
      restaurant: r.name,
      restaurant_rating: r.rating,
      cuisine: r.cuisine,
      eta: d.prep_minutes + Math.ceil(distance * 3),
    };
  }
  function checked(id: string) {
    const d = menu.get(id);
    if (!d) throw Error("DISH_NOT_FOUND");
    const error = issue(d);
    if (error) throw Error(error);
    return detail(d);
  }
  function cart() {
    const items = Object.entries(s.cart).map(([id, quantity]) => ({
      ...checked(id),
      quantity,
    }));
    const total = items.reduce((n, d) => n + d.price * d.quantity, 0);
    const eta = Math.max(0, ...items.map((d) => d.eta));
    return {
      items,
      total,
      eta,
      revision: s.revision,
      limits: items.length ? s.limits : undefined,
      address: p.address,
      over_budget: total > p.budget,
    };
  }
  function perform() {
    if (name === "search_restaurants" || name === "get_menu") {
      const raw = (a.query ?? "").trim().toLowerCase();
      const alternatives: string[] | undefined =
        a.any_of ??
        (name === "search_restaurants" && /\s+or\s+/.test(raw)
          ? raw.split(/\s+or\s+/)
          : undefined);
      if (
        alternatives &&
        (a.dish_queries || (a.any_of && raw) || alternatives.length > 8)
      )
        throw Error("CONFLICTING_SEARCH_TERMS");
      const terms = [
        ...new Set(alternatives?.map((t) => t.toLowerCase()) ?? [raw]),
      ];
      const scoped = [...shops.values()].filter(
        (r) =>
          r.city === p.city &&
          r.id !== a.exclude_restaurant_id &&
          (!a.restaurant_id || r.id === a.restaurant_id),
      );
      const restaurant = scoped[0];
      if (name === "get_menu" && !restaurant?.is_open)
        throw Error("RESTAURANT_UNAVAILABLE");
      const local = new Set(scoped.map((r) => r.id));
      const available = dishes.filter((d) => local.has(d.restaurant_id));
      const limits = a.match_cart ? s.limits : undefined;
      const unavailable: {
        term: string;
        reason: string;
        message: string;
        allergens?: string[];
      }[] = [];
      const selected = new Map<string, ReturnType<typeof detail>>();
      const recommended = new Set<string>();
      for (const term of terms) {
        const label = term || a.cuisine || "dishes";
        function miss(reason: string, message: string, allergens?: string[]) {
          unavailable.push({ term: label, reason, message, allergens });
        }
        const singular = term.endsWith("s") ? term.slice(0, -1) : term;
        const keyword =
          term &&
          !dishNames.some((n) => n.includes(term)) &&
          singular &&
          dishNames.some((n) => n.includes(singular))
            ? singular
            : term;
        // An ingredient or dish must not match every item sold by a namesake shop.
        const dishQuery =
          alternatives || dishNames.some((n) => n.includes(keyword));
        let pool = available.filter((d) => {
          const r = shops.get(d.restaurant_id)!;
          if (dishQuery) return d.name.toLowerCase().includes(keyword);
          return (
            r.name.toLowerCase().includes(term) ||
            r.cuisine.toLowerCase().includes(term)
          );
        });
        if (!pool.length) {
          const location =
            a.restaurant_id && restaurant
              ? " at " + restaurant.name
              : " in " + p.city;
          miss("not_listed", "No " + label + " on the menu" + location + ".");
          continue;
        }
        pool = pool.filter((d) => shops.get(d.restaurant_id)!.is_open);
        if (!pool.length) {
          miss(
            "closed",
            "All restaurants offering " +
              label +
              " in " +
              p.city +
              " are currently closed.",
          );
          continue;
        }
        const eligible = pool.filter((d) => !issue(d));
        if (!eligible.length) {
          const conflicts = [
            ...new Set(
              pool.flatMap((d) =>
                d.allergens.filter((x) => allergens.includes(x)),
              ),
            ),
          ];
          const dietBlocked = pool.some((d) => issue(d) === "DIET_CONFLICT");
          const names = conflicts.join(" or ").replaceAll("_", " ");
          const message = !dietBlocked
            ? "All available " +
              label +
              " options in " +
              p.city +
              " contain " +
              names +
              ", which you exclude."
            : "No available " +
              label +
              " in " +
              p.city +
              " fits your " +
              p.diet +
              " diet" +
              (conflicts.length ? " and exclusions (" + names + ")" : "") +
              ".";
          miss(conflicts.length ? "allergen" : "diet", message, conflicts);
          continue;
        }
        const filtered = eligible.filter((d) => {
          const r = shops.get(d.restaurant_id)!;
          return (
            !a.exclude_terms?.some((term: string) =>
              [d.name, r.cuisine].some((field) =>
                field.toLowerCase().includes(term.toLowerCase()),
              ),
            ) &&
            (!a.veg || d.veg_type === "veg") &&
            (!a.veg_type || d.veg_type === a.veg_type) &&
            (!a.jain || (d.jain_friendly && d.veg_type === "veg")) &&
            d.spice_level >= (a.min_spice ?? 0) &&
            r.rating >= (a.min_rating ?? 0) &&
            (!a.cuisine ||
              r.cuisine.toLowerCase().includes(a.cuisine.toLowerCase()))
          );
        });
        if (!filtered.length) {
          const filters = [
            a.cuisine,
            a.exclude_terms?.length &&
              "excluding " + a.exclude_terms.join(", "),
            a.min_rating && "rating " + a.min_rating + "+",
            a.min_spice && "spice level " + a.min_spice + "+",
            a.jain && "Jain",
            a.veg && "vegetarian",
            a.veg_type,
          ].filter(Boolean);
          miss(
            "filters",
            "No eligible " +
              label +
              " matches the requested filters (" +
              filters.join(", ") +
              ").",
          );
          continue;
        }
        const priced = filtered.filter(
          (d) => d.price <= (a.max_price ?? Infinity),
        );
        if (!priced.length) {
          miss(
            "price",
            "No eligible " + label + " at ₹" + a.max_price + " or less.",
          );
          continue;
        }
        let matches = priced
          .map(detail)
          .filter((d) => d.eta <= (a.max_eta ?? Infinity));
        if (!matches.length) {
          miss(
            "eta",
            "No eligible " +
              label +
              " can arrive within " +
              a.max_eta +
              (a.max_eta === 1 ? " minute." : " minutes."),
          );
          continue;
        }
        matches = matches.filter(
          (d) => d.price <= (limits?.max_total ?? Infinity),
        );
        if (!matches.length) {
          miss(
            "cart_price",
            "The active ₹" +
              limits?.max_total +
              " cart limit rules out " +
              label +
              ".",
          );
          continue;
        }
        matches = matches.filter((d) => d.eta <= (limits?.max_eta ?? Infinity));
        if (!matches.length) {
          miss(
            "cart_eta",
            "The active " +
              limits?.max_eta +
              "-minute cart limit rules out " +
              label +
              ".",
          );
          continue;
        }
        matches.sort(
          (x, y) =>
            y.restaurant_rating - x.restaurant_rating ||
            y.rating - x.rating ||
            x.eta - y.eta,
        );
        if (alternatives) recommended.add(matches[0].id);
        for (const dish of matches) selected.set(dish.id, dish);
      }
      const candidates = [...selected.values()].sort(
        (x, y) =>
          Number(recommended.has(y.id)) - Number(recommended.has(x.id)) ||
          y.rating - x.rating ||
          x.eta - y.eta,
      );
      if (name === "get_menu") return { restaurant, dishes: candidates };
      const results: (typeof restaurant & { dishes: typeof candidates })[] = [];
      for (const r of scoped) {
        const matches = candidates.filter((d) => d.restaurant_id === r.id);
        if (!matches.length) continue;
        if (a.dish_queries) {
          const groups = (a.dish_queries as string[]).map((q) =>
            matches.filter((d) =>
              d.name.toLowerCase().includes(q.toLowerCase()),
            ),
          );
          if (groups.every((group) => group.length))
            results.push({ ...r, dishes: [...new Set(groups.flat())] });
        } else {
          results.push({ ...r, dishes: matches });
        }
      }
      const offset = a.offset ?? 0;
      const limit = a.limit ?? 20;
      const priorities = [...recommended];
      const preferred = new Map(priorities.map((id, i) => [id, i]));
      // Interleave restaurant menus before slicing. A specific price or ETA
      // request takes precedence over variety, across the entire catalogue.
      const ranked = results.flatMap((r) =>
        r.dishes.map((d, position) => ({ d, position })),
      );
      const exact = (dish: (typeof candidates)[number]) =>
        raw && dish.name.toLowerCase().split(" (")[0] === raw ? 1 : 0;
      ranked.sort(
        ({ d: x, position: i }, { d: y, position: j }) =>
          (a.sort_by === "price"
            ? x.price - y.price
            : a.sort_by === "eta"
              ? x.eta - y.eta
              : 0) ||
          (preferred.get(x.id) ?? priorities.length) -
            (preferred.get(y.id) ?? priorities.length) ||
          exact(y) - exact(x) ||
          i - j ||
          y.restaurant_rating - x.restaurant_rating ||
          y.rating - x.rating ||
          x.eta - y.eta ||
          x.price - y.price ||
          x.id.localeCompare(y.id),
      );
      if (
        !a.dish_queries &&
        !raw &&
        !alternatives &&
        (!a.sort_by || a.sort_by === "recommended")
      ) {
        // Within each round, prefer a new dish over a different size of one
        // already shown. Keep every restaurant and every variant reachable.
        const seen = new Set<string>();
        const repeats = new Set<string>();
        for (const { d } of ranked) {
          const key = d.name.toLowerCase().split(" (")[0];
          if (seen.has(key)) repeats.add(d.id);
          seen.add(key);
        }
        ranked.sort(
          (x, y) =>
            x.position - y.position ||
            Number(repeats.has(x.d.id)) - Number(repeats.has(y.d.id)),
        );
      }
      const page = ranked.slice(offset, offset + limit);
      const byId = new Map(results.map((r) => [r.id, r]));
      const grouped = new Map<string, (typeof results)[number]>();
      for (const { d } of page) {
        const key = d.restaurant_id;
        if (!grouped.has(key))
          grouped.set(key, { ...byId.get(key)!, dishes: [] });
        grouped.get(key)!.dishes.push(d);
      }
      // Keep every variant together for multi-item cart planning.
      const restaurants = a.dish_queries
        ? results
            .sort((x, y) => y.rating - x.rating || x.id.localeCompare(y.id))
            .slice(offset, offset + limit)
        : [...grouped.values()];
      const size = a.dish_queries ? results.length : ranked.length;
      const ranked_ids = a.dish_queries
        ? restaurants.flatMap((r) => r.dishes.map((d) => d.id))
        : page.map(({ d }) => d.id);
      return {
        restaurants,
        ranked_ids,
        total_matches: ranked.length,
        total_restaurants: results.length,
        next_offset: offset + limit < size ? offset + limit : null,
        unavailable,
        recommended_ids: priorities.filter((id) => ranked_ids.includes(id)),
      };
    }
    if (name === "track_order" || name === "cancel_order") {
      const o = s.orders.find((o) => o.order_id === a.order_id);
      if (!o) throw Error("ORDER_NOT_FOUND");
      if (name === "cancel_order") {
        if (!["PLACED", "ACCEPTED"].includes(status(o)))
          throw Error("TOO_LATE_TO_CANCEL");
        o.cancelled = true;
      }
      return { ...o, status: status(o) };
    }
    if (name === "view_cart") return cart();
    if (name === "set_cart_items") {
      const next = { ...s.cart };
      const seen = new Set<string>();
      for (const line of a.items) {
        if (seen.has(line.dish_id)) throw Error("DUPLICATE_DISH");
        seen.add(line.dish_id);
        if (!line.quantity) {
          if (!Object.hasOwn(next, line.dish_id)) throw Error("ITEM_NOT_FOUND");
          delete next[line.dish_id];
        } else {
          checked(line.dish_id);
          next[line.dish_id] = line.quantity;
        }
      }
      if (
        new Set(Object.keys(next).map((id) => checked(id).restaurant_id)).size >
        1
      )
        throw Error("DIFFERENT_RESTAURANT");
      s.cart = next;
      return finishEdit();
    }
    if (name === "add_to_cart" || name === "update_cart_item") {
      const update = name === "update_cart_item";
      if (update && !Object.hasOwn(s.cart, a.dish_id))
        throw Error("ITEM_NOT_FOUND");
      const target = a.replacement_id || a.dish_id;
      const dish = checked(target);
      if (update && (target !== a.dish_id || !a.quantity))
        delete s.cart[a.dish_id];
      if (
        Object.keys(s.cart).some(
          (id) => checked(id).restaurant_id !== dish.restaurant_id,
        )
      )
        throw Error("DIFFERENT_RESTAURANT");
      if (a.quantity) {
        const replacingQuantity = update && target === a.dish_id;
        s.cart[target] = replacingQuantity
          ? a.quantity
          : (s.cart[target] || 0) + a.quantity;
      }
      if (s.cart[target] > 100) throw Error("QUANTITY_LIMIT");
      return finishEdit();
    }
    function finishEdit() {
      const group = s.group;
      if (group && group.expires > Date.now()) {
        const shares: Record<string, number> = {};
        for (const m of Object.values(group.members))
          for (const [id, qty] of Object.entries(m.items))
            shares[id] = (shares[id] ?? 0) + qty;
        if (Object.entries(shares).some(([id, qty]) => (s.cart[id] ?? 0) < qty))
          throw Error("GROUP_PORTION");
        if (s.lastAddedId && s.cart[s.lastAddedId] === shares[s.lastAddedId])
          delete s.lastAddedId;
        if (
          Object.keys(s.cart).some(
            (id) => checked(id).restaurant_id !== group.restaurant_id,
          )
        )
          throw Error("DIFFERENT_RESTAURANT");
      }
      if (!Object.keys(s.cart).length || (group && group.expires <= Date.now()))
        delete s.group;
      s.revision++;
      delete s.preview;
      delete s.shownPreview;
      const result = cart();
      if (!result.items.length) delete s.limits;
      if (result.total > (s.limits?.max_total ?? Infinity))
        throw Error("BUDGET_EXCEEDED");
      if (result.eta > (s.limits?.max_eta ?? Infinity))
        throw Error("ETA_EXCEEDED");
      return result;
    }
    const current = cart();
    if (!current.items.length) throw Error("EMPTY_CART");
    const preview = (extra: boolean) => {
      delete s.shownPreview;
      s.preview = {
        id: crypto.randomUUID(),
        expires: Date.now() + 300000,
        extra,
      };
      return {
        ...current,
        confirmation_id: s.preview.id,
        expires_at: s.preview.expires,
        requires_second_confirmation: extra,
      };
    };
    if (name === "preview_order") return preview(false);
    if (
      !s.preview ||
      s.preview.id !== a.confirmation_id ||
      s.preview.expires <= Date.now()
    )
      throw Error("INVALID_CONFIRMATION");
    if ((current.total > 2000 || current.over_budget) && !s.preview.extra)
      return preview(true);
    const order = {
      ...current,
      order_id: crypto.randomUUID(),
      placed: Date.now(),
      cancelled: false,
    };
    s.orders.unshift(order);
    delete s.group;
    s.cart = {};
    s.revision++;
    delete s.preview;
    delete s.shownPreview;
    delete s.limits;
    return { ...order, status: "PLACED" };
  }
  const additions =
    name === "set_cart_items"
      ? a.items.map((line: { dish_id: string }) => line.dish_id)
      : name === "add_to_cart" || name === "update_cart_item"
        ? [a.replacement_id || a.dish_id]
        : [];
  const previous =
    actor === "host" && additions.length ? { ...s.cart } : undefined;
  const result = perform();
  // A guest increasing a shared line must never change "the last thing I added".
  if (previous) {
    for (const id of additions)
      if (s.cart[id] > (previous[id] ?? 0)) s.lastAddedId = id;
  }
  if (s.lastAddedId && !s.cart[s.lastAddedId]) delete s.lastAddedId;
  if (key) s.operations[key] = { signature, result };
  return result;
}
