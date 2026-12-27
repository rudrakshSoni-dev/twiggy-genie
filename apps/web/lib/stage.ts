import type { UIMessage } from "ai";

/** One MCP tool call from a Genie message, with its JSON result already parsed. */
export interface ToolCall {
  id: string;
  tool: string;
  done: boolean;
  failed: boolean;
  input: Record<string, unknown>;
  data: unknown;
}

/** MCP tool results arrive as `{ content: [{ type: "text", text: "<json>" }], isError }`. */
function parseOutput(output: unknown): { data: unknown; isError: boolean } {
  const r = output as { content?: Array<{ type: string; text?: string }>; isError?: boolean } | undefined;
  const text = r?.content?.find((c) => c.type === "text")?.text;
  if (text === undefined) return { data: output, isError: Boolean(r?.isError) };
  try {
    return { data: JSON.parse(text), isError: Boolean(r?.isError) };
  } catch {
    return { data: text, isError: Boolean(r?.isError) };
  }
}

export function toolCalls(message: UIMessage): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const p of message.parts) {
    if (p.type !== "dynamic-tool" && !p.type.startsWith("tool-")) continue;
    const part = p as { type: string; toolCallId?: string; toolName?: string; state?: string; input?: unknown; output?: unknown };
    const done = part.state === "output-available" || part.state === "output-error";
    const parsed = part.state === "output-available" ? parseOutput(part.output) : { data: undefined, isError: part.state === "output-error" };
    calls.push({
      id: part.toolCallId ?? `${message.id}-${calls.length}`,
      tool: part.toolName ?? part.type.slice(5),
      done,
      failed: parsed.isError,
      input: (part.input && typeof part.input === "object" ? part.input : {}) as Record<string, unknown>,
      data: parsed.data,
    });
  }
  return calls;
}

export function messageText(message: UIMessage): string {
  return message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("")
    .trim();
}

// ---- Genie's mind: the tool trace ------------------------------------------

export const TOOL_LABELS: Record<string, string> = {
  get_profile: "Checked your profile",
  search_restaurants: "Searched restaurants",
  search_dishes: "Searched dishes",
  get_menu: "Read a menu",
  get_cart: "Checked your cart",
  add_to_cart: "Updated your cart",
  update_cart_item: "Updated your cart",
  clear_cart: "Cleared your cart",
  preview_order: "Priced your order",
  place_order: "Placed your order",
  get_order_status: "Checked order status",
  list_orders: "Looked up your orders",
  cancel_order: "Cancelled an order",
};

const WRITES = new Set(["add_to_cart", "update_cart_item", "clear_cart"]);
const RUNS = new Set(["preview_order", "place_order", "cancel_order"]);

export function traceKind(tool: string): "read" | "write" | "run" {
  return WRITES.has(tool) ? "write" : RUNS.has(tool) ? "run" : "read";
}

/** A short, human line for what a call looked at and what came back. */
export function traceDetail(call: ToolCall): string {
  if (call.failed) {
    const err = (call.data as { error?: { message?: string } } | undefined)?.error;
    return err?.message ?? "Refused";
  }
  const ask = Object.entries(call.input)
    .filter(([k, v]) => k !== "confirmation_id" && (typeof v === "string" || typeof v === "number"))
    .map(([k, v]) => (k === "max_price" ? `under ₹${v}` : k === "max_eta_minutes" ? `${v} min` : k === "min_spice" ? `spice ${v}+` : String(v)))
    .slice(0, 3)
    .join(" · ");
  if (!call.done) return ask;
  const data = call.data as Record<string, unknown> | unknown[] | undefined;
  const list = Array.isArray(data) ? data : data && Object.values(data).find(Array.isArray);
  const found = call.tool.startsWith("search") && Array.isArray(list) ? `${list.length} found` : "";
  const total = !Array.isArray(data) && typeof data?.total === "number" ? `₹${data.total}` : "";
  return [ask, found || total].filter(Boolean).join(" → ");
}

// ---- The confirm card --------------------------------------------------------

export interface OrderSummary {
  restaurant?: { name: string };
  items: Array<{ dish_id: string; name: string; quantity: number; line_total: number }>;
  subtotal?: number;
  delivery_fee?: number;
  total: number;
  eta_minutes?: number;
  delivery_address?: string;
  confirmation_id: string;
}

export type Confirm =
  | { kind: "ask"; summary: OrderSummary }
  | { kind: "ask-again"; summary: OrderSummary }
  | { kind: "placed"; summary: OrderSummary; orderId?: string }
  | { kind: "failed"; summary: OrderSummary; reason: string };

/**
 * What the confirm card should show for one Genie message: the latest preview_order or
 * place_order call in it decides. `previous` is the summary from an earlier preview, used
 * when this message only carries place_order.
 */
export function confirmFor(message: UIMessage, previous?: OrderSummary): Confirm | null {
  let summary = previous;
  let result: Confirm | null = null;
  for (const call of toolCalls(message)) {
    if (!call.done) continue;
    if (call.tool === "preview_order" && !call.failed) {
      summary = call.data as OrderSummary;
      result = { kind: "ask", summary };
    } else if (call.tool === "place_order" && summary) {
      const data = call.data as { status?: string; order?: { id?: string }; error?: { message?: string } };
      if (call.failed) result = { kind: "failed", summary, reason: data?.error?.message ?? "The order didn't go through." };
      else if (data?.status === "second_confirmation_required") result = { kind: "ask-again", summary };
      else if (data?.status === "placed") result = { kind: "placed", summary, orderId: data.order?.id };
    }
  }
  return result;
}

/** The latest successful preview across the conversation, so a later place_order can be matched to it. */
export function lastPreview(messages: UIMessage[]): OrderSummary | undefined {
  let found: OrderSummary | undefined;
  for (const m of messages) for (const c of toolCalls(m)) if (c.tool === "preview_order" && c.done && !c.failed) found = c.data as OrderSummary;
  return found;
}

/** What the chat has done so far: searched, a preview still waiting for a yes, and orders placed. */
export function progress(messages: UIMessage[]) {
  let searched = false;
  let openPreview: number | null = null;
  const placed = new Set<string>();
  for (const m of messages) {
    for (const c of toolCalls(m)) {
      if (!c.done || c.failed) continue;
      if (c.tool.startsWith("search") || c.tool === "get_menu") searched = true;
      if (c.tool === "preview_order") openPreview = (c.data as OrderSummary).total;
      if (c.tool === "clear_cart" || c.tool === "add_to_cart" || c.tool === "update_cart_item") openPreview = null;
      const order = c.data as { status?: string; order?: { id?: string } };
      if (c.tool === "place_order" && order?.status === "placed") {
        openPreview = null;
        if (order.order?.id) placed.add(order.order.id);
      }
    }
  }
  return { searched, openPreview, placed };
}

// ---- Budget ------------------------------------------------------------------

const BUDGET = [
  /(?:under|below|within|upto|up to|less than|max(?:imum)?|budget(?: of| is)?)\s*(?:rs\.?|₹|inr)?\s*(\d{2,5})/i,
  /(\d{2,5})\s*(?:ke andar|ke neeche|tak|se kam|ka budget)/i,
  /₹\s*(\d{2,5})/,
];

/** The most recent spending limit the user stated, e.g. "under ₹300" or "250 ke andar". */
export function statedBudget(userTexts: string[]): number | null {
  for (let i = userTexts.length - 1; i >= 0; i--) {
    for (const re of BUDGET) {
      const m = userTexts[i]!.match(re);
      if (m?.[1]) return Number(m[1]);
    }
  }
  return null;
}

// ---- The order journey ---------------------------------------------------------

export type StepStatus = "pending" | "in-progress" | "completed" | "cancelled";
export interface Step {
  id: string;
  title: string;
  status: StepStatus;
  detail?: string;
}

export interface JourneyInput {
  asked: boolean;
  searched: boolean;
  cartTotal: number | null;
  previewTotal: number | null;
  order: { status: string; by?: string; total: number } | null;
}

const KITCHEN = new Set(["PLACED", "ACCEPTED", "PREPARING"]);

/** Seven steps from wish to doorstep, driven by the chat while ordering and by the order once placed. */
export function journey({ asked, searched, cartTotal, previewTotal, order }: JourneyInput): Step[] {
  const titles = [
    ["wish", "Make a wish"],
    ["find", "Find dishes that suit you"],
    ["cart", "Fill the cart"],
    ["confirm", "Check the bill and say yes"],
    ["kitchen", "Kitchen cooks it"],
    ["road", "Out for delivery"],
    ["door", "At your door"],
  ] as const;
  const status: StepStatus[] = titles.map(() => "pending");
  const detail: (string | undefined)[] = titles.map(() => undefined);

  if (order && cartTotal === null && previewTotal === null) {
    status.fill("completed", 0, 4);
    detail[3] = `₹${order.total}`;
    if (order.status === "CANCELLED") status.fill("cancelled", 4);
    else if (order.status === "DELIVERED") status.fill("completed", 4);
    else if (order.status === "OUT_FOR_DELIVERY") {
      status[4] = "completed";
      status[5] = "in-progress";
      detail[5] = order.by && `by ${order.by}`;
    } else if (KITCHEN.has(order.status)) {
      status[4] = "in-progress";
      detail[4] = order.status === "PREPARING" ? "Preparing" : order.status === "ACCEPTED" ? "Accepted" : "Sent to kitchen";
      detail[6] = order.by && `by ${order.by}`;
    }
  } else {
    const stage = previewTotal !== null ? 4 : cartTotal !== null ? 3 : searched ? 2 : asked ? 1 : 0;
    if (stage >= 1) status[0] = "completed";
    status[1] = stage >= 3 ? "completed" : stage >= 1 ? "in-progress" : "pending";
    status[2] = stage >= 4 ? "completed" : stage === 3 ? "in-progress" : "pending";
    if (stage === 4) status[3] = "in-progress";
    if (cartTotal !== null) detail[2] = `₹${cartTotal}`;
    if (previewTotal !== null) detail[3] = `₹${previewTotal}`;
  }
  return titles.map(([id, title], i) => ({ id, title, status: status[i]!, detail: detail[i] }));
}
