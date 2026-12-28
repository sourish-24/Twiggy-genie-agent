# Release Twiggy Genie

Use one public GitHub repository, one Railway service, one Vercel project and the existing Neon database. Both hosts build the same commit from the repository root. No additional database or schema reset is required.

## 1. GitHub

Review the staged files with `git diff --cached --stat`. Keep .env, .neon, SQLite files, provider keys, tokens and deployment metadata out of Git. Rotate any credentials that have been disclosed. The brief requires a new public repository created after 21 December at midnight.

```powershell
git commit -m "Prepare Twiggy Genie for Vercel and Railway"
gh repo create twiggy-genie --public --source=. --remote=origin --push
```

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

## 4. Acceptance and handoff

Use the **Vercel production URL** below. The scripts create fresh test accounts and simulated orders. The full commerce test takes about two minutes. The eval uses model credits.

```powershell
$url = 'https://your-project.vercel.app'
Invoke-RestMethod "$url/api/health"
npm run test:mcp -- $url
npm run test:chat -- $url
npm run test:m2 -- $url
npm run eval -- $url
```

- In incognito, open the production URL, try guest chat, add a dish, reload, share a group link with another session, check both portions and follow an order. Confirm SSE and chat stream through the hosted proxy.
- Use [README token instructions](README.md) at the production origin. Verify Streamable HTTP at `$url/mcp` with MCP Inspector, Cursor or Claude Desktop. Confirm unauthenticated access fails. Check the direct Railway endpoint separately if the proxy fails.
- Record live results, provider usage and actual pricing in README. Flag unavailable costs. Record the public links and verify them before submission. Set provider spending alerts and monitor public signup, demo, eval and chat traffic. The application does not enforce per-user rate limits.
- Keep the production services and database available through 31 January. To roll back, redeploy a previously verified commit on both hosts and repeat the checks. Do not reset Neon.

## Three-line submission draft

Twiggy Genie helps people find suitable food, edit a shared cart and approve a simulated order in chat or through MCP.

Next.js on Vercel forwards requests to Railway, where typed MCP tools enforce safety and checkout rules against Neon PostgreSQL.

Next I would improve no-match suggestions, add usage limits and measure cost per successful order.
