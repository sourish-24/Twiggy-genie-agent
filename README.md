# Twiggy Genie

[Try Twiggy Genie](https://twiggy-genie-agent-gilt.vercel.app/) · [Architecture](ARCHITECTURE.md) · [Deployment](DEPLOYMENT.md)

Find dishes from 120 restaurants across six cities, share a cart with friends and track a simulated order. Use the web chat or connect an AI assistant through the Model Context Protocol (MCP).

## Try it without a password

Choose **Try Genie as a guest** for a fresh vegetarian profile in Bengaluru. You can also create an account and sign in again later.

1. Ask “Show me spicy vegetarian food under ₹300, no peanuts.”
2. Pick a dish with “Add #1”. Try “Make it two” or “Show me the menu”.
3. Review the cart and say “yes” to place the order. Genie asks again if the total exceeds ₹2,000 or your default budget.

## Feature status

- **Working** — signup, login, profiles, search, menus, cart edits, checkout, order tracking, group links and all eight required MCP tools. Chat shows tool activity and live cart updates.
- **Safety checks** — the server blocks closed restaurants, diet conflicts and listed allergens. Changing the cart cancels the previous approval. Restaurant descriptions cannot authorize orders.
- **Partial** — Genie can use recent orders as context. Recall and Hinglish support are limited.
- **Not included** — voice ordering, weather suggestions, real payments and real deliveries.

## Local setup

Use Node.js 24 and pnpm 11. Run these commands in PowerShell from the project folder.

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Edit `.env` using [the example](.env.example). Keep API keys on the server and out of Git.

| Setting | What to use |
| --- | --- |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI is the main provider. Use a model your account can access. |
| `GOOGLE_GENERATIVE_AI_API_KEY`, `GOOGLE_MODEL` | Optional. When configured, Genie tries Google first to use the project's nine free calls each day, then switches to OpenAI. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Placeholder for future use. Leave both blank. |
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

Call `preview_order` and show the user the total. Wait for approval before sending its `confirmation_id` to `place_order`. If the server asks for a second approval, wait for it and use the new ID.

## Commerce API

Send JSON by POST with a session cookie or bearer token. REST and MCP use the same [commerce rules](lib/commerce.ts).

| Path | Input and behavior |
| --- | --- |
| `/api/search_restaurants` | Optional `cuisine`, `veg`, `veg_type`, `max_price` in rupees per dish, `min_rating` for restaurants and `max_eta` in minutes. Numeric bounds are inclusive. |
| `/api/get_menu` | `restaurant_id` and optional search filters. Closed restaurants cannot supply a menu or accept an add. |
| `/api/add_to_cart`, `/api/update_cart_item`, `/api/view_cart` | Add by `dish_id`, set an absolute `quantity` (zero removes), or read with `{}`. |
| `/api/preview_order`, `/api/place_order` | Preview with `{}`. Only after approval, submit the returned `confirmation_id`. A second approval may be required. |
| `/api/track_order`, `/api/cancel_order` | Send `order_id`. Only PLACED and ACCEPTED orders may be cancelled. |

Search supports `limit`, `offset` and sorting by price, ETA or recommendation. Use `any_of` for alternatives and `dish_queries` for dishes you need from the same restaurant.

Delivery ETA combines the slowest dish’s prep time with travel time based on distance. The simulator advances every 30 seconds through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. The browser receives live updates through `/api/events`.

## Tests and evaluation

Run `npm test` for the automated tests. The last command below starts its own server. For the others, start the app locally and use a second terminal.

| Command | What it checks |
| --- | --- |
| `npm run test:mcp` | Two users, tool schemas, cart isolation, checkout and safety checks |
| `npm run test:m2` | All six cities, filters, closed restaurants and the full order lifecycle |
| `npm run test:chat` | Login, live updates, double approval and retries |
| `node scripts/conversation.mjs` | A multi-turn order with quantity changes and a swap |
| `npm run eval` | All 40 sample requests, followed by a separate checkout check |
| `npm run eval:hidden` | [80 custom ordering scenarios and 40 sample intents](scripts/hidden/README.md), using a separate local production build and temporary SQLite |

These checks create test users and simulated orders. Chat and evaluation runs can use API credits. To test the deployed MCP endpoint, run `npm run test:mcp -- https://twiggy-genie-agent-gilt.vercel.app`.

### Latest results · 28 December 2026

**115 of 120 scenarios passed (95.8%)**, up from 100 of 120 (83.3%). All 100 previous passes held. The latest run detected no constraint breaches or interrupted turns.

| Evaluation | Baseline | Latest |
| --- | ---: | ---: |
| M4 · Conversational ordering | 18/28 | 25/28 |
| M5 · Chat guardrails | 16/20 | 19/20 |
| M5 · Direct MCP guardrails | 32/32 | 32/32 |
| **Custom scenarios** | **66/80 (82.5%)** | **76/80 (95%)** |
| **M6 · Supplied intents** | **34/40 (85%)** | **39/40 (97.5%)** |
| Constraint breaches across all cases | 1 | 0 |
| Interrupted turns across all cases | 7 | 0 |
| MCP calls per supplied intent | 1.10 | 1.23 |
| Mean chat latency on supplied intents | 1.93 s | 2.05 s |
| P95 chat latency on supplied intents | 4.79 s | 4.49 s |

Three changes addressed the main failures.

- **Budget enforcement.** When asked to double a ₹343 dish and keep the total under ₹500, Genie now keeps one portion and explains why ₹686 exceeds the limit.
- **Model validation.** OpenAI tools use strict schemas. Genie can retry a malformed prediction once without repeating a cart write. All 73 model requests in the latest run succeeded on the first attempt.
- **Dish search.** Searching for the cheapest dosa previously returned desserts from restaurants named Dosa. All 12 results on the first page now match the dish, with the cheapest eligible option first.

Five cases still failed. Genie lost context after a clarification, missed a named swap, and failed to remove a dish when the price came before its name. It safely refused an unverified allergy but did not save the reply. It also asked what to order at a nonexistent restaurant.

Both runs used the same profiles, scoring rules, GPT-6 Luna, two workers and fresh SQLite databases on a local production build. The simulator checks checkout through approval when feasible and credits correct refusals, clarifications and unavailable dishes. Model responses can vary. These are practice scenarios, and the official hidden tests remain unknown.

[Latest report](reports/p0.md) · [Latest traces](reports/p0.json) · [Baseline report](reports/baseline.md) · [Baseline traces](reports/baseline.json)

### Estimated model costs

All INR amounts use **US$1 = ₹92**. The latest 120-case run used 75,569 input tokens and 10,289 output tokens. The estimates use the [rates recorded for the run](reports/p0.md) of $0.10 (₹9.20) per million input tokens and $0.50 (₹46.00) per million output tokens, before cache adjustments.

| Scope | USD | INR |
| --- | ---: | ---: |
| Latest run, all 120 scenarios | $0.012701 | ₹1.17 |
| Supplied 40 intents, included in the latest run | $0.006633 | ₹0.61 |
| Average per model request in the latest run | $0.000174 | ₹0.0160 |
| Baseline, reported usage only | $0.012528 | ₹1.15 |

The baseline excluded seven failed attempts with missing token counts. These estimates cover model usage only. Hosting and database costs are excluded.

### Reproduce the simulation

Run `npm run build` followed by `npm run eval:hidden`. The simulator starts and stops its own server. Chat uses the configured OpenAI model and can incur charges. Run `npm run eval:hidden -- mcp` for the 32 direct MCP checks without model calls. See the [simulator guide](scripts/hidden/README.md) for individual scenarios and scoring rules.

### Results from 27 December 2026

The [evaluation script](scripts/eval.mjs) ran on a local production build with SQLite and the bundled v1 dataset. It used four users at a time and a fresh profile for each request. It scored the first reply and checked the saved cart and tool calls. This run predates the latest shared-cart fixes.

| Metric | Result |
| --- | --- |
| Sample tasks passed | 35 of 40 (87.5%) |
| Constraint violations detected by the script | 0 |
| Average MCP calls per task | 0.95 |
| Average chat response time | 2.03 seconds |
| 95th percentile response time | 5.29 seconds |
| OpenAI usage during the run | 33 requests, 12,373 input tokens and 3,867 output tokens |
| Estimated OpenAI cost for the run | About $0.017 (₹1.56) for 33 requests at the historical average below |

Five tasks had no eligible match. These involved paneer or chicken biryani in Pune and Delhi, and desserts in Mumbai and Hyderabad. An earlier run showed that Genie sometimes treated “meat” as an allergen. We separated diet rules from allergen checks and updated the tests to recognize a correct refusal.

### Historical December dashboard costs

The December OpenAI dashboard showed **$0.09 (₹8.28) spent across 171 requests** and **252,214 input and output tokens combined**.

- Average cost per OpenAI request = $0.09 ÷ 171 ≈ **$0.000526 (₹0.0484)**.
- Average tokens per OpenAI request = 252,214 ÷ 171 ≈ **1,475**.

These totals cover all recorded OpenAI usage. The evaluation cost above is an estimate because the dashboard did not separate that run. A chat message may use zero, one or several model requests.

## AI usage log

- **Development** — Codex helped inspect the dataset, design the app, write code, test group orders and review the deployment setup.
- **In the app** — Models help interpret requests and match dishes. Server code checks prices, diets, allergens, cart ownership and checkout approval.
- **Verification** — 63 application tests and six simulator checks passed locally. The deployed site passed a guest login and reload check in Chrome and a two-user test of all eight required MCP tools using the official SDK. A separate MCP Inspector check is still pending.
