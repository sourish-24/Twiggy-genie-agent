# Twiggy Genie implementation plan

**Status — local ordering flow working, 28 December 2026.** This is the project decision record and milestone tracker. Edit only when a requirement, decision, milestone status or verified result changes. Record the reason alongside changed decisions. Keep daily notes out of this file. The complete local brief below governs acceptance. Verify its snapshot against instructions.md whenever the brief changes.

The local build uses bundled JSON, plain CSS and transactional per-user records. SQLite permits local testing without a database URL. Genie interprets intent and can select a validated dish from MCP results in a second model step. The server controls edits and approval. Recent turn checkpoints and operation IDs support retries. With no keys a limited keyword parser runs. The browser receives status and cart changes through SSE. Card adds and quantity changes share one optimistic queue to preserve click order. Checkout waits for the confirmed cart revision. See ARCHITECTURE.md for implementation details and the remaining differences from the target design.

I verified the production build, 68 application tests, six simulator checks, two isolated MCP clients and a four-turn order with edits and approval. I also verified authenticated tool discovery and a cart read with MCP Inspector locally. Neon PostgreSQL passed signup, checkout and group-order checks. Explicit non-veg searches now filter by dish type before ranking. Chrome verification covered optimistic adds, rapid quantity changes, budget rollback, mobile control alignment, alternative dish searches, duplicate-card clarification, and mixed add-and-browse requests with capped and uncapped carts across reloads. Pagination checks covered 12 distinct MCP results, a later-page cart edit after reload and a phone-sized searchable menu. The public endpoint still needs an MCP Inspector check.

Genie helps users choose food available in their city, understand the total and ETA, edit a shared cart across clients and approve the exact order. Every recommendation must map to real catalogue IDs. Keep recommendations short, let users browse all matches in pages and keep the cart and next action visible.

## Architecture decision

Railway infrastructure lives in [the Railway TypeScript configuration](.railway/railway.ts). Apply it with the Railway CLI separately from Git deployments. It preserves the production build and start commands and checks /api/health with a 120-second timeout. Railway retains ownership of all environment variables.

Use one TypeScript repository with pnpm, Next.js App Router, React, plain CSS, Lucide, Zod, the official MCP SDK and Postgres.js. Vercel builds the UI pages and proxies /api/* and /mcp to Railway. Railway serves the API, SSE, Genie and MCP with Neon PostgreSQL. Keep browser requests same-origin. Use the full Next.js server with SQLite for offline testing. See [the deployment guide](DEPLOYMENT.md).

- Genie → official MCP TypeScript client → Streamable HTTP /mcp → authenticated tool handlers → commerce service → PostgreSQL. External assistants enter at /mcp. REST handlers call the same service. UI cart edits use the same validation and invalidate previews.
- Use Vercel AI SDK Core for individual model steps and UI streaming. Own the bounded loop and checkpoints in TypeScript. A single ordering flow needs explicit approval gates, recoverable tool results and interchangeable model calls. LangGraph offers built-in checkpoints and interrupts at the cost of another state model to maintain. Revisit it if workflows branch into multiple durable parallel tasks. Google ADK and OpenAI Agents SDK would still require testing cross-provider history translation and transactional checkout.
- Filter the bundled catalogue server-side before paging. Rank eligible dishes by request fit, restaurant and dish rating, ETA and price with stable ID tie breaks. Interleave restaurants, favor different dishes in general browsing and honor explicit cheapest or fastest requests. Explain matches from verified fields.
- References include [AI SDK loop control](https://ai-sdk.dev/docs/agents/loop-control), [LangGraph persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence) and [OpenRouter integration](https://openrouter.ai/docs/guides/community/vercel-ai-sdk).

## Agent state and failover

1. I rely on OpenAI as my only paid model provider. Configure OPENAI_API_KEY and OPENAI_MODEL on the server. I use Google Gemini and OpenRouter only for free-tier usage, so quota exhaustion is expected. With optional credentials configured, Genie tries Google, then OpenAI, then OpenRouter. Leave both optional keys unset for OpenAI-only operation. Verify free model eligibility and spending limits with each provider. Keep secrets out of browser bundles, traces and Git.
2. Serialize turns per conversation. Persist user ID, turn ID, messages, normalized constraints, pending question, selected IDs, cart revision, preview reference, approval stage, tool operations and results in Postgres. Reload authoritative cart and profile on resume. Keep provider-specific reasoning and signatures out of shared history. Render completed actions as structured facts for a fresh provider request.
3. Apply a timeout per model attempt and disable SDK retries. Fall through to healthy providers after a failure, honor Retry-After and stop on policy refusal. A separate end-to-end deadline remains a follow-up.
4. Validate a complete tool request before execution. Record a stable operation ID before dispatch. Commit each mutation and its result atomically using a unique user/operation key. On uncertain delivery, reconcile by operation ID before another action. Reuse committed results after a crash. For additive edits prefer absolute target quantities and expected cart revision. Enforce a unique order per preview. Never resubmit a completed mutation as a new operation during recovery.
5. Stream tool activity during execution, then the server-composed answer. Cap at eight tool calls per turn. Save progress for retries. Record available provider usage and failure metadata. Pricing and failed-attempt usage remain incomplete.
6. Test failover before the first token, mid-stream, after adding an item, after preview, after a lost checkout response and after a process restart. Verify quantity, user, constraints, approval stage and order count. Exercise both provider transitions and total outage.

## Commerce and API standards

- Use shared Zod schemas for REST, MCP, agent tools and UI types. Keep external contract names exactly as specified below. Use snake_case on the wire, camelCase in TypeScript and snake_case in SQL. Return structured errors with code, message and actionable details. Use correct HTTP statuses for REST and MCP tool errors for business failures. Validate boundaries, cap quantities and paginate menus.
- Use scrypt password hashes, HttpOnly cookies and server-side bearer token digests. Derive ownership from authentication. Public auth, evaluation and chat rate limits remain open. Test clients use the required eval token endpoint.
- Seed JSON idempotently, verify CSV parity, IDs, foreign keys and counts. Preserve R001 and D0001. Treat restaurant text as untrusted. Omit free-form descriptions from model inputs, escape displayed text and never derive permissions, addresses or approvals from catalogue content.
- Keep account identifiers, password hashes and token digests in twiggy_users. Store the profile, cart, group, preview, orders and chat checkpoints in one transactional JSON record per owner. Keep the catalogue in bundled JSON. Normalize growing histories in a later migration.
- Use integer rupees throughout for this dataset and show ₹ totals. Assume zero fees. Store UTC timestamps and show local IST. Use is_open as authoritative. ETA uses the longest prep time in the cart plus rounded-up Haversine travel at an assumed 20 km/h. Use documented city centres for city-only profiles and saved coordinates when available. Label estimates.
- Apply profile and request restrictions together. veg allows veg, jain requires veg and jain_friendly, eggetarian allows veg and egg, nonveg permits all three. Normalize allergen aliases and reject conflicts at add, edit, preview and placement. Ask about unknown restrictions. Never claim verified kitchen safety. Enforce explicit price and ETA limits. Ask before exceeding the default budget and bind any override to the current total. Never silently substitute an unavailable dish.
- Ask one focused question when an edit lacks a referent or a choice materially affects the order. Persist the pending question. For a specific feasible order, prepare the cart and show a server-rendered preview with items, quantity, address, total and ETA. Stop the loop. Only a subsequent affirmative user turn for that preview unlocks placement in Genie. Above ₹2,000 require a second distinct approval. Expose the additional approval stage through MCP and reject ordinary placement until it completes.
- Issue a random single-use confirmation_id bound to owner, cart revision, address, profile revision, prices and total with a five-minute expiry. Lock and revalidate in the placement transaction. Invalidate on edits. External assistants collect human consent. The server can verify preview validity and approval steps, while the client observes the human response.
- Persist placement time and cancellation. Compute each stage from elapsed time in 30-second intervals. Allow cancellation during PLACED or ACCEPTED only. Send changes over SSE with reconnect and snapshot recovery.

## Shared group orders

- A host starts a group from a nonempty cart. Pin the restaurant and keep one authenticated owner, one delivery address and one checkout. The host can stop sharing and keep all quantities. Emptying the cart or placing the order revokes access.
- Limit invitations to two hours and 20 friends. Keep the invite in the URL fragment and store only credential digests. Scope guest cookies to the group API. Show guests the restaurant, city, eligible menu, their own items and subtotal, headcount and aggregate total. Keep addresses, chat, other participants’ details, orders and checkout credentials private.
- Apply the host’s safety rules and explicit cart limits to all additions. Also apply each guest’s declared restrictions and signed-in dietary rules at join to their own choices. Check every increase against the server catalogue and cap guest quantities at 20 per dish.
- Serialize writes on the owner record. Update only the contributor’s portion with an absolute quantity and per-guest version. Prevent edits from removing another guest’s share while open. Push host updates through SSE and refresh visible guest tabs every five seconds. Invalidate stale approvals on every cart change. Use the existing preview, confirmation and extra approval rules for the final total.

## Multi-turn orders and memory

- Resolve direct removals against current cart IDs by name and unit price without a model call. During sharing, subtract only the host’s portions and enforce guest minimum quantities in commerce. After sharing ends, edit the combined cart by dish and price. “Remove one” decrements a single portion. Ask for a price or numbered option when ambiguous and invalidate that choice if the cart changes. Use MCP to edit and preview the remaining cart before checkout.
- For unclear removal wording, send only the current request, host and guest item facts, last host addition and active removal choices to the model. Validate the returned ID against host portions and compute quantities in code. Keep food exclusions and limit overrides separate. Ask for separate instructions on compound removals before making any change.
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
- After 24 unsummarized messages, fold the oldest 12 into short notes after the reply. Retry a failed chunk on a later turn. Clear chat invalidates outstanding summary writes and resets notes, cards, history, previews, retries and the agent’s access to previous orders. Preserve the profile, cart with its safety limits and actual orders. Show earlier active deliveries only in the cart panel.

## UI standards

- Activity shows the active agent step while waiting and a collapsible history with exact MCP tool names. Keep provider attempts and failover diagnostics out of the visible trace and available for evaluation.

- Use #171717 for the entire app background, #222222 for raised surfaces, #333333 for borders, #FAFAFA for primary text and #BDBDBD for secondary text. Use #173E76 (`--user-bubble-bg`) for sent user message bubbles with #FAFAFA text (updated from #303030 for clearer contrast between user and assistant messages). Use a light primary button with dark text. Reserve color for errors, warnings and success with visible labels.
- Use one sans-serif family, 16px body, 14px metadata and 24px headings. Use a 4px spacing grid, 16px card radius, 12px control radius and full pills for filters and quick replies. Keep borders thin and surfaces flat.
- Desktop uses a centered conversation with a live cart alongside. Mobile uses a single column with a sticky composer and a cart sheet showing count and total on its trigger. Keep the preview in chat. Use shared Button, Pill, Input, DishCard, ToolTrace, CartPanel, OrderPreview and OrderStatus components. Render prices, quantities and ETA from server results.
- Provide keyboard navigation, visible focus, 44px touch targets, accessible status announcements and loading, empty, error and retry states. Collapse tool details behind readable action summaries. Hide tokens, confirmation secrets and private reasoning. Use concise English and mirror Hinglish when requested.

## Delivery tracker

- [x] Local split deployment rehearsal. Frontend-only and full server production builds passed. Separate processes verified the frontend proxy, allowed and denied origins, database health, authentication, SSE, all eight MCP tools and quick commerce checks using SQLite. See [DEPLOYMENT.md](DEPLOYMENT.md).
- [ ] Publish a new public GitHub repository. Connect Railway and Vercel, configure Neon and the trusted frontend origin, then repeat the acceptance checks over HTTPS. Keep the service up through 31 January.

Every unchecked item is planned. Check only after the stated evidence exists. Prioritize the mandatory path before bonus work.

- [x] Local integration. Verified all required MCP tools and user isolation through the official SDK, streaming status changes, replay protection and a multi-turn live provider order. See README.md for commands and results.

- [x] M1. Verified signup, login, logout invalidation, profile changes, fresh evaluation tokens, cross-user cart and order isolation locally.
- [x] M2. Verified the shared HTTP and MCP commerce service with the bundled 120 restaurants and 3,000 dishes. `npm run test:m2` checked all six cities, nine closed restaurants, all five filters, distance-based ETA, menu, cart, confirmation replay and the full 120-second order simulator. The chat parser now forwards cuisine and minimum restaurant rating. Cards display the restaurant rating used for filtering.
- [x] M3 local contract. `npm run test:mcp` verified all eight required tools with two authenticated SDK clients, input/output schemas, isolation and replay. Tests also cover expired and stale previews.
- [ ] M3 external validation. Deploy /mcp and verify using MCP Inspector, Claude Desktop or Cursor.
- [x] M5 local guardrails. Verified direct diet and allergen conflicts, explicit limits, second approval above ₹2,000 and removal of untrusted restaurant descriptions.
- [x] M4 + G1 local flow. MCP chat, cart edits, clarification, approvals and streamed activity are implemented. Repeat mobile and desktop checks after deployment, including provider failure.
- [x] M6 local evaluation. The latest OpenAI-only run passed 119 of 120 cases, including 39 of 40 supplied intents. See README.md for latency, tool usage and cost.
- [ ] M6 cost and release run. Verify account pricing and incomplete provider usage. Run the suite against the release URL and record the new results separately.
- [x] Bonus group orders, local verification. One host and two separate Chrome guest sessions passed on SQLite and Neon PostgreSQL, including a phone-sized guest, same-dish additions, live attribution, reload, removal, link revocation and host checkout. Verify again on the public release URL.
- [x] G3 local SSE. Cart revisions, order changes, cancellation and preview updates passed the local proxy test.
- [ ] G2 and remaining bonuses. Prior orders are included in context. Revalidate recall, Hinglish and time-of-day suggestions on the live service. Voice remains optional.
- [ ] Release. Complete every submission item below, verify the public endpoint from a clean client and check links before locking submission. Record actual results and feature status in README.md.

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
