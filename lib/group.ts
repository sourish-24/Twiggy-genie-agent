import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { execute } from "./commerce";
import {
  profile,
  readState,
  transact,
  type Profile,
  type State,
  type Suggestions,
} from "./store";

type Diet = Profile["diet"];
type Member = {
  name: string;
  diet: Diet;
  allergens: string[];
  items: Record<string, number>;
  version: number;
};
export type Group = {
  id: string;
  inviteHashes: string[];
  restaurant: string;
  restaurant_id: string;
  expires: number;
  members: Record<string, Member>;
};
const secret = () => randomBytes(32).toString("hex");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const duration = 2 * 60 * 60 * 1000;
const invitation = z.string().regex(/^[0-9a-f-]{36}\.[0-9a-f]{64}$/);
const join = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[\p{L}\p{M}\p{N} .’'-]+$/u),
  diet: profile.shape.diet,
  allergens: z.array(z.string().trim().min(1).max(32)).max(12),
});
const change = z.object({
  dish_id: z.string().regex(/^D\d{4}$/),
  quantity: z.number().int().min(0).max(20),
  version: z.number().int().nonnegative(),
});
export function hostGroup(s: State) {
  const g = s.group;
  if (!g || g.expires <= Date.now()) return null;
  return {
    id: g.id,
    restaurant: g.restaurant,
    expires: g.expires,
    members: Object.values(g.members).map(({ name, items }) => ({
      name,
      items,
    })),
  };
}
export type HostGroup = NonNullable<ReturnType<typeof hostGroup>>;

export async function manageGroup(
  token: string,
  action: string,
  body: unknown,
) {
  const { expected_revision } = z
    .object({ expected_revision: z.number().int().nonnegative() })
    .parse(body);
  return transact(token, (s, owner) => {
    if (s.revision !== expected_revision) throw Error("CART_CHANGED");
    if (s.activeTurn && s.activeTurn.until > Date.now())
      throw Error("TURN_IN_PROGRESS");
    if (action === "close") {
      delete s.group;
    } else if (action === "start") {
      if (!hostGroup(s)) {
        const first = execute(s, "view_cart", {}).items[0];
        if (!first) throw Error("EMPTY_CART");
        s.group = {
          id: randomUUID(),
          inviteHashes: [],
          restaurant_id: first.restaurant_id,
          restaurant: first.restaurant,
          expires: Date.now() + duration,
          members: {},
        };
      }
      // Reproduce this session's link without persisting a bearer secret.
      // A fresh login can issue a link without disconnecting existing guests.
      const group = s.group!;
      const key = createHmac("sha256", token)
        .update("twiggy-group:" + group.id)
        .digest("hex");
      const digest = hash(key);
      const alreadyOpen = group.inviteHashes.length > 0;
      if (!group.inviteHashes.includes(digest))
        group.inviteHashes = [...group.inviteHashes.slice(-3), digest];
      if (alreadyOpen) return { invite: owner + "." + key };
      invalidateReview(s);
      return { invite: owner + "." + key };
    } else throw Error("UNKNOWN_TOOL");
    invalidateReview(s);
    return { invite: null };
  });
}
function invalidateReview(s: State) {
  delete s.preview;
  delete s.shownPreview;
  delete s.pendingLimit;
  s.revision++;
}

const diets: Diet[] = ["jain", "veg", "eggetarian", "nonveg"];
function stricter(a: Diet, b: Diet) {
  return diets[Math.min(diets.indexOf(a), diets.indexOf(b))];
}
type Dish = Suggestions["choices"][number];
function stamp(s: State, member: Member) {
  return [
    s.revision,
    Object.keys(s.group!.members).length,
    member.version,
    member.name,
  ].join("/");
}
function guestView(s: State, member?: Member) {
  const g = s.group!;
  const info = {
    restaurant: g.restaurant,
    city: s.profile.city,
    expires: g.expires,
  };
  if (!member) return { ...info, participant: null };
  // Narrow the owner's menu for this participant. Never expose the host's
  // profile, other guests, location, order history or confirmation details.
  const profile = {
    ...s.profile,
    diet: stricter(s.profile.diet, member.diet),
    allergens: [...s.profile.allergens, ...member.allergens],
  };
  const menu: Dish[] = execute({ ...s, profile }, "get_menu", {
    restaurant_id: g.restaurant_id,
    max_eta: s.limits?.max_eta,
  }).dishes;
  const cart = execute(s, "view_cart", {});
  const dishes = menu
    .map(
      ({
        id,
        name,
        price,
        eta,
        veg_type,
        jain_friendly,
        allergens,
        spice_level,
        restaurant,
        restaurant_rating,
        cuisine,
        rating,
      }) => ({
        id,
        name,
        price,
        eta,
        veg_type,
        jain_friendly,
        allergens,
        spice_level,
        restaurant,
        restaurant_rating,
        cuisine,
        rating,
        quantity: member.items[id] ?? 0,
        available:
          cart.total + price <= (s.limits?.max_total ?? Infinity) &&
          (s.cart[id] ?? 0) < 100 &&
          (member.items[id] ?? 0) < 20,
      }),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.price - b.price || a.eta - b.eta,
    );
  return {
    ...info,
    participant: {
      stamp: stamp(s, member),
      name: member.name,
      version: member.version,
      dishes,
      total: cart.total,
      count: Object.values(g.members).length + 1,
      subtotal: dishes.reduce((n, d) => n + d.quantity * d.price, 0),
    },
  };
}
export type GroupView = ReturnType<typeof guestView>;
export function groupCookie(invite: string) {
  return "twiggy_group_" + hash(invitation.parse(invite)).slice(0, 24);
}
export async function visitGroup(
  action: string,
  body: any,
  cookie: string | undefined,
  accountToken?: string,
) {
  const [owner, key] = invitation.parse(body?.invite).split(".");
  const access = { owner, secret: key };
  const memberKey = hash(cookie ?? "");
  if (action === "view")
    return {
      view: await readState(access, (s) => {
        const member = s.group!.members[memberKey];
        if (member && body.stamp === stamp(s, member))
          return { unchanged: true, participant: null };
        return guestView(s, member);
      }),
    };
  if (action === "join") {
    const data = join.parse(body);
    // A signed-in friend can narrow their saved rules, never relax them.
    if (accountToken) {
      const saved = await readState(accountToken, (s) => s.profile).catch(
        (e) => {
          if (e.message !== "UNAUTHORIZED") throw e;
          return null;
        },
      );
      if (saved) {
        data.diet = stricter(data.diet, saved.diet);
        data.allergens.push(...saved.allergens);
      }
    }
    return transact(access, (s) => {
      const g = s.group!;
      const existing = g.members[memberKey];
      if (existing) return { view: guestView(s, existing) };
      if (Object.keys(g.members).length >= 20) throw Error("GROUP_FULL");
      if (
        /^(you|host)$/i.test(data.name) ||
        Object.values(g.members).some(
          (m) => m.name.toLowerCase() === data.name.toLowerCase(),
        )
      )
        throw Error("NAME_TAKEN");
      const session = secret();
      const member: Member = { ...data, items: {}, version: 0 };
      g.members[hash(session)] = member;
      return { view: guestView(s, member), session };
    });
  }
  if (action !== "edit") throw Error("UNKNOWN_TOOL");
  const { dish_id, quantity, version } = change.parse(body);
  return transact(access, (s) => {
    const member = s.group!.members[memberKey];
    if (!member) throw Error("JOIN_REQUIRED");
    const previous = member.items[dish_id] ?? 0;
    if (version !== member.version) throw Error("PORTION_CHANGED");
    if (quantity !== previous) {
      if (s.activeTurn && s.activeTurn.until > Date.now())
        throw Error("TURN_IN_PROGRESS");
      if (
        quantity > previous &&
        !guestView(s, member).participant?.dishes.some((d) => d.id === dish_id)
      )
        throw Error("DISH_UNAVAILABLE");
      // Only this member's share changes, even when two friends order the same dish.
      const next = (s.cart[dish_id] ?? 0) - previous + quantity;
      if (quantity) member.items[dish_id] = quantity;
      else delete member.items[dish_id];
      member.version++;
      if (next > 100) throw Error("QUANTITY_LIMIT");
      const exists = Object.hasOwn(s.cart, dish_id);
      execute(
        s,
        exists ? "update_cart_item" : "add_to_cart",
        {
          dish_id,
          quantity: next,
        },
        "guest",
      );
      if (!s.group) return { view: null };
    }
    return { view: guestView(s, member) };
  });
}
