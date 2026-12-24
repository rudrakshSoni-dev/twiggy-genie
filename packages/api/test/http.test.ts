import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve, type ServerType } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createDb, pushSchema, seedCatalogue } from "@twiggy/db";
import { Commerce, createApp } from "../src/index.js";

const db = createDb(process.env.TEST_DATABASE_URL ?? "memory://");
let server: ServerType;
let base: string;
let token: string;

beforeAll(async () => {
  await pushSchema(db);
  await seedCatalogue(db);
  const app = createApp({ db, commerce: new Commerce(db) });
  await new Promise<void>((resolve) => {
    server = serve({ fetch: app.fetch, port: 0 }, (info) => {
      base = `http://127.0.0.1:${info.port}`;
      resolve();
    });
  });
  const res = await fetch(`${base}/v1/test-tokens`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Eval", diet: "veg", allergens: ["peanut"], city: "Bengaluru" }),
  });
  expect(res.status).toBe(201);
  token = ((await res.json()) as { token: string }).token;
});

afterAll(async () => {
  server.close();
  await db.close();
});

const auth = () => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

describe("REST", () => {
  it("rejects missing and bad tokens", async () => {
    expect((await fetch(`${base}/v1/me`)).status).toBe(401);
    const bad = await fetch(`${base}/v1/me`, { headers: { authorization: "Bearer nope" } });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toMatch(/Bearer/);
  });

  it("serves menus and returns typed errors", async () => {
    const menu = (await (await fetch(`${base}/v1/restaurants/R001/menu`, { headers: auth() })).json()) as { dishes: unknown[] };
    expect(menu.dishes.length).toBeGreaterThan(0);
    const res = await fetch(`${base}/v1/cart/items`, { method: "POST", headers: auth(), body: JSON.stringify({ dish_id: "D0002" }) });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("DISH_NOT_ALLOWED");
  });
});

describe("MCP over Streamable HTTP", () => {
  const connect = async (bearer: string) => {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }),
    );
    return client;
  };
  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as Array<{ text: string }>)[0]!.text;
    return { isError: Boolean(r.isError), data: JSON.parse(text) };
  };

  it("refuses unauthenticated sessions", async () => {
    await expect(connect("nope")).rejects.toThrow();
  });

  it("lists tools and runs the full order flow", async () => {
    const client = await connect(token);
    expect(client.getInstructions()).toMatch(/third-party data/);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "add_to_cart",
        "cancel_order",
        "clear_cart",
        "get_cart",
        "get_menu",
        "get_order_status",
        "get_profile",
        "list_orders",
        "place_order",
        "preview_order",
        "search_dishes",
        "search_restaurants",
        "update_cart_item",
      ].sort(),
    );

    expect((await call(client, "get_profile")).data.diet).toBe("veg");
    expect((await call(client, "get_menu", { restaurant_id: "R001" })).data.restaurant.id).toBe("R001");

    const blocked = await call(client, "add_to_cart", { dish_id: "D0002" });
    expect(blocked.isError).toBe(true);
    expect(blocked.data.error.code).toBe("DISH_NOT_ALLOWED");

    expect((await call(client, "add_to_cart", { dish_id: "D0001", quantity: 1 })).data.total).toBe(373);
    const preview = await call(client, "preview_order");
    const placed = await call(client, "place_order", { confirmation_id: preview.data.confirmation_id });
    expect(placed.data.status).toBe("placed");
    const status = await call(client, "get_order_status", { order_id: placed.data.order.id });
    expect(status.data.status).toBe("PLACED");
    await client.close();
  });
});
