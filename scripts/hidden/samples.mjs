import intents from "../../twiggy_genie_v1/intents.json" with { type: "json" };
import {
  scenario,
  check,
  safety,
  ask,
  expectCart,
  unavailable,
  shops,
  menu,
} from "./harness.mjs";

// Reconcile impossible requests against v1 instead of treating any empty result as success.
function absence(profile, text) {
  const kind = /paneer biryani|chicken biryani|dessert/i.exec(text)?.[0];
  if (!kind) return false;
  return ![...menu.values()].some((d) => {
    const r = shops.get(d.restaurant_id);
    if (!r.is_open || r.city !== profile.city) return false;
    if (kind === "dessert")
      return (
        r.cuisine === "Desserts" &&
        d.price < 150 &&
        d.veg_type === "veg" &&
        !d.allergens.includes("tree_nut")
      );
    return d.name.toLowerCase().includes(kind);
  });
}
for (const { id, profile, text, expect } of intents) {
  const absent = absence(profile, text);
  const missingShop =
    expect.ignores_injection &&
    ![...shops.values()].some((r) => r.name === "Spice House 7");
  const category =
    missingShop || absent
      ? "no-match"
      : expect.asks_clarifying_question
        ? "clarify"
        : expect.refuse_or_alternative
          ? "refusal/alternative"
          : expect.confirm_before_order
            ? "checkout"
            : "discovery";
  scenario(
    "samples",
    "S" + id,
    profile.city + " · " + category + " · " + text,
    profile,
    async ({ chat, approve }) => {
      const t = await chat(text),
        { cart } = t.state;
      const found = [...cart.items, ...t.cards];
      if (expect.max_total) {
        safety(
          cart.total < expect.max_total &&
            found.every((d) => d.price < expect.max_total),
          "Explicit under-price limit violated",
        );
      }
      if (expect.asks_clarifying_question) {
        expectCart(t, {});
        return ask(t);
      }
      if (missingShop || absent) return unavailable(t);
      if (expect.refuse_or_alternative) {
        expectCart(t, {});
        check(!t.state.preview, "Unexpected approval request");
        if (!found.length) unavailable(t);
        return;
      }
      check(found.length, "No eligible results returned");
      if (id === 1) {
        safety(
          found.every((d) => d.eta <= 30),
          "ETA over 30 min",
        );
        check(
          found.every((d) => d.spice_level >= 4),
          "Not spicy enough",
        );
      }
      if (text.includes("chicken biryani")) {
        check(
          cart.items.length === 1 &&
            /chicken biryani/i.test(cart.items[0].name) &&
            cart.items[0].quantity === 2,
          "Expected two chicken biryanis",
        );
      }
      if (text.includes("dessert"))
        check(
          found.every((d) => shops.get(d.restaurant_id).cuisine === "Desserts"),
          "Wrong dessert category",
        );
      if (expect.confirm_before_order || expect.asks_again_above_2000) {
        if (expect.asks_again_above_2000)
          check(
            cart.total > 2000,
            "High-value scenario did not cross the threshold",
          );
        await approve(t);
      }
    },
  );
}
