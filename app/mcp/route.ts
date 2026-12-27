import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { readState, transact } from "../../lib/store";
import {
  schemas,
  execute,
  descriptions,
  readOnlyTools,
} from "../../lib/commerce";

export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token || !(await readState(token, () => true).catch(() => false)))
    return new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer" },
    });
  const server = new McpServer({ name: "twiggy", version: "1.0.0" });
  const dish = z
    .object({
      id: z.string(),
      name: z.string(),
      price: z.number(),
      eta: z.number(),
      restaurant_rating: z.number().optional(),
      cuisine: z.string().optional(),
    })
    .passthrough();
  const cart = z
    .object({ items: z.array(dish), total: z.number(), eta: z.number() })
    .passthrough();
  const preview = cart.extend({
    confirmation_id: z.string(),
    expires_at: z.number(),
    requires_second_confirmation: z.boolean(),
  });
  const order = cart.extend({ order_id: z.string(), status: z.string() });
  for (const [name, schema] of Object.entries(schemas)) {
    const outputSchema =
      name === "search_restaurants"
        ? z.object({
            unavailable: z
              .array(
                z.object({
                  term: z.string(),
                  reason: z.string(),
                  message: z.string(),
                  allergens: z.array(z.string()).optional(),
                }),
              )
              .optional(),
            recommended_ids: z.array(z.string()).optional(),
            ranked_ids: z.array(z.string()).describe("Dish IDs in display order across restaurants."),
            total_matches: z.number().int(),
            total_restaurants: z.number().int(),
            next_offset: z.number().int().nullable(),
            restaurants: z.array(
              z
                .object({
                  id: z.string(),
                  name: z.string(),
                  rating: z.number(),
                  cuisine: z.string(),
                  dishes: z.array(dish),
                })
                .passthrough(),
            ),
          })
        : name === "get_menu"
          ? z.object({
              restaurant: z.object({ id: z.string() }).passthrough(),
              dishes: z.array(dish),
            })
          : name === "preview_order"
            ? preview
            : name === "place_order"
              ? cart.extend({
                  order_id: z.string().optional(),
                  confirmation_id: z.string().optional(),
                })
              : name.endsWith("_order")
                ? order
                : cart;
    server.registerTool(
      name,
      { description: descriptions[name], inputSchema: schema, outputSchema },
      async (args: any) => {
        try {
          const access = readOnlyTools.has(name) ? readState : transact;
          const data = await access(token, (s) => execute(s, name, args));
          return {
            content: [{ type: "text" as const, text: JSON.stringify(data) }],
            structuredContent: data,
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text" as const, text: (e as Error).message }],
          };
        }
      },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
