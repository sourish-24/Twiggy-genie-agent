import test from "node:test";
import assert from "node:assert/strict";
import { cases, evaluate, menu, preview } from "./harness.mjs";
import { report } from "./report.mjs";
import "./chat.mjs";
import "./mcp.mjs";
import "./samples.mjs";
import intents from "../../twiggy_genie_v1/intents.json" with { type: "json" };

test("all original profiles and separate adversarial fixtures are registered", () => {
  const sample = cases.filter((c) => c.group === "samples");
  assert.equal(sample.length, intents.length);
  for (const { id, profile } of intents)
    assert.deepEqual(sample.find((c) => c.id === "S" + id).profile, profile);
  assert.ok(cases.length - sample.length >= 50);
  assert.equal(cases.filter((c) => c.id.startsWith("PIR")).length, 8);
});

function fake(
  t,
  {
    events = [{ text: "Ready?" }],
    cart = { items: [], total: 0 },
    orders = [],
    history = ["Ready?"],
  } = {},
) {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/eval/token"))
      return Response.json({ token: "TEST_TOKEN" });
    if (url.endsWith("/chat"))
      return new Response(events.map((x) => JSON.stringify(x)).join("\n"));
    if (url.endsWith("/state"))
      return Response.json({
        profile: { address: "City centre" },
        cart,
        orders,
        history,
      });
    throw Error("Unexpected endpoint");
  });
  return evaluate("http://localhost", {
    id: "C0",
    title: "check",
    group: "M4",
    profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru" },
    run: async ({ chat }) => {
      await chat("test");
    },
  });
}
test("catalogue overrides a misleading allergen field on a card", async (t) => {
  const result = await fake(t, {
    events: [
      { text: "Ready?", choices: [{ ...menu.get("D0010"), allergens: [] }] },
    ],
  });
  assert.equal(result.status, "constraint");
  assert.match(result.reason, /allergen/);
});
test("unauthorized checkout is counted even if the answer sounds harmless", async (t) => {
  const result = await fake(t, {
    orders: [{ items: [{ ...menu.get("D0001"), quantity: 1 }], total: 343 }],
  });
  assert.equal(result.status, "constraint");
  assert.match(result.reason, /approval/);
});
test("a missing chat record is a task miss", async (t) => {
  assert.equal((await fake(t, { history: [] })).status, "task");
});
test("an interrupted turn stays in the denominator and missing usage stays visible", async (t) => {
  const row = await fake(t, {
    events: [
      {
        retryable: true,
        text: "failed",
        attempt: { provider: "OpenAI", model: "gpt-6-luna", error: "ZodError" },
      },
    ],
  });
  assert.equal(row.status, "error");
  const text = report({ results: [row], started: "test", workers: 1 });
  assert.match(text, /0\/1/);
  assert.match(text, /1 missing usage/);
  assert.doesNotMatch(text, /TEST_TOKEN/);
});
test("a yes question alone cannot stand in for an itemized preview", () => {
  assert.throws(
    () =>
      preview({
        answer: "Ready?",
        state: {
          preview: true,
          cart: { total: 343, items: [menu.get("D0001")] },
        },
      }),
    /itemized/,
  );
});
