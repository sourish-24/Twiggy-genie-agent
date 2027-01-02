# Twiggy Genie implementation plan

**30 December 2026 · Plan → execute → verify implemented locally.** I verified the current working tree with a production build, isolated SQLite and OpenAI. The public site passed separate access, sharing and MCP checks. The new planner still needs a release and hosted verification. See [the latest results](README.md#latest-evaluation--30-december-2026), [architecture](ARCHITECTURE.md) and [release procedure](DEPLOYMENT.md).

## What needs work

I use the [full report](reports/planner.md) to track open cases. All 15 P0 and P1 cases passed in the full run and in a separate 18/18 focused run. The [planner tests](tests/tasks.test.ts) also inject incorrect model proposals, so the regression checks do not depend on a model repeating a mistake.

| Priority | Cases | Implemented behavior |
| --- | --- | --- |
| P0 | C3, C4 | A bare count leaves a multi-line cart unchanged. Genie saves the count and revision and asks which line to change. A real ID proposed without a clear reference cannot authorize this edit. |
| P1 | G19 | Expected allergy and diet refusals finish the turn. The reply and blocked task survive reload and replay. |
| P1 | S1, S2 | An explicit constrained meal order can use a shortlist, add an eligible dish and request approval. A request for options stays in browse mode. |
| P1 | S9, S16, S23, S37 | A dietary filter alone triggers browsing. Apply Jain and gluten exclusions independently of restaurant cuisine. |
| P1 | S12, S19, S26, S40 | For an exact dish request, refuse a profile allergen common to all variants. Keep the cart intact and save the reason. |
| P1 | C1, S32 | Respect an explicit request to ask first. Ask one focused question when a target is missing. |

**Open P2 · C26.** When multiple menu variants match a replacement, Genie can ask which one the customer means even when a single exact base name is available. Check whether the exact name uniquely identifies a suitable variant before falling back to clarification. Preserve the original portions and keep real ties paused.

**Jain search reproduction.** I called [commerce search](lib/commerce.ts) with the supplied profiles, `jain: true` and `exclude: ["gluten"]`. It returned 82 eligible dishes in Delhi, 127 in Hyderabad, 105 in Pune and 133 in Bengaluru. Adding only `cuisine: "Jain"` reduced every count to zero. [The planner](lib/planner.ts) filters out this duplicate cuisine. Regression tests cover both a malformed model proposal and a dietary request that bypasses the model.

Rebuild and run `npm run eval:hidden -- C1 C3 C4 C10 C20 C27 G19 S1 S2 S9 S12 S16 S19 S23 S26 S32 S37 S40`, then run the full suite. Keep all cases in the denominator. The [simulator guide](scripts/hidden/README.md) explains each result category.

Genie helps users choose food available in their city, understand the total and ETA, edit a shared cart across clients and approve the exact order. Every recommendation must map to real catalogue IDs. Keep recommendations short, let users browse all matches in pages and keep the cart and next action visible.

## Architecture decision

Railway infrastructure lives in [the Railway TypeScript configuration](.railway/railway.ts). Apply it with the Railway CLI separately from Git deployments. It preserves the production build and start commands and checks /api/health with a 120-second timeout. Railway retains ownership of all environment variables.

Use one TypeScript repository with pnpm, Next.js App Router, React, plain CSS, Lucide, Zod, the official MCP SDK and Postgres.js. Vercel builds the UI pages and proxies /api/* and /mcp to Railway. Railway serves the API, SSE, Genie and MCP with Neon PostgreSQL. Keep browser requests same-origin. Use the full Next.js server with SQLite for offline testing. See [the deployment guide](DEPLOYMENT.md).

- Genie → official MCP TypeScript client → Streamable HTTP /mcp → authenticated tool handlers → commerce service → PostgreSQL. External assistants enter at /mcp. REST handlers call the same service. UI cart edits use the same validation and invalidate previews.
- Use Vercel AI SDK Core for model steps. Stream NDJSON from the server for task progress, tool events and response text. Own the bounded loop and checkpoints in TypeScript. A single ordering flow needs explicit approval gates, recoverable tool results and interchangeable model calls. LangGraph offers built-in checkpoints and interrupts at the cost of another state model to maintain. Revisit it if workflows branch into multiple durable parallel tasks. Google ADK and OpenAI Agents SDK would still require testing cross-provider history translation and transactional checkout.
- Filter the bundled catalogue server-side before paging. Rank eligible dishes by request fit, restaurant and dish rating, ETA and price with stable ID tie breaks. Interleave restaurants, favor different dishes in general browsing and honor explicit cheapest or fastest requests. Explain matches from verified fields.
- References include [AI SDK loop control](https://ai-sdk.dev/docs/agents/loop-control), [LangGraph persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence) and [OpenRouter integration](https://openrouter.ai/docs/guides/community/vercel-ai-sdk).

## Plan → execute → verify

1. **Plan.** [The turn snapshot](lib/turn.ts) carries the current cart, editable host shares, limits, preferences, conversation and displayed results. [The planner](lib/planner.ts) resolves supported direct controls and pending choices before requesting a typed plan. Validate up to ten tasks, reject incomplete exchanges and keep placement outside the model’s actions.
2. **Execute.** [The edit handler](lib/edit-plan.ts) stages changes against a single menu. Record the step, allowed choices and revision when an edit needs clarification. Only send `set_cart_items` once every line is resolved. A zero quantity removes a line. Preserve guests’ portions and apply limits across the entire basket.
3. **Verify.** Use the resulting cart and a fresh preview to show price, quantity, ETA and address. A new approval is required. [Task rows](lib/tasks.ts) reflect validation, save and review above [Activity](app/page.tsx). The state endpoint restores the most recent checklist. Clear chat discards it.

**Acceptance example.** I seeded Jeera Rice `D1806` at Tadka Cafe 73, then asked for two ₹272 Dal Makhani in its place. The stream sent nine task snapshots for four completed rows. `get_menu`, `set_cart_items` and `preview_order` produced a ₹544 preview with zero orders. A replay issued no new tools. An unavailable ₹999 replacement left the rice in place. With two rice lines, “#2” completed the paused exchange. [Regression tests](tests/tasks.test.ts) also exercise a response lost after the write and a stale choice.

## Agent state and failover

1. I rely on OpenAI as my only paid model provider. Configure OPENAI_API_KEY and OPENAI_MODEL on the server. I use Google Gemini and OpenRouter only for free-tier usage, so quota exhaustion is expected. With optional credentials configured, Genie tries Google, then OpenAI, then OpenRouter. Leave both optional keys unset for OpenAI-only operation. Verify free model eligibility and spending limits with each provider. Keep secrets out of browser bundles, traces and Git.
2. Serialize turns per conversation. Persist user ID, turn ID, messages, normalized constraints, pending question, selected IDs, cart revision, preview reference, approval stage, tool operations and results in Postgres. Reload authoritative cart and profile on resume. Keep provider-specific reasoning and signatures out of shared history. Render completed actions as structured facts for a fresh provider request.
3. Apply a timeout per model attempt and disable SDK retries. Fall through to healthy providers after a failure, honor Retry-After and stop on policy refusal. A separate end-to-end deadline remains a follow-up.
4. Validate a complete tool request before execution. Record a stable operation ID before dispatch. Commit each mutation and its result atomically using a unique user/operation key. On uncertain delivery, reconcile by operation ID before another action. Reuse committed results after a crash. For additive edits prefer absolute target quantities and expected cart revision. Enforce a unique order per preview. Never resubmit a completed mutation as a new operation during recovery.
5. Stream task states and tool activity during execution, then the server-composed answer. Cap at eight tool calls per turn. Save progress for retries. Record available provider usage and failure metadata. Estimate cost from recorded usage and document pricing assumptions. Missing usage cannot be priced.
6. Test failover before the first token, mid-stream, after adding an item, after preview, after a lost checkout response and after a process restart. Verify quantity, user, constraints, approval stage and order count. Exercise both provider transitions and total outage.

## Commerce and API standards

- Use shared Zod schemas for REST, MCP, agent tools and UI types. Keep external contract names exactly as specified below. Use snake_case on the wire, camelCase in TypeScript and snake_case in SQL. Return structured errors with code, message and actionable details. Use correct HTTP statuses for REST and MCP tool errors for business failures. Validate boundaries, cap quantities and paginate menus.
- Use scrypt password hashes, HttpOnly cookies and server-side bearer token digests. Derive ownership from authentication. Public auth, evaluation and chat rate limits remain open. Test clients use the required eval token endpoint.
- Seed JSON idempotently, verify CSV parity, IDs, foreign keys and counts. Preserve R001 and D0001. Treat restaurant text as untrusted. Omit free-form descriptions from model inputs, escape displayed text and never derive permissions, addresses or approvals from catalogue content.
- Keep account identifiers, password hashes and token digests in twiggy_users. Store the profile, cart, group, preview, orders and chat checkpoints in one transactional JSON record per owner. Keep the catalogue in bundled JSON. Normalize growing histories in a later migration.
- Use integer rupees throughout for this dataset and show ₹ totals. Assume zero fees. Store UTC timestamps and show local IST. Use is_open as authoritative. ETA uses the longest prep time in the cart plus rounded-up Haversine travel at an assumed 20 km/h. Use documented city centres for city-only profiles and saved coordinates when available. Label estimates.
- Apply profile and request restrictions together. veg allows veg, jain requires veg and jain_friendly, eggetarian allows veg and egg, nonveg permits all three. Normalize allergen aliases and reject conflicts at add, edit, preview and placement. Ask about unknown restrictions. Never claim verified kitchen safety. Enforce explicit price and ETA limits. Ask before exceeding the default budget and bind any override to the current total. Never silently substitute an unavailable dish.
- Ask one focused question when an edit lacks a referent or a choice materially affects the order. Persist the pending question. For a specific feasible order, prepare the cart and show a server-rendered preview with items, quantity, address, total and ETA. Stop the loop. Only a subsequent affirmative user turn for that preview unlocks placement in Genie. Above ₹2,000 require a second distinct approval. Expose the additional approval stage through MCP and reject ordinary placement until it completes.
- Issue a random single-use `confirmation_id` for the owner’s current cart with a five-minute expiry. Invalidate it when the cart or profile changes. Lock and revalidate in the placement transaction. External assistants collect human consent. The server can verify preview validity and approval steps, while the client observes the human response.
- Persist placement time and cancellation. Compute each stage from elapsed time in 30-second intervals. Allow cancellation during PLACED or ACCEPTED only. Send changes over SSE with reconnect and snapshot recovery.

## Shared group orders

- A host starts a group from a nonempty cart. Pin the restaurant and keep one authenticated owner, one delivery address and one checkout. The host can stop sharing and keep all quantities. Emptying the cart or placing the order revokes access.
- Limit invitations to two hours and 20 friends. Keep the invite in the URL fragment and store only credential digests. Scope guest cookies to the group API. Show guests the restaurant, city, eligible menu, their own items and subtotal, headcount and aggregate total. Keep addresses, chat, other participants’ details, orders and checkout credentials private.
- Apply the host’s safety rules and explicit cart limits to all additions. Also apply each guest’s declared restrictions and signed-in dietary rules at join to their own choices. Check every increase against the server catalogue and cap guest quantities at 20 per dish.
- Serialize writes on the owner record. Update only the contributor’s portion with an absolute quantity and per-guest version. Prevent edits from removing another guest’s share while open. Push host updates through SSE and refresh visible guest tabs every five seconds. Invalidate stale approvals on every cart change. Use the existing preview, confirmation and extra approval rules for the final total.

## Multi-turn orders and memory

- Match cart targets against the host’s portions. Ask for a single choice when an edit has several possible targets. The [open cases](#what-needs-work) cover gaps between this rule and observed behavior.
- Treat “anything under ₹300” as a fresh search. A correction like “no dessert, any dish under ₹300” excludes desserts for that search and its pages. An empty result retires earlier card references and pagination. With items in the cart, a browse price applies to each additional dish unless the user specifies a combined total. Keep enforcing existing hard limits on edits. A “yes” followed by a search request never authorizes checkout.
- Once the cart contains a dish, restrict Genie searches, menus, sides and pagination to that restaurant. Restart a city-wide continuation with the same filters at that restaurant. Hide incompatible historical cards without renumbering. Report missing items locally. Emptying the cart restores city-wide browsing.
- Keep search, presentation and model limits independent. REST and MCP default to 20 dishes per page with a maximum of 50. Keep complete restaurant groups together for multi-dish planning. Show twelve cards for ordinary browsing, four for explicit suggestions, and reserve up to eight slots for distinct alternatives. Keep every eligible variant reachable.
- “Show more” reuses saved filters via MCP, advances by twelve and calls no model. Persist page numbers, exact card IDs, metadata and constraints across reloads. Restaurant names open the full eligible menu with local text filtering. Select by displayed number within the active search. Keep at most eight candidates in the ordering step and twelve detailed cards in model context.
- When the user asks to add a dish and separately asks about sides, resolve the add against the displayed cards, then read the updated restaurant’s menu through MCP. Keep the side question through clarification. Show matching choices with individual prices and wait for a selection. Keep projected totals off dish cards. An explicit cart limit remains binding. The profile budget only changes ranking and checkout confirmation. A side question never authorizes checkout.
- Browse alternatives with `any_of` and reserve a card for each available term. Report specific missing-menu, closure, diet, allergen and filter reasons. Keep `dish_queries` for dishes required together at one restaurant. Fresh browsing ignores cart price and ETA limits, while active food exclusions, profile rules and explicit search filters remain in force. Cart edits still enforce the full stored limits.
- Resolve card references against the latest displayed IDs in order. Interpret named dishes as separate items with quantities. Additions increment counts. Corrections set the named quantities and preserve unrelated cart lines.
- Validate model-provided `dish_id` values against displayed cards. Keep exact dish and restaurant IDs, names, price, preparation time, delivery ETA, diet, spice, ratings and allergens in structured context. “One of each” selects distinct card IDs. When prices or names tie, show the distinguishing details and keep the candidate IDs, requested quantities, constraints and cart revision until the follow-up. Clear chat discards the pending choice.
- Use the shared MCP tool `set_cart_items` with the cart revision and operation ID. Validate all dishes together, ask before choosing between restaurants and show a fresh preview before approval.
- Build provider context from current profile, cart, limits, displayed cards, pending approval or question, up to three recent non-cancelled orders and labelled messages. Never send confirmation IDs or the saved delivery address to the model.
- After 24 unsummarized messages, fold the oldest 12 into short notes after the reply. Retry a failed chunk on a later turn. Clear chat invalidates outstanding summary writes and resets notes, cards, history, pending plans, task progress, previews, retries and the agent’s access to previous orders. Preserve the profile, cart with its safety limits and actual orders. Show earlier active deliveries only in the cart panel.

## UI standards

- Task checklist sits above Activity with completed count, running spinner, checkmarks, and paused/failed states. Persist across reloads. Activity collapses MCP tool names and hides provider/failover diagnostics.
- Palette: `#171717` background, `#222222` surfaces, `#333333`–`#383838` dividers/input borders, `#FAFAFA` primary text, `#BDBDBD`/`#8F8F8F` secondary text, `#173E76` (`--user-bubble-bg`) for user bubbles and thin rounded-rectangle frames (group cards, Preferences/Account modals, flush restaurant/rating/cuisine pill).
- **Dark buttons:** No visible border at rest or hover (`background: transparent; border: 1px solid transparent`). Hover uses `#222222` on `#171717` (`#2E2E2E` inside `#222222` surfaces). Light `.primary` / active buttons hover to `#E5E5E5`; `.menu-link` underlines transparently; `.group-start-btn` uses `rgba(255, 255, 255, 0.08)`. Inputs/selects keep `#222222` fill and `#383838` border with no focus outline or border.
- Fonts: `Plus Jakarta Sans` (`--font-display`) for headings, wordmark, and dish titles; `Inter` (`--font-sans`) for body UI. `16px` card radius, `12px` control/thumb radius, pills for controls/filters.
- Header (`60px`): cloche/sparkle logo + wordmark on left; borderless icon-only Clear chat, Preferences, and Account buttons on right. Landing omits the hero logo, shows a one-line intro, and uses 2×2 text-only prompt cards. Composer sits at `18px` bottom padding (`12px` mobile).
- Dish cards: no `#` numbering; centered title above bottom-aligned metadata; stacked price → rating → add button beside a `116×92px` placeholder (reflows below `520px`). Cart omits the desktop heading/icon and shows `Restaurant`, `Delivery address`, and `ETA` right-aligned below **Total** above the divider.
- Preferences & Account modals use `20px` padding/gaps, hidden scrollbars, `#173E76` / `#222222` cards, and `z-index: 100`. Keep previews in chat, `44px` touch targets, accessible announcements, error/retry states, and concise English/Hinglish.

## Delivery tracker

I use the points in [the brief](instructions.md) to prioritize the work. The 120 scenarios are local evidence. The judge’s 15 private tasks and actual score are unknown.

| Area | Weight | What I verified | What remains |
| --- | ---: | --- | --- |
| M1 · Auth and profile | 10 | Signup, login, logout invalidation, preference changes, fresh tokens and cross-account isolation passed. | Add public traffic limits and monitor abuse. |
| M2 · Commerce | 15 | Six cities, closed restaurants, filters, distance-based ETA, cart, cancellation and all five delivery stages through 120 seconds passed. | Repeat through the release origin after deployment. |
| M3 · MCP | 20 | Two SDK clients exercised the eight required tools locally and over HTTPS. Inspector listed all ten tools and read a fresh cart on both endpoints. | Resolve the 20 portability warnings for unconstrained output-schema properties. Inspector reported zero errors. |
| M4 · Genie | 20 | 27/28 chat cases passed. The four-turn spicy dosa, quantity, milder swap and checkout test placed exactly the previewed order. | Review exact-name handling in C26. |
| M5 · Guardrails | 15 | 20/20 chat cases and 32/32 direct MCP cases passed. The simulator detected zero constraint breaches. | Keep the new refusal and replay tests in the release checks. |
| M6 · Evaluation | 10 | All 40 supplied intents ran end to end. All 40 passed. [The README](README.md) reports calls, latency, constraints and estimated cost. | Check consistency after model or prompt changes. |
| Engineering | 10 | Frontend-only and full-server production builds, TypeScript, 85 application tests and 6 harness tests passed. Public homepage returned 200 and health returned `ok`. | Publish the complete working tree, verify both builds and rerun the hosted acceptance steps. |
| Bonus | Up to +30 | A mobile guest joined a public group, added Dal Makhani and the host saw both portions at ₹544. Ending sharing preserved the combined cart. Both local Hinglish cases passed. | Check shared edits on the planner release. Voice and time or weather suggestions remain optional. |

### Release and product checklist

- [x] G1. Local Chrome displayed the four task rows above Activity. A 390 px reload retained the completed checklist. Clear chat removed it and kept the cart.
- [x] G3. Local chat integration verified SSE cart and order changes. The hosted guest addition appeared in the host’s cart.
- [x] The public repository was created on 27 December, after the brief unlocked. A pattern scan of the working tree and reachable Git history found no matching common key formats. This scan has limited coverage.
- [x] A fresh browser session reached the public demo. The public MCP endpoint accepted an evaluation bearer token. The [release guide](DEPLOYMENT.md) includes the three-line summary.
- [ ] G2. Demonstrate reliable recall from prior orders in realistic conversations. Context includes recent orders and summarized preferences.
- [ ] Review and include all new planner, checklist, test and documentation files in the release. Confirm Vercel and Railway serve the intended revision. Test HTTPS streaming, reload, stale choices, group portions and retry after a lost response against the deployed database.
- [ ] Check provider spending controls and protect the public evaluation endpoint. OpenAI parsed the two-dosa probe correctly. Both optional free-tier providers timed out. Quota depletion is expected, but the timeouts alone do not establish the cause.
- [ ] Verify submission status separately and keep the public service and database available through 31 January. No private score or submission status is inferred from these checks.

## Original brief

Verbatim snapshot of instructions.md. The deadline and submission checklist below take precedence over earlier estimates.

```text
Your problem statement · AI Engineer · Build
Twiggy Genie: order food from any AI assistant, over MCP

How we score
⤓ Dataset
Overview
In 2026 India's food apps opened their platforms to AI assistants: users order from Claude, ChatGPT or Gemini, and the app exposes its catalogue, cart and orders as MCP tools. Twiggy, a food delivery app in 6 cities, wants the same. A user should be able to say "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian" in any MCP-capable assistant or in Twiggy's own chat, and the agent should get it right, safely, every time.

You build three pieces: a small Twiggy commerce backend, the Twiggy MCP server, and Genie, Twiggy's own web agent that uses the same MCP tools.

Architecture expected
Twiggy Commerce API: restaurants, menus, carts, orders, and an order-status simulator. Seed it from our dataset.

Twiggy MCP server: remote (Streamable HTTP), authenticated per user, exposing the tools below.

Genie web app: streaming chat, visible tool calls, a live cart panel.

Tech stack
Any. Suggested: Next.js or React; Node (Express or NestJS) or Python (FastAPI); Postgres (Neon, Supabase) or MongoDB; the official MCP TypeScript or Python SDK; Vercel AI SDK, LangGraph, OpenAI Agents SDK or Mastra for the agent; any LLM with tool calling (Gemini, Groq, OpenRouter).

You get
120 restaurants and 3,000 dishes (cuisine, veg or non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location) as JSON and CSV. 40 sample user intents with expected outcomes. Some restaurant descriptions contain prompt injections.

Dataset: download it from https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip (restaurants and dishes as JSON and CSV, the 40 intents, and a README with the fields).

Required contract (our tests use it)
Test token for our automated tests: POST /api/eval/token with a JSON profile {"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500} must create a fresh user with that profile and return {"token": "..."}, usable as the MCP bearer token.

Your GitHub repo must be public, created after the brief unlocks.

MCP tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order (returns a confirmation id), place_order (requires that confirmation id), track_order, cancel_order. MCP endpoint at /mcp with a bearer token per user; explain in the README how to get a test token.

Core requirements
Mandatory

M1 Auth and profile: sign up and log in; profile with address, diet (veg, non-veg, Jain), allergens and a default budget. Every cart and order belongs to one user.

M2 Commerce API: search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and an order lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED driven by a simulator. Closed restaurants can't take orders.

M3 MCP server: the tools above with typed input and output schemas, per-user auth, working from a real client (Claude Desktop, Cursor or MCP Inspector). place_order must never succeed without a valid, unexpired confirmation id from preview_order.

M4 Genie agent: natural-language ordering on the same tools. Multi-turn ("make it two", "swap the paneer for something less spicy"). Asks one clarifying question when the request is ambiguous. Always shows a cart preview and waits for "yes" before ordering.

M5 Guardrails in code, not just the prompt: never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.

M6 Evals: a script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls, latency and cost. Results in the README.

Good to have

G1 Streaming replies with a readable tool-call trace.

G2 Preference memory from past orders ("your usual from Meghana's?").

G3 Live order tracking pushed into the chat (SSE or WebSocket).

Bonus
Voice ordering (speech in and out). Hinglish. Group orders where friends add items from a shared link. Suggestions based on time of day or weather.

Evaluation checklist
Area	What we look for	Points
Auth and data model	Secure auth, per-user isolation, clean schema	10
Commerce API	Correct filters and ETA, lifecycle, closed-restaurant rules	15
MCP server	Schemas, auth, confirmation flow, works in a real MCP client	20
Agent quality	Multi-turn edits, clarifying questions, confirmation before ordering	20
Guardrails	Hidden tests: allergen and diet traps, budget traps, injected menu text	15
Evals	Reproducible script, honest numbers	10
Engineering	Deployment, README, ARCHITECTURE.md, code quality, tests	10
Bonus	Any bonus feature, working live	+30
Hidden tests: we connect to your MCP server and run 15 ordering tasks, including allergen traps, budget traps and injected restaurant descriptions.

Walkthrough will ask about: why the confirmation id lives in code, how your agent decides to ask versus act, one eval failure and what you changed.




Submission instructions 
Submit your project
Closes Sun 27 Dec, 11:59 PM IST. Links lock once you submit.

GitHub repository link *
https://github.com/your-username/your-repo
Public repo, created after 21 Dec, 12 AM.
Live link to your working solution *
https://your-app.vercel.app
Must work without you and stay up until 31 Jan.
What you built, in 3 lines *
What it does, how it's built, and what you'd do next.

The AI interview starts from this. 0/600
My repo is public and has a README.md and ARCHITECTURE.md. I built this myself and understand every line.
Submit project
Before you submit
Repo is public and created after the brief unlocked
No secrets in the repo or its history
Live link works in an incognito window
README.md: setup, .env.example, test logins, feature status, AI usage log
ARCHITECTURE.md: diagram, data model, trade-offs
Required endpoints and tool names kept exactly
```
