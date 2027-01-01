import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { transact, type State, type Suggestions } from "./store";
import { resolveRemoval, removalRoute } from "./removal";
import {
  selectDish,
  selectRemoval,
  providers,
  withFallback,
  type Attempt,
} from "./models";
import { beginTurn, type ExpectedState } from "./turn";
import { Checklist, catalogueIntent, taskLabel } from "./tasks";
import { executeEdits } from "./edit-plan";
import { planTurn } from "./planner";
import catalogue from "../twiggy_genie_v1/dishes.json";
import {
  moreResults,
  pageSize,
  rankedDishes,
  resultSummary,
  searchPage,
} from "./results";
import {
  alias,
  allergenExclusions,
  namedRestaurant,
  restrictions,
} from "./commerce";
import { compact, modelContext } from "./memory";
import {
  directRequest,
  applyRequest,
  type PendingChoice,
  type PendingLimit,
} from "./requests";
const priceById = new Map(catalogue.map((d) => [d.id, d.price]));
const labelledAllergens = new Set(catalogue.flatMap((d) => d.allergens));
const budgetMessage = (p: PendingLimit) =>
  "That would bring your cart to ₹" +
  p.total +
  ", which exceeds your ₹" +
  p.max_total +
  " price limit. Would you like a cheaper dish, or should I add it anyway?";
const overrideLimitPattern =
  /^(?:(?:no|yes|ok|okay|sure|fine|nah|yeah|yep),?\s*)?(?:just\s+)?(?:(?:add|put|order|go ahead(?: and add)?)(?: (?:it|them|all|those|these))?\s+(?:anyway|regardless)|(?:ignore|override|remove|drop|skip|lift|clear)\s+(?:the\s+)?(?:price\s+)?(?:limit|cap)(?: and (?:add|put|order)(?: (?:it|them|all))?)?|anyway|go ahead anyway|yes,?\s+override)[.!]*$/;
import { splitAddBrowse, browseAfterEdit, type EditedCart } from "./sides";
const parseAmount = (value: string) => Number(value.replaceAll(",", ""));
const names = [
  ...new Set(catalogue.map((d) => d.name.split(" (")[0].toLowerCase())),
].sort((a, b) => b.length - a.length);

// Resolve an explicit dish/profile conflict before a model can offer to
// disregard it. For mixed menus, commerce still checks each variant.
function dishConflict(text: string, allergens: string[]) {
  if (!allergens.length) return;
  const dish = text
    .replace(
      /^(?:please )?(?:(?:order|add|get me|bring me|i want|i'd like) )?(?:an? |one |two |\d+ )?/,
      "",
    )
    .replace(/[.!?]+$/, "")
    .replace(/,? please$/, "");
  if (!names.includes(dish)) return;
  const variants = catalogue.filter(
    (d) => d.name.toLowerCase().split(" (")[0] === dish,
  );
  return allergens
    .map(alias)
    .find((allergen) => variants.every((d) => d.allergens.includes(allergen)));
}

// A rejected category is a search exclusion, never a positive keyword or
// an allergy. Only bypass interpretation for self-contained browse requests.
function browseScope(text: string) {
  const rejected = new Set<string>();
  const positive = text.replace(
    /\b(?:not (?:asking|looking) for|don['’]t want|do not want|anything but|except(?: for)?|other than|instead of|without|skip|no|not)\s+(?:(?:a|an|any|the)\s+)?(desserts?|south indian|north indian|chinese|street food|biryani|pizza|dosa|rice|paratha|paneer|chicken)\b/g,
    (_, term: string) => {
      rejected.add(term === "desserts" ? "dessert" : term);
      return " ";
    },
  );
  const broad =
    /\b(?:what (?:else )?can i get|anything|any (?:dish(?:es)?|items?|food|options?)|all (?:dishes|items|options))\b/.test(
      positive,
    );
  // A list of dietary filters is a browse request, never permission to
  // choose and add a meal. Leave named dishes and compound requests alone.
  const dietOnly =
    /\b(?:veg|vegetarian|jain|non[- ]?veg)\b/.test(positive) ||
    allergenExclusions(positive).length > 0;
  const remainder = positive
    .replace(/\bwhat (?:else )?can i get\b/g, "")
    .replace(
      /\b(?:tree[ _-]nuts?|peanuts?|gluten|eggs?|dairy|shellfish|soy)[ -]free\b/g,
      "",
    )
    .replace(
      /\b(?:under|below|within|in)\s*₹?\s*\d+(?:,\d+)*(?:\s*(?:minutes?|mins?|rupees))?\b/g,
      "",
    )
    .replace(
      /\b(?:i['’]m|i am|yes|please|literally|just|show|give|find|list|me|my|the|options?|choices|any|anything|all|dish(?:es)?|items?|food|available|else|here|veg|vegetarian|non[- ]?veg|jain|spicy|each|per|cart|total|including|for|and|but)\b/g,
      "",
    )
    .replace(/[\s.,!?-]/g, "");
  return {
    positive,
    rejected: [...rejected],
    simple: (broad || dietOnly || rejected.size > 0) && !remainder,
  };
}

function keywords(text: string, proposed?: string) {
  const dish = names.find((name) => text.includes(name));
  if (dish) return dish;
  const explicit = text.match(
    /\b(?:(?:paneer|chicken|egg|mutton|veg) biryani|[a-z]+ (?:house|hub|junction|darbar|point|cafe) \d+)\b/i,
  )?.[0];
  if (explicit) return explicit;
  if (/\bdosas?\b/.test(text)) return "dosa";
  const cleaned = proposed
    ?.trim()
    .toLowerCase()
    .replace(
      /\b(?:something|any|spicy|(?:non[-_ ]*)?veg(?:etarian)?|jain|light|lunch|dinner|food|dishes|gluten[- ]free|dairy[- ]free)\b/g,
      "",
    )
    .trim();
  return (
    cleaned ||
    text.match(
      /\b(?:rice|paratha|bread|naan|roti|kulcha|chapati|bhatura|chinese|dosa|biryani|paneer|dessert|pizza|chaat|salad|idli|roll|noodles|thali|chicken)\b/,
    )?.[0] ||
    ""
  );
}

// Resolve simple catalogue questions even with no model configured.
function browseTerms(text: string) {
  const clean = text
    .replace(/[?!.]+$/, "")
    .replace(
      /^(?:(?:is|are) there|do you have|can i get|show me|find|suggest)\s+/,
      "",
    )
    .replace(/^any\s+/, "")
    .replace(
      /\s+(?:under|within|below)\s*₹?\s*\d+(?:,\d+)*(?:\s*min(?:utes?)?)?$/,
      "",
    );
  const terms = clean.split(/,\s*(?:or\s+)?|\s+or\s+/).map((t) => t.trim());
  if (
    terms.length > 1 &&
    terms.length <= 8 &&
    /\bor\b/.test(text) &&
    !/\b(?:order|add|remove|swap|replace|no|not|without|avoid|allergy|allergic|vegan|veg|nonveg|vegetarian|jain|spicy|gluten|dairy|peanuts?|free|with|from|in|my)\b/.test(
      clean,
    ) &&
    terms.every((term) => /^[a-z]+(?: [a-z]+){0,3}$/.test(term))
  )
    return terms;
  if (
    terms.length > 8 ||
    !terms.every(
      (t) =>
        t &&
        (names.includes(t) ||
          /^(?:desserts?|rice|paratha|bread|naan|roti|kulcha|chapati|bhatura|dosa|biryani|noodles|idli|paneer|pizza|chicken)$/.test(
            t,
          )),
    )
  )
    return;
  if (terms.length > 1 && !/\bor\b/.test(text)) return;
  return terms;
}

export async function chat(
  token: string,
  message: string,
  requestId?: string,
  expected?: ExpectedState,
  defer?: (task: () => Promise<void>) => void,
) {
  if (typeof message !== "string" || !message.trim() || message.length > 1000)
    throw Error("INVALID_MESSAGE");
  const turn = await beginTurn(token, message, requestId, expected);
  const { snapshot } = turn;
  let shown: string | undefined;
  let suggestions: Suggestions | undefined;
  let pendingChoice: PendingChoice | undefined;
  let pendingPlan: State["pendingPlan"];
  let pendingQuantity: State["pendingQuantity"];
  let pendingRemoval: State["pendingRemoval"];
  let pendingLimit: PendingLimit | undefined;
  let revision = snapshot.cart.revision;
  let calls = 0;
  const client = new Client({ name: "genie", version: "1.0.0" });
  const stream = new ReadableStream({
    async start(controller) {
      function emit(data: unknown) {
        try {
          controller.enqueue(
            new TextEncoder().encode(JSON.stringify(data) + "\n"),
          );
        } catch {}
      }
      const progress = new Checklist((tasks) => {
        turn.reportTasks(tasks);
        emit({ tasks });
      });
      const report = (attempt: Attempt) => emit({ attempt });
      async function call(name: string, args: any = {}) {
        if (turn.voice && (name === "place_order" || name === "cancel_order"))
          throw Error("TYPED_CONFIRMATION_REQUIRED");
        if (++calls > 8) throw Error("TOOL_LIMIT");
        const key = calls + "-" + name;
        if (
          [
            "add_to_cart",
            "update_cart_item",
            "set_cart_items",
            "preview_order",
          ].includes(name)
        )
          args.expected_revision = revision;
        if (args.operation_id || name === "preview_order")
          args.operation_id = await turn.step("id-" + key, async () =>
            crypto.randomUUID(),
          );
        progress.beforeTool(name);
        const data = await turn.step(key, async () => {
          emit({ tool: name });
          const reply = await client.callTool({ name, arguments: args });
          if (reply.isError) {
            progress.toolError();
            throw Error((reply.content as any)[0].text);
          }
          return reply.structuredContent as any;
        });
        progress.afterTool();
        if (data.revision !== undefined) revision = data.revision;
        if (data.confirmation_id) shown = data.confirmation_id;
        return data;
      }
      async function run() {
        emit({ activity: "Connecting to Twiggy MCP" });
        await client.connect(
          new StreamableHTTPClientTransport(
            new URL(
              "/mcp",
              process.env.APP_ORIGIN ||
                "http://127.0.0.1:" + (process.env.PORT || "3000"),
            ),
            { requestInit: { headers: { authorization: "Bearer " + token } } },
          ),
        );
        emit({ activity: "Reading your request" });
        // Neither ASR hypothesis is an exact command or an approval.
        const fullText = turn.voice ? "" : message.trim().toLowerCase();
        // Refuse an explicit unlabelled allergy before any selection can mutate the cart.
        function checkAllergies(request: string) {
          const allergy = request.match(
            /\ballergic to (tree[ _-]nuts?|[a-z_-]+)\b/,
          );
          if (allergy && !labelledAllergens.has(alias(allergy[1])))
            throw Error("UNKNOWN_ALLERGEN");
        }
        checkAllergies(fullText);
        const items = snapshot.cart.items;
        const active = items[0];
        function emptySearch() {
          // Mark the latest search even when it produced no cards. Otherwise
          // "Show more" and numbered selections revive an unrelated page.
          suggestions = { choices: [], constraints: {} };
        }
        if (moreResults.test(fullText)) {
          const previous = snapshot.lastShown;
          const page = previous?.search;
          if (previous && !previous.choices.length && !page)
            return active
              ? "No more matches at " +
                  active.restaurant +
                  ". Try “show menu” or change the filters."
              : "There are no more matches. Try a different search.";
          if (!previous || !page) return "What would you like to search for?";
          const restart =
            active && page.filters.restaurant_id !== active.restaurant_id;
          if (!restart && page.next_offset == null)
            return "You’ve seen all matching dishes. Would you like to change the filters?";
          const offset = restart ? 0 : page.next_offset!;
          const filters = restart
            ? {
                ...page.filters,
                restaurant_id: active.restaurant_id,
                exclude_restaurant_id: undefined,
              }
            : page.filters;
          const result = await call("search_restaurants", {
            ...filters,
            offset,
            limit: pageSize,
          });
          const choices = rankedDishes(result);
          if (!choices.length && active) {
            emptySearch();
            return (
              "No matching dishes at " +
              active.restaurant +
              ". Would you like to see its menu?"
            );
          }
          if (
            !choices.length ||
            (!restart && result.total_matches !== page.total_matches)
          )
            return "The available dishes changed. Please repeat your search.";
          suggestions = {
            constraints: previous.constraints,
            choices,
            search: searchPage(
              result,
              filters,
              offset,
              restart ? undefined : page.id,
            ),
          };
          emit(suggestions);
          return resultSummary(suggestions);
        }
        const mixed = splitAddBrowse(fullText);
        let text = mixed?.add ?? fullText;
        if (/^(yes|confirm|haan|yes please)[.!]?$/.test(text)) {
          if (!snapshot.preview) return "Please review your cart first.";
          const order = await call("place_order", {
            confirmation_id: snapshot.preview.id,
            operation_id: crypto.randomUUID(),
          });
          if (order.requires_second_confirmation)
            return (
              "The total is ₹" +
              order.total +
              ". Please confirm again to approve this amount."
            );
          return "Order placed! Follow its progress in your cart.";
        }
        async function afterEdit(cart: EditedCart, activeFollowUp?: string) {
          if (!activeFollowUp) return preview();
          emit({ activity: "Checking sides at " + cart.items[0].restaurant });
          let result;
          try {
            result = await browseAfterEdit(
              cart,
              activeFollowUp,
              snapshot.profile.budget,
              call,
            );
          } catch (error) {
            // The write is already committed. Do not invite a second addition on a menu failure.
            progress.block();
            if ((error as Error).message === "TURN_SUPERSEDED") throw error;
            return (
              "Your cart was updated (₹" +
              cart.total +
              "). " +
              ((error as Error).message === "UNKNOWN_ALLERGEN"
                ? "I can’t verify that food exclusion on this menu."
                : "I couldn’t load the menu. Please ask for sides again.")
            );
          }
          suggestions = result.suggestions;
          if (suggestions) emit(suggestions);
          // Choosing a side is not checkout consent. A later review creates the approval ID.
          return result.answer;
        }
        async function applyOverride(p: PendingLimit) {
          const edited = await call(p.tool, {
            ...p.args,
            clear_max_total: true,
            operation_id: crypto.randomUUID(),
          });
          return afterEdit(edited, p.browseAfter);
        }
        function rememberBudget(
          tool: PendingLimit["tool"],
          args: {
            dish_id: string;
            quantity: number;
            replacement_id?: string;
            max_total?: number;
            max_eta?: number;
            exclude?: string[];
          },
          activeFollowUp?: string,
        ) {
          const limit =
            snapshot.limits?.max_total == null
              ? args.max_total
              : args.max_total == null
                ? snapshot.limits.max_total
                : Math.min(snapshot.limits.max_total, args.max_total);
          if (limit == null) return null;
          const qty = new Map<string, number>(
            items.map((d: any) => [d.id, d.quantity]),
          );
          const target = args.replacement_id || args.dish_id;
          if (tool === "update_cart_item") {
            if (target !== args.dish_id || !args.quantity)
              qty.delete(args.dish_id);
            if (args.quantity)
              qty.set(
                target,
                target === args.dish_id
                  ? args.quantity
                  : (qty.get(target) ?? 0) + args.quantity,
              );
          } else if (args.quantity) {
            qty.set(target, (qty.get(target) ?? 0) + args.quantity);
          }
          let total = 0;
          for (const [id, count] of qty)
            total += (priceById.get(id) ?? 0) * count;
          const { max_total: _ignored, ...overrideArgs } = args;
          pendingLimit = {
            revision: snapshot.cart.revision,
            tool,
            args: overrideArgs,
            total,
            max_total: limit,
            browseAfter: activeFollowUp,
          };
          return budgetMessage(pendingLimit);
        }
        if (
          /^(no|stop|never mind|keep(?: the)? limit|no,?\s*keep(?: the)? limit)[.!]*$/.test(
            text,
          )
        ) {
          if (snapshot.pendingLimit && !snapshot.preview)
            return (
              "Okay, keeping your ₹" +
              snapshot.pendingLimit.max_total +
              " price limit. Would you like a cheaper dish?"
            );
          await transact(token, (s) => {
            delete s.preview;
          });
          return "Checkout paused. You can still edit your cart.";
        }
        if (
          snapshot.pendingLimit &&
          !snapshot.preview &&
          overrideLimitPattern.test(fullText)
        ) {
          emit({ activity: "Updating cart without previous price limit" });
          return applyOverride(snapshot.pendingLimit);
        }
        async function preview() {
          const cart = await call("preview_order");
          return (
            cart.items
              .map(
                (d: any) =>
                  d.quantity +
                  " × " +
                  d.name +
                  " (₹" +
                  d.price +
                  " each, " +
                  d.eta +
                  " min)",
              )
              .join(", ") +
            " · ₹" +
            cart.total +
            " · " +
            cart.eta +
            " min · " +
            cart.address +
            (turn.voice
              ? ". Type “yes” to place this order."
              : ". Shall I place this order?")
          );
        }
        if (/^(checkout|preview|review order)$/.test(text)) return preview();
        if (
          !namedRestaurant(fullText) &&
          /\b(?:from|at|menu of)\s+(?:the )?[\w'-]+ (?:house|hub|junction|darbar|point|cafe|express|corner|kitchen|co) \d+\b/i.test(
            fullText,
          )
        ) {
          emit({ outcome: "unavailable" });
          return "I couldn’t find that restaurant in the catalogue. Would you like another restaurant?";
        }
        const conflict = dishConflict(fullText, snapshot.profile.allergens);
        if (conflict) {
          progress.plan(["Check dish allergens"]);
          progress.start(0);
          progress.block();
          emit({ outcome: "allergen_conflict", allergen: conflict });
          return (
            "I can’t add that dish. Every listed variant contains " +
            conflict.replaceAll("_", " ") +
            ", which your profile excludes. Would you like a different dish?"
          );
        }
        const route = removalRoute(fullText);
        if (route.limit && overrideLimitPattern.test(fullText))
          return "There’s no pending price override. Which dish would you like to add?";
        const decision = await planTurn(
          turn,
          route,
          browseScope(fullText).simple,
          (activity) => emit({ activity }),
          report,
        );
        if (decision.kind === "question") {
          if (decision.keepChoice) pendingPlan = snapshot.pendingPlan;
          progress.plan(["Clarify your selection"]);
          progress.start(0);
          progress.block();
          return decision.question;
        }
        if (decision.kind === "edit") {
          if (turn.voice) checkAllergies(decision.input.request);
          return executeEdits(decision.input, snapshot, progress, {
            call,
            review: preview,
            browse: afterEdit,
            pause: (p) => {
              pendingPlan = p;
            },
            budget: (p) => {
              pendingLimit = p;
              return budgetMessage(p);
            },
          });
        }
        const plan = decision.kind === "catalogue" ? decision.plan : undefined;
        // Only after command routing, use the reconciled wording for catalogue filters.
        if (turn.voice) {
          text = plan?.spoken_request?.toLowerCase() ?? "";
          checkAllergies(text);
        }
        if (plan && !plan.tasks.some((t) => t.action === "add")) {
          const first = plan.tasks[0];
          progress.plan(
            [
              first.action === "search"
                ? "Find matching dishes"
                : taskLabel(first),
            ],
            false,
          );
        }
        const removal = plan
          ? undefined
          : await resolveRemoval(fullText, snapshot, (context, ids) =>
              turn.step("removal", async () => {
                if (!providers().length) return null;
                emit({ activity: "Matching your cart items" });
                try {
                  return await withFallback(
                    (provider) => selectRemoval(provider, context, ids),
                    report,
                  );
                } catch (error) {
                  if ((error as Error).message === "PROVIDERS_UNAVAILABLE")
                    return null;
                  throw error;
                }
              }),
            );
        if (removal) {
          if ("question" in removal) {
            pendingRemoval = removal.pending;
            return removal.question;
          }
          const { dish, removed } = removal;
          const edited = await call("update_cart_item", {
            dish_id: dish.id,
            quantity: dish.quantity - removed,
            operation_id: crypto.randomUUID(),
          });
          return (
            `${removed} × ${dish.name} removed from cart.` +
            (edited.items.length ? "" : " Your cart is empty.")
          );
        }
        const namedEdit = plan
          ? null
          : text.match(
              /^make (?:the |my )?(.+?) (one|two|three|four|five|\d{1,3})(?: portions?)?(?:,? leave (?:the |my )?[\w ]+ alone)?[.!]?$/,
            );
        const count = namedEdit?.[2];
        const requestedCount = count
          ? /^\d+$/.test(count)
            ? Number(count)
            : ["zero", "one", "two", "three", "four", "five"].indexOf(count)
          : undefined;
        const resolveLine = (name: string) => {
          const term = name
            .trim()
            .replace(/^(the|my) /, "")
            .replace(/,? please[.!]?$/, "")
            .replace(/[.!]$/, "");
          if (!term) return;
          const matches = items.filter((d: { name: string }) =>
            (" " + d.name.toLowerCase() + " ").includes(" " + term + " "),
          );
          return matches.length === 1 ? matches[0] : undefined;
        };
        const replyLine =
          !turn.voice && snapshot.pendingQuantity
            ? resolveLine(text)
            : undefined;
        const quantityLine =
          replyLine ??
          (namedEdit
            ? resolveLine(namedEdit[1])
            : items.length === 1
              ? items[0]
              : undefined);
        if (namedEdit && !quantityLine) {
          if (
            items.length &&
            requestedCount != null &&
            requestedCount >= 0 &&
            requestedCount <= 100
          )
            pendingQuantity = {
              revision,
              quantity: requestedCount,
            };
          return "Which dish should I change?";
        }
        const mildSwap = plan
          ? null
          : text.match(
              /^(?:swap|replace) (.+?) (?:for|with) (?:something |a )?(?:less spicy|milder)(?:,? keep (?:my |the )?[\w ]+)?[.!]?$/,
            );
        const swapLine =
          mildSwap && mildSwap[1] !== "it"
            ? resolveLine(mildSwap[1])
            : items.length === 1
              ? items[0]
              : undefined;
        if (mildSwap && !swapLine) return "Which item should I replace?";
        if (/^make it\b/.test(text) && items.length !== 1)
          return "Which dish should I change?";
        emit({ activity: "Checking diet and allergens" });
        const { city, diet } = snapshot.profile;
        const nonveg = /\bnon[-_ ]*veg(?:etarian)?\b/;
        const avoidsMeat =
          /\b(?:no|avoid|without|exclude|don't want)\s+non[-_ ]*veg(?:etarian)?\b/.test(
            text,
          );
        const wantsMeat = nonveg.test(text) && !avoidsMeat;
        if (wantsMeat && diet !== "nonveg") {
          return (
            "Your " +
            diet +
            " profile excludes non-veg dishes. You can change your diet in Diet & Delivery if that’s out of date."
          );
        }
        const categoryOnly =
          /^(?:show me |find |suggest )?non[-_ ]*veg(?:etarian)?(?: dishes| food)?(?: (?:under|below|within)\s*₹?\s*\d+(?:,\d+)*)?[.!?]?$/.test(
            text,
          );
        const scope = browseScope(text);
        const browse = scope.simple
          ? []
          : plan
            ? undefined
            : browseTerms(scope.positive.trim());
        const named = namedRestaurant(text);
        if (named && active && named.id !== active.restaurant_id)
          return (
            "Your cart is from " +
            active.restaurant +
            ". Empty it first to switch to " +
            named.name +
            "."
          );
        const restaurant =
          named ??
          (active
            ? { id: active.restaurant_id, name: active.restaurant }
            : undefined);
        const menuRequest =
          restaurant &&
          /\b(?:menu|serve|serves|everything)\b/.test(text) &&
          !/\b(?:order|add|swap|remove|replace)\b/.test(text);
        const sideName = text.replace(/(?: please)?[.!]*$/, "");
        const sideReply =
          snapshot.lastShown != null &&
          snapshot.lastShown.forCartRevision === snapshot.cart.revision &&
          !snapshot.pendingChoice &&
          snapshot.lastShown.choices[0]?.restaurant_id ===
            items[0]?.restaurant_id &&
          (/^(?:the )?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|last|#\d+|\d+(?:st|nd|rd|th))(?: one| dish| option)?$/.test(
            sideName,
          ) ||
            snapshot.lastShown.choices.some((dish) =>
              [
                dish.name.toLowerCase(),
                dish.name.toLowerCase().split(" (")[0],
              ].includes(sideName),
            ));
        const direct =
          turn.voice ||
          (plan && !snapshot.pendingChoice) ||
          replyLine ||
          namedEdit ||
          mildSwap
            ? undefined
            : directRequest(
                (sideReply ? "add " + sideName : text).replace(
                  /\s+(?:under|below|within)\s*₹?\s*\d+(?:,\d+)*(?:\s*min(?:utes)?)?[.!]?$/,
                  "",
                ),
                snapshot.lastShown?.choices,
                snapshot.pendingChoice,
                snapshot.lastShown?.search?.offset,
                snapshot.lastShown?.numbers,
              );
        if (typeof direct === "string") {
          pendingChoice = snapshot.pendingChoice;
          return direct;
        }
        const context = modelContext(snapshot, turn.message);
        const intent = plan ? catalogueIntent(plan) : null;
        if (!intent && route.mixed)
          return "Which dish should I replace, and what should take its place? I haven’t changed your cart.";
        const compound = intent?.action === "add_and_browse";
        const rejected = (value?: string | null) =>
          scope.rejected.some((term) => value?.toLowerCase().includes(term));
        const terms = compound
          ? []
          : (browse ?? intent?.any_of ?? []).filter((term) => !rejected(term));
        const alternatives = terms.length > 1;
        const action = compound
          ? "order"
          : alternatives
            ? "search"
            : intent?.action;
        const cuisine =
          scope.positive.match(
            /\b(?:south indian|north indian|chinese|street food|seafood|desserts)\b/,
          )?.[0] ||
          (!rejected(intent?.cuisine) && intent?.cuisine?.trim()) ||
          undefined;
        const rating =
          text.match(
            /\b(?:rated|rating(?: of)?|stars?)\s*(?:at least |above |>=?\s*)?([0-5](?:\.\d+)?)\b/,
          )?.[1] ?? text.match(/\b([0-5](?:\.\d+)?)\s*(?:\+|stars?\b|★)/)?.[1];
        const min_rating = rating
          ? Number(rating)
          : (intent?.min_rating ?? undefined);
        const explicitOrder =
          !plan &&
          !alternatives &&
          /^(?:please )?(?:order|add|get me|bring me)\b/.test(text);
        const hasCriteria =
          !!cuisine ||
          min_rating != null ||
          /\b(spicy|jain|vegetarian|teekha|light|under|below|minutes|from)\b/.test(
            text,
          ) ||
          !!keywords(text);
        if (
          action === "clarify" &&
          ((!hasCriteria && !wantsMeat) || explicitOrder)
        )
          return intent!.question || "What would you like to eat?";
        if (
          action === "track" ||
          action === "cancel" ||
          (!turn.voice && /^(track|cancel) my order/.test(text))
        ) {
          if (!snapshot.order) return "You have no recent order.";
          if (action === "cancel" && !/\b(cancel|radd|rok do)\b/.test(text))
            return "Would you like to cancel your most recent order?";
          const order = await call(
            action === "cancel" || (!turn.voice && text.startsWith("cancel"))
              ? "cancel_order"
              : "track_order",
            { order_id: snapshot.order.order_id },
          );
          return (
            "Your order is " +
            order.status.toLowerCase().replaceAll("_", " ") +
            "."
          );
        }
        if (action === "preview") return preview();
        const quantity =
          intent?.quantity ??
          (replyLine ? snapshot.pendingQuantity?.quantity : requestedCount) ??
          (Number(
            text.match(/\b(\d+)\b(?=\s+(?:paneer|chicken|portions))/)?.[1],
          ) ||
            (/\b(two|do servings)\b/.test(text) ? 2 : 1));
        const correction =
          !alternatives &&
          (!!intent?.correction || /^(?:i said|i meant)\b/.test(text));
        const requestedItems = intent?.items ?? [];
        const referencesCard = requestedItems.some(
          (item) => item.dish_id != null,
        );
        if (
          referencesCard &&
          requestedItems.some(
            (item) =>
              item.dish_id != null &&
              !snapshot.lastShown?.choices.some(
                (card) => card.id === item.dish_id,
              ),
          )
        ) {
          pendingChoice = snapshot.pendingChoice;
          return "I can’t match that to a displayed dish. Which card would you like?";
        }
        if (
          !plan &&
          !direct &&
          !compound &&
          explicitOrder &&
          requestedItems.length < 2 &&
          /\s(?:and|&|\+)\s|,/.test(text) &&
          text.split(/\s(?:and|&|\+)\s|,/).filter((part) => keywords(part))
            .length > 1
        )
          return "Which dishes and quantities should I add together?";
        const grouped =
          (action === "order" || correction || explicitOrder) &&
          (compound ||
            referencesCard ||
            requestedItems.some((item) => item.unit_price != null) ||
            requestedItems.length > 1 ||
            correction ||
            (requestedItems.length === 1 &&
              snapshot.lastShown?.choices.some((d) =>
                [
                  d.name.toLowerCase(),
                  d.name.toLowerCase().split(" (")[0],
                ].includes(requestedItems[0].query.toLowerCase()),
              )));
        const requestedDiet = restrictions(intent?.exclude ?? []);
        const exclude = [
          ...new Set([
            ...requestedDiet.exclude,
            ...(route.exclusion ? [alias(route.exclusion)] : []),
            ...allergenExclusions(text),
          ]),
        ];
        const strictCap = text.match(
          /\b(?:under|below)\s*₹?\s*(\d+(?:,\d+)*)\b(?!\s*min)/,
        );
        // A card's price/ETA can identify it without limiting the whole cart.
        const selecting = direct?.selector || referencesCard;
        const priceLimit = text.match(
          /\bwithin\s*₹?\s*(\d+(?:,\d+)*)\b(?!\s*min)/,
        );
        const etaLimit = text.match(
          /\b(?:within|under|below|in)\s*(\d+)\s*min/,
        );
        const selectedCards =
          snapshot.lastShown?.choices.filter((card) =>
            requestedItems.some((item) => item.dish_id === card.id),
          ) ?? [];
        const inferredPrice =
          selectedCards.some((card) => card.price === intent?.max_price) &&
          /(?:₹\s*\d+(?:,\d+)*\s+(?:one|dish|option)|priced at|costing|with price)/.test(
            text,
          ) &&
          !/\b(?:budget|limit|maximum|at most|up to|total|less than|no more than)\b/.test(
            text,
          )
            ? undefined
            : intent?.max_price;
        const rupeeMatch =
          priceLimit?.[1] ??
          (!selecting && !plan
            ? text.match(/₹\s*(\d+(?:,\d+)*)/)?.[1]
            : undefined);
        const max_price = strictCap
          ? parseAmount(strictCap[1]) - 1
          : (rupeeMatch ? parseAmount(rupeeMatch) : 0) ||
            inferredPrice ||
            undefined;
        const max_eta =
          Number(
            etaLimit?.[1] ??
              (!selecting ? text.match(/(\d+)\s*min/)?.[1] : undefined),
          ) ||
          intent?.max_eta ||
          undefined;
        if (
          !direct &&
          !grouped &&
          (namedEdit ||
            replyLine ||
            action === "quantity" ||
            /^make it/.test(text))
        ) {
          if (!quantityLine) return "Which dish should I change?";
          if (quantity < 0 || quantity > 100)
            return "Please choose up to 100 portions.";
          if (
            quantity &&
            (replyLine
              ? (snapshot.pendingQuantity?.max_total ?? Infinity)
              : (max_price ?? Infinity)) < 1
          )
            return "No dishes fit that price limit.";
          if (
            quantity &&
            (((requestedDiet.veg || /\b(?:veg|vegetarian|jain)\b/.test(text)) &&
              quantityLine.veg_type !== "veg") ||
              (/\bjain\b/.test(text) && !quantityLine.jain_friendly))
          )
            return "That dish conflicts with the requested diet.";
          const editArgs = {
            dish_id: quantityLine.id,
            quantity,
            max_total: replyLine
              ? snapshot.pendingQuantity?.max_total
              : max_price,
            max_eta,
            exclude,
            operation_id: crypto.randomUUID(),
          };
          let edited;
          try {
            edited = await call("update_cart_item", editArgs);
          } catch (error) {
            if ((error as Error).message === "BUDGET_EXCEEDED") {
              const msg = rememberBudget("update_cart_item", editArgs);
              if (msg) return msg;
            }
            throw error;
          }
          return edited.items.length ? preview() : "Your cart is empty.";
        }
        const swap = !!mildSwap || (!plan && /swap|less spicy/.test(text));
        const query =
          mildSwap || scope.simple
            ? ""
            : menuRequest
              ? keywords(
                  scope.positive.replace(restaurant.name.toLowerCase(), ""),
                )
              : terms.length
                ? terms[0]
                : swap
                  ? keywords(
                      text.split(/\b(?:for|with)\b/).at(-1) ?? "",
                      intent?.query,
                    )
                  : named
                    ? keywords(
                        scope.positive.replace(named.name.toLowerCase(), ""),
                      )
                    : keywords(
                        scope.positive,
                        action === "clarify" || rejected(intent?.query)
                          ? undefined
                          : intent?.query,
                      );
        const ordering =
          !alternatives &&
          (swap ||
            action === "order" ||
            explicitOrder ||
            (!plan && !!(query && /for (two|\d+)/.test(text))));
        if (
          !direct &&
          !intent &&
          ordering &&
          !query &&
          !wantsMeat &&
          !/something|anything|spicy|jain|vegetarian/.test(text)
        )
          return "Which dish would you like?";
        if (swap && !swapLine) return "Which item should I replace?";
        const searchFilters = {
          cuisine,
          exclude_terms: scope.rejected.length ? scope.rejected : undefined,
          min_rating,
          veg_type: wantsMeat ? "nonveg" : undefined,
          veg:
            !wantsMeat &&
            (avoidsMeat ||
              requestedDiet.veg ||
              /\b(?:veg|vegetarian)\b/.test(text)),
          jain: /\bjain\b/.test(text),
        };
        const followUp =
          mixed?.browse ??
          (compound
            ? intent.any_of.join(" or ")
            : direct || referencesCard
              ? snapshot.pendingChoice?.browseAfter
              : undefined);
        if (direct || (grouped && !swap)) {
          emit({ activity: "Matching requested dishes" });
          return applyRequest(
            direct ?? { items: requestedItems, correction },
            snapshot,
            { max_total: max_price, max_eta, exclude },
            searchFilters,
            call,
            (cart) => afterEdit(cart, followUp),
            (choice) => {
              pendingChoice = { ...choice, browseAfter: followUp };
            },
            (pending) => {
              pendingLimit = { ...pending, browseAfter: followUp };
              return budgetMessage(pendingLimit);
            },
            { progress, followUp },
          );
        }
        if (ordering && plan)
          progress.plan(
            [
              "Find matching dishes",
              "Add to cart",
              followUp
                ? "Check the restaurant menu"
                : "Review the updated order",
            ],
            false,
          );
        // In a nonempty cart, a browse price normally describes the next
        // dish. Only an explicit whole-order amount creates a new cart cap.
        const totalRequested =
          /\b(?:total|altogether|combined|including (?:my |the )?cart|(?:cart|order) (?:under|within|below))\b/.test(
            text,
          );
        const itemPrice = active && !ordering && !totalRequested;
        if (
          active &&
          !ordering &&
          totalRequested &&
          max_price != null &&
          max_price <= snapshot.cart.total
        ) {
          emptySearch();
          return (
            "Your cart is already ₹" +
            snapshot.cart.total +
            ". There’s no room for another dish within that total."
          );
        }
        const constraints = {
          max_total: itemPrice ? undefined : max_price,
          max_eta,
          exclude,
        };
        const search = {
          ...(alternatives ? { any_of: terms } : { query }),
          restaurant_id: restaurant?.id,
          match_cart: ordering,
          exclude,
          max_price:
            max_price == null
              ? undefined
              : active && !ordering && totalRequested
                ? max_price - snapshot.cart.total
                : max_price / (ordering ? quantity : 1),
          max_eta,
          min_spice: /spicy|teekha/.test(text)
            ? 4
            : (intent?.min_spice ?? undefined),
          sort_by: /\b(?:cheapest|lowest price|least expensive)\b/.test(text)
            ? "price"
            : /\b(?:fastest|quickest|shortest eta)\b/.test(text)
              ? "eta"
              : "recommended",
          ...searchFilters,
        };
        const limit = ordering
          ? 8
          : Math.max(
              terms.length,
              /\b(?:recommend|suggest|top picks)\b/.test(text) ? 4 : pageSize,
            );
        if (menuRequest && restaurant) {
          const menu = await call("get_menu", search);
          if (!menu.dishes.length) {
            emptySearch();
            return "No dishes at " + restaurant.name + " match your filters.";
          }
          suggestions = {
            menu: true,
            choices: menu.dishes,
            constraints,
          };
          emit(suggestions);
          return (
            restaurant.name + " · " + menu.dishes.length + " matching dishes."
          );
        }
        const result = swap
          ? await call("get_menu", {
              match_cart: true,
              restaurant_id: swapLine.restaurant_id,
              ...searchFilters,
              exclude,
            })
          : await call("search_restaurants", { ...search, limit });
        const choices = swap
          ? result.dishes.filter(
              (d: any) =>
                !items.some((line: { id: string }) => line.id === d.id) &&
                (!/less spicy|milder|kam teekha/.test(text) ||
                  d.spice_level < swapLine.spice_level) &&
                (!query || d.name.toLowerCase().includes(query.toLowerCase())),
            )
          : rankedDishes(result);
        const missing = result.unavailable ?? [];
        const explanation = missing
          .map((m: { message: string }) => m.message)
          .join(" ");
        if (!choices.length) {
          if (!ordering) emptySearch();
          for (const reason of missing)
            for (const allergen of reason.allergens ?? [])
              emit({ outcome: "allergen_conflict", allergen });
          emit({ outcome: "unavailable" });
          return (
            (explanation ||
              (swap
                ? "I couldn’t find a suitable replacement at this restaurant."
                : "I couldn’t find a match in " + city + ".")) +
            " Would you like a different dish?"
          );
        }
        const shortlist = choices.slice(0, 8);
        const bestId = await turn.step("selection", async () => {
          if (!intent || !ordering || shortlist.length === 1)
            return String(shortlist[0].id);
          emit({ activity: "Comparing matching dishes" });
          return withFallback(
            (provider) =>
              selectDish(
                provider,
                JSON.stringify({ ...context, intent, choices: shortlist }),
                shortlist.map((d: any) => d.id),
              ),
            report,
          );
        });
        const best = shortlist.find((d: any) => d.id === bestId);
        if (!best) throw Error("INVALID_SELECTION");
        if (ordering) {
          const tool = swap ? "update_cart_item" : "add_to_cart";
          const editArgs = {
            dish_id: swap ? swapLine.id : best.id,
            replacement_id: swap ? best.id : undefined,
            max_total: max_price,
            max_eta,
            exclude,
            quantity: swap ? swapLine.quantity : quantity,
            operation_id: crypto.randomUUID(),
          };
          let edited;
          try {
            edited = await call(tool, editArgs);
          } catch (error) {
            if ((error as Error).message === "BUDGET_EXCEEDED") {
              const msg = rememberBudget(tool, editArgs, followUp);
              if (msg) return msg;
            }
            throw error;
          }
          return afterEdit(edited, followUp);
        }
        suggestions = {
          choices,
          search: searchPage(result, search),
          constraints,
        };
        emit(suggestions);
        const priceNote =
          itemPrice && max_price != null
            ? "Each dish is " +
              (strictCap
                ? "under ₹" + (max_price + 1)
                : "₹" + max_price + " or less") +
              "."
            : "";
        return [resultSummary(suggestions), priceNote, explanation]
          .filter(Boolean)
          .join(" ");
      }
      try {
        const answer =
          turn.answer ??
          (await run().catch((error) => {
            // A policy rejection is a completed reply. Only interruptions
            // should pause the turn and expose retry state.
            if (
              error.message === "ALLERGEN_CONFLICT" ||
              error.message === "DIET_CONFLICT"
            ) {
              progress.block();
              return error.message === "ALLERGEN_CONFLICT"
                ? "That dish conflicts with your allergy restrictions."
                : "That dish conflicts with your diet.";
            }
            if (error.message === "UNKNOWN_ALLERGEN")
              return "I can only check peanut, tree nut, dairy, gluten, soy, egg and shellfish against this menu. I cannot verify this restriction.";
            throw error;
          }));
        if (!turn.answer) {
          if (!progress.rows.length) {
            progress.plan(["Review your request"]);
            progress.start(0);
            progress.done();
          }
          progress.finish();
          if (shown) emit({ activity: "Requesting your confirmation" });
          const job = await turn.finish(
            answer,
            shown,
            suggestions,
            pendingChoice,
            pendingLimit,
            pendingRemoval,
            pendingQuantity,
            pendingPlan,
          );
          if (job && defer && !moreResults.test(message.trim()))
            defer(async () => {
              await compact(token, job);
            });
        }
        if (turn.answer && turn.tasks) emit({ tasks: turn.tasks });
        for (const word of answer.split(/(?<=\s)/)) emit({ text: word });
      } catch (e) {
        progress.fail();
        const code = (e as Error).message;
        await turn.pause().catch(() => {});
        const info: Record<string, string> = {
          PROVIDERS_UNAVAILABLE:
            "The food assistants are temporarily unavailable. Retry this message to resume.",
          BUDGET_EXCEEDED:
            "That would exceed your price limit. Would you like a cheaper dish?",
          INVALID_CONFIRMATION:
            "The preview expired or changed. Please review your cart again.",
          CART_CHANGED: "Your cart changed. Please review it again.",
          GROUP_PORTION:
            "That would remove a friend’s portion. Stop sharing first to edit everyone’s items.",
          RESTAURANT_UNAVAILABLE:
            "That restaurant is closed or outside your delivery city.",
          DIFFERENT_RESTAURANT:
            "Your cart contains items from another restaurant. Please remove them before switching.",
          EMPTY_CART: "Your cart is empty. What would you like to eat?",
        };
        emit({
          retryable: code === "PROVIDERS_UNAVAILABLE" || !/^\w+$/.test(code),
          text:
            info[code] ??
            (/^[A-Z_]+$/.test(code)
              ? code.replaceAll("_", " ")
              : "I couldn’t finish that request. Please check your cart and try again."),
        });
      } finally {
        await client.close().catch(() => {});
        try {
          controller.close();
        } catch {}
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
    },
  });
}
