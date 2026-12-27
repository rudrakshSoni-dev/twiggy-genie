import { createMCPClient } from "@ai-sdk/mcp";
import { google } from "@ai-sdk/google";
import { generateText, isStepCount, streamText, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import { systemPrompt } from "./prompt.js";

/** Tool-call budget for one user turn (search, menu, cart, preview and a reply fit comfortably). */
export const MAX_STEPS = 12;

export function defaultModel(): LanguageModel {
  return google(process.env.GENIE_MODEL ?? "gemini-2.5-flash");
}

export interface GenieSession {
  tools: ToolSet;
  instructions: string;
  close(): Promise<void>;
}

/** Connects to Twiggy's MCP server as the user that owns `token`. Genie has no other tools. */
export async function connectTwiggy({ apiUrl, token }: { apiUrl: string; token: string }): Promise<GenieSession> {
  const client = await createMCPClient({
    transport: { type: "http", url: new URL("/mcp", apiUrl).toString(), headers: { authorization: `Bearer ${token}` } },
    clientName: "twiggy-genie",
    protocolVersionDiscovery: false,
  });
  return {
    tools: (await client.tools()) as ToolSet,
    instructions: systemPrompt(client.instructions),
    close: () => client.close(),
  };
}

export interface TraceEntry {
  tool: string;
  input: unknown;
  output: unknown;
  isError: boolean;
}

export interface TurnResult {
  text: string;
  responseMessages: ModelMessage[];
  trace: TraceEntry[];
}

/** MCP tool results arrive as `{ content: [{ type: "text", text: "<json>" }], isError }`. */
export function parseToolOutput(output: unknown): { data: unknown; isError: boolean } {
  const r = output as { content?: Array<{ type: string; text?: string }>; isError?: boolean } | undefined;
  const text = r?.content?.find((c) => c.type === "text")?.text;
  if (text === undefined) return { data: output, isError: Boolean(r?.isError) };
  try {
    return { data: JSON.parse(text), isError: Boolean(r?.isError) };
  } catch {
    return { data: text, isError: Boolean(r?.isError) };
  }
}

export async function runTurn(opts: { session: GenieSession; messages: ModelMessage[]; model?: LanguageModel }): Promise<TurnResult> {
  const result = await generateText({
    model: opts.model ?? defaultModel(),
    instructions: opts.session.instructions,
    messages: opts.messages,
    tools: opts.session.tools,
    stopWhen: isStepCount(MAX_STEPS),
  });
  const trace: TraceEntry[] = [];
  for (const step of result.steps) {
    for (const call of step.toolCalls) {
      const res = step.toolResults.find((r) => r.toolCallId === call.toolCallId);
      const err = step.content.find((c) => c.type === "tool-error" && c.toolCallId === call.toolCallId);
      const parsed = res ? parseToolOutput(res.output) : { data: err && "error" in err ? String(err.error) : undefined, isError: true };
      trace.push({ tool: call.toolName, input: call.input, output: parsed.data, isError: parsed.isError });
    }
  }
  return { text: result.text, responseMessages: result.responseMessages as ModelMessage[], trace };
}

/** `context` (for example the local time) is appended to the instructions for this turn only. */
export function streamTurn(opts: { session: GenieSession; messages: ModelMessage[]; model?: LanguageModel; context?: string; onFinish?: () => void }) {
  return streamText({
    model: opts.model ?? defaultModel(),
    instructions: opts.context ? `${opts.session.instructions}\n\n${opts.context}` : opts.session.instructions,
    messages: opts.messages,
    tools: opts.session.tools,
    stopWhen: isStepCount(MAX_STEPS),
    onFinish: opts.onFinish,
  });
}
