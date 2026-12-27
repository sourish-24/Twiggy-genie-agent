# How Twiggy handles an order

[Explore the request diagrams](TWIGGY_FLOW.html) by opening the downloaded HTML file in a browser. Choose a sample request to follow its API calls, model decisions and database activity.

```mermaid
flowchart LR
  Browser --> Frontend[Vercel UI and rewrites]
  Friends[Guest browsers] --> Frontend
  Frontend -->|chat| Genie[Railway Genie]
  Frontend -->|edits| REST[Railway REST]
  Frontend -->|invite and scoped cookie| Group[Railway Group API]
  Frontend -->|/mcp| MCP[Railway MCP]
  Group --> Commerce
  Genie -->|structured tool calls| Providers[Google / OpenAI / OpenRouter]
  Genie -->|MCP client| MCP
  External[External assistant] -->|Streamable HTTP + bearer| MCP
  MCP --> Commerce
  REST --> Commerce
  Commerce --> Catalog[Bundled JSON]
  Commerce --> Store[(Neon PostgreSQL)]
  Genie -->|turn checkpoints| Store
  Store --> Events[SSE status feed]
  Events --> Frontend
  Frontend --> Browser
```

Locally a single Next.js process serves both UI and API. In production Vercel builds only the React pages and forwards /api/* and /mcp to Railway. This keeps browser cookies first-party and preserves the evaluator URLs. Railway runs the full Next.js server, including a fallback UI. Genie calls its own MCP route over loopback. This avoids a second public proxy hop. The trade-off is a separate frontend build and a dependency on the proxy for streamed replies and events.

Each authenticated request resolves a user from a token digest. Browser sessions use HttpOnly cookies. Signing in rotates the active token, so a second login ends the first session. External evaluators receive fresh users from `POST /api/eval/token`.

## Data and boundaries

- The bundled v1 catalogue retains the original restaurant and dish IDs. Filtering 3,000 dishes in memory keeps setup small. Restaurant descriptions are stripped before tool responses. The simulator uses the supplied open flag and adds the slowest dish's prep time to Haversine travel at 20 km/h. City-only profiles use the coordinates in lib/store.ts. Address text alone does not geocode a location.
- The users table stores ID, email, salted scrypt password hash, token digest and serialized state. State contains a profile, single-restaurant cart, revision, limits, current preview, orders, recent messages, turn checkpoints and operation records. Prices are integer rupees from the catalogue. The total excludes fees.
- State snapshots, event polling and read-only commerce tools use plain SELECT queries. Writes use PostgreSQL row locks or SQLite immediate transactions. No model request holds a database lock. A single record simplifies atomicity for this prototype. Order history and operation results grow with use. A larger installation should split tables, expire old records and index active orders.
- The status simulator derives one transition every 30 seconds from placement time. Cancellation is allowed in the first two stages. The authenticated event stream checks the revision and latest three order statuses every three seconds and sends changes. On reconnect the browser refreshes from a current snapshot.

## Model and tool execution

Genie handles explicit approval, clear allergy conflicts and common ambiguous edits in code. Otherwise a model extracts structured intent. The server maps that to eligible MCP searches and edits. For orders with multiple candidates a second model step can pick an ID from a constrained shortlist. Genie routes actions through the same HTTP tools exposed to external clients. Chat sends activity and provider events as newline-delimited JSON, followed by a server-composed response. Model token streaming is still pending.

OpenAI is the only paid provider I rely on. Google and OpenRouter are optional sources of free usage. With both enabled, Genie tries Google, then OpenAI, then OpenRouter. Free quotas can run out during normal use. The app skips providers on cooldown and does not enforce provider billing limits. The ordering simulator uses OpenAI alone.

Each model step tries configured providers in order with SDK retries disabled and a 15-second timeout per attempt. Failed providers cool down in process. Authentication and missing-model errors disable that model until restart. A content filter stops fallback. Token counts are recorded when available. Provider-specific model transcripts are unnecessary for recovery.

A turn UUID identifies a message. A two-minute lease prevents overlapping work. A retry with the same ID can reuse finished steps and the original operation UUID. Mutations save their result together with user state. This covers a lost HTTP response after a commit. A revision check catches edits from another client. The last ten turn records support replay. The browser keeps its retry ID in memory, so a page reload loses that shortcut.

## Search pages and card references

Commerce filters the full catalogue and orders eligible dishes before applying the page boundary. Ordinary searches rotate through restaurants, with explicit price or ETA ordering taking priority when requested. The grouped response preserves the original restaurant contract. A separate ordered ID list lets clients reconstruct the ranked page without repeating dish metadata. Multi-dish searches page complete restaurant groups.

Genie saves the filters, search ID, offset, counts, constraints and displayed dishes alongside each reply. A continuation uses one authenticated MCP search and skips model interpretation, selection and background summarization. Each page becomes a new chat reply. A numbered reference can select an older visible page of the same search. Current profile checks and cart limits still apply. Menu filtering stays in the browser and preserves the original numbers. Full menu records remain available for deterministic selection while the detailed model input is capped at twelve cards and order selection at eight candidates.

## Shared group orders

The host starts a two-hour group on a nonempty cart. The first dish fixes the restaurant. The host’s existing user record holds the group ID, expiry, invite digests and up to 20 guest records. Each guest record contains a display name, dietary constraints, a quantity map and an edit version. Closing sharing removes these records and leaves the combined cart with the host. Expired links fail on every request and expired data is discarded on the next owner write.

- The host calls `POST /api/group/start` or `/api/group/close` with their session and expected cart revision. The link uses a URL fragment so the page request and referrer omit the invite. The owner UUID locates a row. A separate HMAC derived from the active session and random group ID authorizes the invite. Only digests are persisted, retaining links from up to four host sessions. Keep group request bodies out of logs.
- `/api/group/view` shows restaurant and city before joining. `/api/group/join` creates an independent random guest credential in an HttpOnly, SameSite=Strict cookie scoped to the group API. The host sees guest names and quantities. Guests see their own eligible menu and portions, headcount and combined total. Guests’ signed-in dietary rules are applied at join. Guests cannot access the host’s chat, address, credentials or checkout.
- `/api/group/edit` accepts an absolute quantity and the guest’s version. Under the same owner-row lock used for MCP writes, the server replaces only that guest’s share, checks dish eligibility and runs the existing commerce mutation. Concurrent friends can add the same ID. Stale requests from one guest fail with a conflict and resync. The host can reduce their own quantities while sharing. To remove someone else’s portions, end sharing first.
- The host follows revision and membership changes through SSE. Visible guest tabs check every five seconds and on return, skipping the menu payload when unchanged. All cart edits invalidate approval. Placement and sharing closure serialize with guest writes. For ambiguous removal requests, the model receives item facts split into host and guest quantities. Guest credentials and membership records stay on the server. The single owner record avoids cross-table coordination at this scale. Large groups would need separate membership rows, push updates and independent abuse controls.

## Conversation memory and grouped orders

The interpreter and dish selector receive the same profile, cart, active limits, indexed suggestion cards, pending question or approval stage, and up to three non-cancelled order summaries. Chat history labels speakers and annotates assistant messages with displayed dishes. The model receives no preview ID. The server resolves simple phrases such as “add the second one” directly against saved card IDs.

For “add Kadai Paneer and Jeera Rice”, Genie first matches shown dishes. Missing dishes come from the pinned restaurant's menu or a search for restaurants serving every requested dish. When several eligible menus match, Genie chooses the lowest combined price among returned options. Different restaurants require clarification. The MCP tool `set_cart_items` sets up to ten absolute quantities in one revision-checked, replayable transaction. Additions include existing counts. Corrections such as “I said” set only the named quantities. A separate preview still requires approval.

The UI keeps 40 messages. A monotonic message count tracks compaction independently. At 24 unsummarized messages, Next.js `after` merges the oldest 12 with prior notes using a separate provider cooldown map and an eight-second timeout per provider. The prompt retains the latest unsummarized messages up to 24. Failed chunks stay in storage for retry, so extended outages can grow the user record. A conversation ID and cursor prevent stale writes after Clear chat or another completed summary. Summaries are advisory. Commerce checks and approval always use live state.

## Live cart edits

The browser projects suggestion adds and quantity edits immediately. It sends each operation with a unique ID and the revision from the last successful write. Review and chat wait for the queue to drain. An error restores the last confirmed cart, discards dependent edits and requests a fresh snapshot. If that fails, the user can retry sync before continuing. The browser compares deferred SSE notices with the final cart, conversation and order state to avoid rereading its own writes. New web chat turns carry the displayed cart and chat versions so a stale tab cannot approve a newer preview.

## Approval and safety

The commerce service checks the profile, exclusions, city, open flag and order limits. Quantity changes must fit the stored explicit budget. The user can review a default-budget overrun through a separate confirmation. Unknown allergens prevent search and additions. Ingredient data only covers the labelled allergens.

A preview creates a random five-minute confirmation ID. A cart edit or a new preview invalidates the old ID. Genie records the preview it showed and accepts an affirmative reply only on the following turn. For totals above ₹2,000 or the default budget, first approval rotates the ID and requests another approval. A transaction consumes the current ID and creates the order exactly once. External clients are responsible for collecting human approval. The server validates the token, preview and approval sequence.

See README.md for reproducible checks and measured limitations.
