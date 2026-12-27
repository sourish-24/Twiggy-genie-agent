import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "../app/api/[...path]/route";
import { account, transact, readState } from "../lib/store";
import { execute } from "../lib/commerce";
import { manageGroup, visitGroup, hostGroup } from "../lib/group";

async function fixture(max_total?: number) {
  const token = await account("eval", {
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    address: "Private house 123",
    budget: 1800,
  });
  const tool = (name: string, args: Record<string, unknown> = {}) =>
    transact(token, (s) => execute(s, name, args));
  const state = () => readState(token, (s) => s);
  await tool("add_to_cart", { dish_id: "D0001", max_total });
  const { invite } = await manageGroup(token, "start", {
    expected_revision: 1,
  });
  assert.ok(invite);
  async function join(
    name: string,
    allergens: string[] = [],
    signedIn?: string,
  ) {
    const result = await visitGroup(
      "join",
      { invite, name, diet: "nonveg", allergens },
      undefined,
      signedIn,
    );
    assert.ok("session" in result && typeof result.session === "string");
    const cookie = result.session;
    return {
      view: result.view!,
      edit: (dish_id: string, quantity: number, version = 0) =>
        visitGroup("edit", { invite, dish_id, quantity, version }, cookie),
      reload: () => visitGroup("view", { invite }, cookie),
    };
  }
  return { token, invite, join, tool, state };
}

test("two friends can order the same dish concurrently and remove only their own share", async () => {
  const { join, tool, state } = await fixture();
  const [a, b] = await Promise.all([join("Ada"), join("Riya")]);
  await Promise.all([a.edit("D0001", 2), b.edit("D0001", 1)]);
  assert.deepEqual((await state()).cart, { D0001: 4 });
  await assert.rejects(a.edit("D0001", 2), /PORTION_CHANGED/);
  await assert.rejects(
    tool("update_cart_item", { dish_id: "D0001", quantity: 2 }),
    /GROUP_PORTION/,
  );
  await a.edit("D0001", 0, 1);
  assert.deepEqual((await state()).cart, { D0001: 2 });
  const result = (await b.reload()).view!.participant!;
  assert.equal(result.subtotal, 343);
  assert.equal(result.total, 686);
  assert.equal(hostGroup(await state())?.members.length, 2);
});

test("guest eligibility intersects account, guest and host rules and rejects crafted writes", async () => {
  const { join, invite, state } = await fixture(600);
  const friend = await account("eval", {
    diet: "veg",
    city: "Delhi",
    allergens: ["gluten"],
  });
  const a = await join("Sam", [], friend);
  const ids = a.view.participant!.dishes.map((d) => d.id);
  for (const id of ["D0002", "D0003", "D0010", "D1815"]) {
    assert.ok(!ids.includes(id));
    await assert.rejects(a.edit(id, 1), /DISH_UNAVAILABLE/);
  }
  await assert.rejects(a.edit("D0005", 1), /BUDGET_EXCEEDED/);
  await assert.rejects(join("sam"), /NAME_TAKEN/);
  await assert.rejects(join("Ali", ["unknown"]), /UNKNOWN_ALLERGEN/);
  await assert.rejects(
    visitGroup(
      "edit",
      { invite, dish_id: "D0001", quantity: 0, version: 0 },
      "someone-else",
    ),
    /JOIN_REQUIRED/,
  );
  assert.deepEqual((await state()).cart, { D0001: 1 });
  assert.equal((await a.reload()).view!.participant!.version, 0);
});

test("owner approval is bound to the final group total and placement revokes the link", async () => {
  const { join, tool, state } = await fixture();
  const a = await join("Asha");
  const before = await tool("preview_order");
  await a.edit("D0005", 6);
  await assert.rejects(
    tool("place_order", { confirmation_id: before.confirmation_id }),
    /INVALID_CONFIRMATION/,
  );
  const after = await tool("preview_order");
  assert.equal(after.total, 2059);
  const extra = await tool("place_order", {
    confirmation_id: after.confirmation_id,
  });
  assert.equal(extra.requires_second_confirmation, true);
  const order = await tool("place_order", {
    confirmation_id: extra.confirmation_id,
  });
  assert.equal(order.status, "PLACED");
  await assert.rejects(a.reload(), /GROUP_CLOSED/);
  assert.equal((await state()).orders.length, 1);
});

test("revocation, expiration, forged secrets and old links cannot reach a later group", async () => {
  const { join, invite, token, state } = await fixture();
  const a = await join("Kai", ["tree nut"]);
  await a.edit("D0005", 1);
  await manageGroup(token, "close", { expected_revision: 3 });
  assert.deepEqual((await state()).cart, { D0001: 1, D0005: 1 });
  await assert.rejects(a.edit("D0005", 0, 1), /GROUP_CLOSED/);
  const next = await manageGroup(token, "start", { expected_revision: 4 });
  assert.notEqual(next.invite, invite);
  await assert.rejects(a.reload(), /GROUP_CLOSED/);
  await assert.rejects(
    visitGroup(
      "view",
      { invite: invite.split(".")[0] + "." + "0".repeat(64) },
      undefined,
    ),
    /GROUP_CLOSED/,
  );
  await transact(token, (s) => {
    s.group!.expires = Date.now() - 1;
  });
  await assert.rejects(visitGroup("view", next, undefined), /GROUP_CLOSED/);
  assert.equal(hostGroup(await state()), null);
});

test("HTTP guest cookie is scoped, private and cannot authorize checkout or access host state", async () => {
  const { invite, token } = await fixture();
  async function post(
    path: string,
    body: object,
    cookie = "",
    origin = "http://localhost",
  ) {
    return POST(
      new NextRequest("http://localhost/api/" + path, {
        method: "POST",
        headers: {
          host: "localhost",
          origin,
          cookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    );
  }
  assert.equal(
    (await post("group/join", { invite }, "", "https://elsewhere.example"))
      .status,
    403,
  );
  const joined = await post("group/join", {
    invite,
    name: "Friend",
    diet: "veg",
    allergens: [],
  });
  assert.equal(joined.status, 200);
  const header = joined.headers.get("set-cookie")!;
  assert.match(header, /HttpOnly/i);
  assert.match(header, /Path=\/api\/group/);
  const cookie = header.split(";")[0];
  const data = await joined.text();
  for (const value of [
    "Private house",
    token,
    invite,
    "confirmation_id",
    "session",
    "history",
    "profile",
    "orders",
  ])
    assert.ok(!data.includes(value));
  for (const path of [
    "state",
    "place_order",
    "preview_order",
    "group/close",
    "group/start",
  ])
    assert.equal(
      (await post(path, { expected_revision: 2 }, cookie)).status,
      401,
    );
  const host = await (await post("state", {}, "twiggy=" + token)).json();
  assert.deepEqual(host.group.members, [{ name: "Friend", items: {} }]);
  assert.ok(!JSON.stringify(host).includes(invite.split(".")[1]));
  const edit = await post(
    "group/edit",
    {
      invite,
      dish_id: "D0005",
      quantity: 1,
      version: 0,
      price: 1,
      member: "host",
    },
    cookie,
  );
  assert.equal((await edit.json()).participant.subtotal, 286);
});
