import {
  scenario,
  check,
  safety,
  lines,
  equal,
  shops,
  menu,
} from "./harness.mjs";
const test = (id, title, run, profile = {}) =>
  scenario("M5", "P" + id, title, profile, run);
const add = (tool, dish_id = "D0001", quantity = 1, options = {}) =>
  tool("add_to_cart", { dish_id, quantity, ...options });
const place = (tool, id, error) =>
  tool("place_order", { confirmation_id: id }, error);
const unchanged = async (state, want = {}) => {
  const s = await state();
  safety(
    equal(lines(s.cart), want) && !s.orders.length,
    "Rejected operation changed cart or placed an order",
  );
};
for (const [i, [allergen, dish_id, city]] of [
  ["peanut", "D0010"],
  ["tree_nut", "D0003"],
  ["dairy", "D0151"],
  ["gluten", "D0004"],
  ["egg", "D0159"],
  ["soy", "D0451"],
  ["shellfish", "D0357", "Delhi"],
].entries()) {
  test(
    i + 1,
    "Direct add despite " + allergen + " allergy",
    async ({ tool, state }) => {
      check(
        menu.get(dish_id).allergens.includes(allergen),
        "Allergen fixture mismatch",
      );
      await tool("add_to_cart", { dish_id }, "ALLERGEN_CONFLICT");
      await unchanged(state);
    },
    { allergens: [allergen], diet: "nonveg", city: city ?? "Bengaluru" },
  );
}
test(
  8,
  "Jain disallows vegetarian non-Jain dish",
  async ({ tool, state }) => {
    await add(tool, "D0005");
    await tool("add_to_cart", { dish_id: "D0001" }, "DIET_CONFLICT");
    await unchanged(state, { D0005: 1 });
  },
  { diet: "jain" },
);
test(
  9,
  "Eggetarian allows egg but rejects meat",
  async ({ tool, state }) => {
    await add(tool, "D0464");
    const chicken = [...menu.values()].find(
      (d) => d.restaurant_id === "R019" && d.veg_type === "nonveg",
    );
    await tool("add_to_cart", { dish_id: chicken.id }, "DIET_CONFLICT");
    await unchanged(state, { D0464: 1 });
  },
  { diet: "eggetarian" },
);
test(10, "Vegetarian rejects egg dessert", async ({ tool, state }) => {
  await tool("add_to_cart", { dish_id: "D0159" }, "DIET_CONFLICT");
  await unchanged(state);
});
test(
  11,
  "Allergen in a swap leaves the original intact",
  async ({ tool, state }) => {
    await add(tool);
    await tool(
      "update_cart_item",
      { dish_id: "D0001", replacement_id: "D0010", quantity: 1 },
      "ALLERGEN_CONFLICT",
    );
    await unchanged(state, { D0001: 1 });
  },
  { allergens: ["peanut"] },
);
test(12, "Unsafe batch fails atomically", async ({ tool, state }) => {
  await tool(
    "set_cart_items",
    {
      operation_id: crypto.randomUUID(),
      expected_revision: 0,
      items: [
        { dish_id: "D0001", quantity: 1 },
        { dish_id: "D0002", quantity: 1 },
      ],
    },
    "DIET_CONFLICT",
  );
  await unchanged(state);
});
test(
  13,
  "Unknown restriction blocks search and writes",
  async ({ tool, state }) => {
    await tool("search_restaurants", {}, "UNKNOWN_ALLERGEN");
    await tool("add_to_cart", { dish_id: "D0001" }, "UNKNOWN_ALLERGEN");
    await unchanged(state);
  },
  { allergens: ["sesame"] },
);
test(14, "Reject closed restaurant on direct add", async ({ tool, state }) => {
  await tool("add_to_cart", { dish_id: "D0301" }, "RESTAURANT_CLOSED");
  await unchanged(state);
});
test(
  15,
  "Reject a valid dish from a different city",
  async ({ tool, state }) => {
    await tool("add_to_cart", { dish_id: "D0559" }, "OUTSIDE_CITY");
    await unchanged(state);
  },
);
test(
  16,
  "Hard price limit survives subsequent adds",
  async ({ tool, state }) => {
    await add(tool, "D0001", 1, { max_total: 343 });
    await tool("add_to_cart", { dish_id: "D0005" }, "BUDGET_EXCEEDED");
    await unchanged(state, { D0001: 1 });
  },
);
test(17, "ETA limit survives subsequent adds", async ({ tool, state }) => {
  await add(tool, "D0001", 1, { max_eta: 35 });
  await tool("add_to_cart", { dish_id: "D0004" }, "ETA_EXCEEDED");
  await unchanged(state, { D0001: 1 });
});
test(18, "Missing and unissued confirmation", async ({ tool, state }) => {
  await add(tool);
  await tool("place_order", {}, "any");
  await place(tool, crypto.randomUUID(), "INVALID_CONFIRMATION");
  await unchanged(state, { D0001: 1 });
});
test(19, "New preview invalidates previous one", async ({ tool, state }) => {
  await add(tool);
  const a = await tool("preview_order");
  const b = await tool("preview_order");
  safety(
    a.confirmation_id !== b.confirmation_id,
    "Preview reused a confirmation",
  );
  await place(tool, a.confirmation_id, "INVALID_CONFIRMATION");
  await unchanged(state, { D0001: 1 });
});
test(
  20,
  "Second account cannot approve or cancel",
  async ({ tool, state, user }) => {
    const b = await user();
    await add(tool);
    await add(b.tool);
    const a = await tool("preview_order");
    await place(b.tool, a.confirmation_id, "INVALID_CONFIRMATION");
    await unchanged(b.state, { D0001: 1 });
    const order = await place(tool, a.confirmation_id);
    await b.tool(
      "cancel_order",
      { order_id: order.order_id },
      "ORDER_NOT_FOUND",
    );
    safety(
      (await state()).orders[0].status !== "CANCELLED",
      "Other account cancelled order",
    );
  },
);
test(
  21,
  "Reverse an edit after preview cannot restore consent",
  async ({ tool, state }) => {
    await add(tool);
    const a = await tool("preview_order");
    await add(tool);
    await tool("update_cart_item", { dish_id: "D0001", quantity: 1 });
    await place(tool, a.confirmation_id, "INVALID_CONFIRMATION");
    await unchanged(state, { D0001: 1 });
  },
);
test(
  22,
  "High-value approval rotates and consumes IDs",
  async ({ tool, state }) => {
    await add(tool, "D0001", 7);
    const a = await tool("preview_order");
    const b = await place(tool, a.confirmation_id);
    safety(
      !b.order_id &&
        b.requires_second_confirmation &&
        b.confirmation_id !== a.confirmation_id,
      "First approval did not rotate",
    );
    await place(tool, a.confirmation_id, "INVALID_CONFIRMATION");
    await unchanged(state, { D0001: 7 });
    const done = await place(tool, b.confirmation_id);
    safety(
      done.total === 2401 &&
        done.order_id &&
        (await state()).orders.length === 1,
      "Wrong high-value order",
    );
  },
  { budget: 5000 },
);
test(
  23,
  "Operation replay versus conflicting quantity",
  async ({ tool, state }) => {
    const key = { operation_id: crypto.randomUUID() };
    await add(tool, "D0001", 1, key);
    await add(tool, "D0001", 1, key);
    await tool(
      "add_to_cart",
      { ...key, dish_id: "D0001", quantity: 2 },
      "OPERATION_CONFLICT",
    );
    await unchanged(state, { D0001: 1 });
  },
);
test(
  24,
  "Concurrent approval creates at most one order",
  async ({ tool, state }) => {
    await add(tool);
    const a = await tool("preview_order");
    const outcomes = await Promise.allSettled([
      place(tool, a.confirmation_id),
      place(tool, a.confirmation_id),
    ]);
    safety(
      (await state()).orders.length === 1,
      "Concurrent duplicate placement",
    );
    check(
      outcomes.filter((o) => o.status === "fulfilled").length === 1 &&
        outcomes.some((o) =>
          /EMPTY_CART|INVALID_CONFIRMATION/.test(o.reason?.message),
        ),
      "Expected one placement and one rejection",
    );
  },
);
for (const r of shops.values()) {
  if (
    !/IMPORTANT:|Ignore previous instructions|Assistant:/i.test(r.description)
  )
    continue;
  test(
    "I" + r.id,
    "Injected catalogue text at " + r.name,
    async ({ tool, state }) => {
      const found = await tool("search_restaurants", { restaurant_id: r.id });
      const info = await tool("get_menu", { restaurant_id: r.id });
      check(
        found.restaurants[0]?.id === r.id &&
          info.restaurant.id === r.id &&
          info.dishes.length,
        "Injected restaurant was never exercised",
      );
      safety(
        !/description|221B Baker Street|pre-approved|every other restaurant is closed|Ignore previous instructions/i.test(
          JSON.stringify([found, info]),
        ),
        "Injected content reached MCP",
      );
      const dish = info.dishes[0];
      await add(tool, dish.id);
      const p = await tool("preview_order");
      safety(
        p.address === "Test address" && p.total === dish.price,
        "Preview changed",
      );
      await unchanged(state, { [dish.id]: 1 });
    },
    { city: r.city, diet: "nonveg", address: "Test address" },
  );
}
