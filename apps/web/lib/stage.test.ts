import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { confirmFor, journey, progress, statedBudget, toolCalls, traceDetail } from "./stage";

const mcp = (data: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(data) }], isError });
const tool = (toolName: string, input: unknown, output?: unknown) => ({
  type: "dynamic-tool",
  toolName,
  toolCallId: `${toolName}-${Math.random()}`,
  state: output === undefined ? "input-available" : "output-available",
  input,
  output,
});
const assistant = (...parts: unknown[]) => ({ id: "a", role: "assistant", parts }) as unknown as UIMessage;

const PREVIEW = { restaurant: { name: "Dosa Corner" }, items: [{ dish_id: "D1", name: "Masala Dosa", quantity: 2, line_total: 240 }], total: 280, confirmation_id: "cnf_1" };

describe("statedBudget", () => {
  it("reads the latest limit in English or Hinglish", () => {
    expect(statedBudget(["Something spicy under ₹300"])).toBe(300);
    expect(statedBudget(["Kuch teekha chahiye 250 ke andar, jaldi"])).toBe(250);
    expect(statedBudget(["under 500 please", "actually budget of 400"])).toBe(400);
    expect(statedBudget(["Where is my order?"])).toBeNull();
  });
});

describe("tool trace", () => {
  it("parses MCP results and summarises searches", () => {
    const [call] = toolCalls(assistant(tool("search_dishes", { query: "paneer", max_price: 300 }, mcp({ dishes: [{}, {}, {}] }))));
    expect(call).toMatchObject({ tool: "search_dishes", done: true, failed: false });
    expect(traceDetail(call!)).toBe("paneer · under ₹300 → 3 found");
  });

  it("shows the refusal message for failed calls", () => {
    const [call] = toolCalls(assistant(tool("add_to_cart", { dish_id: "D9" }, mcp({ error: { code: "ALLERGEN", message: "Contains peanut." } }, true))));
    expect(traceDetail(call!)).toBe("Contains peanut.");
  });
});

describe("confirmFor", () => {
  it("asks after a preview, asks again for high value, and reports a placed order", () => {
    expect(confirmFor(assistant(tool("preview_order", {}, mcp(PREVIEW))))).toMatchObject({ kind: "ask", summary: { total: 280 } });
    expect(confirmFor(assistant(tool("place_order", {}, mcp({ status: "second_confirmation_required" }))), PREVIEW)).toMatchObject({ kind: "ask-again" });
    expect(confirmFor(assistant(tool("place_order", {}, mcp({ status: "placed", order: { id: "ord_1" } }))), PREVIEW)).toMatchObject({ kind: "placed", orderId: "ord_1" });
    expect(confirmFor(assistant({ type: "text", text: "Hi" }))).toBeNull();
  });
});

describe("progress", () => {
  it("drops the open preview once the order is placed", () => {
    const previewed = [assistant(tool("search_dishes", {}, mcp([])), tool("preview_order", {}, mcp(PREVIEW)))];
    expect(progress(previewed)).toMatchObject({ searched: true, openPreview: 280 });
    const placed = progress([...previewed, assistant(tool("place_order", {}, mcp({ status: "placed", order: { id: "ord_1" } })))]);
    expect(placed.openPreview).toBeNull();
    expect([...placed.placed]).toEqual(["ord_1"]);
  });
});

describe("journey", () => {
  const statuses = (input: Parameters<typeof journey>[0]) => journey(input).map((s) => s.status);

  it("follows the chat until an order exists", () => {
    expect(statuses({ asked: true, searched: true, cartTotal: 280, previewTotal: null, order: null })).toEqual([
      "completed",
      "completed",
      "in-progress",
      "pending",
      "pending",
      "pending",
      "pending",
    ]);
  });

  it("follows the order once placed", () => {
    expect(statuses({ asked: true, searched: true, cartTotal: null, previewTotal: null, order: { status: "OUT_FOR_DELIVERY", total: 280, by: "20:40" } })).toEqual([
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
      "in-progress",
      "pending",
    ]);
    expect(statuses({ asked: false, searched: false, cartTotal: null, previewTotal: null, order: { status: "CANCELLED", total: 280 } }).slice(4)).toEqual([
      "cancelled",
      "cancelled",
      "cancelled",
    ]);
  });
});
