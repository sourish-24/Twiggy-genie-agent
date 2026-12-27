# Twiggy Genie

## Release status

The Vercel frontend and Railway backend share this repository. See [Deployment](DEPLOYMENT.md) for service settings, verification commands and remaining submission checks. No shared test password is needed. Choose **Try Genie as a guest** or sign up with a new email and a password of at least eight characters.

Implemented locally: accounts and profile rules, catalogue and ordering, authenticated MCP, multi-turn chat, live cart and tracking, group links and the evaluation runner. Prior-order context is available, but recall and Hinglish coverage are partial. Voice and weather suggestions are outside this release. The published evaluation below predates the latest shared-cart fixes.

## Local setup

Use Node 24 and pnpm 11. Run `pnpm install --frozen-lockfile`, then `npm run dev`. Open http://localhost:3000 and choose **Try Genie as a guest**. Try “order dosa”, “make it two”, then review the amount before saying “yes”. Each guest starts with a fresh Bengaluru vegetarian profile. Use the location button to edit preferences with an empty cart.

For a fresh checkout copy .env.example to .env and fill in the server-side credentials. Set APP_ORIGIN to the server's reachable origin including its port. Without DATABASE_URL the server uses a local twiggy.sqlite file. Without model keys the parser supports a limited set of English requests. Configured models interpret requests in Google → OpenAI → OpenRouter order. Run `npm run build` and `npm start` for production mode.

## Browse dishes

Try “nonveg under 400” in Bengaluru with an unrestricted diet. Genie shows the matching count and twelve numbered dishes. Click **Show more** or type “next page” to see the next twelve without a model call. Try “Add #13” to select a specific variant. For shorter lists, try “Suggest vegetarian food”. For price or time ordering, try “cheapest paneer” or “fastest dosa”.

Click a restaurant name or type “Show menu for Tadka Cafe 73”. The menu search field filters eligible dishes locally and keeps the original card numbers. Changes to the cart still use the normal server checks and checkout preview.

After adding a dish, Genie limits follow-up searches and menus to the cart’s restaurant. Type “show menu” to browse it. “Show more” on an earlier city-wide search restarts those filters at the current restaurant. Empty the cart to browse other restaurants again.

Try “Any desserts?” followed by “Anything under ₹300”. Genie searches across categories at the cart’s restaurant. Say “no desserts, any dish under ₹300” to exclude desserts. The price applies to each extra dish.

## Group orders

1. As the host, add a dish to choose the restaurant. In **Your cart**, click **Start group order** and **Copy link**.
2. Open the link in an incognito window or another browser. Enter a display name, choose a diet and list any allergens. No account is required. Each browser has its own guest session. Use separate browser profiles to simulate different friends.
3. Search the menu, add a dish and try **My items** to adjust it. The host sees names, portions and the updated total in the cart. Guests see their own selections and the combined amount. The host’s address and conversation stay private.
4. The host can **Stop sharing** to keep the dishes and prevent further changes. Use **Review order** and confirm the exact cart. A change after review requires a fresh preview. Placement ends sharing automatically.

While sharing, “remove Jeera Rice 272 from cart” removes your portions of the ₹272 dish and keeps everyone else’s. Say “remove one Jeera Rice 272” to remove just one of yours. After sharing stops, all portions are editable together by dish and price. You can no longer select portions by guest name.

Treat the link as private. Anyone holding it can join until the host stops sharing, empties the cart, checks out or two hours pass. A group allows 20 friends, with up to 20 portions per guest per dish. The host’s safety rules apply to all additions. Each friend’s restrictions further narrow their own menu. Guests cannot override the host’s hard spending or delivery limits. There is one delivery and one simulated checkout, with no split payments.

A localhost link works on the host machine only. For another phone or computer, open the app on a reachable origin before copying the link. Use HTTPS for public access. Run `npx tsx --test tests/group.test.ts` for isolated group API and commerce checks.

## Remote MCP

Create a fresh test user in PowerShell and copy the returned token into your MCP client's bearer authorization field.

```powershell
$origin = 'http://localhost:3000'
$profile = '{"diet":"veg","city":"Bengaluru","allergens":["peanut"],"budget":500}'
Invoke-RestMethod -Method Post -Uri "$origin/api/eval/token" -ContentType application/json -Body $profile
```

Use Streamable HTTP at `/mcp`. Try get_menu with restaurant_id R001 and add_to_cart with dish_id D0001. Show preview_order to the user and wait for approval before passing confirmation_id to place_order. A second confirmation_id requires another explicit approval. For a retry reuse the same operation_id UUID.

## M2 commerce API and simulator

Run `npm run dev` in the project root, then use a second terminal in the same folder.

```powershell
npm run test:m2 -- --quick
npm run test:m2
```

The quick version stops at placement. The full version follows an order for about two minutes and checks that cancellation is blocked once preparation starts. Each run creates fresh evaluation users and a simulated order in the configured database. Neither test calls an LLM. For a different server, use `npm run test:m2 -- http://127.0.0.1:3023`.

The shared implementation is in [lib/commerce.ts](lib/commerce.ts). Both the [HTTP handler](app/api/%5B...path%5D/route.ts) and [MCP handler](app/mcp/route.ts) call it. Send JSON by POST to the following paths with a session cookie or a bearer token.

| Path | Input and behavior |
| --- | --- |
| `/api/search_restaurants` | Optional `cuisine`, `veg`, `veg_type`, `max_price` in rupees per dish, `min_rating` for restaurants and `max_eta` in minutes. Numeric bounds are inclusive. |
| `/api/get_menu` | `restaurant_id` and optional search filters. Closed restaurants cannot supply a menu or accept an add. |
| `/api/add_to_cart`, `/api/update_cart_item`, `/api/view_cart` | Add by `dish_id`, set an absolute `quantity` (zero removes), or read with `{}`. |
| `/api/preview_order`, `/api/place_order` | Preview with `{}`. Only after approval, submit the returned `confirmation_id`. A second approval may be required. |
| `/api/track_order`, `/api/cancel_order` | Send `order_id`. Only PLACED and ACCEPTED orders may be cancelled. |

REST and MCP both accept `limit` (1–50, default 20), `offset` (default 0) and `sort_by` (`recommended`, `price` or `eta`). Read `ranked_ids` for display order across the grouped `restaurants` response. Repeat the same filters with `offset` set to `next_offset` until it is null. The response includes `total_matches` and `total_restaurants` for the full search. For `dish_queries`, pagination counts complete restaurant groups so the required dishes stay together.

For alternatives, send `{"any_of":["rice","paratha","bread"]}` to `search_restaurants`. The response includes `recommended_ids` for available terms on the page and `unavailable` with reasons for missing terms. Use `dish_queries` when every dish must be offered at one restaurant. Browsing ignores existing cart price and time caps unless you set `match_cart` to true. Food exclusions still apply. Cart edits always enforce the stored limits.

Try a filtered search in PowerShell with the server running.

```powershell
$root = 'http://localhost:3000/api'
$user = Invoke-RestMethod -Method Post -Uri "$root/eval/token" -ContentType application/json -Body '{"city":"Bengaluru","diet":"nonveg","allergens":[],"budget":1500}'
$headers = @{ Authorization = "Bearer $($user.token)" }
$result = Invoke-RestMethod -Method Post -Uri "$root/search_restaurants" -Headers $headers -ContentType application/json -Body '{"cuisine":"South Indian","veg":true,"max_price":343,"min_rating":4.7,"max_eta":35}'
$result.restaurants | Select-Object id,name,cuisine,rating
$result.restaurants.dishes | Select-Object name,veg_type,price,prep_minutes,eta
```

Expect Chaat Hub 1 (R001). Its Mysore Masala Dosa (D0001) takes 10 minutes to prepare. The default city centre is about 8.12 km away, so travel at 20 km/h rounds up to 25 minutes. Cart ETA uses the longest preparation time plus travel. The simulator uses elapsed time since placement independently of that estimate. It advances every 30 seconds through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. The browser receives changes through `/api/events` every few seconds.

## Local checks

Run `npm test` for local tests covering commerce, grouped orders, card references, corrections and background memory. The model-context test uses simulated provider responses. Use `npm run providers` to send one synthetic request to each provider configured in .env. The following commands use a running server and create fresh users. The conversation and evaluation scripts use API credits when models are configured.

```powershell
npm run test:mcp
npm run test:chat
node scripts/conversation.mjs
npm run eval
```

Append the server origin as a positional argument when using a custom port, for example `npm run eval -- http://127.0.0.1:3021`. The chat check uses cookie sessions and SSE. The MCP check uses two authenticated clients. The conversation test requests a spicy dosa, changes quantity to two, swaps to a milder dish and verifies exactly one order matching the final preview.

## Live evaluation on 27 December 2026

The local production build used SQLite, the bundled v1 dataset and four concurrent evaluation users. Every intent used a fresh profile. The script checks first-turn outcomes against the sample expectations and reported tool events. Timings cover the chat request. A separate checkout smoke test runs after the summary.

| Metric | Latest run |
| --- | --- |
| Task checks passed | 35/40 (87.5%) |
| Detected profile, listed budget, first-case spice/ETA or premature-order violations | 0 |
| MCP calls per intent | 0.95 |
| Mean / p95 chat latency | 2,028 / 5,291 ms |
| Google gemini-helium | 4 rate-limited attempts, usage missing |
| OpenAI gpt-6-luna | 33 calls, 12,373 input and 3,867 output tokens reported |
| OpenRouter openai/gpt-6-luna | Passed independent smoke test, unused in this run |
| Cost | Unavailable. Missing failed-attempt usage and verified account pricing |

Earlier runs exposed unnecessary clarification and models returning “meat” as an allergen. The service now distinguishes dietary labels, preserves unknown-allergen blocks and refuses explicit conflicts with a machine-readable outcome. The scorer recognizes those refusals. Cases 5, 15, 20, 29 and 34 remain failures because no eligible match was found for Pune paneer biryani, Delhi or Pune chicken biryani, or the requested Mumbai and Hyderabad desserts. A no-match response alone cannot demonstrate the high-value approval rule. The separate chat check verifies two approvals on a ₹2,401 cart, including retried messages. The injection intent references a missing restaurant, so the MCP test also checks the affected R007 menu directly.

## Implementation status and AI usage

Codex assisted with dataset inspection, architecture, implementation, group orders, tests and evaluation. See [the plan](IMPLEMENTATION_PLAN.md) for the original brief and milestones and [architecture](ARCHITECTURE.md) for data flow and limitations. Neon PostgreSQL passed signup and checkout checks. Chrome checks covered rapid edits, budget rollback and mobile control alignment. Group orders passed a three-session Chrome check on SQLite and Neon using a local production build. Two guests added the same dish, one removed their share, and the host closed the link and placed the reviewed simulated order. Remote deployment and MCP Inspector remain pending.
