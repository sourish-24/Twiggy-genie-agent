const actions: Record<string, string> = {
  search_restaurants: "Searching restaurants",
  get_menu: "Checking the menu",
  add_to_cart: "Adding to your cart",
  set_cart_items: "Updating dishes together",
  update_cart_item: "Updating your cart",
  view_cart: "Checking your cart",
  preview_order: "Preparing your order preview",
  place_order: "Submitting your order",
  track_order: "Checking order status",
  cancel_order: "Requesting cancellation",
};

export function activityStep(event: { activity?: string; tool?: string; attempt?: unknown }) {
  if (event.tool) return { label: actions[event.tool] ?? "Calling MCP tool", tool: event.tool };
  if (event.activity) return { label: event.activity };
}

export type ActivityStep = NonNullable<ReturnType<typeof activityStep>>;
