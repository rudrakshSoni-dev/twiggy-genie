import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { City, Diet } from "@twiggy/core";
import type { Db } from "@twiggy/db";
import { Commerce, CommerceError, authenticate, createUser, issueToken, type User } from "./commerce/index.js";
import { createMcpServer } from "./mcp.js";

export interface AppOptions {
  db: Db;
  commerce: Commerce;
  /** Lets anyone mint a demo user + token at POST /v1/test-tokens. */
  allowTestTokens?: boolean;
}

type Env = { Variables: { user: User } };

const NewUserBody = z.object({
  name: z.string().max(80).optional(),
  diet: Diet.optional(),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  city: City.optional(),
  address: z.string().max(200).optional(),
  label: z.string().max(80).optional(),
});

const bearer = (c: Context) => c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  const raw = await c.req.json().catch(() => ({}));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new CommerceError("VALIDATION", z.prettifyError(parsed.error));
  return parsed.data;
}

const num = (v: string | undefined) => (v === undefined || v === "" ? undefined : Number(v));

export function createApp({ db, commerce, allowTestTokens = true }: AppOptions) {
  const app = new Hono<Env>();

  app.use("*", cors({ origin: "*", allowHeaders: ["authorization", "content-type", "mcp-session-id", "mcp-protocol-version"], exposeHeaders: ["mcp-session-id"] }));

  app.onError((err, c) => {
    if (err instanceof CommerceError) {
      if (err.code === "UNAUTHORIZED") c.header("WWW-Authenticate", 'Bearer realm="twiggy"');
      return c.json({ error: err.toJSON() }, err.status as 400);
    }
    console.error(err);
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, 500);
  });

  app.get("/", (c) => c.json({ name: "Twiggy Commerce API", mcp: "/mcp", rest: "/v1" }));
  app.get("/health", async (c) => {
    await db.query("select 1");
    return c.json({ ok: true });
  });

  app.post("/v1/test-tokens", async (c) => {
    if (!allowTestTokens) throw new CommerceError("NOT_FOUND", "Test tokens are disabled on this deployment.");
    const input = await body(c, NewUserBody);
    const user = await createUser(db, input);
    const token = await issueToken(db, user.id, input.label ?? "test-token");
    return c.json({ token, user: commerce.profile(user) }, 201);
  });

  // ---- MCP (Streamable HTTP, stateless, one bearer token per user) ----------
  app.all("/mcp", async (c) => {
    const user = await authenticate(db, bearer(c));
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const server = createMcpServer(commerce, user);
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      // JSON responses are fully buffered by now, so the per-request server can go.
      void server.close();
    }
  });

  // ---- REST -----------------------------------------------------------------
  const v1 = new Hono<Env>();
  v1.use("*", async (c, next) => {
    c.set("user", await authenticate(db, bearer(c)));
    await next();
  });

  v1.get("/me", (c) => c.json(commerce.profile(c.get("user"))));

  v1.get("/restaurants", async (c) =>
    c.json(
      await commerce.searchRestaurants(c.get("user"), {
        query: c.req.query("query"),
        cuisine: c.req.query("cuisine"),
        open_only: c.req.query("open_only") === "true",
        limit: num(c.req.query("limit")),
      }),
    ),
  );

  v1.get("/restaurants/:id/menu", async (c) =>
    c.json(await commerce.getMenu(c.get("user"), c.req.param("id"), c.req.queries("avoid_allergens") ?? [])),
  );

  v1.get("/dishes", async (c) =>
    c.json(
      await commerce.searchDishes(c.get("user"), {
        query: c.req.query("query"),
        cuisine: c.req.query("cuisine"),
        restaurant_id: c.req.query("restaurant_id"),
        max_price: num(c.req.query("max_price")),
        max_eta_minutes: num(c.req.query("max_eta_minutes")),
        min_spice: num(c.req.query("min_spice")),
        max_spice: num(c.req.query("max_spice")),
        avoid_allergens: c.req.queries("avoid_allergens"),
        sort: c.req.query("sort") as "rating" | "price" | "eta" | undefined,
        limit: num(c.req.query("limit")),
      }),
    ),
  );

  v1.get("/cart", async (c) => c.json(await commerce.getCart(c.get("user"))));
  v1.post("/cart/items", async (c) => {
    const b = await body(
      c,
      z.object({
        dish_id: z.string(),
        quantity: z.number().int().optional(),
        replace_cart: z.boolean().optional(),
        avoid_allergens: z.array(z.string()).optional(),
      }),
    );
    return c.json(await commerce.addToCart(c.get("user"), b.dish_id, b.quantity ?? 1, b));
  });
  v1.patch("/cart/items/:dishId", async (c) => {
    const b = await body(c, z.object({ quantity: z.number().int() }));
    return c.json(await commerce.setQuantity(c.get("user"), c.req.param("dishId"), b.quantity));
  });
  v1.delete("/cart/items/:dishId", async (c) => c.json(await commerce.removeFromCart(c.get("user"), c.req.param("dishId"))));
  v1.delete("/cart", async (c) => c.json(await commerce.clearCart(c.get("user"))));

  v1.post("/orders/preview", async (c) => c.json(await commerce.previewOrder(c.get("user"))));
  v1.post("/orders", async (c) => {
    const b = await body(c, z.object({ confirmation_id: z.string(), high_value_confirmed: z.boolean().optional() }));
    const result = await commerce.placeOrder(c.get("user"), b.confirmation_id, b.high_value_confirmed);
    return c.json(result, result.status === "placed" && !result.already_placed ? 201 : 200);
  });
  v1.get("/orders", async (c) => c.json(await commerce.listOrders(c.get("user"), num(c.req.query("limit")))));
  v1.get("/orders/:id", async (c) => c.json(await commerce.getOrder(c.get("user"), c.req.param("id"))));
  v1.post("/orders/:id/cancel", async (c) => c.json(await commerce.cancelOrder(c.get("user"), c.req.param("id"))));

  app.route("/v1", v1);
  return app;
}
