import type { beginTurn } from "./turn";
import { modelContext } from "./memory";
import {
  interpret,
  providers,
  withFallback,
  type Attempt,
  type Plan,
} from "./models";
import {
  continuePlan,
  offlineEdits,
  quantityControl,
  resolveChoice,
  type EditInput,
} from "./edit-plan";
import { directRequest } from "./requests";
import type { removalRoute } from "./removal";

type Decision =
  | { kind: "local" }
  | { kind: "question"; question: string; keepChoice?: boolean }
  | { kind: "edit"; input: EditInput }
  | { kind: "catalogue"; plan: Plan };

// Only promote a request for a meal selected by constraints. Questions,
// requests for options, alternatives and compound orders stay on their own paths.
function chooseMeal(text: string) {
  return (
    /^(?:please )?(?:order|bring me|get me)\s+(?:something\b|(?:a |an )?(?:(?:light|spicy|jain|veg|vegetarian|non[- ]?veg|healthy) )+(?:meal|lunch|dinner|breakfast)\b)/.test(
      text,
    ) &&
    /\b(?:spicy|light|jain|veg|vegetarian|non[- ]?veg|healthy|under|within|below)\b/.test(
      text,
    ) &&
    !/\?|\b(?:or|and|suggest|recommend|show|options?|ideas?|instead|if|before|ask|don't|not|cancel|remove|swap|replace)\b/.test(
      text,
    )
  );
}

function asksToBrowse(text: string) {
  if (/^(?:what\b|show |list |find |suggest |recommend )/.test(text))
    return true;
  return (
    !/\b(?:order|add|bring|buy|put|make|replace|swap|remove|change|want|get me)\b/.test(
      text,
    ) &&
    /\b(?:food|dinner|lunch|breakfast|meal|under|within|below|allergic|options?|dishes)\b/.test(
      text,
    )
  );
}

function oneQuestion(value: string) {
  const end = value.indexOf("?");
  return end > 0
    ? value.slice(0, end + 1).trim()
    : "Which dish would you like?";
}

// Keep provider output separate from execution. Replaying a turn uses the
// same ordered proposal and the same snapshot even after a provider switch.
export async function planTurn(
  turn: Awaited<ReturnType<typeof beginTurn>>,
  route: ReturnType<typeof removalRoute>,
  simpleBrowse: boolean,
  activity: (label: string) => void,
  report: (attempt: Attempt) => void,
): Promise<Decision> {
  const { snapshot, message, voice } = turn;
  let text = voice ? "" : message.trim().toLowerCase();
  const pending = snapshot.pendingPlan;
  const revision = snapshot.cart.revision;
  const ask = (question: string, keepChoice = false): Decision => ({
    kind: "question",
    question,
    keepChoice,
  });

  function resume(answer: EditInput | string): Decision {
    return typeof answer === "string"
      ? ask(answer, true)
      : { kind: "edit", input: answer };
  }
  const selection = !voice && pending && continuePlan(pending, text, revision);
  if (selection) return resume(selection);
  // A request to ask about preferences takes precedence over an earlier
  // suggestion to pick something. Do not search or mutate while asking.
  if (
    /^(?:something nice|anything|food)[.!]?$/.test(text) ||
    /(?:^|[.?!,]\s*)(?:actually[, ]+)?(?:please )?ask me (?:first\b|(?:about )?my (?:preferences|tastes)\b|what (?:i|i['’]d) (?:like|want|prefer)\b)/.test(
      text,
    )
  )
    return ask("What kind of food are you craving?");
  const control = quantityControl(text);
  if (control) {
    if (!snapshot.cart.items.length) return ask("Which dish should I change?");
    return {
      kind: "edit",
      input: { plan: control, request: text, selected: {} },
    };
  }

  // Exact controls need no inference. The restricted fallback also supports
  // local development and obvious exchanges during provider outages.
  const local =
    !voice &&
    (!providers().length ||
      route.exclusion ||
      simpleBrowse ||
      /^add #\d+[.!]?$/.test(text));
  const offline = local ? offlineEdits(text) : undefined;
  async function propose() {
    if (local) return offline ?? null;
    activity("Planning your request");
    try {
      const context = JSON.stringify(modelContext(snapshot, message, voice));
      return await withFallback(
        (provider) => interpret(provider, context, !!voice),
        report,
      );
    } catch (error) {
      if (voice || (error as Error).message !== "PROVIDERS_UNAVAILABLE")
        throw error;
      activity("Checking for a direct match");
      const fallback = offlineEdits(text);
      if (fallback) return fallback;
      if (
        route.target ||
        directRequest(text, snapshot.lastShown?.choices, snapshot.pendingChoice)
      )
        return null;
      throw error;
    }
  }
  // Preserve the no-model fast path without an extra database write.
  if (local && !Object.hasOwn(turn.steps, "plan") && !offline)
    return { kind: "local" };
  const proposal = await turn.step("plan", propose);
  if (!proposal) return { kind: "local" };
  // Diet is applied by commerce independently of a restaurant's cuisine.
  const plan: Plan = { ...proposal };
  if (voice) {
    text = plan.spoken_request?.trim().toLowerCase() ?? "";
    if (!text && !plan.tasks.some((t) => t.action === "clarify"))
      return ask(
        "I couldn’t make out that request. Could you repeat it or type it?",
      );
  }
  if (
    voice &&
    (plan.override_price_limit || plan.tasks.some((t) => t.action === "cancel"))
  )
    return ask(
      "Please type your request to cancel or change a price limit. What else can I help with?",
    );
  if (
    /^jain(?: food| cuisine)?$/i.test(plan.cuisine?.trim() ?? "") &&
    (snapshot.profile.diet === "jain" || /\bjain\b/.test(text))
  )
    plan.cuisine = null;

  const first = plan.tasks[0];
  const mealByCriteria =
    plan.tasks.length === 1 &&
    !plan.any_of.length &&
    !pending &&
    !snapshot.pendingChoice &&
    chooseMeal(text);
  if (mealByCriteria && first.action === "search") {
    plan.tasks = [{ ...first, action: "add", quantity: first.quantity ?? 1 }];
  } else if (
    plan.tasks.length === 1 &&
    first.action === "add" &&
    !mealByCriteria &&
    !pending &&
    !snapshot.pendingChoice &&
    asksToBrowse(text)
  ) {
    // Dietary constraints and price filters alone authorize discovery only.
    plan.tasks = [
      { ...first, action: "search", quantity: null, dish_id: null },
    ];
  }
  const steps = plan.tasks;
  const actions = steps.map((t) => t.action);
  if (actions.includes("resolve")) {
    if (!pending || steps.length !== 1)
      return ask(
        "Which dish should I change? Your cart is unchanged.",
        !!pending,
      );
    return resume(resolveChoice(pending, steps[0], revision));
  }
  if (actions.includes("clarify"))
    return ask(oneQuestion(plan.question), !!pending);

  // Do not execute one half of an explicit exchange or combine a cart
  // mutation with an order cancellation. Placement is never a plan action.
  if (
    route.mixed &&
    /\b(add|put)\b/.test(text) &&
    (!actions.includes("add") || !actions.includes("remove"))
  )
    return ask("Which dish should I replace, and what should take its place?");
  if (
    actions.some((a) => a === "remove" || a === "quantity" || a === "milder")
  ) {
    if (
      /['’]s\b/.test(text) &&
      snapshot.shares?.some((m) => text.includes(m.name.toLowerCase()))
    )
      return ask("Stop sharing first to change a friend’s portions.");
    return { kind: "edit", input: { plan, request: text, selected: {} } };
  }
  if (
    steps.length > 1 &&
    !steps.every(
      (t, i) =>
        t.action === "add" ||
        (i === steps.length - 1 && ["search", "preview"].includes(t.action)),
    )
  )
    return ask("What should I do first? I haven’t changed your cart.");
  if (
    steps.some(
      (t) =>
        t.action === "add" &&
        ((!mealByCriteria && !t.query && !t.dish_id) || t.quantity === 0),
    )
  )
    return ask("Which dish and quantity should I add?");
  return { kind: "catalogue", plan };
}
