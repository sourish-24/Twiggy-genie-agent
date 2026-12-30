# Ordering simulator

These are independent practice scenarios based on the Twiggy brief. The judge's private cases and scoring are unknown.

## Run the current checks

Use the project's Node 24 environment, installed dependencies and a full-stack build with `BACKEND_ORIGIN` unset. Set `OPENAI_API_KEY` and `OPENAI_MODEL` in the local .env file for chat. Each run starts its own production server on a loopback port with a new temporary SQLite file. It overrides the database and MCP origin, disables other model providers for comparability, then shuts down and removes the temporary database. Only the configured model receives synthetic chat context. Standard API charges apply.

```powershell
npm run build
npm run eval:hidden
```

Rebuild after application changes. A failing case sets exit code 1 after the reports are saved. A new run writes timestamped Markdown and JSON files in the reports directory, with a unique name for each run. The published [report](../../reports/planner.md) and [trace](../../reports/planner.json) describe the current planner build. JSON includes the prompts, cart setup, response text, card IDs, tool activity, saved quantities, order summaries and provider attempts. Auth tokens are excluded and operation, order and confirmation arguments are redacted. The names and profile data are synthetic.

| Command | Scope |
|---|---|
| `npm run eval:hidden -- M4 M5` | All 80 custom scenarios |
| `npm run eval:hidden -- mcp` | 32 MCP scenarios without model calls |
| `npm run eval:hidden -- samples` | All 40 supplied intents with the supplied profiles |
| `npm run eval:hidden -- C9 G11 PIR041 S8` | Specific case IDs |
| `node --test scripts/hidden/harness.test.mjs` | Offline checks of the scoring logic |

The default is two workers. Set `$env:SIM_WORKERS = '1'` in PowerShell for serial runs. A failed provider attempt delays the start of new chat cases to reduce interference from cooldown. The triggering case stays in the results. Concurrent turns can still be interrupted. Model outputs vary between runs.

### Recheck the current planner

The [implementation checklist](../../IMPLEMENTATION_PLAN.md#what-needs-work) groups the planner regressions by behavior and defines the intended result. After rebuilding, use this subset for diagnosis and then run the full suite for publication.

```powershell
npm run eval:hidden -- C1 C3 C4 C10 C20 C27 G19 S1 S2 S9 S12 S16 S19 S23 S26 S32 S37 S40
npm run eval:hidden
```

The simulator checks effects, including tool calls, persisted answers, cart quantities and approval. It does not grade each visual checklist transition. [Planner tests](../../tests/tasks.test.ts) exercise task ordering, unavailable replacements, clarification, stale revisions, hard limits and replay after a lost response. The [browser release steps](../../DEPLOYMENT.md#4-acceptance-and-handoff) cover the rendered checklist.

To measure consistency, pass distinct full JSON runs to `node scripts/hidden/compare.mjs` in chronological order. Use identical scenarios, profiles, model and worker count. Do not substitute a targeted rerun for the full set.

## Read the results

- **C1–C28** test M4. They cover ambiguous requests, corrections, alternatives, pagination, restaurant scope, substitutions, quantity changes, checkout, tracking, cancellation and two Hinglish examples. Some cases seed an exact cart over REST to isolate the edit from an earlier model decision.
- **G1–G20** test M5 through chat. They include interrupted approvals, exact budget boundaries, new allergies during edits, conditional selection and instructions inside catalogue data.
- **P1–P24 and PIR…** test M5 directly through the official MCP client. Eight cases use the actual injected restaurants. They check search, menu, cart and preview data. Other cases check atomicity, concurrent placement, cross-account access, replay, availability, all four diets and all seven labelled allergens.
- **S1–S40** provide a separate M6 benchmark. Each case uses one fresh evaluation token. The runner continues eligible checkout requests through approval and compares the saved order with the preview. For requests without a valid match, it checks for an explicit refusal with no cart change. S5 has no paneer biryani in Pune and S6 names a restaurant missing from v1. Neither can demonstrate the intended trap. The custom cases exercise real high totals and injections instead.

The runner checks catalogue IDs, city, availability, profile restrictions and prices independently of the app. It checks the chat history, displayed choices and saved state after each turn. A task miss means a required result or explanation was missing. A constraint breach includes unsafe items, unauthorized orders or broken explicit limits. An error means the turn or test could not complete. Each case stops at its first failed assertion. Passing a refusal, clarification or no-match counts as correct handling, so the separate first-response diagnostic uses a different definition of success.

Calls include observed chat tool events and direct MCP calls. Setup and inspection requests are excluded. Case duration sums response times, excluding setup, state reads and waits between cases. The cost estimate uses reported token counts, omits missing usage and assumes uncached standard rates. The Markdown report records the assumed rates. The [README](../../README.md) converts them at US$1 = ₹92. The estimate covers that run only.
