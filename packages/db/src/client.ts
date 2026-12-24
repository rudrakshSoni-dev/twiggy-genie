import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { PGlite } from "@electric-sql/pglite";

/** The one query surface the app uses, so Neon Postgres and embedded PGlite are interchangeable. */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Sql {
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function fromPostgres(url: string): Db {
  const sql = postgres(url, { max: 5, onnotice: () => {} });
  const wrap = (s: postgres.Sql | postgres.TransactionSql): Sql => ({
    query: async <T>(text: string, params: unknown[] = []) =>
      (await s.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as T[],
  });
  return {
    ...wrap(sql),
    transaction: async <T>(fn: (tx: Sql) => Promise<T>) => (await sql.begin((tx) => fn(wrap(tx)))) as T,
    close: () => sql.end(),
  };
}

/** Where `pnpm dev:api` keeps its embedded database when DATABASE_URL is unset. */
export const LOCAL_DATABASE_URL = `pglite://${fileURLToPath(new URL("../../../.data/pglite", import.meta.url))}`;

function fromPglite(dataDir: string | undefined): Db {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const pg = new PGlite(dataDir);
  return {
    query: async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows,
    transaction: (fn) => pg.transaction((tx) => fn({ query: async <T>(t: string, p: unknown[] = []) => (await tx.query<T>(t, p)).rows })),
    close: () => pg.close(),
  };
}

/**
 * `postgres://…` connects to Postgres (Neon in production). Anything else runs PGlite:
 * `pglite://path` persists to a folder, `memory://` (or nothing) stays in memory.
 */
export function createDb(url = process.env.DATABASE_URL): Db {
  if (url && /^postgres(ql)?:\/\//.test(url)) return fromPostgres(url);
  if (url?.startsWith("pglite://")) return fromPglite(url.slice("pglite://".length));
  return fromPglite(undefined);
}
