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

Run `npm test` for the automated tests. With the local server running, use a second terminal for these checks.

| Command | What it checks |
| --- | --- |
| `npm run test:mcp` | Two users, tool schemas, cart isolation, checkout and safety checks |
| `npm run test:m2` | All six cities, filters, closed restaurants and the full order lifecycle |
| `npm run test:chat` | Login, live updates, double approval and retries |
| `node scripts/conversation.mjs` | A multi-turn order with quantity changes and a swap |
| `npm run eval` | All 40 sample requests, followed by a separate checkout check |

These checks create test users and simulated orders. Chat and evaluation runs can use API credits. To test the deployed MCP endpoint, run `npm run test:mcp -- https://twiggy-genie-agent-gilt.vercel.app`.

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
| Estimated OpenAI cost for the run | About $0.017 for 33 requests at the overall average below |

Five tasks had no eligible match. These involved paneer or chicken biryani in Pune and Delhi, and desserts in Mumbai and Hyderabad. An earlier run showed that Genie sometimes treated “meat” as an allergen. We separated diet rules from allergen checks and updated the tests to recognize a correct refusal.

### OpenAI cost per request

The December OpenAI dashboard showed **$0.09 spent across 171 requests** and **252,214 input and output tokens combined**.

- Average cost per OpenAI request = $0.09 ÷ 171 ≈ **$0.000526**.
- Average tokens per OpenAI request = 252,214 ÷ 171 ≈ **1,475**.

These totals cover all recorded OpenAI usage. The evaluation cost above is an estimate because the dashboard did not separate that run. A chat message may use zero, one or several model requests.

## AI usage log

- **Development** — Codex helped inspect the dataset, design the app, write code, test group orders and review the deployment setup.
- **In the app** — Models help interpret requests and match dishes. Server code checks prices, diets, allergens, cart ownership and checkout approval.
- **Verification** — 60 local tests passed. The deployed site passed a guest login and reload check in Chrome and a two-user test of all eight required MCP tools using the official SDK. A separate MCP Inspector check is still pending.
