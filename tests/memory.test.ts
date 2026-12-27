import test from "node:test";
import assert from "node:assert/strict";
import { account, readState, transact } from "../lib/store";
import { beginTurn, clearChat } from "../lib/turn";
import { compact, conversation, memoryJob, modelContext } from "../lib/memory";

const user = () =>
  account("eval", { city: "Delhi", diet: "veg", address: "77 Private Road" });
async function turns(token: string, first: number, last: number) {
  for (let i = first; i <= last; i++) {
    const turn = await beginTurn(token, "message " + i);
    await turn.finish("reply " + i + " 77 Private Road");
  }
}

test("12-message chunks fold at 24, 36 and 48 with labelled redacted history", async () => {
  const token = await user();
  for (const count of [24, 36, 48]) {
    await turns(token, count === 24 ? 1 : count / 2 - 5, count / 2 - 1);
    assert.equal(await readState(token, memoryJob), undefined);
    const turn = await beginTurn(token, "message " + count / 2);
    const job = await turn.finish("Which dish?");
    assert.ok(job);
    assert.equal(job.through, count - 24);
    assert.equal(job.input.messages.length, 12);
    assert.equal(
      job.input.messages[0],
      "user: message " + (1 + job.through / 2),
    );
    assert.ok(!JSON.stringify(job).includes("Private Road"));
    if (count > 24) assert.equal(job.input.previous, "summary " + (count - 12));
    assert.equal(
      await compact(token, job, async () => "summary " + count),
      true,
    );
    const context = await readState(token, conversation);
    assert.equal(context.history.length, 12);
    assert.equal(context.history[0], "user: message " + (count / 2 - 5));
    assert.equal(context.history.at(-1), "assistant: Which dish?");
    const snapshot = await readState(token, (s) => ({
      ...context,
      profile: s.profile,
      cart: { items: [], total: 0, eta: 0 },
    }));
    assert.equal(modelContext(snapshot, "foo").pending_question, "Which dish?");
    assert.equal(
      await readState(token, (s) => s.memory?.throughIndex),
      count - 12,
    );
  }
});

test("failed compaction keeps prior notes, retries the same chunk and cannot undo clear", async () => {
  const token = await user();
  await turns(token, 1, 12);
  await compact(
    token,
    (await readState(token, memoryJob))!,
    async () => "older preferences",
  );
  await turns(token, 13, 18);
  const job = (await readState(token, memoryJob))!;
  assert.equal(
    await compact(token, job, async () => {
      throw Error("429");
    }),
    false,
  );
  await turns(token, 19, 19);
  assert.deepEqual(await readState(token, memoryJob), job);
  assert.equal(
    await readState(token, (s) => s.memory?.summary),
    "older preferences",
  );
  const delayed = Promise.withResolvers<string>();
  const write = compact(token, job, () => delayed.promise);
  await transact(token, clearChat);
  await turns(token, 1, 1);
  delayed.resolve("stale");
  await write;
  const state = await readState(token, (s) => s);
  assert.equal(state.memory, undefined);
  assert.equal(state.messageCount, 2);
  assert.equal(state.history.length, 2);
});
