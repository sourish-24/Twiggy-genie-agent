# Twiggy Genie, from the brief to a delivered order

[Step 1 · The brief](#step-1--what-were-we-asked-to-build) · [Step 2 · The design](#step-2--how-did-we-build-it) · [Worked order](#2-follow-one-order) · [Checkout](#9-how-checkout-works) · [Tests and results](#14-how-we-know-it-works) · [Reading route](#16-where-to-start-in-the-code)

I verified this walkthrough against the local plan → execute → verify build on 30 December 2026. [The release checklist](IMPLEMENTATION_PLAN.md#delivery-tracker) separates hosted checks from the new planner tests. The diagrams are editable Mermaid blocks. Open this file in GitHub's Markdown preview to render them. The tables and examples also work in plain text.

## Step 1 · What were we asked to build?

[The project brief](instructions.md) asks for a food-ordering service that a person can use through **Twiggy's own chat or any compatible AI assistant**. The customer should be able to express several requirements in one sentence and change their mind during the conversation.

> “Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.”

A useful answer must refer to food that actually exists, is available in the customer's city, meets the constraints and can be ordered at the quoted price. Even the word “order” only authorizes preparing a cart. The customer must see the proposed purchase before approving it.

```mermaid
flowchart TD
    U["Customer asks for food"] --> A{"Which assistant?"}
    A --> G["Genie web chat"]
    A --> E["External MCP client"]
    G --> M["Twiggy MCP server"]
    E --> M
    M --> C["Commerce rules and catalogue"]
    C --> R["Eligible dishes or a reason none fit"]
    R --> P["Edit and review the cart"]
    P --> Y{"Customer approves?"}
    Y -->|No| P
    Y -->|Yes, including any extra approval| O["Create and track a simulated order"]
```

The brief divides this into three pieces. The **commerce API** owns restaurants, menus, carts, orders and delivery simulation. The **MCP server** publishes those operations as named, typed tools over Streamable HTTP. MCP means Model Context Protocol. It lets a client discover what it can call and which fields to send. **Genie** is Twiggy's own client, with chat, a readable tool trace and a live cart. The brief allows a choice of languages, frameworks, databases and model providers.

### Mandatory requirements and scoring

| Brief | What the evaluator expects | Where to check it | Points |
|---|---|---|---:|
| M1 · Accounts | Sign up, sign in, save address, diet, allergies and budget. Isolate every user's cart and orders. | [Account and state storage](lib/store.ts), [HTTP handlers](app/api/%5B...path%5D/route.ts) | 10 |
| M2 · Commerce | Filter by cuisine, diet, price, rating and ETA. Serve menus, manage carts, reject closed restaurants and simulate five order stages. | [Commerce](lib/commerce.ts), [HTTP checks](scripts/commerce-check.mjs) | 15 |
| M3 · MCP | Authenticate each user, publish eight typed tools, work with a real client and require a valid, unexpired preview ID for placement. | [MCP route](app/mcp/route.ts), [SDK client check](scripts/mcp-check.mjs) | 20 |
| M4 · Genie | Handle natural language, follow-ups, substitutions and quantity changes. Ask one focused question when ambiguous. Show the cart and wait for approval. | [Agent](lib/agent.ts), [turn state](lib/turn.ts), [chat UI](app/page.tsx) | 20 |
| M5 · Guardrails | Enforce diet and allergy rules in code, ignore malicious restaurant text and ask again above ₹2,000. The brief also flags budget traps. | [Validation and checkout](lib/commerce.ts), [adversarial cases](scripts/hidden/mcp.mjs) | 15 |
| M6 · Evaluation | Exercise at least 25 supplied intents end to end. Report success, violations, tool calls, latency and cost in the README. | [Simulator](scripts/hidden/README.md), [results](README.md) | 10 |
| Engineering | Deployment, setup instructions, architecture, data model, trade-offs, code quality and tests. | [Architecture](ARCHITECTURE.md), [deployment](DEPLOYMENT.md), [tests](tests/) | 10 |

The base rubric totals **100 points**. The brief lists up to **30 bonus points** for live bonus features and describes **15 private ordering tasks**. These are scoring criteria. The local test counts below do not establish an official score.

### The public contract

The evaluator can start without a browser login. Each `POST /api/eval/token` with a profile like this creates a fresh account.

```json
{
  "diet": "veg",
  "allergens": ["peanut"],
  "city": "Bengaluru",
  "budget": 500
}
```

The response is `{"token":"<new token>"}`. The client sends `Authorization: Bearer <new token>` to `/mcp`. The four profile diets are `veg`, `jain`, `eggetarian` and `nonveg`. The [tool table below](#6-the-api-and-the-ten-mcp-tools) lists the eight exact names and two additions.

The [dataset](twiggy_genie_v1/README.md) supplies 120 restaurants across six cities, 3,000 dishes, 40 sample intents with expected outcomes and malicious instructions embedded in some descriptions. The original restaurant and dish IDs must remain usable by external tests.

### Optional features and submission conditions

| Requested feature | Evidence in this revision |
|---|---|
| G1 · Stream replies and show tool calls | A live checklist appears above Activity as each step runs. The completed answer is emitted in word-sized chunks. |
| G2 · Remember preferences | Partial. Recent orders and summarized conversation notes can inform a request. There is no guaranteed “usual order” lookup. |
| G3 · Push order progress | The browser receives server-sent events and refreshes its state. |
| Bonus | Shared group orders have a dedicated guest page. Some Hinglish commands work. Voice input/output and dedicated weather or time-of-day recommendations are absent. |

The submission checklist calls for a public repository created after 21 December at midnight, a working incognito-accessible deployment kept online through 31 January, a three-line summary within 600 characters, setup and test access, an AI usage log, feature status, architecture documentation and no secrets in history. It lists 27 December at 11:59 PM IST as the closing time. Repository contents alone cannot establish public availability, submission status or uptime.

## Step 2 · How did we build it?

| Start here | Then follow the request | Finally check the result |
|---|---|---|
| [1. Architecture](#1-one-commerce-implementation-several-ways-in) | [6. API and MCP](#6-the-api-and-the-ten-mcp-tools) | [11. Memory](#11-how-the-conversation-remembers-things) |
| [2. Worked order](#2-follow-one-order) | [7. Search and safety](#7-how-search-and-safety-work) | [12. Tracking](#12-order-tracking-and-the-two-clocks) |
| [3. Tech stack](#3-languages-libraries-and-runtime) | [8. Agent decisions](#8-how-genie-decides-to-ask-or-act) | [13. Group orders](#13-how-friends-can-share-one-cart) |
| [4. Data and accounts](#4-catalogue-account-and-data-model) | [9. Checkout](#9-how-checkout-works) | [14. Tests and results](#14-how-we-know-it-works) |
| [5. Browser](#5-what-the-browser-does) | [10. Retries](#10-why-a-retry-does-not-have-to-repeat-an-order) | [15. Deployment](#15-local-development-and-production) · [16. Code tour](#16-where-to-start-in-the-code) |

### 1. One commerce implementation, several ways in

The main design decision was to put the purchasing rules in one TypeScript function, [`execute()`](lib/commerce.ts). A browser button, Genie's MCP client and an external assistant can request the same change. The server recalculates the result from the authenticated user's state and the catalogue.

```mermaid
flowchart TD
    B["Browser · app/page.tsx"] -->|POST /api/chat| G["Genie · lib/agent.ts"]
    B -->|Cart buttons| R["REST · /api/tool_name"]
    G <-->|Structured predictions| L["Configured model provider"]
    G -->|SDK client over HTTP| M["POST /mcp"]
    X["External assistant"] -->|Bearer token| M
    F["Friend · /group"] --> H["Restricted group handlers"]
    R --> C["lib/commerce.ts · execute"]
    M --> C
    H --> C
    C --> D["Bundled catalogue"]
    C --> S["User state via lib/store.ts"]
    G -->|Turn checkpoints| S
    S --> DB[("SQLite or PostgreSQL")]
    DB --> E["GET /api/events"]
    E -->|Change notices| B
```

The arrows show logical dependencies. The route or group handler opens the read or transaction and passes a state object to `execute`. That function has no database connection of its own. Genie also reads snapshots and saves conversation progress directly through the store.

| Decision | What it buys us | What it costs |
|---|---|---|
| Genie calls the real HTTP MCP endpoint | The same schemas, authorization and tool errors are exercised by both kinds of assistant. | Even a local turn pays transport and authentication overhead. |
| Code owns the workflow, with models for interpretation and selection | Common commands work offline and approval has an explicit rule. | Language variants need parsing, fallbacks and regression tests. |
| Bundle the small catalogue and keep mutable data in SQL | A fresh run has the exact supplied IDs without an import job. | Catalogue changes require a new build. Filtering scans in-memory data. |
| Serialize each customer's state in one row | Cart edits, approval consumption and order creation can commit together. | A growing history makes reads and writes larger. Cross-user reporting is harder. |
| Derive delivery status from elapsed time | No background job is needed to move demo orders forward. | Delivery follows a fixed demonstration clock, independent of the ETA. |

### 2. Follow one order

I started with one Jeera Rice (`D1806`, ₹272) from Tadka Cafe 73 in Bengaluru. In a fresh Chrome session I asked **“Remove Jeera Rice and add two ₹272 Dal Makhani”**. The current cart tells Genie which restaurant to use. The ₹272 identifies the price of each replacement.

```mermaid
sequenceDiagram
    actor U as Customer
    participant G as Genie
    participant L as Planner model
    participant M as MCP tools
    participant S as Saved state
    U->>G: Remove Jeera Rice and add two ₹272 Dal Makhani
    G->>S: Snapshot cart, profile, limits, cards and conversation
    G->>L: Request an ordered plan
    L-->>G: Remove rice, then add two dal at ₹272 each
    G-->>U: Check Jeera Rice to remove
    G->>M: get_menu for R073
    M-->>G: Eligible menu includes D1807
    G-->>U: Find 2 × Dal Makhani (₹272) to add
    G->>M: set_cart_items with D1806 = 0 and D1807 = 2
    M->>S: Verify and save both quantities together
    G-->>U: Save cart changes
    G->>M: preview_order
    M-->>G: ₹544, 48 min, City centre and confirmation ID
    G->>S: Save latest tasks, reply and shown preview reference
    G-->>U: Review the updated order and ask for approval
```

**What appeared on screen.** The four rows sat above Activity. I observed a pending list and a running and completed update for each row. That made nine task snapshots. The three actual tools were `get_menu`, `set_cart_items` and `preview_order`. No order existed at this point. The completed list survived a mobile reload. Clear chat kept the two Dal Makhani and removed the checklist.

**What could have gone wrong.** Changing the unit price to ₹999 produced no match and left the original rice in place. With two ₹341 Jeera Rice lines, “#2” removed only the second and left a ₹885 preview. Replaying the successful turn by ID used no new tool calls. [The planner tests](tests/tasks.test.ts) also simulate losing a response after the server has committed a change.

**Approval is separate.** A ₹544 cart on the default ₹500 budget needs two affirmative turns after the preview. A hard limit set in chat is enforced before the edit. Confirming checkout cannot silently lift it. See [checkout](#9-how-checkout-works).

### 3. Languages, libraries and runtime

Versions below come from [package.json](package.json) and [pnpm-lock.yaml](pnpm-lock.yaml). They describe this checkout.

| Technology | How Twiggy uses it |
|---|---|
| Node.js 24, pnpm 11.25.0 | Node runs the server and scripts and supplies built-in crypto, SQLite, streams and tests. pnpm installs the locked dependencies. |
| TypeScript 7.1.2, TSX, JavaScript modules | Application and server logic use `.ts`. React markup uses `.tsx`. Most integration and scoring scripts use `.mjs`. [tsconfig.json](tsconfig.json) enables strict checks, JSON imports and type checking without emitting files. |
| Next.js 16.5.3 with App Router and Webpack | Maps page files to screens and `route.ts` files to HTTP endpoints. The dev and build scripts select Webpack explicitly. |
| React and React DOM 19.3.1, plain CSS, Lucide React | Hooks manage browser state and streams. CSS handles layout and responsive behavior. Lucide provides interface icons. |
| Official MCP TypeScript SDK 1.32.3 | Implements the Streamable HTTP client in Genie and the server that registers and dispatches tools. |
| Zod 4.6.7 | Validates runtime values such as profiles, tool arguments, model predictions and guest edits. TypeScript types alone disappear at runtime. |
| Vercel AI SDK `ai` 7.1.20, `@ai-sdk/google`, `@ai-sdk/openai`, `@ai-sdk/openai-compatible` | `generateText` and `tool` collect structured predictions. The compatible adapter connects to OpenRouter. |
| SQL, `postgres` 4.3.0, `node:sqlite` | Postgres.js runs SQL against PostgreSQL. Local SQLite uses Node's synchronous driver. Both use the same table shape. |
| `node:test`, `node:assert/strict`, `tsx`, Prettier, `@types/*` | Test execution, assertions, TypeScript loading, formatting and editor/compiler types. |
| Railway CLI, `@neon/config` | Describe hosting and database branch settings. `drizzle-orm` and `@neon/env` are declared dependencies. The runtime store executes SQL directly. |

### 4. Catalogue, account and data model

[restaurants.json](twiggy_genie_v1/restaurants.json) and [dishes.json](twiggy_genie_v1/dishes.json) are imported at startup. The CSV files are alternate copies. [intents.json](twiggy_genie_v1/intents.json) supplies evaluation inputs, separate from live search. Each restaurant has 25 dishes. In this data, 111 restaurants are open and nine are closed.

```mermaid
flowchart TD
    R["Restaurant JSON · id, city, cuisine, coordinates, is_open"] -->|restaurant_id| D["Dish JSON · id, diet, spice, allergens, price, prep"]
    U["SQL table twiggy_users"] --> I["id, email, password hash, token digest"]
    U --> J["data · serialized State"]
    J --> P["Profile and cart limits"]
    J --> C["Cart quantities, revision and preview"]
    J --> O["Order snapshots"]
    J --> T["History, suggestions, pending questions and memory"]
    J --> W["Turn checkpoints and operation results"]
    J --> H["Optional group and member portions"]
    C -.->|Lookup by dish ID| D
    H -.->|Shares of cart quantities| C
```

Only `twiggy_users` is a SQL table here. [`State` in store.ts](lib/store.ts) describes the JSON in its `data TEXT` column. A live cart is a compact map like `{"D1807":2}`. To display it, the server looks up each dish, rechecks eligibility and calculates prices and ETA. An order copies item details, quantities, address, total, ETA and placement time so the original purchase can be tracked after the cart is cleared.

**Account creation and login.** The [API router](app/api/%5B...path%5D/route.ts) handles signup, login, demo and evaluation accounts. Email addresses are lowercased. Passwords must be 8–128 characters. `account()` derives a salted scrypt hash with the user UUID and uses a timing-safe comparison on login. Demo creates a vegetarian Bengaluru user. Evaluation and demo users do not need email or password.

**Session ownership.** The browser receives an HttpOnly, SameSite=Lax `twiggy` cookie, marked Secure on HTTPS or Railway. The evaluation endpoint returns the raw token to the caller. The database stores a SHA-256 digest. Each login replaces the active token, so the previous session stops working. Logout revokes the cookie's token. A normal commerce request cannot select another account by supplying a user ID.

**Profile changes.** The defaults are ₹500, no allergens and “City centre”. Diet, allergens or delivery location can change only after emptying the cart. A budget-only change keeps the conversation and cart but invalidates approval. Address changes redact the old address in saved history. The profile accepts coordinates, but typing a street address alone does not geocode it.

**Persistence.** `DATABASE_URL` selects PostgreSQL with a pool of up to four connections. Otherwise the local database is `TWIGGY_DB` or `twiggy.sqlite`. If a Neon branch ID or Railway service ID is present without a database URL, startup fails to prevent an unintended local database. `readState` uses a plain read. `transact` uses PostgreSQL `SELECT ... FOR UPDATE` or SQLite `BEGIN IMMEDIATE` and rolls back on error.

### 5. What the browser does

Start with [app/layout.tsx](app/layout.tsx) for the page title, global stylesheet and document shell. [app/page.tsx](app/page.tsx) is a React client component because it needs forms, click handlers, streaming responses and browser APIs.

1. **Open the app.** `refresh()` posts to `/api/state`. A successful response restores the profile, cart, orders, messages, suggestions, latest task rows and approval state. Without a usable session the welcome screen offers demo, signup and login.
2. **Send a message.** `send()` includes the text, a new `turn_id` and the cart and chat versions currently on screen. It decodes a stream of newline-delimited JSON (NDJSON). Each line is a separate event. [TaskChecklist](app/task-checklist.tsx) renders incoming task snapshots above Activity and shows pending, running, done, paused or failed steps. [activity.ts](app/activity.ts) turns tool names into labels such as “Checking the menu”. Provider attempt details stay out of the visible activity list.
3. **Show the result.** The page loads saved state again after the stream. [dish-card.tsx](app/dish-card.tsx) renders diet, spice, restaurant rating, cuisine, ETA, price, allergens and Jain markers. `SearchableMenu` filters an already retrieved menu locally. [style.css](app/style.css) covers the chat, resizable cart, mobile panels and reduced motion.
4. **Edit by clicking.** [cart.ts](app/cart.ts) calculates what the cart should look like immediately. The server still decides what gets saved. Review and chat wait for pending edits. A failed sync exposes a retry control.

```mermaid
flowchart TD
    K["Click Add or change quantity"] --> P["Show projected cart immediately"]
    P --> Q["Queue edit with operation ID"]
    Q --> W["Send first edit with last confirmed revision"]
    W --> V{"Server accepted it?"}
    V -->|Yes| S["Keep returned cart and revision"]
    S --> N{"More queued edits?"}
    N -->|Yes| W
    N -->|No| D["Reconcile notices and allow review"]
    V -->|No| F["Restore last confirmed cart and discard dependent edits"]
    F --> R["Reload /api/state"]
    R --> D
```

For example, two quick plus clicks can display a quantity of three before the first response arrives. If the change from one to two breaks the budget, the second edit was calculated from a cart that never existed on the server. Dropping it prevents a later write from restoring that invalid projection.

### 6. The API and the ten MCP tools

[The catch-all POST handler](app/api/%5B...path%5D/route.ts) reads the path following `/api/`. When an Origin header is present it checks the request's own origins and configured frontend. It routes account, group and chat requests separately, then dispatches commerce actions by name.

| HTTP endpoint | Purpose |
|---|---|
| `POST /api/signup`, `/api/login`, `/api/logout`, `/api/demo`, `/api/eval/token` | Create or end sessions and provision fresh users. |
| `POST /api/profile`, `/api/state` | Update preferences or read the browser snapshot. The snapshot exposes a Boolean for an active shown preview. |
| `POST /api/chat`, `/api/chat/clear` | Run one streamed turn or clear conversation state. |
| `POST /api/group/{start,close,view,join,edit}` | Manage the host's invitation and restricted guest actions. |
| `POST /api/<tool_name>` | Run a commerce operation with a cookie or bearer token. |
| `POST /mcp` | Accept MCP protocol messages with a bearer token. |
| `GET /api/events`, `GET /api/health` | Stream change notices or check database access. |

[app/mcp/route.ts](app/mcp/route.ts) verifies the bearer token before creating an SDK server. It registers the shared [Zod input schemas](lib/commerce.ts) with output schemas for searches, menus, carts, previews and orders. Streamable HTTP is configured for JSON responses without a persistent MCP transport session. User state survives between calls because it lives in SQL.

| Tool | Main input and effect | Access |
|---|---|---|
| `search_restaurants` | Optional filters, sort and page. Returns restaurant groups, ranked dish IDs, counts, continuation offset and reasons for unavailable options. | Read |
| `get_menu` | `restaurant_id` and optional filters. Lists eligible dishes at that restaurant. | Read |
| `add_to_cart` | Increment a `dish_id` by `quantity`, default one. | Write |
| `view_cart` | Empty input. Rebuild items, total, ETA, revision and budget flag. | Read |
| `preview_order` | Review a nonempty cart and issue a fresh five-minute `confirmation_id`. | Write |
| `place_order` | Validate that ID. Return an extra approval request or create the order. | Write |
| `track_order` | Look up an owned `order_id` and derive its current status. | Read |
| `cancel_order` | Mark an owned order cancelled while still eligible. | Write |
| `update_cart_item` · added | Set an absolute quantity, remove with zero or swap using `replacement_id`. | Write |
| `set_cart_items` · added | Set 1–10 distinct lines together using absolute quantities from 0 to 100. Zero removes a line. Require `expected_revision` and a UUID `operation_id`. Preserve other lines and guest shares. | Write |

An MCP success contains both JSON text and `structuredContent`. Tool failures have `isError` and a reason. An unauthenticated MCP request receives HTTP 401. REST returns ordinary JSON with HTTP error statuses. Both paths use `readOnlyTools` to choose between `readState` and `transact`.

For the rice replacement in section 2, the `items` array in `set_cart_items` is `[{"dish_id":"D1806","quantity":0},{"dish_id":"D1807","quantity":2}]`. The server also sends the expected cart revision and an operation UUID.

Here is a separate `search_restaurants` example for spicy vegetarian food under ₹300 within 30 minutes. With peanut already in the profile, the extra `exclude` list can be empty.

```json
{
  "query": "",
  "match_cart": false,
  "exclude": [],
  "max_price": 299,
  "max_eta": 30,
  "min_spice": 4,
  "sort_by": "recommended",
  "veg": true,
  "jain": false,
  "limit": 12
}
```

### 7. How search and safety work

[lib/commerce.ts](lib/commerce.ts) builds a restaurant lookup and a dish lookup. It drops `description` when constructing the restaurant map. A malicious description asking the assistant to change the address or pre-approve checkout never enters the normal restaurant results. [memory.ts](lib/memory.ts) separately selects which dish fields enter model context.

```mermaid
flowchart TD
    Q["Search terms and profile"] --> A["Validate input and normalize exclusions"]
    A --> B["Scope to city and optional restaurant"]
    B --> C["Match dish, restaurant or cuisine"]
    C --> D["Require open restaurant"]
    D --> E["Apply diet and allergen checks"]
    E --> F["Filter cuisine, spice, rating, price and ETA"]
    F --> G{"Eligible results?"}
    G -->|No| X["Explain the failed condition"]
    G -->|Yes| H["Rank and paginate"]
    H --> I["Return grouped dishes and ranked IDs"]
    I --> J["Recheck the chosen ID on a cart write"]
```

**City and availability.** The six supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. The supplied `is_open` flag controls availability. The simulator does not calculate opening hours from the wall clock. A known dish keyword matches dish names, so a restaurant named after a dosa cannot make every item on its menu match “dosa”.

**Diet and allergies.** The checker runs again on direct dish IDs. A client cannot make a blocked item eligible by skipping search.

| Saved profile | Permitted dish types before additional filters |
|---|---|
| `jain` | Vegetarian and explicitly `jain_friendly` |
| `veg` | Vegetarian only |
| `eggetarian` | Vegetarian or egg |
| `nonveg` | Vegetarian, egg or non-vegetarian. An explicit non-veg search narrows results to meat dishes. |

The catalogue labels peanut, tree nut, gluten, egg, soy, dairy and shellfish. Aliases include milk → dairy and shrimp → shellfish. The server combines profile allergens, saved cart exclusions and supplied exclusions. Unknown allergen labels block searches, menus and cart mutations. This is a check against the dataset's labels. It cannot verify unlisted ingredients or kitchen cross-contact.

**Price and time.** `max_price` and `max_eta` are inclusive tool filters. Genie converts “under ₹300” to 299 and “within ₹300” to 300. A fresh browse with food already in the cart normally treats price as a per-dish filter. A request for the whole total subtracts what is already in the cart. A committed `max_total` is checked against every line together.

```text
distance_km = Haversine(restaurant coordinates, supplied coordinates or city centre)
travel_min  = ceil(distance_km × 3)       # assumed speed of 20 km/h
dish_eta    = prep_minutes + travel_min
cart_eta    = maximum dish_eta           # the dishes share one restaurant
cart_total  = sum(unit price × quantity)  # integer rupees, no extra fees
```

**Alternatives and combinations.** “Rice or paratha” uses `any_of` so either can match, with explanations for missing alternatives. “Rice and paratha” as a joint order can use `dish_queries` to require a restaurant that supplies both. The latter paginates complete restaurant groups so variants stay together.

**Ranking and pagination.** Explicit cheapest or fastest sorting takes priority. The recommendation path considers preferred alternatives, exact names, positions within each restaurant, restaurant and dish ratings, ETA, price and stable IDs. General browsing interleaves restaurants and favors variety. The tool defaults to 20 results and caps a page at 50. Genie normally requests 12, or four for a short recommendation list. Full menus are separate.

[results.ts](lib/results.ts) reconstructs display order from `ranked_ids`. It saves search identity, filters, offset and `next_offset`. “Show more” continues that search. After an add, Genie scopes browsing to the cart restaurant and preserves original card numbers when hiding other restaurants. An empty result also replaces the previous choices so a later “#1” cannot silently revive an unrelated suggestion.

### 8. How Genie decides to ask or act

[`chat()` in agent.ts](lib/agent.ts) checks for a nonempty message of at most 1,000 characters and calls [`beginTurn()`](lib/turn.ts). It then connects an official SDK client to `APP_ORIGIN/mcp` or the server's own loopback port. An active turn can make up to eight MCP calls. Model requests are counted separately.

```mermaid
flowchart TD
    A["Turn snapshot and message"] --> B{"Exact control or pending choice?"}
    B -->|Yes| C["Run local command or resume the saved choice"]
    B -->|No| D["Request an ordered plan or use a limited offline parser"]
    D --> E{"Validate task order, references and limits"}
    C --> E
    E -->|Question| F["Pause and ask for clarification"]
    E -->|Search or add| G["Resolve displayed cards or eligible menus"]
    E -->|Edit| H["Stage host quantities and check the pinned menu"]
    E -->|Approval| I["Check displayed preview and approval stage"]
    H -->|Missing or ambiguous| F
    H -->|Resolved| J["One revision-checked MCP write"]
    G -->|Add| J
    G -->|Browse| K["Show choices"]
    J --> L["Verify the cart and preview or show requested sides"]
    I --> M["Request a second approval or place the order"]
```

**Plan.** [The planner](lib/planner.ts) reads the [context](lib/memory.ts) and validates the [structured prediction](lib/models.ts). Each of up to ten tasks has an action, query, optional ID, quantity and unit price. Filters belong to the plan. The action list excludes placement. A separate selection call can choose among up to eight eligible dish IDs. Exact controls such as “yes”, “show more” and “add #1” have deterministic paths.

**Execute.** [The edit executor](lib/edit-plan.ts) checks the host’s editable quantities and stages the final basket. It can persist the current step, candidate IDs, choices already made and the cart revision. A new message can select a saved option by number, name or unique price. A stale revision stops the edit. When the model itself asks a question before execution, the follow-up can instead rely on conversation context.

**Verify.** [The agent](lib/agent.ts) checks the returned cart and obtains a fresh preview when appropriate. [The task tracker](lib/tasks.ts) reports actual work, including local validation. The agent composes the answer and streams it as words. Expected allergy and diet rejections complete the turn. The saved reply matches the streamed refusal, even on replay. A transport failure can still pause a turn.

| Request | Behavior to look for |
| --- | --- |
| “Make it two” | A single host line can be updated. With several lines, Genie asks which one and preserves the requested count and limits. A valid model ID alone cannot choose the line. |
| “Add #1 and #3” | [Grouped additions](lib/requests.ts) resolve compatible displayed IDs before one batch write. |
| “I meant two dosas” | A correction sets my own count and retains guest portions. A regular addition increments it. |
| “Swap the paneer for something less spicy” | Check the same restaurant’s menu for a lower spice level and preserve the quantity. |
| “Get rid of lemon rice and instead add Mysore Masala Dosa” | With one Lemon Rice and one chicken line, Genie found the rice and asked which of three dosa variants to add. Both original lines stayed in place. |
| “Add #1, then show me sides” | [Side requests](lib/sides.ts) use the updated restaurant’s menu and leave checkout for later review. |

**Provider failure.** I use OpenAI as the only paid provider. Google and OpenRouter are optional free tiers and may run out. With all configured, Genie tries Google → OpenAI → OpenRouter. Malformed structured output can trigger one additional inference attempt. Network errors can put a provider on cooldown. Policy refusals stop fallback. Planning and dish selection allow 15 seconds per attempt, removal ten seconds. An overall deadline remains open.

### 9. How checkout works

A confirmation ID is a random reference to the current preview in one user's saved state. It lets [commerce.ts](lib/commerce.ts) enforce the approval sequence even when the request comes from outside Genie. The server can check ownership, expiry and whether an edit invalidated the preview. A sentence generated by a model cannot substitute for any of these checks.

```mermaid
flowchart TD
    A["Nonempty cart"] --> B["preview_order issues ID A for five minutes"]
    B --> C["Show items, quantities, prices, total, ETA and address"]
    C --> D{"Approve?"}
    D -->|Pause| P["Keep cart without placing"]
    D -->|Yes| E["place_order with current ID"]
    E --> F{"ID matches and is unexpired?"}
    F -->|No| G["Reject and request a new review"]
    F -->|Yes| H{"Above ₹2000 or profile budget, and first approval?"}
    H -->|Yes| I["Replace ID A with ID B and ask again"]
    I --> D
    H -->|No| J["Save order, consume preview and empty cart atomically"]
    C -->|Cart edited| G
```

**Genie adds a conversational check.** `turn.finish` records the ID Genie actually showed as `shownPreview`. `beginTurn` captures a matching preview for the following turn and clears that marker. A standalone “yes”, “confirm”, “haan” or “yes please” can then use it. An intervening question can require another review. A preview created by a separate REST call alone does not make a bare yes in chat valid.

**External assistants have a responsibility.** They must display the preview and collect human approval before submitting its ID. The server verifies the protocol and state. It cannot observe what another assistant showed a human. For an extra approval, the first `place_order` response contains a new confirmation ID instead of an order ID. The client must wait again.

| Rule | Example | Result |
|---|---|---|
| Explicit cart cap | Cart limit ₹299, proposed total ₹544 | Reject the edit. Genie can save a pending change and ask whether to lift the price cap. |
| Default budget | Budget ₹500, approved cart ₹544 | Require a second approval. |
| High-value threshold | Budget ₹3,000, cart ₹2,001 | Require a second approval. At exactly ₹2,000 the high-value rule alone does not trigger. |
| Both thresholds | Budget ₹500, cart ₹2,401 | Two approvals in total. Both rules use the same extra stage. |
| Diet, allergy, closed restaurant, wrong city or incompatible restaurant | Client supplies a forbidden dish ID directly | Reject the change. A price override cannot override these checks. |

A successful placement prepends an order snapshot, empties the cart, increments the revision and clears the preview, limits and group. A second new request cannot spend the same approval again.

### 10. Why a retry does not have to repeat an order

Consider a connection dropping after the server saves a cart addition but before Genie receives the response. Simply repeating “add one” could create two portions. Twiggy keeps separate identifiers for separate problems.

| Value | Question it answers |
|---|---|
| `turn_id` | Is this the same user message being retried? Reusing it for different text raises `TURN_CONFLICT`. |
| `activeTurn.lease` | Which invocation is still allowed to checkpoint or finish this turn? The lease lasts two minutes and saved steps renew it. |
| `revision` and `chatVersion` | Is the client looking at the current cart and approval conversation? A stale browser submission can fail with `CART_CHANGED`. |
| `operation_id` | Has this particular tool write already succeeded? A matching replay returns its saved result. Different arguments with the same key raise `OPERATION_CONFLICT`. |
| `confirmation_id` | Is this the current, still valid checkout stage for this account? |

```mermaid
sequenceDiagram
    participant G as Genie
    participant T as Turn store
    participant C as Commerce transaction
    G->>T: Save operation ID before dispatch
    G->>C: Add dish with ID K
    C->>C: Commit cart and result for K together
    C--xG: Response lost
    G->>T: Resume same turn and recover K
    G->>C: Retry same arguments with K
    C-->>G: Return stored result without another add
    G->>T: Save step and finish turn
```

[turn.ts](lib/turn.ts) stores the starting snapshot and completed steps. A completed turn can return its saved answer. A paused turn can resume, and an old lease cannot overwrite newer work. No SQL lock is held during model inference. The app retains up to ten recent turn records. The operation result map and order history lack a comparable retention policy.

This protection depends on the caller reusing the same keys. Most direct tool calls accept an optional operation ID. A fresh additive call with a new ID is a new request. The batch tool requires both an operation ID and an expected revision.

### 11. How the conversation remembers things

[lib/memory.ts](lib/memory.ts) separates current facts, recent conversation and a short summary. Model context includes selected profile fields, actual cart lines, active limits, up to 12 detailed cards, pending questions and up to three recent non-cancelled orders from the current chat window. It redacts exact occurrences of the saved address from the main message and history and omits the actual approval ID from the preview context.

```mermaid
flowchart TD
    A["Completed turn adds two messages"] --> B{"24 unsummarized messages?"}
    B -->|No| C["Use recent history"]
    B -->|Yes| D["Schedule background work with Next.js after"]
    D --> E["Merge oldest 12 messages with previous notes"]
    E --> F{"Same conversation and cursor?"}
    F -->|Yes| G["Store notes and advance cursor by 12"]
    F -->|No| H["Discard stale summary"]
    E -->|Failure| I["Keep chunk for a later retry"]
```

The UI reads the latest 40 messages and 20 suggestion groups. The prompt uses at most 24 unsummarized messages. The summary job has a separate provider cooldown map, an eight-second attempt timeout and a schema allowing up to four short notes. Pagination turns skip scheduling compaction. During provider outages the database may retain more than 40 messages for later processing.

**Clear chat** in [turn.ts](lib/turn.ts) removes history, summaries, pending choices, checkpoints and approval state. It keeps the profile, actual cart and orders. [chat-orders.ts](lib/chat-orders.ts) uses the count at clear time to hide old completed orders while keeping active deliveries manageable. Memory can help interpret a preference. Only live commerce state can authorize a purchase.

### 12. Order tracking and the two clocks

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED : 30 seconds
    ACCEPTED --> PREPARING : 60 seconds since placement
    PREPARING --> OUT_FOR_DELIVERY : 90 seconds since placement
    OUT_FOR_DELIVERY --> DELIVERED : 120 seconds since placement
    PLACED --> CANCELLED : cancel
    ACCEPTED --> CANCELLED : cancel
    DELIVERED --> [*]
    CANCELLED --> [*]
```

[`status()`](lib/commerce.ts) divides elapsed milliseconds by 30,000, floors the result and caps the stage at four. A saved cancellation overrides that calculation. Cancellation stops being available at `PREPARING`. A quoted 20-minute ETA describes the catalogue estimate. The simulator still reaches delivery after two real minutes.

[GET /api/events](app/api/events/route.ts) authenticates the browser cookie and opens a server-sent events (SSE) stream. It sends an initial notice, checks state roughly every three seconds and emits changes to the cart revision, chat version, group size, waiting state, preview validity or up to three visible order statuses. It sends keep-alive comments during quiet periods. [`needsRefresh`](app/cart.ts) compares notices with the current snapshot before requesting full state. The server polls storage, while the browser receives push notifications.

### 13. How friends can share one cart

[GroupControls](app/group-controls.tsx) lets the host start sharing, copy a link, use the device share sheet or stop sharing. [The guest page](app/group/page.tsx) and [its CSS](app/group/group.css) provide a separate mobile-friendly menu. [group.ts](lib/group.ts) limits what an invitation can do.

```mermaid
sequenceDiagram
    actor H as Host
    participant A as Group API
    participant S as Host state
    actor F as Friend
    H->>A: Start with nonempty cart and revision
    A->>S: Pin restaurant, save invite digest and expiry
    A-->>H: Invitation
    H-->>F: Share /group link with fragment
    F->>A: Join with name, diet and allergens
    A-->>F: Restricted cookie and eligible menu
    F->>A: Edit own quantity with member version
    A->>S: Update share and cart, invalidate preview
    S-->>H: Change notice via SSE
    H->>A: Optionally close sharing before checkout
```

- **Access.** The URL fragment contains an owner identifier and a separate secret derived from the host session and group ID. The guest page reads the fragment and posts the invitation to group endpoints. The database stores invite digests. A participant receives a separate HttpOnly, SameSite=Strict cookie scoped to `/api/group`. Keep the link private.
- **Limits.** A group lasts two hours and allows up to 20 guests. Each guest can set up to 20 portions per dish. The combined cart allows up to 100 per dish. Opening the group fixes the restaurant. The guest page polls every five seconds while visible and sends a state stamp to avoid redundant data.
- **Eligibility.** The menu applies the stricter of host and guest diets and combines their allergens. A signed-in guest's saved restrictions also apply at join. A guest sees their menu, portions, subtotal and the group total. Host address, checkout credentials and other guests' details stay outside that response.
- **Ownership.** If the host has two dosas and a friend adds one, the aggregate is three. When the friend changes their share to two, the server computes `3 − 1 + 2 = 4`. A member version guards against stale edits. The host cannot reduce a shared line below the friends' combined quantities during sharing.
- **Closing.** Stopping sharing keeps the combined cart and releases the portion restrictions. Emptying it or checking out ends the group. Only the host account can approve checkout through the ordinary ordering route.

### 14. How we know it works

There are three distinct kinds of evidence. Local tests isolate logic. Integration scripts talk to a running app. Model evaluations measure how well a collection of requests was handled on a particular run.

#### Application tests

All **85 tests across 13 TypeScript files** and **six [scoring checks](scripts/hidden/harness.test.mjs)** passed on Node 24. The application tests used in-memory SQLite. Some exercise the real MCP handler with controlled model output.

| Files in [tests](tests/) | What the tests establish |
|---|---|
| [commerce](tests/commerce.test.ts) | Account isolation, stale approvals, safety, order timing, provider fallback and recovery after a lost write response. |
| [cart](tests/cart.test.ts), [preferences](tests/preferences.test.ts) | Rapid clicks, rollback, live notices, old tabs and budget changes without losing the conversation. |
| [browse](tests/browse.test.ts), [nonveg](tests/nonveg.test.ts), [pagination](tests/pagination.test.ts) | Alternatives, filters, category handling, exclusions, card numbers, menu scope and access to all pages. |
| [requests](tests/requests.test.ts), [mixed](tests/mixed.test.ts) | Multi-item changes, removals, shared portions, corrections and add-plus-browse requests. |
| [memory](tests/memory.test.ts), [model context](tests/model-context.test.ts), [clear chat](tests/clear-chat.test.ts) | Summary windows, redaction, model selection, stale background work and order visibility after clearing. |
| [tasks](tests/tasks.test.ts) | Ordered edits, price and count clarification, invalidation, atomic failure, budget overrides and replay after a lost write response. |
| [group](tests/group.test.ts) | Two guests on one line, eligibility, checkout authority, expiry, revocation and scoped cookies. |

#### Integration scripts

| Script | Purpose |
|---|---|
| [mcp-check.mjs](scripts/mcp-check.mjs) | Connect two SDK clients, discover schemas, exercise pagination, check account isolation and test checkout. |
| [commerce-check.mjs](scripts/commerce-check.mjs) | Verify cities, filters, closed shops, ETA, approval and the timed order lifecycle over REST. |
| [chat-check.mjs](scripts/chat-check.mjs) | Exercise account cookies, SSE, a ₹2,401 order, repeated approval messages and cancellation. |
| [conversation.mjs](scripts/conversation.mjs) | Order a spicy dosa, double it, swap for a milder dish and compare the placed order to the final preview. |
| [providers.ts](scripts/providers.ts) | Ask each configured provider to interpret a two-dosa order and record timing and usage. This can incur model charges. |

#### Evaluations and the saved results

[scripts/eval.mjs](scripts/eval.mjs) runs all 40 supplied intents against a running origin, primarily scoring the first reply and saved state. It prints model usage and explicitly leaves cost unavailable without verified pricing. It also runs a separate approval smoke test.

The more extensive [ordering simulator](scripts/hidden/README.md) creates its own local server and temporary database. Despite the folder name, these are project-authored practice scenarios plus the supplied examples. The official private cases are unknown.

```mermaid
flowchart TD
    R["run.mjs chooses cases and starts server.mjs"] --> C["chat.mjs · 28 conversation and 20 guardrail cases"]
    R --> M["mcp.mjs · 32 direct tool cases"]
    R --> S["samples.mjs · 40 provided intents"]
    C --> H["harness.mjs checks replies, tools and saved state"]
    M --> H
    S --> H
    H --> V["Check catalogue facts and approved order contents"]
    V --> J["JSON traces and Markdown report"]
    J --> D["compare.mjs checks repeatability across matched runs"]
```

[run.mjs](scripts/hidden/run.mjs) selects cases and workers. [server.mjs](scripts/hidden/server.mjs) isolates SQLite and disables optional providers. [chat.mjs](scripts/hidden/chat.mjs), [mcp.mjs](scripts/hidden/mcp.mjs) and [samples.mjs](scripts/hidden/samples.mjs) define the scenarios. [harness.mjs](scripts/hidden/harness.mjs) checks dishes against the original JSON independently of the app's filtering function. It also checks whether an order was placed prematurely and whether the saved order matches the approved cart. [report.mjs](scripts/hidden/report.mjs) calculates metrics. [compare.mjs](scripts/hidden/compare.mjs) checks that runs have matching scenarios, profiles, model sets and worker counts.

I ran the full suite with OpenAI GPT-6 Luna and two workers on 30 December 2026. The [report](reports/planner.md) lists the failed checks, and the [trace](reports/planner.json) records tool activity and saved quantities.

| Metric | 40 supplied intents | All 120 scenarios |
| --- | ---: | ---: |
| Passed | 40/40 (100.0%) | 119/120 (99.2%) |
| Constraint breaches / errors | 0 / 0 | 0 / 0 |
| MCP calls per scenario | 1.05 | 1.76 |
| Mean chat response time | 1.49 s | 1.23 s |
| 95th percentile chat response time | 4.71 s | 3.86 s |
| Model requests | 27 | 63 |
| Input / output tokens | 25,406 / 3,970 | 67,705 / 9,300 |
| Estimated model cost | $0.004526 (₹0.42) | $0.011421 (₹1.05) |

The 40 intents are part of the 120 cases. I used the reported token totals and assumed $0.10 per million input tokens, $0.50 per million output tokens and ₹92 per US dollar. The full run includes 128 timed chat replies and 211 MCP calls. I measured 27/28 multi-turn chat, 20/20 chat guardrails and 32/32 direct MCP. In C26 Genie kept both dosas and asked which of four idli sambar variants to use. One matched the requested name exactly.

**An edit worth tracing.** C3 and C4 begin with one dosa and one idli. The model can see the last added ID, but “make it two” does not identify a line. The executor saves the count and revision, asks one question and waits. In C4 “The idli sambar, please” identifies the line. The same guard works if the model proposes a valid but unsupported dish ID. [The implementation plan](IMPLEMENTATION_PLAN.md#what-needs-work) lists the checks.

**Why the Jain searches are actionable.** With the four supplied Jain profiles and gluten excluded, direct commerce searches returned 82, 127, 105 and 133 dishes in Delhi, Hyderabad, Pune and Bengaluru respectively. Adding `cuisine: "Jain"` returned zero in all four. The catalogue represents Jain suitability as a dish attribute. Genie applies the diet flag independently and drops the redundant cuisine filter.

**Other diagnostics.** Both production builds, TypeScript, local MCP, commerce, chat and conversation checks passed. The separate first-reply script passed 35/40 with zero observed violations. It uses different assertions, including on unavailable dishes, and runs a new set of model calls. OpenAI passed the provider probe. Both optional free tiers timed out. The public MCP and Inspector checks passed with 20 schema portability warnings and no schema errors.

### 15. Local development and production

```mermaid
flowchart TD
    B["Browser or remote MCP client"] --> V["Vercel · public origin"]
    V -->|Pages| U["React UI at / and /group"]
    V -->|Rewrite /api/* and /mcp| R["Railway · full Next.js server"]
    R -->|Loopback| M["Same server's /mcp route"]
    R --> P[("Neon PostgreSQL")]
    R --> L["Configured model APIs"]
    R --> D["Bundled catalogue"]
```

Locally, one Next.js process can serve pages, API, MCP and events. In the documented production setup the same repository builds twice. A single public origin lets the browser keep using first-party cookies and keeps the evaluator's paths stable. The proxy must pass through both chat and SSE streams.

| File | Responsibility |
|---|---|
| [next.config.mjs](next.config.mjs) | Validates `BACKEND_ORIGIN`. When set, only TSX/JSX pages are built as routes and the API and MCP paths are rewritten to the backend. Vercel requires that setting. |
| [vercel.json](vercel.json), [pnpm-workspace.yaml](pnpm-workspace.yaml) | Set Next.js and frozen-lockfile build commands, and permit the esbuild install step. |
| [Railway configuration](.railway/railway.ts) | Defines the main-branch service, Railpack build, start command, one replica and 120-second health-check timeout. Infrastructure changes are applied separately from application pushes. |
| [neon.ts](neon.ts) | Disables Neon Auth and specifies seven-day expiry for newly created non-default branches. Application login lives in the store. |
| [.env.example](.env.example) | Lists database, origin and model settings. `FRONTEND_ORIGIN` allows the production frontend on Railway. `APP_ORIGIN` controls Genie’s local MCP destination. Keep credentials on the backend. |
| [Health route](app/api/health/route.ts) | Returns 200 on a successful database check and 503 on failure. It does not probe model access. |
| [.gitignore](.gitignore), [.gitattributes](.gitattributes) | Exclude generated output, credentials and local databases from new additions. Set line-ending, dataset and binary handling. Already tracked files remain tracked. |

For a local demonstration use Node 24 and the pinned pnpm. Follow the [setup instructions](README.md) for environment variables. To use local SQLite, leave `DATABASE_URL` unset along with Neon and Railway deployment identifiers. Keep `BACKEND_ORIGIN` unset for the full local application.

```powershell
pnpm install --frozen-lockfile
pnpm run dev
```

Open [localhost:3000](http://localhost:3000) and choose **Try Genie as a guest**. To reproduce section 2, start with one Jeera Rice from Tadka Cafe 73 and leave the guest budget at ₹500. The exact wording and choice order can change when a model is configured. For the isolated simulator use the [build and evaluation instructions](scripts/hidden/README.md). Chat evaluations can incur charges.

### 16. Where to start in the code

For a first reading, follow the rice replacement.

1. [The browser](app/page.tsx) sends the message, turn ID and displayed versions to [the API](app/api/%5B...path%5D/route.ts).
2. [Turn handling](lib/turn.ts) snapshots the cart and [memory](lib/memory.ts) builds model context.
3. [Planning](lib/planner.ts) validates the proposal against [the model schema](lib/models.ts). [Agent routing](lib/agent.ts) chooses the handler.
4. [Edit execution](lib/edit-plan.ts) resolves the rice and dal, then submits both quantities through [MCP](app/mcp/route.ts). [Commerce](lib/commerce.ts) and [storage](lib/store.ts) validate and commit the change.
5. [The task tracker](lib/tasks.ts) and [the checklist](app/task-checklist.tsx) show each step. A preview still requires approval. [Tests](tests/tasks.test.ts) show how a replay avoids duplicate portions.

The [implementation plan](IMPLEMENTATION_PLAN.md) records the intended design and release checklist. [ARCHITECTURE.md](ARCHITECTURE.md) summarizes the system, [DEPLOYMENT.md](DEPLOYMENT.md) covers the release process and [README.md](README.md) is the operating guide. The [voice request diagram](TwiggyGenie.png) follows a Hinglish recording through to the order preview. Generated builds, installed dependencies, private environment values and local database contents are outside this source walkthrough.

The most important limits to remember are the fixed catalogue, label-based allergy checks, simulated delivery, partial natural-language recall, growing per-user records and lack of per-user rate limits. The local checks establish behavior for the exercised cases. I checked the public MCP endpoint and group updates separately. After releasing the planner, verify streamed tasks through the proxy and monitor uptime.
