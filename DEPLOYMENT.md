# Release Twiggy Genie

Use one public GitHub repository, one Railway service, one Vercel project and the existing Neon database. Both hosts build the same commit from the repository root. No additional database or schema reset is required.

## 1. GitHub and local release checks

[The public repository](https://github.com/sourish-24/Twiggy-genie-agent) already exists and both hosts use `main`. Review `git status --short` and `git diff --cached --stat` before release. Include the planner, edit executor, task model, checklist component and regression tests alongside the modified handlers. Check that the [current report](reports/planner.md) and its [redacted trace](reports/planner.json) are available. Keep local credentials, databases and deployment metadata out of Git.

Run these checks with `BACKEND_ORIGIN` unset and OpenAI configured on the server. The simulator uses a temporary SQLite database and incurs model charges. Review each miss in [the implementation plan](IMPLEMENTATION_PLAN.md#what-needs-work) before deciding to release.

```powershell
npm test
node --test scripts/hidden/harness.test.mjs
npm run build
npm run eval:hidden
```

**Verification on 30 December 2026.** The public homepage, guest login, health check, two-client MCP script and Inspector discovery and cart read passed. A phone-sized guest added a dish to a live group, the host saw the new total and closing sharing preserved both lines. These checks cover the public release. The planner, checklist and cost measurements in the README were tested on the local production build.

## 2. Railway backend

Railway builds the main branch using Railpack, Node 24 and pnpm. The existing backend is the **Twiggy-genie-agent** service in **lively-courtesy**, environment **production**. Leave PORT assigned by Railway.

The [Railway configuration](.railway/railway.ts) manages this service only. Environment variables stay in Railway. Normal Git pushes deploy application code. They do not apply infrastructure changes. After editing the configuration, use the Railway CLI from the repository root with dependencies installed.

```powershell
railway status
railway config plan
# Check the project, service and proposed changes before applying.
railway config apply
railway config plan --detailed-exit-code
Invoke-RestMethod https://twiggy-genie-agent-production.up.railway.app/api/health
```

Expect the final plan to report no changes and the health check to return `ok: true`. To reverse a configuration change, restore the previous TypeScript settings, review the plan and apply again.

| Variable | Railway value |
| --- | --- |
| DATABASE_URL | Existing pooled Neon PostgreSQL URL with TLS. The database role needs permission to create twiggy_users on first run. |
| GOOGLE_GENERATIVE_AI_API_KEY, GOOGLE_MODEL | Optional Google free tier. Leave blank for OpenAI-only deployments. |
| OPENAI_API_KEY, OPENAI_MODEL | Primary provider. These are the only model settings needed for chat. |
| OPENROUTER_API_KEY, OPENROUTER_MODEL | Optional free-tier fallback. Select a free model and restrict spending on the provider account. |
| FRONTEND_ORIGIN | Add the exact Vercel production origin once known, e.g. `https://your-project.vercel.app`. No trailing slash. Redeploy Railway after changing it. |

I budget for OpenAI only. Free-tier quota exhaustion on Google or OpenRouter is expected. Verify OpenAI ordering independently of those optional services.

Leave APP_ORIGIN and BACKEND_ORIGIN unset on Railway. Genie reaches /mcp on its own port. Never copy the local APP_ORIGIN. Check `https://your-service.up.railway.app/api/health` for `{"ok":true}`. A failed database check returns 503. Verify provider access separately. The health endpoint does not spend model credits.

## 3. Vercel frontend

Import the same repository with the Next.js preset, root directory and Node 24. Use [the checked-in build settings](vercel.json). Enable Corepack if required to use the pinned pnpm version. Set **BACKEND_ORIGIN** to the public Railway HTTPS origin without a trailing slash before building. Keep credentials and database URLs off Vercel. A backend URL change requires a frontend rebuild.

The frontend builds only .tsx and .jsx pages. Keep HTTP handlers in route.ts. The route list should show / and /group, with /api/* and /mcp forwarded by [Next rewrites](next.config.mjs). Avoid preview domains for the submission. Allow public access to the production URL and set FRONTEND_ORIGIN on Railway. Never allow arbitrary origins for cookie writes.

### Voice assets

The separate static Vercel project [twiggy-voice-assets](https://twiggy-voice-assets.vercel.app/) serves the pinned files under `/tinyasr/v10-82df8aa-688bb32/`. Regular Twiggy releases require no asset upload, storage credentials or extra environment variables. Leave `NEXT_PUBLIC_TINYASR_BASE_URL` blank to use this default. The browser never falls back to upstream hosts.

For a new release, stage only public assets in a new versioned folder. The current files come from [TinyASR web](https://github.com/dkaraush/tinyasr/tree/82df8aaa266baacd80f54f80459028dd24e55b31/web) (`tinyasr-relaxed.wasm`, `tinyasr.wasm`) and [Telegram models](https://huggingface.co/TelegramMessenger/TinyASR/tree/688bb321efd4609a4ff1378647faba0a6ce4e48e/models) (`en-ru-uk.tzf.gz`, `hi-mr-ur.tzf.gz`, `silero_vad.onnx.gz`). Preserve the Apache 2.0 and Silero MIT notices and previous version folders for existing clients. Serve with public CORS, immutable one-year caching and raw gzip bytes without a gzip Content-Encoding header.

Deploy the static directory independently of the app. Check anonymous cross-origin downloads, then update the URL, file sizes and hashes in [the worker](public/voice/worker.js). Verify both WASM variants before releasing the frontend.

## 4. Acceptance and handoff

Use the **Vercel production URL** below. The scripts create fresh test accounts and simulated orders. The full commerce test takes about two minutes. The eval uses model credits.

```powershell
$url = 'https://twiggy-genie-agent-gilt.vercel.app'
Invoke-RestMethod "$url/api/health"
npm run test:mcp -- $url
npm run test:chat -- $url
npm run test:m2 -- $url
node scripts/conversation.mjs $url
npm run eval -- $url
```

- Verify the frontend and backend release revisions. In a fresh Bengaluru guest session, add Jeera Rice from Tadka Cafe 73 (`D1806`). Ask “Remove Jeera Rice and add two ₹272 Dal Makhani”. Watch the four rows update above Activity. Expect one `set_cart_items` call, a ₹544 preview and no placement. Reload on mobile to check the saved rows. Clear chat should remove the checklist and preserve the cart.
- Repeat from a fresh rice cart with an unavailable ₹999 variant. Confirm no write. With two rice lines, answer the clarification and check only the intended portion changes. Retry a turn with its original ID and verify there is no extra quantity. Recheck diet, budget and guest portions. Track unresolved cases in [the release checklist](IMPLEMENTATION_PLAN.md#delivery-tracker).
- In incognito, open the production URL, try guest chat, add a dish, reload, share a group link with another session, check both portions and follow an order. Confirm SSE and chat stream through the hosted proxy.
- Use [README token instructions](README.md) at the production origin. Verify Streamable HTTP at `$url/mcp` with MCP Inspector, Cursor or Claude Desktop. Confirm unauthenticated access fails. Check the direct Railway endpoint separately if the proxy fails.
- Keep the hosted first-reply diagnostic separate from the local end-to-end simulator. The latter starts its own loopback server. Record the provider, measured tokens and pricing assumptions with each published evaluation. Record the public links and verify them before submission. Set provider spending alerts and monitor public signup, demo, eval and chat traffic. The application does not enforce per-user rate limits.
- Keep the production services and database available through 31 January. To roll back, redeploy a previously verified commit on both hosts and repeat the checks. Do not reset Neon.

## Three-line submission draft

I built Twiggy Genie to help people find food, share a cart and approve simulated orders in chat or through MCP.

Genie plans edits and shows each step. My Next.js server checks the whole cart through MCP before saving changes and asking for approval.

Next I’d improve exact-name matching for replacements, expand language coverage and add per-user rate limits.
