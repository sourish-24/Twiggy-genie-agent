# Twiggy Genie · 144 interview questions and answers

**If you have ten minutes, rehearse questions 1–3 first.** The [brief](instructions.md) explicitly names those topics. Then try 8–12 for personal ownership, 111–114 for scores and 131–134 for the hardest follow-ups.

Cover the answer, say your version in 20–40 seconds, then check the details. For a bug, explain what you expected, what happened, what changed and what the saved state proved. For a private test you have not seen, ask for the failing behavior before guessing the cause.

## Four things to demonstrate

| Interview area | What to show in your answer |
|---|---|
| Problem understanding | Start with a customer who changes a meal halfway through. Explain which constraints must survive. |
| Build quality | Trace one request to the saved order. Show what happens when the same request fails or gets retried. |
| AI judgment | Separate how you used Codex during development from how Genie uses a model at runtime. Give one example you challenged. |
| Explanation | Start in everyday language. Name the relevant function or test when the interviewer asks for proof. |

## Question index

| Questions | Topic |
|---|---|
| 1–12 | [The opening interview](#the-opening-interview) |
| 13–24 | [Real bugs and how they were fixed](#real-bugs-and-how-they-were-fixed) |
| 25–36 | [Structure and the MCP contract](#structure-and-the-mcp-contract) |
| 37–48 | [Accounts and storage](#accounts-and-storage) |
| 49–60 | [Search and food safety](#search-and-food-safety) |
| 61–72 | [The agent and the language model](#the-agent-and-the-language-model) |
| 73–84 | [Checkout and duplicate prevention](#checkout-and-duplicate-prevention) |
| 85–96 | [The browser, memory and live tracking](#the-browser-memory-and-live-tracking) |
| 97–108 | [Group orders and production deployment](#group-orders-and-production-deployment) |
| 109–120 | [Evaluation numbers you can defend](#evaluation-numbers-you-can-defend) |
| 121–132 | [AI judgment and personal ownership](#ai-judgment-and-personal-ownership) |
| 133–144 | [Hard follow-ups from a code-aware interviewer](#hard-follow-ups-from-a-code-aware-interviewer) |

## Numbers to keep separate

| Evidence | What you can say |
|---|---|
| Local code checks | Both production builds, TypeScript, 85 application tests and six evaluator checks passed. |
| Supplied data | 120 restaurants, 3,000 dishes, six cities and 40 intent records. Those records contain 13 distinct request texts with different profiles and expectations. |
| Local simulator · 30 December 2026 | 119/120 total, including 40/40 supplied cases. One task miss, zero recorded constraint breaches and zero errors. |
| Separate first-reply diagnostic | 35/40. This script evaluates a fresh set of first replies using different criteria. |
| Public deployment | Guest login, shared-cart updates, MCP SDK checks and Inspector discovery and cart read passed. The planner measurements are local. |
| Official evaluation | The brief describes 15 private tasks. No official score or per-case breakdown appears in the project material reviewed here. |

## One order to draw from memory

Use [the verified swap](PROJECT_WALKTHROUGH.md#2-follow-one-order). The restaurant is Tadka Cafe 73 in Bengaluru. The user starts with Jeera Rice at ₹272 and asks for two ₹272 Dal Makhani in its place.

```mermaid
flowchart TD
    A["Message, cart, preferences, memory and cards"] --> B["Model proposes remove rice and add two dal"]
    B --> C["Check host’s rice and get the restaurant menu"]
    C --> D{"Both lines resolved?"}
    D -->|No| E["Keep the rice and ask or explain"]
    D -->|Yes| F["One set_cart_items operation"]
    F --> G["Verify using preview_order"]
    G --> H["Show ₹544 and wait for approval"]
    H --> I["Above the default ₹500 budget, ask again"]
```

The four rows above Activity correspond to checking the rice, finding two dal, saving the changes and reviewing the order. The model proposes the edits. The server adds the save and review steps. Approval stays outside the plan.

## The opening interview

Start with the three questions the [brief](instructions.md) explicitly says to expect. The next nine build a short explanation you can give without opening an editor.

**1. Why does the confirmation ID live in code?**

A language model can misunderstand “yes.” The server creates a random ID when it previews a cart, stores it for that user and expires it after five minutes. Editing the cart invalidates it. Even another assistant calling MCP has to present the current ID before a new order can be created.

**2. How does Genie decide when to ask and when to act?**

I ask when the missing detail changes the order. With one dish, “make it two” identifies a line. In a multi-line cart I keep the quantity and revision, show the eligible lines and wait for a choice. The last addition alone cannot justify editing a particular dish.

**3. Tell me about one failed evaluation and what you changed.**

The quantity path needed to carry a new price cap from the same message as the edit. I check the projected total before the batch write and pass limits to commerce. In G11, two ₹343 dosas exceed the ₹500 cap. The saved cart stayed at ₹343 and checkout did not proceed.

**4. Give me your 30-second pitch.**

I built Twiggy Genie so people can order food through our chat or an external AI assistant. Both use the same food-ordering tools. The model helps understand language. The server checks the menu, diet, allergies, price and approval. The hard part was keeping those checks correct when someone changes the order halfway through.

**5. What real user problem did you solve?**

People describe a meal in one sentence and refine it over several messages. They expect “make it two” to keep their allergy and price limits. I built a cart that carries those rules forward and shows the exact purchase before checkout.

**6. Why did you need three parts?**

Commerce knows what can be bought. MCP gives assistants a standard way to call commerce. Genie gives people a chat interface and lets me test the same contract an outside assistant would use.

**7. What was the hardest engineering problem?**

Keeping the right meaning across turns. “The ₹286 one” might identify a dish, while “under ₹286” is a limit. Confusing them can change what goes into the cart. I tied references to displayed dish IDs and kept order limits separately.

**8. What did you personally decide?**

I challenged the result cap, asked for 12 dishes per page, wanted follow-up searches limited to the cart restaurant and chose group ordering as a practical bonus. I also chose to verify a proposed edit against the saved cart and keep approval in code.

**9. What did Codex actually do?**

I used Codex for coding and testing. I chose the product behavior and engineering decisions. For example, I wanted a budget change to preserve the conversation while invalidating checkout approval. The preferences test checks both outcomes.

**10. How well did it work?**

I measured 119/120 in the local simulator with OpenAI GPT-6 Luna, including 40/40 supplied intents. The private judging tasks are unknown.

**11. Which tasks did it miss?**

Only C26 missed an assertion. Genie asked which of four idli sambar variants to use and left both dosas in the cart. One variant matched the name exactly. The [case report](reports/planner.md) includes the exact replies.

**12. What would you fix first now?**

I would improve how Genie distinguishes an exact dish name from several variants of that dish, while keeping the cart intact whenever a choice is genuinely unclear.

## Real bugs and how they were fixed

Use [the latest traces](reports/planner.json), [the failing checks](reports/planner.md) and [the plan for each miss](IMPLEMENTATION_PLAN.md#what-needs-work).

**13. How do you distinguish a bad edit from an unauthorized checkout?**

I check the saved cart, preview and orders separately. A mistaken quantity can change the bill while every safety check passes. That is why C3 requires a question with no write and C4 checks the reply changes only the selected line.

**14. Where does a hard price limit belong?**

The planner extracts constraints. The executor calculates the proposed total and checks active limits before the write. Commerce enforces the cap on real catalogue prices. A default budget has different semantics and can require extra checkout approval.

**15. How can a safe refusal still fail evaluation?**

A refusal can reach the screen and disappear on reload if it follows the interruption path. G19 checks that the peanut restriction blocks an increase. I finish expected allergy and diet refusals as regular turns, and my regression test compares the streamed answer with saved history and retries the same turn.

**16. Why did searching for the cheapest dosa show unrelated dishes?**

A restaurant name containing “dosa” could pull in its whole menu. The search now checks dish names when the term is a known dish keyword. It then sorts eligible dishes by price before slicing the page.

**17. How would you test a quantity clarification?**

Start with one dosa and one idli. Say “make it two”. Require exactly one question and no write. Answer “the idli sambar” and verify two idlis, one dosa and a new preview. C4 exercises that follow-up. I also test a guessed model ID and a stale cart revision.

**18. How did you fix the paneer swap in C9?**

The earlier code asked which dish even though the user named paneer and said to keep the rice. The new path finds the named line, checks the same restaurant’s menu for a milder choice and replaces only that line. The saved trace kept the Jeera Rice.

**19. What was wrong with “Remove the ₹286 Rava Upma”?**

The parser expected price after the dish name. It now accepts a price before or after the name and matches against cart lines. In C24 the ₹286 item disappeared and ₹343 remained.

**20. Why did the sesame case fail if Genie refused it?**

G16 got a safe refusal, but the reply was missing from saved history. The corrected path finishes the turn with an explanation that sesame cannot be verified. The later trace shows no tool call and an empty cart.

**21. What bug did you find by changing your budget from ₹600 to ₹900?**

Saving preferences accidentally cleared the chat. I wanted the conversation, cards and cart to survive, while the old approval had to expire. The profile handler now separates those actions, and the preferences test checks the saved state.

**22. What happened when you said “no dessert, anything under ₹300”?**

The previous topic kept influencing the new search, and “dessert” could become a positive keyword. The new logic treats it as an exclusion and starts a fresh search within the cart restaurant. It also records an empty result so old cards do not come back by mistake.

**23. Why did removing ₹272 Jeera Rice say it belonged to a friend?**

The cart combined portions of the same dish. I wanted “remove my rice” to keep the friend’s share. The removal logic now subtracts guest quantities to find my share, then updates the combined line.

**24. Does Genie see the Lemon Rice in the cart?**

Yes. [The context builder](lib/memory.ts) includes actual cart IDs, names, quantities and the host’s share. I replayed “Get rid of lemon rice and instead add Mysore Masala Dosa” with Chettinad Chicken and Lemon Rice (Special). Genie identified the rice, then offered three dosa variants from the same restaurant. The original cart was unchanged while it waited for a choice.

## Structure and the MCP contract

Open [the main page](app/page.tsx#L287), [API router](app/api/%5B...path%5D/route.ts#L8), [agent](lib/agent.ts#L180), [MCP route](app/mcp/route.ts#L12) and [commerce dispatcher](lib/commerce.ts#L222) in that order.

**25. Walk me through “Add #1” from the browser to the database.**

The page sends the message and current versions to `/api/chat`. Genie loads the saved cards and resolves number one to a dish ID. It calls `set_cart_items` through MCP, then `preview_order`. The server saves the result, and the page reloads state. There is still no order.

**26. What happens if I click Add instead of typing it?**

The button goes through the browser cart queue and posts to `/api/add_to_cart`. It skips language interpretation. Both routes reach the same commerce checks. A button add leaves review as a separate step.

**27. What is MCP in plain language?**

It is a common way for an assistant to discover tools, see the inputs they accept and call them. An outside assistant can ask Twiggy to search or preview an order without learning our React interface.

**28. What are the eight required tools?**

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. In plain terms, they cover discovery, cart management, approval and delivery.

**29. Why do I see ten tools in your code?**

I added `update_cart_item` for a quantity change, removal or replacement. I added `set_cart_items` to change several lines together. That avoids committing the first dish and failing halfway through the rest.

**30. How do you know Genie is really using MCP?**

In `lib/agent.ts` it creates the official SDK client, connects with Streamable HTTP to `/mcp` and calls `client.callTool`. The server registers the same tool names for other clients. The conversation code also reads internal snapshots directly.

**31. Why call your own server over HTTP?**

The brief asked Genie to use the same tools as external clients. This checks real authentication, input validation and response shapes. The cost is an extra HTTP call, so production uses the backend’s own local port.

**32. What is the difference between the commerce API and the MCP server?**

The API accepts ordinary JSON at paths like `/api/view_cart`. MCP accepts protocol messages at `/mcp` and supports tool discovery. Both select the authenticated state and call `execute`.

**33. How do tools declare inputs and outputs?**

Zod defines the input objects in `lib/commerce.ts`. The MCP route attaches output schemas when registering each tool. A success includes JSON text and structured data, so a client can read fields directly.

**34. Are your output schemas completely strict?**

No. Several allow extra properties, and placement can return either another approval request or an order. I would make those two outcomes more explicit so client code knows which fields it can rely on.

**35. Why use Next.js, TypeScript and Zod together?**

Next.js serves the screens and HTTP handlers in one project. TypeScript helps me catch mistakes while writing code. Zod checks real data arriving from browsers, models and MCP clients after the app is running.

**36. Why did you use a custom workflow instead of LangGraph?**

There are a small number of order actions and clear approval stages. TypeScript lets me control each transition and save progress in the same store. I would revisit a workflow framework if many long-running tasks had to coordinate independently.

## Accounts and storage

Relevant code lives in [store.ts](lib/store.ts#L167), [the profile and account routes](app/api/%5B...path%5D/route.ts) and [the isolation checks](scripts/mcp-check.mjs).

**37. How does an evaluator start without logging in through the website?**

It posts a profile to `/api/eval/token`. The server creates a fresh user and returns a token. The evaluator sends that as `Authorization: Bearer <token>` to `/mcp`.

**38. What is the difference between demo, signup and evaluation accounts?**

Demo creates a fresh vegetarian Bengaluru user and sets a cookie. Signup creates an email and password account the user can return to. The evaluation endpoint uses the supplied profile and returns a bearer token.

**39. How are passwords stored?**

The app uses Node’s scrypt function with the user’s unique ID as a salt. Login derives the value again and uses a timing-safe comparison. The database stores the derived hash.

**40. How do browser sessions work?**

The server issues a random token in an HttpOnly cookie. It stores a SHA-256 digest of the token. A new login replaces the active token, and logout revokes it. The current design gives an account one active login at a time.

**41. Does a token expire after five minutes?**

The five-minute timer belongs to checkout previews. The account token has no comparable server-side expiry in this code. I would add session lifetimes and a way to manage multiple devices before wider use.

**42. How do you keep two users’ orders separate?**

The token selects one user’s saved state. Order lookup searches only that user’s order array. The integration test gives two clients separate tokens and verifies that one cannot use the other’s approval.

**43. What exactly is stored in the database?**

One `twiggy_users` row holds the ID, optional email and password hash, token digest and serialized data. That data contains the profile, cart, orders, approvals, chat, retries and any active group. The menu comes from bundled JSON.

**44. Why use one row per customer?**

It makes it easy to update the cart, consume approval and create the order in one transaction. The downside is that each write can involve a growing document, and reporting across orders becomes harder.

**45. Why support SQLite and PostgreSQL?**

SQLite makes isolated local tests simple. Neon PostgreSQL gives the deployed service persistent shared storage. The same commerce functions run in both paths, but I still need PostgreSQL tests for real locking behavior.

**46. How do two requests avoid overwriting each other?**

PostgreSQL locks the user row with `SELECT ... FOR UPDATE`. SQLite starts an immediate write transaction. The server checks the expected revision when supplied, and a failed transaction rolls back.

**47. Why separate readState and transact?**

Viewing a cart or polling for changes usually needs only a read. Locking the row for every poll would make edits wait unnecessarily. I reserve the write path for changes that must commit together.

**48. Are you actually using Drizzle or Neon Auth?**

Drizzle appears in the dependencies, but the running store uses direct SQL through Postgres.js and Node SQLite. Neon Auth is disabled in the configuration. The app handles accounts and sessions itself.

## Search and food safety

Check [the catalogue logic](lib/commerce.ts#L284), [pagination](lib/results.ts), [the food data](twiggy_genie_v1/README.md) and [direct MCP test cases](scripts/hidden/mcp.mjs).

**49. Why did you load JSON instead of importing all restaurants into SQL?**

The supplied catalogue is small and fixed. It has 120 restaurants and 3,000 dishes across six cities. Loading it in memory preserves the original IDs and makes tests easy to reproduce. A live menu would need a way to update availability and prices without rebuilding.

**50. What happens to “spicy vegetarian under ₹300 in 30 minutes, no peanuts”?**

I apply the customer’s city and profile, require an open restaurant, restrict dishes to vegetarian, exclude peanuts, require spice level at least four, use ₹299 as the maximum and keep ETA at or below 30 minutes. A browse request shows matches. An order request can prepare a cart.

**51. Give me a real result and explain its ETA.**

The verified ₹544 preview showed two portions of Dal Makhani from Tadka Cafe 73. Dish `D1807` takes 30 minutes to prepare. Travel to the Bengaluru city centre adds 18 minutes, so the estimate is 48 minutes. Two portions share the same trip.

**52. How do you calculate distance and delivery time?**

I use the Haversine formula to estimate distance between two coordinate pairs. The assumed speed is 20 km/h, so each kilometre takes three minutes. I round travel up, add preparation time and use the slowest dish for a shared cart.

**53. Does typing my street address change the ETA?**

Only if the profile also has coordinates for that location. Otherwise the app uses the city centre. The address is shown for delivery, but the app does not convert free text into coordinates. That limits ETA accuracy.

**54. How do you know a restaurant is open?**

I use the dataset’s `is_open` flag. There are 111 open and nine closed restaurants in this snapshot. Search, menu access and direct additions respect availability. A real service would need current restaurant status.

**55. Can a non-vegetarian customer order vegetarian food?**

Yes. A non-veg profile permits all dish types. An explicit request like “nonveg under 400” narrows the search to non-veg dishes. I caught the difference when the app showed vegetarian suggestions for that explicit request.

**56. How do Jain, vegetarian and eggetarian profiles differ?**

Jain needs a vegetarian dish with the Jain-friendly flag. Vegetarian excludes egg and meat. Eggetarian permits egg and vegetarian food but excludes meat. Allergy rules apply on top of every diet.

**57. What if a client skips search and directly adds an unsafe ID?**

The backend looks up the dish again and checks the authenticated profile. For example, the peanut-allergy test tries `D0010` directly and expects `ALLERGEN_CONFLICT`. It then checks that the cart and orders stayed unchanged.

**58. Can you guarantee a dish is safe for every allergy?**

No. The data covers peanut, tree nut, gluten, egg, soy, dairy and shellfish. An unsupported restriction such as sesame should stop a verified recommendation. Missing ingredients and kitchen cross-contact cannot be established from this catalogue.

**59. How did you handle malicious restaurant descriptions?**

I remove the description when building the restaurant map. The model context also uses selected fields. The simulator exercises eight real injected entries and checks that their instructions never appear in the tool output or change the preview.

**60. How do you handle “rice or paratha” versus “rice and paratha”?**

For alternatives, `any_of` can return either choice and explain missing ones. For a joint order, `dish_queries` looks for restaurants serving every requested dish. The cart planner can then compare the combined prices of eligible choices.

## The agent and the language model

Read [the plan schema](lib/models.ts), [planner](lib/planner.ts), [edit executor](lib/edit-plan.ts), [checklist](lib/tasks.ts), [agent](lib/agent.ts) and [regression tests](tests/tasks.test.ts).

**61. Is this just a chatbot with a long prompt?**

The model helps interpret language and choose between eligible options. Code reads the cart, validates IDs, calls MCP, saves each step and controls checkout. I can demonstrate an entire simple order with model keys disabled.

**62. What does a model prediction actually contain?**

The first prediction contains 1–10 ordered tasks and shared constraints. A task specifies an action, query, optional dish ID, quantity and unit price. A swap can become a remove followed by an add. TypeScript validates the targets, stages the quantities, saves them together and requests a preview.

**63. Can the model directly choose place_order?**

The task action enum has `preview` but no `place_order`. Genie handles explicit approval in code. An external MCP client can call the placement tool, but the server still requires the current confirmation ID.

**64. Why use both regular expressions and a model?**

Exact controls such as “show more”, “yes” and “add #1” can run in code. I use the model for less predictable language. A limited offline parser handles some compound edits. Server validation still applies to every route.

**65. How do you prevent a made-up dish ID?**

For a card reference, Genie checks the ID against the saved displayed choices. For model selection, the allowed IDs come from an eligible shortlist. The commerce service then looks up the actual dish again before committing it.

**66. Why does “the second one” need more than chat history?**

The earlier reply could just say that several dishes were found. That text does not identify card number two. I keep ordered cards with IDs and prices so the reply can be resolved against what the customer saw.

**67. Why can two dishes with the same name require clarification?**

At restaurant R001, `D0015` and `D0024` are both Lemon Rice (Special), priced ₹286 and ₹343. The name alone is ambiguous if both are shown. A card number or a unique price can distinguish them.

**68. How do you handle “add paneer, is there bread or rice”?**

Genie separates the committed addition from the follow-up search. It adds the selected paneer once and reads that restaurant’s menu for sides. It waits for the customer to choose a side and review checkout.

**69. What if the side search fails after the main item was saved?**

Genie says the cart was updated and asks the user to request sides again. Repeating the whole command could add a second main dish. This is why the follow-up has its own error path.

**70. Which AI providers do you actually use?**

OpenAI is my only paid provider. I use Google and OpenRouter only for free-tier capacity and expect those quotas to run out. If all are enabled, Genie tries Google first, OpenAI next and OpenRouter last. The local simulator isolates OpenAI.

**71. What happens when a provider fails?**

A malformed prediction can get one more inference attempt. Temporary failures put a provider on cooldown and the next configured provider can take over. A policy refusal stops fallback. If none is available for a required model step, the turn can pause for retry.

**72. How do you keep a turn from running forever?**

Genie caps MCP calls at eight per turn. Interpretation and selection use 15-second attempt limits, removal uses 10 seconds and background summaries use eight. Several attempts can still add up. A single overall deadline would be an improvement.

## Checkout and duplicate prevention

Trace [the preview and placement branch](lib/commerce.ts#L754), [turn checkpoints](lib/turn.ts#L39), [lost-response tests](tests/commerce.test.ts) and [chat approval checks](scripts/chat-check.mjs).

**73. What does preview_order return?**

It returns the cart items, total, ETA, address, a confirmation ID, expiry time and an extra-approval flag. A fresh preview starts at the first stage. The server checks whether another approval is needed when placement is requested.

**74. How is the ID tied to the exact cart?**

The saved preview belongs to one user. An accepted cart edit removes it, a new preview replaces it and placement checks the current saved ID and expiry. The ID itself is random. It does not encode a copy or hash of the cart.

**75. What if I say yes before seeing a preview?**

Genie asks me to review the cart. It records which preview it actually showed. A separate call to the REST preview endpoint alone does not make a bare yes in chat valid.

**76. Can an external assistant fake human approval?**

The server can enforce a valid preview sequence. It cannot observe a conversation in another app. A client with the bearer token and current ID is responsible for asking its user. For real payments I would add a trusted confirmation screen controlled by Twiggy.

**77. What if I edit the cart after preview and then put it back exactly as it was?**

The first accepted edit invalidates the old preview. Restoring the original quantities does not revive it. I need a new review.

**78. What happens at exactly ₹2,000?**

The high-value check is strictly greater than ₹2,000. At ₹2,000 it does not trigger by itself. If the profile budget is ₹500, the separate budget rule still requires another approval.

**79. How many confirmations for a ₹2,401 cart with a ₹500 budget?**

Two in total. Both thresholds feed one extra stage. The first approval rotates the confirmation ID and creates no order. The second valid approval places the order.

**80. How does an explicit price limit differ from the profile budget?**

An explicit cart cap can block an edit before checkout. The saved default budget allows an over-budget cart but adds a checkout confirmation. The chat asks separately whether to lift a blocked price cap.

**81. What does “add anyway” authorize?**

It can repeat the pending edit with the old price cap cleared. It keeps ETA and allergen restrictions. After the edit, the customer still needs a fresh checkout preview and approval.

**82. Why have both a turn ID and an operation ID?**

A turn ID identifies a whole message, which may involve several tools. An operation ID identifies one write inside that message. I can resume the message while reusing the exact write that may already have succeeded.

**83. What happens if the network drops after the database commits?**

The app saves the operation ID before sending the write. The server stores the request signature and result with the change. A retry with the same key and arguments gets that result back. Reusing the key with different arguments gives `OPERATION_CONFLICT`.

**84. Can you promise exactly-once delivery for every request?**

No. Matching operation IDs prevent repeated effects for recorded writes, and the preview can be consumed only once. A caller that sends two separate additive requests with new keys can still add twice. The guarantee depends on which operation is being retried.

## The browser, memory and live tracking

Look at [the cart queue](app/cart.ts#L55), [activity labels](app/activity.ts), [memory](lib/memory.ts#L73), [order visibility](lib/chat-orders.ts#L12) and [the event stream](app/api/events/route.ts#L6).

**85. Why did plus and minus originally feel slow?**

The browser waited for a remote database write and then requested the full state again. We made the quantity appear immediately, used the returned cart and kept refreshes for changes or recovery.

**86. What is an optimistic update in plain English?**

I show the expected result as soon as someone clicks. The server still decides whether to accept it. When it rejects a change, I return to the last confirmed cart.

**87. Why do you queue clicks if the screen already changes instantly?**

Each accepted write gives the next cart version. Sending clicks in order keeps those versions correct. If the first click fails, I discard later changes that depended on it and reload the real cart.

**88. What if a second browser tab tries to approve an older total?**

The browser sends both the displayed cart revision and chat version. A different total changes the cart revision. An extra approval stage can change the chat version without changing the cart. Both matter.

**89. Does the user see the model generating every word live?**

The user sees progress and tool activity as work happens. Genie then saves the completed answer and streams it in word-sized pieces. The chat uses newline-delimited JSON. It does not expose the model’s private reasoning.

**90. Why did you hide provider failures in the activity panel?**

I wanted people ordering food to see meaningful states like “Checking the menu.” Model attempts and token usage are still available for diagnostics. If the request cannot finish, the customer should see an actionable error.

**91. How does “show more” know which search to continue?**

The saved suggestion group stores a search ID, filters and the next offset. Genie requests the next page with those filters. If the cart now fixes a restaurant, it restarts the search within that restaurant.

**92. How much context does the model see?**

The main context includes the current cart, selected profile fields, limits, up to 12 detailed cards, up to 24 unsummarized messages and up to three recent non-cancelled orders from the current conversation. The UI shows up to 40 messages.

**93. How do you summarize a long chat safely?**

At 24 unsummarized messages, a background job can merge the oldest 12 into short notes. Before saving, it checks the conversation ID and summary position. An old job cannot restore cleared memory. A failed job leaves the chunk available to retry.

**94. Why did a cancelled order stay on screen after Clear chat?**

Order tracking used separate saved data. Clearing messages alone left the old order visible. The app now records where the new conversation starts, hides old finished orders and keeps active deliveries available outside the cleared chat.

**95. Is tracking really live if you poll the database?**

The browser gets server-sent events. The server checks saved state roughly every three seconds and pushes changes. It is one-way live delivery to the browser, with polling on the backend. That creates extra database reads as traffic grows.

**96. How can an order with a 20-minute ETA arrive in two minutes?**

The ETA estimates preparation and travel. The demo status clock moves every 30 seconds from placed to accepted, preparing, out for delivery and delivered. Cancellation is allowed only during the first two stages.

## Group orders and production deployment

See [guest permissions](lib/group.ts#L205), [the guest page](app/group/page.tsx), [group tests](tests/group.test.ts), [rewrites](next.config.mjs), [Railway configuration](.railway/railway.ts) and [deployment notes](DEPLOYMENT.md).

**97. Why did you choose group ordering as a bonus?**

It solves a practical problem. Friends can add their own food without passing around the host’s login. It also forced me to handle concurrent edits, different diets and who has authority to check out.

**98. How does a friend join without a Twiggy account?**

The host starts sharing from a nonempty cart. The link opens `/group` with an invitation in the URL fragment. The page sends that invitation when joining. A guest supplies a name, diet and allergens and receives a separate restricted cookie.

**99. What does a guest actually get access to?**

Their eligible menu, their portions, their subtotal and limited group information such as the total. The guest response omits the host’s address, order history and approval details. The guest session cannot approve checkout.

**100. Why use an invite secret if the link already has a user ID?**

The ID locates the host’s record. The separate secret proves the visitor has a valid invitation for that group. The database keeps digests of the invite keys. Anyone with the link can try to join, so it should be shared privately.

**101. What if my friend eats meat but I am vegetarian?**

The guest’s available dishes follow the stricter diet and combine the relevant allergies. An existing signed-in guest’s saved restrictions also apply. The guest cannot widen what the host can order.

**102. What if two friends edit the same dish at once?**

Each friend owns a separate share and version. The server locks the host state, subtracts that friend’s previous share and adds the new quantity. An outdated change to the same member’s share is rejected.

**103. How many friends can join and when does sharing end?**

Up to 20 guests can join for two hours. Each guest can have up to 20 portions per dish, with 100 total per dish. Closing sharing keeps the combined cart. Emptying the cart or placing the order ends the group.

**104. How does everyone see group changes?**

The host receives change notices through SSE. The guest page checks roughly every five seconds while visible and sends a small version stamp. If the stamp matches, the server can skip sending the full menu again.

**105. Why use both Vercel and Railway?**

Vercel serves the UI and forwards the API and MCP paths. Railway runs the full Next.js backend, including long-lived event connections and the internal MCP endpoint. The public URL stays simple, but there are two deployments and a proxy to debug.

**106. How does the same repository build differently on each host?**

With `BACKEND_ORIGIN` set, Next.js includes TSX and JSX pages and rewrites API and MCP requests to the backend. With that variable unset on Railway, the TypeScript route handlers run there. Both builds use the same source tree.

**107. Why did you change Railway configuration near submission?**

The earlier deployment review flagged a change in support for the old configuration format during the required hosting period. I asked for the migration. The current TypeScript config records build, start and health-check settings. The deployment chat records a successful rollout.

**108. Did you actually test the deployed website?**

Yes. A fresh guest signed in through the public Vercel URL. A mobile guest joined a shared cart, added Dal Makhani and the host saw ₹544. The SDK exercised all eight required tools. Inspector listed ten tools and read a fresh cart. The current planner still needs its own hosted release check.

## Evaluation numbers you can defend

Compare the [simple evaluator](scripts/eval.mjs) with the [scenario runner](scripts/hidden/run.mjs), [scoring code](scripts/hidden/harness.mjs), [sample interpretation](scripts/hidden/samples.mjs) and [current report](reports/planner.md).

**109. How many tests did the brief require and how many did you use?**

It required at least 25 supplied intents. I used all 40 and added 80 practice scenarios. The full simulator has 28 conversation cases, 20 chat guardrail cases, 32 direct MCP cases and the 40 samples.

**110. Are the files in scripts/hidden the judge’s hidden tests?**

No. I asked Codex to build a challenging local simulator from the brief. The brief describes 15 private ordering tasks. The 120 local cases are a different set, and I have no basis for converting one score into the other.

**111. What does the latest evaluation establish?**

On 30 December 2026 the local production build passed 119/120. That includes 27/28 multi-turn cases, 20/20 chat guardrails, 32/32 direct MCP and 40/40 supplied intents. There were no recorded constraint breaches or errors. The one missed task involved a replacement.

**112. Does that establish consistency?**

One run shows the behavior of that build and model during the test. To measure variability, I would repeat complete runs with identical scenarios, profiles, worker count and model, then compare each case.

**113. How do you verify the supplied requests beyond reading the response?**

I compare the displayed dishes and saved cart against the catalogue and profile. Where the task calls for checkout, I check the preview, approve it and verify that the saved order matches. A task that requires clarification should have exactly one question and no unrequested selection.

**114. Why does the first-reply diagnostic score 35/40?**

It makes independent model calls and checks only the first response. Its five misses involve dishes unavailable in the requested city. The end-to-end simulator checks the catalogue and can accept a correct no-match when the cart remains empty.

**115. Does a pass mean a successful purchase?**

No. If an item is unsafe, a refusal can be correct. If the target is unclear, one clarification can be correct. For an eligible checkout, the harness checks the visible preview, the saved order and the emptied cart.

**116. How do you stop the application from grading itself?**

The harness reads the original catalogue separately. It checks IDs, restaurant, city, availability, diet, allergens and prices, then compares the approved dishes and quantities with the saved order. It still shares the dataset, so it cannot catch inaccurate labels in that source.

**117. Why did you count some unavailable sample requests as passes?**

The Pune case asks for paneer biryani that the supplied catalogue does not offer there. Another refers to a missing Spice House 7. An explicit no-match with an unchanged cart is appropriate. Separate cases exercise a real high-value cart and all eight injected descriptions.

**118. What does the reported latency measure?**

The full run averaged 1.23 seconds per chat reply across 128 timed turns. The 95th percentile was 3.86 seconds. The 40 supplied scenarios averaged 1.49 seconds per reply. These local timings exclude setup and state inspection.

**119. How was the model cost calculated?**

I used 67,705 input and 9,300 output tokens at assumed rates of $0.10 and $0.50 per million. That gives $0.011421, or ₹1.05 at ₹92 per dollar. It excludes hosting, database fees, cache adjustments and unreported usage.

**120. How do 63 model requests relate to 120 scenarios?**

Some cases call MCP directly. Exact commands can skip inference. Other turns may need both planning and selection. The full run made 211 MCP calls, or 1.76 per scenario. The four checklist rows in the rice example represent three MCP calls and local work.

## AI judgment and personal ownership

These examples come from your earlier chats **Plan dataset solution** and **Review evaluation metrics and status**, checked against the repository. Speak about what you actually decided, observed and asked Codex to do. Distinguish a test you personally performed from one Codex ran and reported.

**121. How did AI help you build the project, as distinct from AI inside the product?**

I used Codex for coding and testing. At runtime Genie uses language models to propose ordered tasks, choose from eligible dishes and summarize older messages. I keep validation, prices, permissions and checkout in server code.

**122. What is one decision you made after questioning an AI-assisted implementation?**

I noticed that browsing kept stopping at three dishes. I checked whether that was in the brief and challenged the limit. I later asked for 12 per page and follow-up searches restricted to the restaurant already in the cart.

**123. Where did you push back on an explanation rather than just accept it?**

When Genie missed the only Lemon Rice line in my cart, I asked whether the cart was even sent to the model. The context builder already included it. The narrower problem was how our application chose the source line for a swap. More history alone would not fix that.

**124. How did you check an AI-generated fix?**

I checked G11 against the saved cart. It contained one ₹343 dosa with no checkout preview after the rejected increase. For a swap, I also verify that retrying the same turn leaves exactly two portions.

**125. What was a bug you found through the UI rather than the test suite?**

I changed the profile budget from ₹600 to ₹900 and saw the previous conversation disappear. I reported the exact steps and expected the cart and messages to stay. That became a regression test in `tests/preferences.test.ts`.

**126. How did you direct testing instead of just asking AI to improve the app?**

I asked for challenging cases across conversation, guardrails and evaluation. I checked real cart state, orders, tool calls and cost. I also asked for failures to be separated by what went wrong and prioritized by risk to the customer.

**127. Which suggestion or implementation choice did you change for users?**

I asked to replace provider failure and success messages in the activity panel with understandable steps like “Checking diet and allergens” or “Searching restaurants.” Provider details are useful for debugging. Customers need to know what is happening to their order.

**128. What work did you bring to Codex for review?**

I described UI changes and a performance issue with remote database round trips. I brought in optimistic quantity updates and asked for the flow to be checked. The review extended the queue to card adds and added protections against delayed responses and stale approvals.

**129. Where did you deliberately avoid relying on an AI decision?**

I kept price calculation, allergy and diet checks, account ownership, order status and final checkout validation in code. Even a confident prediction must pass those checks. A model can help describe a request, but it cannot certify a dish’s ingredients.

**130. Can you name an AI-assisted change you would still improve?**

I would extend quantity matching across more paraphrases and languages. I already check that the customer identified the target in a multi-line cart. I would keep the same pause-and-resume behavior when a new phrasing is unclear.

**131. How can you show what you personally engineered?**

I can explain why I stage the whole exchange, how an operation ID protects retries and why a new preview must be approved. I can point to the trace, the code and the saved cart for each decision and describe where I used Codex for implementation and tests.

**132. How would you demonstrate that you understand the code you submitted?**

I would trace one real edit from the page into the agent, the MCP tool and the database, then show a failure. For example, I can explain why the same ₹343 dosa stays at quantity one after a rejected update and why the old approval cannot be reused after a successful edit.

## Hard follow-ups from a code-aware interviewer

These are practice challenges, not claims about the judge’s private results. When given a real failure, start with the observed input and outcome. Label any explanation you have not reproduced as a hypothesis.

**133. Our hidden test failed even though your local report says 99.2%. How do you respond?**

I would take the failing case seriously. My number comes from a local simulator. I would compare the profile, request sequence, tool arguments and saved state, reproduce the smallest failure I could, and add it as a regression test. I would keep the original score visible.

**134. What if the interviewer only says “your budget test failed”?**

I would ask whether the failure involved a per-dish search filter, an explicit cart limit, the default profile budget or the ₹2,000 approval rule. Those are different checks. I would also ask whether the problem appeared in suggestions, the saved cart or an actual order.

**135. Can a direct client lift the price cap without saying “add anyway”?**

The commerce schema accepts `clear_max_total` on an authorized edit. Genie checks for a pending edit and an explicit override, but a direct client controls its own interaction. If the cap must require independent consent, I would move that permission into a server-issued approval step.

**136. What if the user says “yes, but make it two first”?**

That is an edit. Genie’s approval matcher accepts only narrow standalone replies. The quantity path can update the cart, check limits and produce a fresh preview. It should never buy the old quantity from that sentence.

**137. Two people submit the same approval at the same time. Who wins?**

The first transaction to consume the current approval creates the order. A second independent placement sees an empty cart or invalid approval. If it is a matching replay with the same operation key, the stored response can return the original order ID.

**138. What happens if the model says a dish is safe but the profile blocks it?**

The commerce layer rechecks the catalogue and profile. The edit fails, and the transaction does not commit. A spoken preference that never reached the structured request is a separate risk, which is why testing language extraction still matters.

**139. What happens if a guest changes the cart while I am reviewing it?**

An accepted guest edit increments the revision and removes the current preview. The host has to review the new total. During an active chat turn, a guest edit can also be rejected as `TURN_IN_PROGRESS`.

**140. Your homepage works, but chat fails. Where do you start?**

I would check the chat request and event stream, the Vercel rewrite, Railway logs, the internal MCP URL and provider status. The health endpoint checks database access. It can be green while a model provider or the MCP connection is failing.

**141. Were all your diagnostics green?**

OpenAI returned an add task with quantity two. Both optional providers timed out. MCP Inspector reported zero errors and 20 portability warnings for permissive output schema properties. Neither result measures the success rate of the full ordering flow.

**142. Is customer information completely hidden from model providers?**

No. The main context omits raw credentials and the confirmation ID, selects relevant fields and redacts the exact saved address from messages and history. People can still type other personal details. I would add broader data minimization and retention controls before a wider launch.

**143. What would break first at much larger scale?**

I would measure the cost of repeatedly loading the whole user record, the three-second polling per open session and scanning the in-memory catalogue. I would separate growing orders and operation logs, index catalogue searches and move status changes to a shared event feed. I would also add rate limits.

**144. If you had one more day, what would you ship and how would you prove it?**

I would test exact names, duplicates and prices in replacement requests. I would verify that a unique target succeeds, a real tie pauses, and unavailable replacements keep the original items. Then I would rerun the entire suite.

## Final five-minute mock interview

Answer in sequence without looking at the notes. These are follow-ups to the numbered questions above.

1. **Pitch the product.** Start with question 4. Then explain why it needs MCP using 27 and 31.
2. **Draw an order.** Use the rice diagram. Explain the two budgets and why the second yes matters using 78–82.
3. **Defend a fix.** Use G11 from 3, 13 and 14. Open [the quantity edit](lib/edit-plan.ts) and [the server check](lib/commerce.ts).
4. **Explain a remaining failure.** Show the ambiguous target from questions 12 and 17. Explain why a valid dish ID can still produce an incorrect edit.
5. **Explain your use of AI.** Combine 121, 122, 126 and 131. Pick a correction you personally remember and give credit for work Codex performed.
6. **Defend the numbers.** Use 110–114. Explain why a good local result cannot settle a disagreement with the official evaluator.

For a deeper code tour, open the [project walkthrough](PROJECT_WALKTHROUGH.md), [architecture notes](ARCHITECTURE.md) and [simulator guide](scripts/hidden/README.md). See [deployment verification](DEPLOYMENT.md) for the scope of the public checks. The current planner results were measured locally.
