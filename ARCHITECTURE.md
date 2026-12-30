# How Twiggy handles an order

[Interactive request diagrams](TWIGGY_FLOW.html) · [Printable swap](TWIGGY_FLOW.pdf) · [Image](TWIGGY_FLOW.png) · [Current test results](README.md#latest-evaluation--30-december-2026)

Open the downloaded HTML in a browser to switch between requests. The PDF and image show the verified Jeera Rice replacement. The diagram below describes the production topology for the current source. The [release checklist](IMPLEMENTATION_PLAN.md#delivery-tracker) distinguishes hosted checks from local planner tests.

```mermaid
flowchart LR
  Web["Customer and guest browsers"] --> UI["Vercel UI and rewrites"]
  UI -->|"/api/chat"| Genie["Railway · Genie"]
  UI -->|"/api/*"| REST["Railway · REST and group API"]
  UI -->|"/mcp"| MCP["Railway · Streamable HTTP"]
  External["External assistant"] -->|"Bearer token"| UI
  Genie -->|"Context"| Model["OpenAI · optional free tiers"]
  Model -->|"Typed proposal"| Genie
  Genie -->|"MCP client over loopback"| MCP
  MCP --> Commerce["Commerce rules"]
  REST --> Commerce
  Commerce --> Catalog["Bundled JSON"]
  Commerce --> DB[("Neon PostgreSQL")]
  Genie -->|"Turn checkpoints"| DB
  DB --> Events["SSE status feed"]
  Events --> UI
  Genie -->|"NDJSON tasks, activity and reply"| UI
```

Locally a single Next.js process serves both UI and API. In production Vercel builds only the React pages and forwards /api/* and /mcp to Railway. This keeps browser cookies first-party and preserves the evaluator URLs. Railway runs the full Next.js server, including a fallback UI. Genie calls its own MCP route over loopback. This avoids a second public proxy hop. The trade-off is a separate frontend build and a dependency on the proxy for streamed replies and events.

Each authenticated request resolves a user from a token digest. Browser sessions use HttpOnly cookies. Signing in rotates the active token, so a second login ends the first session. External evaluators receive fresh users from `POST /api/eval/token`.

## Data and boundaries

- The bundled v1 catalogue retains the original restaurant and dish IDs. Filtering 3,000 dishes in memory keeps setup small. Restaurant descriptions are stripped before tool responses. The simulator uses the supplied open flag and adds the slowest dish's prep time to Haversine travel at 20 km/h. City-only profiles use the coordinates in lib/store.ts. Address text alone does not geocode a location.
- The users table stores ID, email, salted scrypt password hash, token digest and serialized state. State contains a profile, single-restaurant cart, revision, limits, current preview, orders, recent messages, turn checkpoints and operation records. Prices are integer rupees from the catalogue. The total excludes fees.
- State snapshots, event polling and read-only commerce tools use plain SELECT queries. Writes use PostgreSQL row locks or SQLite immediate transactions. No model request holds a database lock. A single record simplifies atomicity for this prototype. Order history and operation results grow with use. A larger installation should split tables, expire old records and index active orders.
- The status simulator derives one transition every 30 seconds from placement time. Cancellation is allowed in the first two stages. The authenticated event stream checks the revision and latest three order statuses every three seconds and sends changes. On reconnect the browser refreshes from a current snapshot.

## Plan → execute → verify

The server owns the sequence. A model proposes tasks, TypeScript determines which work can run, and commerce checks live state before a write. Verification uses tool results and saved state. It requires no separate LLM review call.

```mermaid
sequenceDiagram
  actor User
  participant UI as Chat
  participant G as Genie
  participant L as Model
  participant M as MCP and commerce
  participant DB as User state
  User->>UI: Remove Jeera Rice and add two ₹272 Dal Makhani
  UI->>G: POST /api/chat with turn ID and displayed versions
  G->>DB: Acquire lease and snapshot cart, preferences and memory
  G->>L: Request an ordered plan
  L-->>G: Remove Jeera Rice, add 2 Dal Makhani at ₹272 each
  G->>DB: Checkpoint validated plan
  G-->>UI: Four pending rows, then running and done updates
  G->>M: get_menu for the cart restaurant
  alt A choice is needed
    G->>DB: Save pending step, options, selections and revision
    G-->>UI: Pause without changing the cart
    User->>UI: Answer a numbered choice on the next turn
  else Replacement unavailable
    G-->>UI: Block the step and keep the rice
  else Both dishes resolved
    G->>M: set_cart_items with revision and operation ID
    M->>DB: Validate, commit both quantities and invalidate approval
    G->>M: preview_order
    M-->>G: Two Dal Makhani, ₹544, 48 min and a confirmation ID
    G->>DB: Save answer, checklist and displayed preview reference
    G-->>UI: Ask for approval without exposing the ID
  end
```

### 1. Plan from a consistent snapshot

[`beginTurn`](lib/turn.ts) checks the displayed versions and snapshots the signed-in user’s state. [`modelContext`](lib/memory.ts) includes the redacted message, city, diet, allergens, budget, conversation notes and recent messages, up to three recent non-cancelled orders and twelve detailed cards. Each cart line includes the combined quantity and the host’s `my_quantity`. Active limits, pending choices and the approval stage are available. The model receives neither the stored confirmation ID nor guest credentials.

[`planTurn`](lib/planner.ts) can resume a pending choice first. Exact controls such as approval, pagination and numbered adds can bypass inference. A restricted parser covers simple commands and some exchanges without a model. For other requests the first inference returns a [Zod plan](lib/models.ts) of 1–10 tasks with shared filters. The allowed actions are `add`, `remove`, `quantity`, `milder`, `search`, `preview`, `track`, `cancel`, `resolve` and `clarify`. The schema excludes placement. A separate selection call may choose from eligible IDs.

### 2. Execute a complete edit

[`executeEdits`](lib/edit-plan.ts) resolves removal and quantity targets against cart lines and reads replacements from the pinned restaurant. It calculates proposed quantities in memory. A unit price identifies a variant. A hard total limits the whole edit. The host can change only their share while collaboration is active. An unavailable replacement stops before the save. If the executor needs a choice, it records the plan, original request, position, selected IDs, choices and revision in `pendingPlan`. A follow-up number, unique price, name, count or validated `resolve` can resume it. A changed revision invalidates the choice. A model-generated question can also pause a turn before the executor has constructed a pending plan.

[`set_cart_items`](lib/commerce.ts) checks 1–10 absolute quantities from 0 to 100. Zero removes a line where ownership permits. The Jeera Rice example stages `D1806 = 0` and `D1807 = 2`. One revision-checked write preserves unrelated lines and commits the operation result. Catalogue searches and additions use [the request handlers](lib/requests.ts) through the same commerce rules. Each turn has an eight-call MCP budget.

### 3. Verify and show progress

[`agent.ts`](lib/agent.ts) uses the returned cart and requests a fresh preview for a completed swap. The server checks the preview reference again when saving the answer. A removal that empties the cart needs no preview. An explicit follow-up search can show sides before review. A failed review after a successful save leaves that save committed. A retry can reuse the completed step.

[`Checklist`](lib/tasks.ts) streams `pending`, `running`, `done`, `blocked` and `failed` rows through the chat NDJSON response. [The UI](app/task-checklist.tsx) renders **Tasks** above **Activity**. Rows can describe local validation as well as MCP calls. The successful example emitted nine checklist snapshots and three MCP calls. [The state endpoint](app/api/%5B...path%5D/route.ts) returns the active checkpoint or latest saved rows on reload. Clear chat removes that state. SSE separately notifies clients about saved changes.

### What the server checks before trusting a plan

- **Quantity.** A bare “make it two” becomes a quantity task with no target. When several lines exist, Genie lists editable portions and stores the count, original request and cart revision. A follow-up can identify the line by name or number. For model proposals, a valid cart ID alone cannot resolve an unspecified multi-line quantity change.
- **Browse or order.** Dietary filters alone trigger discovery. Explicit requests to order a meal by constraints can proceed to an eligible shortlist and preview. A request for options cannot authorize checkout. Jain is a dish attribute and explicit allergen exclusions are parsed independently of the proposal.
- **Questions and refusals.** Genie keeps one clarification question. For an exact dish name whose variants all contain a profile allergen, it returns a catalogue-backed refusal. Commerce checks other selections and edits. Expected allergy and diet rejections finish the turn, saving the reply and checklist for reload and replay.

External assistants receive guidance in the MCP tool descriptions. Genie constructs its own MCP arguments from the validated proposal and snapshot. The [regression tests](tests/tasks.test.ts) exercise both the plan and its saved effects.

## Provider failures and retries

OpenAI is the only paid provider I rely on. Google and OpenRouter are optional sources of free usage. With both enabled, Genie tries Google, then OpenAI, then OpenRouter. Free quotas can run out during normal use. The app skips providers on cooldown and does not enforce provider billing limits. The ordering simulator uses OpenAI alone.

The SDK has automatic retries disabled. Planning and selection have 15-second attempt limits, removal has ten seconds and background summaries have eight. Invalid structured output can trigger one more inference attempt. Failed providers cool down in process. Authentication and missing-model errors disable that model until restart. A content filter stops fallback. Token counts are recorded when available. Provider-specific model transcripts are unnecessary for recovery.

A turn UUID identifies a message. A two-minute lease prevents overlapping work. A retry with the same ID can reuse finished steps and the original operation UUID. Mutations save their result together with user state. This covers a lost HTTP response after a commit. A revision check catches edits from another client. The last ten turn records support replay. The browser keeps its retry ID in memory, so a page reload loses that shortcut.

## Search pages and card references

Commerce filters the full catalogue and orders eligible dishes before applying the page boundary. Ordinary searches rotate through restaurants, with explicit price or ETA ordering taking priority when requested. The grouped response preserves the original restaurant contract. A separate ordered ID list lets clients reconstruct the ranked page without repeating dish metadata. Multi-dish searches page complete restaurant groups.

Genie saves the filters, search ID, offset, counts, constraints and displayed dishes alongside each reply. A continuation uses one authenticated MCP search and skips model interpretation, selection and background summarization. Each page becomes a new chat reply. A numbered reference can select an older visible page of the same search. Current profile checks and cart limits still apply. Menu filtering stays in the browser and preserves the original numbers. Full menu records remain available for deterministic selection while the detailed model input is capped at twelve cards and order selection at eight candidates.

## Shared group orders

The host starts a two-hour group on a nonempty cart. The first dish fixes the restaurant. The host’s existing user record holds the group ID, expiry, invite digests and up to 20 guest records. Each guest record contains a display name, dietary constraints, a quantity map and an edit version. Closing sharing removes these records and leaves the combined cart with the host. Expired links fail on every request and expired data is discarded on the next owner write.

- The host calls `POST /api/group/start` or `/api/group/close` with their session and expected cart revision. The link uses a URL fragment so the page request and referrer omit the invite. The owner UUID locates a row. A separate HMAC derived from the active session and random group ID authorizes the invite. Only digests are persisted, retaining links from up to four host sessions. Keep group request bodies out of logs.
- `/api/group/view` shows restaurant and city before joining. `/api/group/join` creates an independent random guest credential in an HttpOnly, SameSite=Strict cookie scoped to the group API. The host sees guest names and quantities. Guests see their own eligible menu and portions, headcount and combined total. Guests’ signed-in dietary rules are applied at join. Guests cannot access the host’s chat, address, credentials or checkout.
- `/api/group/edit` accepts an absolute quantity and the guest’s version. Under the same owner-row lock used for MCP writes, the server replaces only that guest’s share, checks dish eligibility and runs the existing commerce mutation. Concurrent friends can add the same ID. Stale requests from one guest fail with a conflict and resync. The host can reduce their own quantities while sharing. To remove someone else’s portions, end sharing first.
- The host follows revision and membership changes through SSE. Visible guest tabs check every five seconds and on return, skipping the menu payload when unchanged. All cart edits invalidate approval. Placement and sharing closure serialize with guest writes. The planner sees the total and the host’s editable quantity for each cart line. Guest credentials and membership records stay on the server. The single owner record avoids cross-table coordination at this scale. Large groups would need separate membership rows, push updates and independent abuse controls.

## Conversation memory and grouped orders

The planner and dish selector receive the same profile, cart, active limits, indexed suggestion cards, pending question or approval stage, and up to three non-cancelled order summaries. Chat history labels speakers and annotates assistant messages with displayed dishes. The model receives no preview ID. The server resolves simple phrases such as “add the second one” directly against saved card IDs.

For “add Kadai Paneer and Jeera Rice”, Genie first matches shown dishes. Missing dishes come from the pinned restaurant's menu or a search for restaurants serving every requested dish. When several eligible menus match, Genie chooses the lowest combined price among returned options. Different restaurants require clarification. The MCP tool `set_cart_items` sets up to ten absolute quantities in one revision-checked, replayable transaction. Additions include existing counts. Corrections such as “I said” set only the named quantities. A separate preview still requires approval.

The UI keeps 40 messages. A monotonic message count tracks compaction independently. At 24 unsummarized messages, Next.js `after` merges the oldest 12 with prior notes using a separate provider cooldown map and an eight-second timeout per provider. The prompt retains the latest unsummarized messages up to 24. Failed chunks stay in storage for retry, so extended outages can grow the user record. A conversation ID and cursor prevent stale writes after Clear chat or another completed summary. Summaries are advisory. Commerce checks and approval always use live state.

## Live cart edits

The browser projects suggestion adds and quantity edits immediately. It sends each operation with a unique ID and the revision from the last successful write. Review and chat wait for the queue to drain. An error restores the last confirmed cart, discards dependent edits and requests a fresh snapshot. If that fails, the user can retry sync before continuing. The browser compares deferred SSE notices with the final cart, conversation and order state to avoid rereading its own writes. New web chat turns carry the displayed cart and chat versions so a stale tab cannot approve a newer preview.

## Approval and safety

The commerce service checks the profile, exclusions, city, open flag and order limits. Quantity changes must fit the stored explicit budget. The user can review a default-budget overrun through a separate confirmation. Unknown allergens prevent search and additions. Ingredient data only covers the labelled allergens.

A preview creates a random five-minute confirmation ID. A cart edit or a new preview invalidates the old ID. Genie records the preview it showed and accepts an affirmative reply only on the following turn. For totals above ₹2,000 or the default budget, first approval rotates the ID and requests another approval. A transaction consumes the current ID and creates the order exactly once. External clients are responsible for collecting human approval. The server validates the token, preview and approval sequence.

See [the README](README.md) for reproducible checks and measured limitations.
