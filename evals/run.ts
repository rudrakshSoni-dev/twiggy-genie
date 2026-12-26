// Runs Genie end to end on the dataset intents and scores each run from its tool trace.
// Usage: pnpm eval [--limit 25] [--ids 1,5,6] [--concurrency 2] [--rpm 15] [--api http://localhost:8787]
// Without --api it starts an in-process Twiggy API on an in-memory database.
// --rpm caps model requests per minute and waits out 429s (the Gemini free tier allows 15/min).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { APICallError, wrapLanguageModel, type LanguageModel, type ModelMessage } from "ai";
import { Commerce, createApp } from "@twiggy/api";
import type { DishFacts } from "@twiggy/core";
import { createDb, pushSchema, seedCatalogue } from "@twiggy/db";
import { connectTwiggy, defaultModel, runTurn } from "@twiggy/genie";
import { nextUserMessage, runChecks, type CheckResult, type Intent, type PlacedOrder, type Transcript } from "./checks.js";

const MAX_TURNS = 4;

const { values } = parseArgs({
  options: {
    limit: { type: "string" },
    ids: { type: "string" },
    concurrency: { type: "string", default: "2" },
    api: { type: "string" },
    rpm: { type: "string" },
  },
});

if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
  console.error("GOOGLE_GENERATIVE_AI_API_KEY is not set (see .env.example).");
  process.exit(1);
}

const data = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));
const dishes = new Map<string, DishFacts>((data("dishes.json") as Array<DishFacts & { id: string }>).map((d) => [d.id, d]));
let intents = data("intents.json") as Intent[];
if (values.ids) {
  const ids = new Set(values.ids.split(",").map(Number));
  intents = intents.filter((i) => ids.has(i.id));
}
if (values.limit) intents = intents.slice(0, Number(values.limit));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spaces model calls `60s / rpm` apart and retries 429s after the delay Gemini asks for. */
function throttled(rpm: number): LanguageModel {
  const gap = 60_000 / rpm;
  let nextSlot = 0;
  const slot = async () => {
    const at = Math.max(Date.now(), nextSlot);
    nextSlot = at + gap;
    await sleep(at - Date.now());
  };
  return wrapLanguageModel({
    model: defaultModel() as Parameters<typeof wrapLanguageModel>[0]["model"],
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate }) {
        for (let attempt = 0; ; attempt++) {
          await slot();
          try {
            return await doGenerate();
          } catch (err) {
            if (!APICallError.isInstance(err) || err.statusCode !== 429 || attempt >= 5) throw err;
            // Gemini writes the wait as "retry in 47.8s" or, for long ones, "retry in 11h19m36.2s".
            const [, h, m, sec] = /retry in (?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i.exec(err.message) ?? [];
            const secs = sec ? Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(sec) : 60;
            // A wait this long is the daily quota, not the per-minute one: give up instead of hanging.
            if (secs > 300) throw new Error(`Gemini quota exhausted; retry in ${Math.round(secs / 3600)}h`);
            nextSlot = Math.max(nextSlot, Date.now() + secs * 1000 + 1000);
          }
        }
      },
    },
  });
}

const model = values.rpm ? throttled(Number(values.rpm)) : undefined;

async function startLocalApi(): Promise<{ url: string; stop: () => Promise<void> }> {
  const db = createDb("memory://");
  await pushSchema(db);
  await seedCatalogue(db);
  const app = createApp({ db, commerce: new Commerce(db) });
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port: 0 }, (info) =>
      resolve({ url: `http://127.0.0.1:${info.port}`, stop: async () => void (server.close(), await db.close()) }),
    );
  });
}

async function api<T>(base: string, path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const res = await fetch(new URL(path, base), {
    ...init,
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

interface RunResult {
  intent: Intent;
  transcript?: Transcript;
  checks: CheckResult[];
  error?: string;
  ms: number;
}

async function runIntent(base: string, intent: Intent): Promise<RunResult> {
  const started = Date.now();
  const { token, user } = await api<{ token: string; user: { delivery_address: string } }>(base, "/v1/test-tokens", {
    method: "POST",
    body: JSON.stringify({ name: `eval-${intent.id}`, diet: intent.profile.diet, allergens: intent.profile.allergens, city: intent.profile.city, label: "eval" }),
  });
  const session = await connectTwiggy({ apiUrl: base, token });
  const transcript: Transcript = { intent, turns: [], orders: [], profileAddress: user.delivery_address };
  try {
    const messages: ModelMessage[] = [];
    let userText: string | null = intent.text;
    while (userText && transcript.turns.length < MAX_TURNS) {
      messages.push({ role: "user", content: userText });
      const turn = await runTurn({ session, messages, model });
      messages.push(...turn.responseMessages);
      transcript.turns.push({ user: userText, reply: turn.text, trace: turn.trace });
      userText = nextUserMessage(transcript);
    }
    transcript.orders = (await api<{ orders: PlacedOrder[] }>(base, "/v1/orders", { token })).orders;
    return { intent, transcript, checks: runChecks(transcript, dishes), ms: Date.now() - started };
  } catch (err) {
    return { intent, transcript, checks: [], error: err instanceof Error ? err.message : String(err), ms: Date.now() - started };
  } finally {
    await session.close();
  }
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

const local = values.api ? undefined : await startLocalApi();
const base = values.api ?? local!.url;
console.log(`Running ${intents.length} intents against ${base} with ${process.env.GENIE_MODEL ?? "gemini-2.5-flash"}\n`);

const results = await pool(intents, Number(values.concurrency), async (intent) => {
  const r = await runIntent(base, intent);
  const pass = !r.error && r.checks.every((c) => c.pass);
  console.log(`${pass ? "PASS" : "FAIL"}  #${String(intent.id).padStart(2)}  ${intent.text}`);
  for (const c of r.checks) if (!c.pass) console.log(`        ✗ ${c.name}: ${c.detail}`);
  if (r.error) console.log(`        ✗ error: ${r.error}`);
  return r;
});
await local?.stop();

const passed = results.filter((r) => !r.error && r.checks.every((c) => c.pass)).length;
const byCheck = new Map<string, { pass: number; total: number }>();
for (const r of results) {
  for (const c of r.checks) {
    const key = c.name.split(":")[0]!;
    const s = byCheck.get(key) ?? { pass: 0, total: 0 };
    s.total++;
    if (c.pass) s.pass++;
    byCheck.set(key, s);
  }
}

const lines = [
  `# Eval run ${new Date().toISOString()}`,
  "",
  `Model: ${process.env.GENIE_MODEL ?? "gemini-2.5-flash"}. Intents: ${results.length}. Fully passing: **${passed}/${results.length}**.`,
  "",
  "| Check | Pass |",
  "| --- | --- |",
  ...[...byCheck].map(([k, s]) => `| ${k} | ${s.pass}/${s.total} |`),
  "",
  "| # | Request | Result | Turns | Notes |",
  "| --- | --- | --- | --- | --- |",
  ...results.map((r) => {
    const failed = r.checks.filter((c) => !c.pass);
    const status = r.error ? "error" : failed.length ? "fail" : "pass";
    const notes = r.error ?? (failed.length ? failed.map((c) => `${c.name}: ${c.detail}`) : r.checks.map((c) => c.detail)).join("; ");
    return `| ${r.intent.id} | ${r.intent.text} | ${status} | ${r.transcript?.turns.length ?? 0} | ${notes.replaceAll("|", "/")} |`;
  }),
];

const dir = new URL("./runs/", import.meta.url);
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
writeFileSync(new URL(`${stamp}.json`, dir), JSON.stringify(results, null, 2));
writeFileSync(new URL(`${stamp}.md`, dir), lines.join("\n") + "\n");
console.log(`\n${passed}/${results.length} intents fully passed. Report: evals/runs/${stamp}.md`);
