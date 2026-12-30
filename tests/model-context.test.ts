import test from "node:test";
import assert from "node:assert/strict";
import { POST } from "../app/mcp/route";
import { account, readState } from "../lib/store";
import { beginTurn } from "../lib/turn";
import { chat } from "../lib/agent";
import { execute } from "../lib/commerce";

test("model resolves a multi-item request with shown cards and compacts after streaming", async (t) => {
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "veg",
    address: "123 Private St",
  });
  const menu = await readState(token, (s) =>
    execute(s, "get_menu", { restaurant_id: "R073" }),
  );
  const choices = ["D1817", "D1806", "D1815"].map((id) =>
    menu.dishes.find((d: { id: string }) => d.id === id),
  );
  for (let i = 0; i < 10; i++) {
    const turn = await beginTurn(token, "I like spicy food");
    await turn.finish("OK");
  }
  const turn = await beginTurn(token, "show dishes");
  await turn.finish("Here are my picks.", undefined, {
    choices,
    constraints: {},
  });
  const old = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "offline-test";
  t.after(() => {
    if (old === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = old;
  });
  const calls: string[] = [];
  let selectedId = "D1806";
  let context: any;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      if (new URL(req.url).pathname === "/mcp")
        return req.method === "POST"
          ? POST(req)
          : new Response(null, { status: 405 });
      if (new URL(req.url).hostname !== "openrouter.ai")
        return new Response(null, { status: 429 });
      const body = await req.json();
      const name = body.tools[0].function.name;
      calls.push(name);
      if (name === "interpret")
        context = JSON.parse(body.messages.at(-1).content);
      const mixed = context.message.includes("what goes with");
      const value =
        name === "remember"
          ? { notes: ["Prefers spicy dishes", "Often asks for suggestions"] }
          : {
              override_price_limit: false,
              any_of: mixed ? ["paratha", "roti"] : [],
              query: "",
              cuisine: null,
              min_rating: null,
              quantity: null,
              correction: false,
              tasks: mixed
                ? [
                    {
                      action: "add",
                      query: "",
                      dish_id: "D1817",
                      quantity: 1,
                      unit_price: null,
                    },
                    {
                      action: "search",
                      query: "",
                      dish_id: null,
                      quantity: null,
                      unit_price: null,
                    },
                  ]
                : [
                    {
                      action: "add",
                      query: "",
                      dish_id: selectedId,
                      quantity: 2,
                      unit_price: null,
                    },
                    {
                      action: "add",
                      query: "Kadai Paneer",
                      dish_id: "D1815",
                      quantity: 1,
                      unit_price: null,
                    },
                  ],
              max_price: null,
              max_eta: null,
              min_spice: null,
              exclude: [],
              question: "",
            };
      return Response.json({
        id: "fake",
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
                  id: "call_1",
                  type: "function",
                  function: { name, arguments: JSON.stringify(value) },
                },
              ],
            },
          },
        ],
      });
    },
  );
  let background: (() => Promise<void>) | undefined;
  const result = await chat(
    token,
    "Could you put two rice portions and the kadai in my bag?",
    undefined,
    {},
    (task) => {
      background = task;
    },
  );
  const stream = await result.text();
  assert.deepEqual(calls, ["interpret"]);
  assert.deepEqual(
    context.last_shown.map((d: { id: string }) => d.id),
    ["D1817", "D1806", "D1815"],
  );
  assert.ok(!JSON.stringify(context).includes("123 Private St"));
  assert.equal(context.last_shown[0].prep_minutes, choices[0].prep_minutes);
  assert.equal(context.last_shown[0].restaurant, "Tadka Cafe 73");
  assert.equal(context.last_shown[0].veg_type, "veg");
  assert.match(stream, /preview_order/);
  const checklist = await readState(token, (s) => s.lastTasks);
  assert.equal(checklist?.length, 4);
  assert.match(checklist![0].label, /2 × Jeera Rice/);
  assert.match(checklist![1].label, /Kadai Paneer/);
  assert.ok(checklist?.every((row) => row.status === "done"));
  assert.deepEqual(await readState(token, (s) => s.cart), {
    D1806: 2,
    D1815: 1,
  });
  assert.ok(background);
  await background();
  assert.deepEqual(calls, ["interpret", "remember"]);
  assert.equal(await readState(token, (s) => s.memory?.throughIndex), 12);
  selectedId = "D1804"; // real menu ID, never displayed
  const invalid = await chat(token, "Please add those dishes again");
  assert.doesNotMatch(await invalid.text(), /set_cart_items|add_to_cart/);
  assert.deepEqual(await readState(token, (s) => s.cart), {
    D1806: 2,
    D1815: 1,
  });
  const mixed = await chat(
    token,
    "Could you add the first card, and what goes with it, paratha or roti?",
  );
  const events = (await mixed.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    events.flatMap((e) => (e.tool ? [e.tool] : [])),
    ["set_cart_items", "get_menu"],
  );
  assert.equal(events.filter((e) => e.attempt).length, 1);
  assert.deepEqual(await readState(token, (s) => s.cart), {
    D1806: 2,
    D1815: 1,
    D1817: 1,
  });
  assert.ok(events.some((e) => e.choices?.length === 4));
});
