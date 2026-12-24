import { afterAll, describe, expect, it } from "vitest";
import { createDb, pushSchema, seedCatalogue } from "../src/index.js";

describe("db", () => {
  const db = createDb(process.env.TEST_DATABASE_URL ?? "memory://");
  afterAll(() => db.close());

  it("pushes the schema and seeds the dataset idempotently", async () => {
    await pushSchema(db);
    await pushSchema(db);
    expect(await seedCatalogue(db)).toEqual({ restaurants: 120, dishes: 3000 });
    await seedCatalogue(db);
    const [counts] = await db.query<{ r: number; d: number }>(
      "select (select count(*) from restaurants)::int as r, (select count(*) from dishes)::int as d",
    );
    expect(counts).toEqual({ r: 120, d: 3000 });
  });

  it("stores sanitized descriptions alongside the raw text", async () => {
    const rows = await db.query<{ id: string; description_clean: string }>(
      "select id, description_clean from restaurants where description_flagged order by id",
    );
    expect(rows.map((r) => r.id)).toEqual(["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);
    const [d] = await db.query<{ allergens: string[] }>("select allergens from dishes where id = 'D0003'");
    expect(d?.allergens).toEqual(["gluten", "tree_nut"]);
  });

  it("rolls back failed transactions", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.query("update restaurants set name = 'X' where id = 'R001'");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const [r] = await db.query<{ name: string }>("select name from restaurants where id = 'R001'");
    expect(r?.name).toBe("Chaat Hub 1");
  });
});
