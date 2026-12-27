import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "../app/api/[...path]/route";
import { account } from "../lib/store";
import { beginTurn } from "../lib/turn";

test("changing a ₹600 budget to ₹900 preserves chat, cards and cart across reload", async () => {
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "veg",
    budget: 600,
  });
  async function post(path: string, data: object = {}) {
    const response = await POST(
      new NextRequest("http://localhost/api/" + path, {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: JSON.stringify(data),
      }),
    );
    assert.equal(response.status, 200);
    return response.json();
  }
  const turn = await beginTurn(token, "show me dosa");
  const dish = (await post("get_menu", { restaurant_id: "R001" })).dishes.find(
    (item: { id: string }) => item.id === "D0001",
  );
  await turn.finish("Here are my picks in Bengaluru.", undefined, {
    choices: [dish],
    constraints: { max_total: 400 },
  });
  const original = await post("state");
  await post("profile", { ...original.profile, budget: 900 });
  const refreshed = await post("state");
  assert.equal(refreshed.profile.budget, 900);
  assert.deepEqual(refreshed.history, original.history);
  assert.deepEqual(refreshed.suggestions, original.suggestions);
  await post("add_to_cart", { dish_id: dish.id, quantity: 2 });
  const preview = await post("preview_order");
  await post("profile", { budget: 600 });
  const after = await post("state");
  assert.equal(after.cart.over_budget, true);
  assert.equal(after.cart.total, 686);
  assert.deepEqual(after.history, original.history);
  assert.equal(
    (
      await POST(
        new NextRequest("http://localhost/api/place_order", {
          method: "POST",
          headers: { authorization: "Bearer " + token },
          body: JSON.stringify(preview),
        }),
      )
    ).status,
    400,
  );
  assert.equal((await post("chat/clear")).history.length, 0);
});
