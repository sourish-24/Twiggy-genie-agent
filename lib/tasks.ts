import type { Plan, Task } from "./models";

export type TaskRow = {
  label: string;
  status: "pending" | "running" | "done" | "blocked" | "failed";
};

const tools: Record<string, string> = {
  search_restaurants: "Find matching dishes",
  get_menu: "Check the restaurant menu",
  preview_order: "Review the updated order",
  place_order: "Submit the approved order",
  track_order: "Check order status",
  cancel_order: "Cancel the order",
  view_cart: "Read the cart",
  add_to_cart: "Add to cart",
  update_cart_item: "Update the cart",
  set_cart_items: "Save cart changes",
};

export class Checklist {
  rows: TaskRow[] = [];
  private current = -1;
  private manual = false;
  constructor(private emit: (rows: TaskRow[]) => void) {}
  plan(labels: string[], manual = true) {
    this.manual = manual;
    this.rows = labels.map((label) => ({ label, status: "pending" }));
    this.current = -1;
    this.publish();
  }
  private publish() {
    this.emit(this.rows.map((row) => ({ ...row })));
  }
  private mark(status: TaskRow["status"]) {
    const row = this.rows[this.current];
    if (row?.status === "running") {
      row.status = status;
      this.publish();
    }
  }
  start(index: number) {
    this.current = index;
    this.rows[index].status = "running";
    this.publish();
  }
  done() {
    this.mark("done");
  }
  block() {
    this.mark("blocked");
  }
  fail() {
    this.mark("failed");
  }
  truncate() {
    this.rows.length = this.current + 1;
    this.publish();
  }
  finish() {
    const next = this.rows.find((row) => row.status !== "done");
    if (next?.status === "pending" || next?.status === "running") {
      next.status = "blocked";
      this.publish();
    }
  }
  // Single-purpose handlers can report real MCP operations directly.
  followTools() {
    this.manual = false;
  }
  beforeTool(name: string) {
    if (this.manual) return;
    const next = this.rows[this.current + 1];
    const label = tools[name] ?? "Check order details";
    if (
      next &&
      ((["set_cart_items", "add_to_cart"].includes(name) &&
        ["Save cart changes", "Add to cart"].includes(next.label)) ||
        (name === "get_menu" && next.label === "Find matching dishes"))
    )
      next.label = label;
    if (this.rows[this.current + 1]?.label !== label)
      this.rows.splice(this.current + 1, 0, { label, status: "pending" });
    this.start(this.current + 1);
  }
  afterTool() {
    if (!this.manual) this.done();
  }
  toolError() {
    if (!this.manual) this.block();
  }
}

export function taskLabel(t: Task) {
  const dish =
    (t.query || "selected dish") +
    (t.unit_price ? " (₹" + t.unit_price + ")" : "");
  const count = t.quantity && t.quantity > 1 ? t.quantity + " × " : "";
  switch (t.action) {
    case "add":
      return "Find " + count + dish + " to add";
    case "remove":
      return "Check " + count + dish + " to remove";
    case "quantity":
      return "Check quantity for " + dish;
    case "milder":
      return "Find a milder alternative to " + dish;
    case "search":
      return t.query ? "Look for " + t.query : "Find matching dishes";
    case "resolve":
    case "clarify":
      return "Clarify your request";
    default:
      return tools[t.action + "_order"];
  }
}

// Adapt a single search or order to the existing catalogue/ranking handlers.
export function catalogueIntent(plan: Plan) {
  const adds = plan.tasks.filter((t) => t.action === "add");
  const browse = plan.tasks.find((t) => t.action === "search");
  const first = plan.tasks[0];
  const action = adds.length
    ? browse
      ? "add_and_browse"
      : "order"
    : first.action;
  return {
    ...plan,
    action,
    query: first.query,
    quantity: first.quantity,
    any_of:
      adds.length && browse && !plan.any_of.length && browse.query
        ? [browse.query]
        : plan.any_of,
    items: adds.map((t) => ({
      query: t.query,
      dish_id: t.dish_id,
      unit_price: t.unit_price,
      quantity: t.quantity ?? 1,
    })),
  };
}
