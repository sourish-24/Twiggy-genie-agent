import {
  createHash,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import postgres from "postgres";
import { z } from "zod";

export const centers: Record<string, number[]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Chennai: [13.0827, 80.2707],
  Hyderabad: [17.385, 78.4867],
  Pune: [18.5204, 73.8567],
};
export const profile = z.object({
  city: z.string().refine((v) => Object.hasOwn(centers, v)),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string().trim().toLowerCase()).default([]),
  budget: z.number().positive().default(500),
  address: z.string().max(240).default("City centre"),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export type Profile = z.infer<typeof profile>;
export type Suggestions = {
  numbers?: number[];
  menu?: boolean;
  search?: {
    id: string;
    filters: Record<string, unknown>;
    offset: number;
    next_offset: number | null;
    total_matches: number;
    total_restaurants: number;
  };
  forCartRevision?: number;
  choices: Array<{
    id: string;
    name: string;
    price: number;
    veg_type: string;
    restaurant: string;
    restaurant_rating?: number;
    cuisine?: string;
    restaurant_id: string;
    eta: number;
    prep_minutes: number;
    spice_level: number;
    allergens: string[];
    jain_friendly: boolean;
    rating: number;
  }>;
  constraints: NonNullable<State["limits"]>;
};
export type State = {
  group?: import("./group").Group;
  profile: Profile;
  cart: Record<string, number>;
  lastAddedId?: string;
  revision: number;
  preview?: { id: string; expires: number; extra: boolean };
  orders: Order[];
  ordersAtClear?: number;
  lastClearVersion?: number;
  history: string[];
  messageCount?: number;
  conversationId?: string;
  memory?: { summary: string; throughIndex: number };
  suggestions?: (Suggestions | null)[];
  pendingChoice?: import("./requests").PendingChoice;
  pendingPlan?: import("./edit-plan").PendingPlan;
  lastTasks?: import("./tasks").TaskRow[];
  pendingQuantity?: { revision: number; quantity: number; max_total?: number };
  pendingRemoval?: {
    revision: number;
    ids: string[];
    count?: number | "all";
    step?: "dish" | "quantity";
  };
  pendingLimit?: import("./requests").PendingLimit;
  chatVersion?: number;
  operations: Record<string, any>;
  limits?: { max_total?: number; max_eta?: number; exclude?: string[] };
  shownPreview?: string;
  turns?: Record<string, Turn>;
  activeTurn?: { id: string; lease: string; until: number };
};
export type Turn = {
  message: string;
  voice?: import("./voice").Voice;
  voiceDigest?: string;
  snapshot: {
    profile: Profile;
    history: string[];
    lastShown?: Suggestions;
    pendingChoice?: State["pendingChoice"];
    pendingPlan?: State["pendingPlan"];
    pendingRemoval?: State["pendingRemoval"];
    pendingQuantity?: State["pendingQuantity"];
    shares?: import("./group").HostGroup["members"];
    lastAddedId?: string;
    pendingLimit?: State["pendingLimit"];
    limits?: State["limits"];
    summary?: string;
    recentOrders?: { total: number; items: Order["items"] }[];
    cart: ReturnType<typeof import("./commerce").execute>;
    preview?: State["preview"];
    order?: Order;
  };
  steps: Record<string, unknown>;
  tasks?: State["lastTasks"];
  answer?: string;
};
type Order = {
  order_id: string;
  placed: number;
  cancelled: boolean;
  items: (Suggestions["choices"][number] & { quantity: number })[];
  total: number;
  address: string;
  eta: number;
};
const ddl =
  "CREATE TABLE IF NOT EXISTS twiggy_users (id TEXT PRIMARY KEY, email TEXT UNIQUE, password TEXT, token TEXT UNIQUE, data TEXT NOT NULL)";
const databaseUrl = process.env.DATABASE_URL?.trim();
if ((process.env.NEON_BRANCH_ID || process.env.RAILWAY_SERVICE_ID) && !databaseUrl)
  throw Error("MISSING_DATABASE_URL");
const pg = databaseUrl
  ? postgres(databaseUrl, {
      prepare: false,
      max: 4,
      connect_timeout: 15,
      idle_timeout: 30,
    })
  : null;
const local = pg
  ? null
  : new DatabaseSync(process.env.TWIGGY_DB || "twiggy.sqlite");
local?.exec("PRAGMA busy_timeout=5000;" + ddl);
let initialized: Promise<void> | undefined;
function ready() {
  if (!pg) return;
  initialized ??= pg
    .unsafe(ddl)
    .then(() => {})
    .catch((error) => {
      initialized = undefined;
      throw error;
    });
  return initialized;
}
export async function checkDatabase() {
  await ready();
  if (pg) await pg`SELECT 1 FROM twiggy_users LIMIT 1`;
  else local!.prepare("SELECT 1 FROM twiggy_users LIMIT 1").get();
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export async function revoke(token: string) {
  await ready();
  const key = digest(token);
  if (pg) await pg`UPDATE twiggy_users SET token=NULL WHERE token=${key}`;
  else
    local!.prepare("UPDATE twiggy_users SET token=NULL WHERE token=?").run(key);
}
export async function account(mode: string, body: any) {
  await ready();
  const token = randomUUID() + randomUUID();
  const email =
    mode === "eval" ? null : z.string().email().toLowerCase().parse(body.email);
  const password = email ? z.string().min(8).max(128).parse(body.password) : "";
  if (mode === "login") {
    const row = pg
      ? (await pg`SELECT id,password FROM twiggy_users WHERE email=${email}`)[0]
      : local!
          .prepare("SELECT id,password FROM twiggy_users WHERE email=?")
          .get(email);
    const key = scryptSync(password, String(row?.id), 64);
    if (!row || !timingSafeEqual(key, Buffer.from(String(row.password), "hex")))
      throw Error("INVALID_CREDENTIALS");
    if (pg)
      await pg`UPDATE twiggy_users SET token=${digest(token)} WHERE email=${email}`;
    else
      local!
        .prepare("UPDATE twiggy_users SET token=? WHERE email=?")
        .run(digest(token), email);
  } else {
    const id = randomUUID();
    const data = JSON.stringify({
      profile: profile.parse(body),
      cart: {},
      revision: 0,
      orders: [],
      ordersAtClear: 0,
      history: [],
      operations: {},
    });
    const hash = email ? scryptSync(password, id, 64).toString("hex") : null;
    if (pg)
      await pg`INSERT INTO twiggy_users VALUES (${id},${email},${hash},${digest(token)},${data})`;
    else
      local!
        .prepare("INSERT INTO twiggy_users VALUES (?,?,?,?,?)")
        .run(id, email, hash, digest(token), data);
  }
  return token;
}
// Shared links may only enter through the restricted group handlers. The UUID
// locates a row, while the independent secret authorizes one active group.
type Access = string | { owner: string; secret: string };
function checkedState(row: any, access: Access): State {
  if (!row)
    throw Error(typeof access === "string" ? "UNAUTHORIZED" : "GROUP_CLOSED");
  const state: State = JSON.parse(row.data);
  if (typeof access !== "string") {
    const g = state.group;
    const supplied = Buffer.from(digest(access.secret));
    if (
      !g ||
      g.expires <= Date.now() ||
      !g.inviteHashes.some((key) => timingSafeEqual(Buffer.from(key), supplied))
    )
      throw Error("GROUP_CLOSED");
  }
  if (state.group && state.group.expires <= Date.now()) delete state.group;
  return state;
}
export async function readEmail(token: string): Promise<string | null> {
  await ready();
  const key = digest(token);
  const row = pg
    ? (await pg`SELECT email FROM twiggy_users WHERE token=${key}`)[0]
    : local!.prepare("SELECT email FROM twiggy_users WHERE token=?").get(key);
  return row?.email ? String(row.email) : null;
}
export async function readState<T>(
  token: Access,
  fn: (s: State) => T,
): Promise<T> {
  await ready();
  const byToken = typeof token === "string";
  const key = byToken ? digest(token) : token.owner;
  const row = pg
    ? (
        await pg`SELECT data FROM twiggy_users WHERE ${pg(byToken ? "token" : "id")}=${key}`
      )[0]
    : local!
        .prepare(
          "SELECT data FROM twiggy_users WHERE " +
            (byToken ? "token" : "id") +
            "=?",
        )
        .get(key);
  return fn(checkedState(row, token));
}
export async function transact<T>(
  token: Access,
  fn: (s: State, owner: string) => T,
): Promise<T> {
  await ready();
  const byToken = typeof token === "string";
  const key = byToken ? digest(token) : token.owner;
  function run(row: any) {
    const state = checkedState(row, token);
    const result = fn(state, row.id);
    return { result, data: JSON.stringify(state) };
  }
  if (pg)
    return (await pg.begin(async (sql) => {
      const [row] =
        await sql`SELECT id,data FROM twiggy_users WHERE ${sql(byToken ? "token" : "id")}=${key} FOR UPDATE`;
      const { result, data } = run(row);
      if (data !== row.data)
        await sql`UPDATE twiggy_users SET data=${data} WHERE id=${row.id}`;
      return result;
    })) as T;
  local!.exec("BEGIN IMMEDIATE");
  try {
    const row = local!
      .prepare(
        "SELECT id,data FROM twiggy_users WHERE " +
          (byToken ? "token" : "id") +
          "=?",
      )
      .get(key);
    const { result, data } = run(row);
    if (data !== row!.data)
      local!
        .prepare("UPDATE twiggy_users SET data=? WHERE id=?")
        .run(data, row!.id);
    local!.exec("COMMIT");
    return result;
  } catch (e) {
    local!.exec("ROLLBACK");
    throw e;
  }
}
