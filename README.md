# Twiggy Genie

[Try Twiggy Genie](https://twiggy-genie-agent-gilt.vercel.app/) · [Architecture](ARCHITECTURE.md) · [Deployment](DEPLOYMENT.md)

I built Twiggy Genie so you can order food from a chat window or any assistant that supports the Model Context Protocol (MCP). You can browse 3,000 dishes from 120 restaurants across six cities, share a cart with friends and track a simulated delivery.

## How I test a guest order

I use **Try Genie as a guest** for a fresh vegetarian profile in Bengaluru. No password is needed. For a profile you can return to, create an account instead.

1. Ask “Show me spicy vegetarian food under ₹300, no peanuts.”
2. Pick a dish with “Add #1”. Try “Make it two” or “Show me the menu”.
3. Review the cart and say “yes” to place the order. Genie asks again if the total exceeds ₹2,000 or your default budget.

## Feature status

- **Working** — signup, login, profiles, search, menus, cart edits, checkout, order tracking, group links and all eight required MCP tools. Chat shows tool activity and live cart updates.
- **Safety checks** — the server blocks closed restaurants, diet conflicts and listed allergens. Changing the cart cancels the previous approval. Restaurant descriptions cannot authorize orders.
- **Partial** — Genie can use recent orders as context. Recall and Hinglish support are limited.
- **Not included** — voice ordering, weather suggestions, real payments and real deliveries.

## How I run it locally

I use Node.js 24 and pnpm 11. From the project folder, I run these commands in PowerShell.

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

I use OpenAI as my only paid model provider. OpenAI alone is enough to run Genie and the full simulator. I use Google and OpenRouter only for their free tiers, and I expect those quotas to run out. For an OpenAI-only setup, leave both optional API keys blank in [the example](.env.example). Keep keys on the server and out of Git.

| Setting | What to use |
| --- | --- |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI is the main provider. Use a model your account can access. |
| `GOOGLE_GENERATIVE_AI_API_KEY`, `GOOGLE_MODEL` | Optional free tier. Genie tries Google first when configured and moves to OpenAI when the quota runs out. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Optional free-tier fallback after OpenAI. Only enable it with a free model and account spending controls. |
| `DATABASE_URL` | Use a Neon PostgreSQL connection string or leave blank for local SQLite. |
| `APP_ORIGIN` | Use `http://localhost:3000` locally. Leave `BACKEND_ORIGIN` and `FRONTEND_ORIGIN` blank for local development. |

Run `npm run dev` and open [localhost:3000](http://localhost:3000). Without model keys, only simple commands work. For a production build, run `npm run build` followed by `npm start`.

## Browsing and group orders

Genie shows up to 12 dishes per page. **Show more** keeps the current filters. Once you add a dish, Genie searches only that restaurant. Empty the cart to browse other restaurants again.

To order together, add a dish, select **Start group order**, then **Copy link**. Friends can open the link in another browser, enter their diet and allergens, and add dishes without signing up. Keep the link private. It expires after two hours or when the host stops sharing, empties the cart or checks out.

While sharing, “remove Jeera Rice 272” removes only your portions. Friends keep theirs. After **Stop sharing**, the host can edit all portions together. Only the host can approve checkout.

## Connect an MCP client

No browser login is required. Send a JSON profile to `POST /api/eval/token`. Each request creates a fresh user and returns `{"token":"..."}`. Supported diets are `veg`, `jain`, `eggetarian` and `nonveg`.

```powershell
$origin = 'https://twiggy-genie-agent-gilt.vercel.app'
$profile = '{"diet":"veg","city":"Bengaluru","allergens":["peanut"],"budget":500}'
$user = Invoke-RestMethod -Method Post -Uri "$origin/api/eval/token" -ContentType application/json -Body $profile
$user.token
```

Use Streamable HTTP at `https://twiggy-genie-agent-gilt.vercel.app/mcp`. Set the header to `Authorization: Bearer <token>` using the returned token. Keep it private. For local testing, use `http://localhost:3000` for both the token and MCP requests.

The eight required tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`.

I enforce checkout approval on the server. A confirmation ID expires after five minutes, and any cart edit invalidates it. Call `preview_order` and show the user the total. Wait for approval before sending its `confirmation_id` to `place_order`. If the server asks for a second approval, wait for it and use the new ID.

## Commerce API

Send JSON by POST with a session cookie or bearer token. I use the same [commerce rules](lib/commerce.ts) for REST and MCP.

| Path | Input and behavior |
| --- | --- |
| `/api/search_restaurants` | Optional `cuisine`, `veg`, `veg_type`, `max_price` in rupees per dish, `min_rating` for restaurants and `max_eta` in minutes. Numeric bounds are inclusive. |
| `/api/get_menu` | `restaurant_id` and optional search filters. Closed restaurants cannot supply a menu or accept an add. |
| `/api/add_to_cart`, `/api/update_cart_item`, `/api/view_cart` | Add by `dish_id`, set an absolute `quantity` (zero removes), or read with `{}`. |
| `/api/preview_order`, `/api/place_order` | Preview with `{}`. Only after approval, submit the returned `confirmation_id`. A second approval may be required. |
| `/api/track_order`, `/api/cancel_order` | Send `order_id`. Only PLACED and ACCEPTED orders may be cancelled. |

Search supports `limit`, `offset` and sorting by price, ETA or recommendation. Use `any_of` for alternatives and `dish_queries` for dishes you need from the same restaurant.

Delivery ETA combines the slowest dish’s prep time with travel time based on distance. The simulator advances every 30 seconds through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. The browser receives live updates through `/api/events`.

## Latest evaluation · 28 December 2026

I ran [120 ordering scenarios](reports/p1-3.json) against a local production build with GPT-6 Luna, two workers and a fresh SQLite database. **119 of 120 passed (99.17%)**. I observed no constraint violations or interrupted turns.

| What I tested | Passed |
| --- | ---: |
| Multi-turn ordering, clarification and edits | 28/28 |
| Diet, allergy, budget and approval checks in chat | 20/20 |
| Direct MCP checks, including all eight injected restaurant descriptions | 32/32 |
| Supplied sample intents | 39/40 |

The one miss was “get me a light jain lunch” in Mumbai. Genie asked what kind of lunch I wanted instead of offering an eligible dish. It left the cart empty.

I checked the replies, tool calls and saved carts and orders. Where checkout was possible, I compared the final order with the approved preview. A correct refusal, clarification or explanation that a dish was unavailable also counted as a pass. These are local test results. Model responses can vary.

### Performance and cost

| Metric | 40 supplied intents | Full 120-case run |
| --- | ---: | ---: |
| Average MCP calls per case | 1.10 | 1.82 |
| Mean chat response time | 1.95 s | 1.21 s |
| 95th percentile chat response time | 4.15 s | 3.85 s |
| Model requests | 37 | 65 |
| Estimated model cost | $0.006347 (₹0.58) | $0.011480 (₹1.06) |

I used **US$1 = ₹92**. The full run included the 40 supplied intents. I estimated the total from 67,044 input tokens at $0.10 (₹9.20) per million and 9,551 output tokens at $0.50 (₹46) per million. This excludes hosting, database costs and cache adjustments. I measured latency on chat turns only.

## How I run the tests

I run the application tests and scoring checks first, then build the app and run the simulator. The simulator starts its own local server, creates temporary test users and uses the configured OpenAI model. Model calls can incur charges.

```powershell
npm test
node --test scripts/hidden/harness.test.mjs
npm run build
npm run eval:hidden
```

For direct MCP checks without model calls, I use `npm run eval:hidden -- mcp`. To run a single scenario, I pass its ID, for example `npm run eval:hidden -- S2`.

With the app running on `localhost:3000`, I use a second terminal for integration checks.

| Command | What I check |
| --- | --- |
| `npm run test:mcp` | Tool schemas, bearer authentication, user isolation and checkout |
| `npm run test:m2` | All six cities, filters, closed restaurants and the full two-minute order lifecycle |
| `npm run test:chat` | Login, live updates, double approval and retries |
| `node scripts/conversation.mjs` | A quantity change, a milder replacement and checkout against the final preview |

## AI usage log

I’m Sourish. I designed and engineered Twiggy Genie and made the product, architecture and deployment decisions myself. I used Codex only for help with coding and testing.
