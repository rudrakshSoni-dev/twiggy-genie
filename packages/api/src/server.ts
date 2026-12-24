import { serve } from "@hono/node-server";
import { LOCAL_DATABASE_URL, createDb, pushSchema, seedCatalogue } from "@twiggy/db";
import { createApp } from "./app.js";
import { Commerce } from "./commerce/index.js";

const db = createDb(process.env.DATABASE_URL || LOCAL_DATABASE_URL);
await pushSchema(db);
// An empty database (first boot, or embedded PGlite) gets the dataset automatically.
const [{ n } = { n: 0 }] = await db.query<{ n: number }>("select count(*)::int as n from restaurants");
if (n === 0) console.log("seeded", await seedCatalogue(db));

const commerce = new Commerce(db, { simSpeed: Number(process.env.SIM_SPEED ?? 1) || 1 });
const app = createApp({ db, commerce, allowTestTokens: process.env.ALLOW_TEST_TOKENS !== "false" });
const port = Number(process.env.PORT ?? 8787);

serve({ fetch: app.fetch, port }, (info) => console.log(`Twiggy API on http://localhost:${info.port} (MCP at /mcp)`));
