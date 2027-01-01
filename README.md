# Twiggy Genie

[Try Twiggy Genie](https://twiggy-genie-agent-gilt.vercel.app/) · [Project walkthrough](PROJECT_WALKTHROUGH.md) · [Architecture](ARCHITECTURE.md) · [Implementation checklist](IMPLEMENTATION_PLAN.md#delivery-tracker) · [Deployment](DEPLOYMENT.md)

Order food by text or **Hinglish voice note** in Twiggy Genie, or connect any assistant that supports the Model Context Protocol (MCP). Browse 3,000 dishes from 120 restaurants across six cities, share a cart with friends and track a simulated delivery.

## Hinglish voice orders with TinyASR

> “Jeera Rice hatao aur do Dal Makhani add karo.”<br/>
> Remove the Jeera Rice and add two portions of Dal Makhani.

[Try it in Genie](https://twiggy-genie-agent-gilt.vercel.app/). Tap the microphone, choose **Enable**, then **Record**. Speak for up to 60 seconds and tap **Stop**. You can play back or delete the note before you send it.

**TinyASR** is a lightweight speech-to-text engine licensed under Apache 2.0. [Source code on GitHub](https://github.com/dkaraush/tinyasr) · [Language models on Hugging Face](https://huggingface.co/TelegramMessenger/TinyASR)

**Your audio stays on your device.** TinyASR runs as single-threaded WebAssembly in a [Web Worker](public/voice/worker.js). It transcribes the whole recording twice, first in English and then in Hindi. Genie gives both passes dish names from your cart and recent results to help recognize words like “Makhani.”

When you tap **Send**, Genie receives both transcripts and the duration. The [existing planner](lib/planner.ts) sends both readings to the AI provider with your cart and chat context. It interprets them as one request, so there’s no extra AI call to merge them.

### How a voice note becomes a cart edit

```mermaid
flowchart TB
    subgraph browser["1 · In your browser"]
        pcm["Hinglish voice note<br/>16 kHz mono · Float32 PCM"] --> note["Preview recording<br/>Play back or delete"]
        pcm -->|Stop recording| en["TinyASR · English pass"]
        assets["Vercel assets or cache<br/>Wasm, language packs<br/>and Silero speech detection"] --> en
        hints["Hints for both passes<br/>Cart + up to 8 recent dishes<br/>32 names maximum"] -.-> en
        en -->|Same recording| hi["TinyASR · Hindi pass"]
        en -->|English text| ready["Speech detected<br/>Send is enabled"]
        hi -->|Hindi text| ready
        note --> ready
    end

    ready -->|Send via Vercel| api["POST /api/chat<br/>voice.en and voice.hi<br/>voice.durationSec"]

    subgraph server["2 · Genie on Railway"]
        api --> plan["One LLM planning call<br/>Resolve dish and quantity"]
        memory[("Neon Postgres<br/>Cart, shown dishes, profile<br/>and chat summary")] --> plan
        plan -->|Unclear| ask["Ask one question<br/>Keep the cart unchanged"]
        plan -->|Clear| check["MCP · get_menu<br/>Check diet, allergens and limits"]
        check -->|Both edits allowed| edit["MCP · set_cart_items<br/>Jeera Rice × 0<br/>Dal Makhani × 2"]
        edit --> preview["MCP · preview_order<br/>Items, total, address, ETA"]
    end

    preview -->|Spoken yes| wait["Wait for manual approval"]
    preview -->|Type yes or tap Confirm| approve["MCP · place_order<br/>Check the confirmation ID"]
    approve -->|Over budget or above ₹2,000| extra["Ask again and wait<br/>for a second approval"]
    approve -->|Within both limits| order(["Order placed"])
    extra -->|Confirm with a new ID| order

    classDef local fill:#173e76,stroke:#79afff,color:#fff
    classDef action fill:#144e43,stroke:#63d7ae,color:#fff
    classDef pause fill:#633e13,stroke:#efba67,color:#fff
    classDef info fill:#f0f5fa,stroke:#869db6,color:#142e49
    class pcm,assets,hints,note,api,memory,check,approve info
    class en,hi,ready local
    class plan,edit,preview,order action
    class ask,wait,extra pause
    style browser fill:transparent,stroke:#6996c4
    style server fill:transparent,stroke:#429580
```

**Checkout stays manual.** Review the preview and type “yes” or use the confirmation button. Voice cannot place or cancel an order. Genie asks again above ₹2,000 or your default budget.

<details>
<summary>First download and browser requirements</summary>

When you enable voice, the browser downloads about **65 MiB** from [Twiggy’s separate Vercel asset site](https://twiggy-voice-assets.vercel.app/). The worker checks file sizes and SHA-256 hashes, caches the files when storage permits and decompresses the models locally. A cleared or evicted cache needs a fresh download.

Voice needs HTTPS or localhost, microphone permission, AudioWorklet, WebAssembly SIMD, gzip decompression and a configured planner provider. If setup fails, tap **Retry** or close voice and keep typing. See [voice deployment notes](DEPLOYMENT.md#voice-assets) for the exact files and licenses.

</details>

## How I test a guest order

I use **Try Genie as a guest** for a fresh vegetarian profile in Bengaluru. No password is needed. For a profile you can return to, create an account instead.

1. Ask “Show me spicy vegetarian food under ₹300, no peanuts.”
2. Pick a dish with “Add #1”. Try “Make it two” or “Show me the menu”.
3. Review the cart and type “yes” to place the order. Genie asks again if the total exceeds ₹2,000 or your default budget.

## How Genie plans, executes and verifies an edit

I tested **“Remove Jeera Rice and add two ₹272 Dal Makhani”** with one Jeera Rice from Tadka Cafe 73 in a Bengaluru cart. The checklist above **Activity** updated as each step ran.

- [x] Check Jeera Rice to remove
- [x] Find 2 × Dal Makhani (₹272) to add
- [x] Save cart changes
- [x] Review the updated order

For a free-form request, the first model call sees the message, recent conversation and summary, preferences, current cart, active limits, displayed dishes and pending choices. It proposes up to ten tasks. My server checks the dishes and quantities, stages the whole replacement and saves it in one MCP call. Genie then reads back the order through `preview_order`. **The preview showed ₹544 for two portions and waited for approval.** The model cannot place orders.

An unavailable ₹999 variant left the rice untouched. A choice between two rice lines paused the edit, and “#2” completed it. Replaying the same turn kept the two portions. The latest checklist survived a mobile reload. **Clear chat** removed it and kept the cart. If I say “make it two” with multiple cart lines, Genie asks which one and saves the requested quantity for my reply. Exact controls such as “yes” and “show more” run in code. A limited parser can handle simple requests without a model.

[Follow the request diagram](TWIGGY_FLOW.pdf) · [Open the interactive diagrams locally](TWIGGY_FLOW.html)

## Feature status

- **Working** — signup, login, profiles, search, menus, cart edits, checkout, order tracking, group links and all eight required MCP tools. Chat shows tool activity and live cart updates.
- **Safety checks** — the server blocks closed restaurants, diet conflicts and listed allergens. Changing the cart cancels the previous approval. Restaurant descriptions cannot authorize orders.
- **Voice input** — English, Hindi and mixed Hinglish voice notes. Genie replies in text. You can replay your own recording before sending.
- **Partial** — Genie can use recent orders as context. Recall is limited. A replacement can still pause for a variant when the customer gave an exact dish name.
- **Not included** — spoken replies, weather suggestions, real payments and real deliveries.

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
| `NEXT_PUBLIC_TINYASR_BASE_URL` | Leave blank for Twiggy’s hosted voice files. Set only if you host a compatible mirror. |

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

The eight required tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. I also expose `update_cart_item` and `set_cart_items` for single and batched changes.

I enforce checkout approval on the server. A confirmation ID expires after five minutes, and any cart edit invalidates it. Call `preview_order` and show the user the total. Wait for approval before sending its `confirmation_id` to `place_order`. If the server asks for a second approval, wait for it and use the new ID.

## Commerce API

Send JSON by POST with a session cookie or bearer token. I use the same [commerce rules](lib/commerce.ts) for REST and MCP.

| Path | Input and behavior |
| --- | --- |
| `/api/search_restaurants` | Optional `cuisine`, `veg`, `veg_type`, `max_price` in rupees per dish, `min_rating` for restaurants and `max_eta` in minutes. Numeric bounds are inclusive. |
| `/api/get_menu` | `restaurant_id` and optional search filters. Closed restaurants cannot supply a menu or accept an add. |
| `/api/add_to_cart`, `/api/update_cart_item`, `/api/view_cart` | Add by `dish_id`, set an absolute `quantity` (zero removes), or read with `{}`. |
| `/api/set_cart_items` | Send `items` with up to ten `{dish_id, quantity}` entries, `expected_revision` from `view_cart` and a fresh UUID as `operation_id`. Zero removes a line. Keep the same operation ID on retry. |
| `/api/preview_order`, `/api/place_order` | Preview with `{}`. Only after approval, submit the returned `confirmation_id`. A second approval may be required. |
| `/api/track_order`, `/api/cancel_order` | Send `order_id`. Only PLACED and ACCEPTED orders may be cancelled. |

Search supports `limit`, `offset` and sorting by price, ETA or recommendation. Use `any_of` for alternatives and `dish_queries` for dishes you need from the same restaurant.

Delivery ETA combines the slowest dish’s prep time with travel time based on distance. The simulator advances every 30 seconds through PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. The browser receives live updates through `/api/events`.

## Latest evaluation · 30 December 2026

I ran [120 scenarios](reports/planner.md) on a local production build with OpenAI GPT-6 Luna, two workers and a fresh SQLite database. **119 passed, including all 40 supplied intents.** I recorded no constraint breaches or errors. The [redacted traces](reports/planner.json) show the requests, tools, saved carts and orders. The private judging tasks are unknown.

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

The 40 intents are included in the full run. These results cover text chat and MCP. They do not measure speech recognition accuracy. I checked eligible orders through approval and compared the saved order with the preview. A correct clarification, refusal or no-match also counts as a pass when the scenario calls for it.

I counted 211 MCP calls and timed 128 chat replies, excluding setup and state inspection. I estimated model cost at $0.10 (₹9.20) per million input tokens and $0.50 (₹46) per million output tokens at **US$1 = ₹92**. This excludes hosting, database fees and cache adjustments.

### What needs work

I passed 27/28 multi-turn chat cases (M4), 20/20 chat guardrails and 32/32 direct MCP checks (M5), and 40/40 supplied intents (M6). In **C26**, I asked Genie to replace two dosas with idli sambar. It kept the dosas and asked me to choose among four variants, even though one matched the name exactly. The [implementation checklist](IMPLEMENTATION_PLAN.md#what-needs-work) describes the remaining fix and the checks for ambiguous edits.

### Other checks

- For the voice release, all 88 application tests passed, including checks for spoken approval, retries and invalid input. In Chrome, both WebAssembly builds transcribed a sample and returned empty text for silence. Both heard “garlic naan” as “garlic non,” so check the dish names before confirming.
- I ran 85 application tests and 6 simulator checks. All passed, along with TypeScript and both the full-server and frontend-only production builds. The local MCP, commerce, chat and four-turn conversation checks passed, including the full two-minute delivery lifecycle.
- I verified the public homepage, guest login, health endpoint and MCP contract separately. A mobile guest added a dish to the shared cart. I saw both lines on the host screen and kept them after ending sharing. MCP Inspector listed ten tools and read an empty cart both locally and over HTTPS. It reported 20 output-schema portability warnings and zero errors on each endpoint. The planner results above apply to my local build.
- The OpenAI provider probe returned the requested two portions. Both optional free-tier probes timed out. I measured the simulator with OpenAI alone.

## How I run the tests

I run the application tests and scoring checks first, then build the app and run the simulator. The simulator starts its own local server, creates temporary test users and uses the configured OpenAI model. Model calls can incur charges.

```powershell
npm test
node --test scripts/hidden/harness.test.mjs
npm run build
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm run eval:hidden
```

The simulator exits with code 1 when a check fails and saves the reports under `reports/`. I keep [the latest full report](reports/planner.md) and [its JSON trace](reports/planner.json) together. For direct MCP checks without model calls, I use `npm run eval:hidden -- mcp`. To run a single scenario, I pass its ID, for example `npm run eval:hidden -- S2`.

With the app running on `localhost:3000`, I use a second terminal for integration checks.

| Command | What I check |
| --- | --- |
| `npm run test:mcp` | Tool schemas, bearer authentication, user isolation and checkout |
| `npm run test:m2` | All six cities, filters, closed restaurants and the full two-minute order lifecycle |
| `npm run test:chat` | Login, live updates, double approval and retries |
| `node scripts/conversation.mjs` | A quantity change, a milder replacement and checkout against the final preview |
| `npm run eval` | A separate first-reply diagnostic with different success rules. I use `eval:hidden` for the end-to-end results above. |
| `npm run providers` | One small planning request per configured provider. This can incur charges and can fail if an optional provider is unavailable. |

## AI usage log

I’m Sourish. I designed and engineered Twiggy Genie and made the product, architecture and deployment decisions myself. I used Codex for help with coding, testing and documentation.
