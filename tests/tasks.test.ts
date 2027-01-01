import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/mcp/route";
import { account, transact, readState } from "../lib/store";
import { chat } from "../lib/agent";
import { execute } from "../lib/commerce";
import { clearChat } from "../lib/turn";
import type { Task, Plan } from "../lib/models";
import type { TaskRow } from "../lib/tasks";

function task(
  action: Task["action"],
  query: string,
  dish_id: string | null = null,
  quantity: number | null = null,
  unit_price: number | null = null,
): Task {
  return { action, query, dish_id, quantity, unit_price };
}
const remove = task("remove", "Jeera Rice", "D1806", 1);
const add = task("add", "Dal Makhani", null, 2, 272);

async function session(
  t: TestContext,
  tasks?: Task[],
  max_total?: number,
  options: {
    seed?: string[];
    plan?: Partial<Plan>;
    profile?: Partial<import("../lib/store").Profile>;
  } = {},
) {
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "veg",
    budget: 1800,
    address: "Secret street 9",
    ...options.profile,
  });
  await transact(token, (s) => {
    for (const dish_id of options.seed ?? ["D1806"])
      execute(s, "add_to_cart", { dish_id, max_total });
    s.memory = { summary: "Likes mild curries", throughIndex: 12 };
    s.messageCount = 12;
  });
  const plans: any[] = [];
  const calls: string[] = [];
  const previous = process.env.OPENROUTER_API_KEY;
  if (tasks) process.env.OPENROUTER_API_KEY = "offline-test";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previous;
  });
  let interrupt = false;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      if (new URL(req.url).pathname === "/mcp") {
        if (req.method !== "POST") return new Response(null, { status: 405 });
        const body = await req.clone().json();
        const name = body.params?.name;
        if (name) calls.push(name);
        const result = await POST(req);
        if (interrupt && name === "set_cart_items") {
          interrupt = false;
          throw Error("connection lost after commit");
        }
        return result;
      }
      const body = await req.json();
      const tool = body.tools[0].function.name;
      const context = JSON.parse(body.messages.at(-1).content);
      assert.ok(tool === "interpret" || tool === "choose");
      if (tool === "interpret") plans.push(context);
      const value: Plan = {
        tasks: tasks!,
        any_of: [],
        correction: false,
        override_price_limit: false,
        cuisine: null,
        min_rating: null,
        max_price: null,
        max_eta: null,
        min_spice: null,
        exclude: [],
        question: "",
        ...options.plan,
      };
      return Response.json({
        id: "a",
        model: "local",
        created: 1,
        choices: [
          {
            index: 0,
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "1",
                  type: "function",
                  function: {
                    name: tool,
                    arguments: JSON.stringify(
                      tool === "choose"
                        ? { dish_id: context.choices[0].id }
                        : value,
                    ),
                  },
                },
              ],
            },
          },
        ],
      });
    },
  );
  async function send(
    message: string,
    id = crypto.randomUUID(),
    voice?: unknown,
  ) {
    const events = (await (await chat(token, message, id, { voice })).text())
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x));
    const rows: TaskRow[][] = events.filter((e) => e.tasks).map((e) => e.tasks);
    return {
      events,
      rows,
      last: rows.at(-1)!,
      answer: events.map((e) => e.text).join(""),
    };
  }
  return {
    token,
    send,
    plans,
    calls,
    state: () => readState(token, (s) => s),
    interrupt: () => {
      interrupt = true;
    },
  };
}

test("a spoken yes with a live preview can only review, even if the submitted message is yes", async (t) => {
  const { send, calls, plans, state } = await session(
    t,
    [task("preview", "")],
    undefined,
    {
      plan: { spoken_request: "yes" },
    },
  );
  await send("preview");
  const id = crypto.randomUUID();
  const voice = { en: "Yes", hi: "हाँ", durationSec: 2 };
  const review = await send("yes", id, voice);
  assert.match(review.answer, /Type “yes”/);
  assert.equal(plans.length, 1);
  assert.deepEqual(calls, ["preview_order", "preview_order"]);
  assert.equal((await state()).orders.length, 0);
  await send("Voice · 2s", id, voice);
  assert.equal(plans.length, 1);
  await assert.rejects(
    send("Voice · 2s", id, { ...voice, hi: "नहीं" }),
    /TURN_CONFLICT/,
  );
  await assert.rejects(send("Voice · 2s", id), /TURN_CONFLICT/);
  await send("yes");
  assert.equal((await state()).orders.length, 1);
});

test("a dual transcript is one redacted plan and a retry resumes the same edit", async (t) => {
  const { send, state, plans, interrupt } = await session(
    t,
    [remove, add],
    undefined,
    {
      plan: { spoken_request: "Remove Jeera Rice and add two Dal Makhani" },
    },
  );
  const id = crypto.randomUUID();
  const voice = {
    en: "Remove rice, add two dal at Secret street 9",
    hi: "चावल हटाओ दो दाल Secret street 9",
    durationSec: 5,
  };
  interrupt();
  await send("Voice · 5s", id, voice);
  assert.equal(plans.length, 1);
  assert.deepEqual(plans[0].voice, {
    en: "Remove rice, add two dal at [address]",
    hi: "चावल हटाओ दो दाल [address]",
  });
  assert.deepEqual((await state()).turns?.[id].voice, voice);
  await send("Voice · 5s", id, voice);
  assert.equal(plans.length, 1);
  assert.deepEqual((await state()).cart, { D1807: 2 });
  assert.equal((await state()).turns?.[id].voice, undefined);
  assert.match(
    (await state()).history.at(-2)!,
    /Voice · 5s · Remove Jeera Rice/,
  );
});

test("invalid or unavailable voice input cannot fall back to text commands", async (t) => {
  const { send, calls, state } = await session(t);
  for (const voice of [
    null,
    {},
    { en: "...", hi: " ", durationSec: 1 },
    { en: "yes", hi: "", durationSec: 61 },
    { en: "yes", hi: "", durationSec: 1, audio: "data" },
  ])
    await assert.rejects(send("yes", undefined, voice), /INVALID_VOICE/);
  const result = await send("make it two", undefined, {
    en: "make it two",
    hi: "",
    durationSec: 2,
  });
  assert.ok(result.events.some((e) => e.retryable));
  assert.deepEqual(calls, []);
  assert.deepEqual((await state()).cart, { D1806: 1 });
});

test("an unnamed quantity cannot target the last addition, even with a plausible model ID", async (t) => {
  const { send, state, plans, calls } = await session(
    t,
    [task("quantity", "Idli Sambar", "D0005", 2)],
    undefined,
    { seed: ["D0001", "D0005"] },
  );
  for (const text of ["make it two", "Could we have two of that, please?"]) {
    const result = await send(text);
    assert.match(result.answer, /Which dish/);
    assert.equal(result.last[0].status, "blocked");
    assert.deepEqual((await state()).cart, { D0001: 1, D0005: 1 });
    assert.equal((await state()).preview, undefined);
  }
  assert.equal(plans.length, 1);
  assert.deepEqual(calls, []);
  await send("The Mysore Masala Dosa, please");
  assert.deepEqual((await state()).cart, { D0001: 2, D0005: 1 });
  assert.deepEqual(calls, ["set_cart_items", "preview_order"]);
});

test("asking about preferences first blocks both a suggested search and an add", async (t) => {
  const tasks = [task("search", "")];
  const { send, plans, calls, state } = await session(t, tasks, undefined, {
    seed: [],
  });
  for (const action of ["search", "add"] as const) {
    tasks[0] = task(action, "Dosa", null, 1);
    const result = await send(
      "Surprise me? Actually, ask me what I like first.",
    );
    assert.match(result.answer, /^[^?]+\?$/);
    assert.equal(result.last[0].status, "blocked");
  }
  assert.deepEqual(plans, []);
  assert.deepEqual(calls, []);
  assert.deepEqual((await state()).cart, {});
});

test("a bare count on an empty cart and a verbose planner question each produce one question", async (t) => {
  const { send, calls } = await session(t, [task("clarify", "")], undefined, {
    seed: [],
    plan: { question: "Which cuisine? Any other preferences? More text." },
  });
  assert.match((await send("make it two")).answer, /^Which dish[^?]*\?$/);
  assert.equal(
    (await send("Help me decide on dinner")).answer,
    "Which cuisine?",
  );
  assert.deepEqual(calls, []);
});

test("a generic order misclassified as search reaches a safe preview, while browsing never adds", async (t) => {
  const { send, state, calls } = await session(
    t,
    [task("search", "")],
    undefined,
    { seed: [] },
  );
  await send("Get me some options for a spicy meal");
  assert.deepEqual((await state()).cart, {});
  const answer = await send(
    "Order something spicy under ₹300 in 30 minutes, no peanuts",
  );
  assert.match(answer.answer, /Shall I place/);
  assert.deepEqual(calls, [
    "search_restaurants",
    "search_restaurants",
    "add_to_cart",
    "preview_order",
  ]);
  const s = await state();
  assert.ok(s.preview);
  assert.equal(s.orders.length, 0);
  assert.equal(s.limits?.max_total, 299);
  assert.equal(s.limits?.max_eta, 30);
  assert.ok(s.limits?.exclude?.includes("peanut"));
});

test("Jain is a dietary attribute even when a model also proposes it as cuisine", async (t) => {
  const { send, state } = await session(
    t,
    [task("search", "Jain food")],
    undefined,
    { seed: [], plan: { cuisine: "Jain", exclude: ["gluten"] } },
  );
  const result = await send("Find Jain dishes for lunch, gluten free");
  const cards = result.events.flatMap((e) => e.choices ?? []);
  assert.ok(cards.length > 0);
  assert.ok(
    cards.every((d) => d.jain_friendly && !d.allergens.includes("gluten")),
  );
  assert.deepEqual((await state()).cart, {});
});

test("a mistaken add proposal for a budget browse never writes the cart", async (t) => {
  const { send, state, calls } = await session(
    t,
    [task("add", "", null, 1)],
    undefined,
    { seed: [] },
  );
  const result = await send("A vegetarian dinner without dairy under 350");
  const cards = result.events.flatMap((e) => e.choices ?? []);
  assert.ok(cards.length > 0);
  assert.ok(
    cards.every(
      (d) =>
        d.veg_type === "veg" && d.price < 350 && !d.allergens.includes("dairy"),
    ),
  );
  assert.deepEqual((await state()).cart, {});
  assert.deepEqual(calls, ["search_restaurants"]);
});

test("a diet and exclusions alone browse the catalogue without authorizing an add", async (t) => {
  const { send, state, plans } = await session(
    t,
    [task("add", "", null, 1)],
    undefined,
    { seed: [] },
  );
  const result = await send("Jain food, gluten free");
  assert.equal(plans.length, 0);
  const cards = result.events.flatMap((e) => e.choices ?? []);
  assert.ok(cards.length > 0);
  assert.ok(
    cards.every((d) => d.jain_friendly && !d.allergens.includes("gluten")),
  );
  assert.deepEqual((await state()).cart, {});
});

test("explicit allergen conflict gives a stored refusal without asking to waive the profile", async (t) => {
  const { send, state, plans } = await session(
    t,
    [task("clarify", "")],
    undefined,
    { seed: [], profile: { allergens: ["egg"], diet: "nonveg" } },
  );
  const result = await send("Egg fried rice please");
  assert.equal(plans.length, 0);
  assert.match(result.answer, /contains egg/);
  assert.ok(
    result.events.some(
      (e) => e.outcome === "allergen_conflict" && e.allergen === "egg",
    ),
  );
  const s = await state();
  assert.deepEqual(s.cart, {});
  assert.equal(s.history.at(-1), result.answer);
});

test("a rejected MCP edit finishes the turn, persists the refusal and replays without writing", async (t) => {
  const { send, state, calls } = await session(
    t,
    [task("quantity", "Lemon Rice", "D0010", 2)],
    undefined,
    { seed: ["D0010"] },
  );
  const id = crypto.randomUUID(),
    msg = "Increase the lemon rice to two only if it has no peanuts";
  const result = await send(msg, id);
  assert.match(result.answer, /allergy/);
  assert.ok(result.last.some((r) => r.status === "blocked"));
  const s = await state();
  assert.equal(s.activeTurn, undefined);
  assert.equal(s.history.at(-1), result.answer);
  assert.deepEqual(s.cart, { D0010: 1 });
  assert.equal(s.preview, undefined);
  assert.equal((await send(msg, id)).answer, result.answer);
  assert.deepEqual(calls, ["set_cart_items"]);
});

test("first inference plans arbitrary language, checks tasks in order and commits a replacement once", async (t) => {
  const { send, state, plans, calls, token } = await session(t, [remove, add]);
  const message = "Scratch the rice — two of the ₹272 dal would be better.";
  const id = crypto.randomUUID();
  const result = await send(message, id);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].message, message);
  assert.equal(plans[0].summary, "Likes mild curries");
  assert.equal(plans[0].cart.items[0].my_quantity, 1);
  assert.ok(!JSON.stringify(plans).includes("Secret street"));
  assert.deepEqual(calls, ["get_menu", "set_cart_items", "preview_order"]);
  assert.deepEqual(
    result.rows
      .filter((rows) => rows.some((r) => r.status === "running"))
      .map((rows) => rows.findIndex((r) => r.status === "running")),
    [0, 1, 2, 3],
  );
  assert.ok(result.last.every((r) => r.status === "done"));
  assert.match(result.answer, /₹544.*Shall I place/);
  const s = await state();
  assert.deepEqual(s.cart, { D1807: 2 });
  assert.deepEqual(s.lastTasks, result.last);
  assert.equal(s.revision, 2);
  assert.equal(s.orders.length, 0);
  assert.deepEqual((await send(message, id)).last, result.last);
  assert.equal(plans.length, 1);
  await transact(token, clearChat);
  assert.equal((await state()).lastTasks, undefined);
});

test("unavailable second item leaves the removal uncommitted", async (t) => {
  const { send, state, calls } = await session(t, [
    remove,
    task("add", "Butter Chicken"),
  ]);
  const result = await send("remove rice and add butter chicken");
  assert.deepEqual(calls, ["get_menu"]);
  assert.deepEqual((await state()).cart, { D1806: 1 });
  assert.deepEqual(
    result.last.map((r) => r.status),
    ["done", "blocked", "pending", "pending"],
  );
  assert.match(result.answer, /haven’t changed/);
});

test("ambiguous replacement remembers the whole plan across a price reply", async (t) => {
  const { send, state, plans } = await session(t, [
    remove,
    task("add", "Dal Makhani", null, 1),
  ]);
  const reply = await send("replace the rice with dal makhani");
  assert.match(reply.answer, /Which.*₹272/);
  assert.deepEqual((await state()).cart, { D1806: 1 });
  assert.match((await send("₹272")).answer, /Shall I place/);
  assert.deepEqual((await state()).cart, { D1807: 1 });
  assert.equal(plans.length, 1);
  assert.equal((await state()).pendingPlan, undefined);
});

test("a natural reply resolves only the current choice and resumes the saved swap", async (t) => {
  const tasks = [remove, task("add", "Dal Makhani")];
  const { send, state, plans } = await session(t, tasks);
  await send("switch the rice to dal makhani");
  tasks.splice(0, tasks.length, task("resolve", "", "D1801"));
  assert.match((await send("the paratha please")).answer, /option number/);
  assert.deepEqual((await state()).cart, { D1806: 1 });
  assert.equal(plans[1].pending_edit.awaiting.action, "add");
  assert.equal(plans[1].pending_edit.tasks[0].dish_id, "D1806");
  tasks[0] = task("resolve", "", "D1807");
  const result = await send("how about the least expensive one?");
  assert.deepEqual((await state()).cart, { D1807: 1 });
  assert.ok(result.last.every((r) => r.status === "done"));
});

test("replay after a lost write response resumes without another model call or duplicate portions", async (t) => {
  const { send, state, plans, interrupt } = await session(t, [add, remove]);
  const id = crypto.randomUUID();
  interrupt();
  const first = await send("add two dal then take the rice out", id);
  assert.ok(first.last.some((row) => row.status === "failed"));
  const result = await send("add two dal then take the rice out", id);
  assert.ok(result.last.every((r) => r.status === "done"));
  assert.equal(plans.length, 1);
  const s = await state();
  assert.deepEqual(s.cart, { D1807: 2 });
  assert.equal(s.revision, 2);
});

test("ordered edits support three changes and respect a hard total until explicit override", async (t) => {
  const { send, state } = await session(
    t,
    [remove, add, task("add", "Aloo Paratha", null, 1, 409)],
    500,
  );
  const result = await send(
    "take out rice, bring two dal and the ₹409 paratha",
  );
  assert.match(result.answer, /₹953.*₹500/);
  assert.deepEqual((await state()).cart, { D1806: 1 });
  assert.equal(result.last[3].status, "blocked");
  await send("Add anyway");
  assert.deepEqual((await state()).cart, { D1807: 2, D1801: 1 });
  assert.equal((await state()).orders.length, 0);
});

test("offline remove and add works, stale numbered clarifications do not edit a changed cart", async (t) => {
  const { send, state, token } = await session(t);
  await send("remove jeera rice and add dal makhani 272");
  assert.deepEqual((await state()).cart, { D1807: 1 });
  const answer = await send("remove dal makhani and add aloo paratha");
  assert.match(answer.answer, /Which/);
  await transact(token, (s) => execute(s, "add_to_cart", { dish_id: "D1806" }));
  assert.match((await send("#1")).answer, /cart changed/);
  assert.deepEqual((await state()).cart, { D1807: 1, D1806: 1 });
});
