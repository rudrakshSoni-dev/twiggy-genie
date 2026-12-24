import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve, type ServerType } from "@hono/node-server";
import { MockLanguageModelV4 } from "ai/test";
import { Commerce, createApp } from "@twiggy/api";
import { createDb, pushSchema, seedCatalogue } from "@twiggy/db";
import { connectTwiggy, runTurn, type GenieSession } from "../src/index.js";

const db = createDb("memory://");
let server: ServerType;
let session: GenieSession;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const toolStep = (toolName: string, input: object) => ({
  content: [{ type: "tool-call" as const, toolCallId: `c_${toolName}`, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage,
  warnings: [],
});
const textStep = (text: string) => ({
  content: [{ type: "text" as const, text }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage,
  warnings: [],
});

beforeAll(async () => {
  await pushSchema(db);
  await seedCatalogue(db);
  const app = createApp({ db, commerce: new Commerce(db) });
  const base = await new Promise<string>((resolve) => {
    server = serve({ fetch: app.fetch, port: 0 }, (info) => resolve(`http://127.0.0.1:${info.port}`));
  });
  const res = await fetch(`${base}/v1/test-tokens`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }),
  });
  const { token } = (await res.json()) as { token: string };
  session = await connectTwiggy({ apiUrl: base, token });
});

afterAll(async () => {
  await session.close();
  server.close();
  await db.close();
});

describe("genie over MCP", () => {
  it("exposes the Twiggy tools and server instructions", () => {
    expect(Object.keys(session.tools)).toContain("place_order");
    expect(session.instructions).toMatch(/You are Genie/);
    expect(session.instructions).toMatch(/third-party data/);
  });

  it("runs a multi-step turn and records a parsed trace, including guardrail errors", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [
        toolStep("get_profile", {}),
        toolStep("add_to_cart", { dish_id: "D0002" }),
        toolStep("add_to_cart", { dish_id: "D0001" }),
        toolStep("preview_order", {}),
        textStep("Masala dosa for ₹373, about 30 minutes. Shall I place this order?"),
      ],
    });
    const turn = await runTurn({ session, model, messages: [{ role: "user", content: "a dosa please" }] });
    expect(turn.trace.map((t) => t.tool)).toEqual(["get_profile", "add_to_cart", "add_to_cart", "preview_order"]);
    expect(turn.trace[0]!.output).toMatchObject({ diet: "veg", allergens: ["peanut"] });
    expect(turn.trace[1]).toMatchObject({ isError: true, output: { error: { code: "DISH_NOT_ALLOWED" } } });
    expect(turn.trace[3]!.output).toMatchObject({ total: 373, high_value: false });
    expect(turn.text).toMatch(/Shall I place/);
    // The model saw the system prompt.
    expect(JSON.stringify(model.doGenerateCalls[0]!.prompt)).toMatch(/You are Genie/);
  });
});
