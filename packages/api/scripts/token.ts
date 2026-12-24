// Usage: pnpm --filter @twiggy/api token -- --diet veg --allergens peanut,dairy --city Bengaluru --name Asha
import { parseArgs } from "node:util";
import { City, Diet } from "@twiggy/core";
import { LOCAL_DATABASE_URL, createDb, pushSchema } from "@twiggy/db";
import { createUser, issueToken } from "../src/commerce/index.js";

const { values } = parseArgs({
  options: { name: { type: "string" }, diet: { type: "string" }, allergens: { type: "string" }, city: { type: "string" } },
  allowPositionals: true,
});
const db = createDb(process.env.DATABASE_URL || LOCAL_DATABASE_URL);
await pushSchema(db);
const user = await createUser(db, {
  name: values.name,
  diet: values.diet ? Diet.parse(values.diet) : undefined,
  city: values.city ? City.parse(values.city) : undefined,
  allergens: values.allergens?.split(",").filter(Boolean),
});
const token = await issueToken(db, user.id, "cli");
await db.close();
console.log(JSON.stringify({ token, user }, null, 2));
