import { LOCAL_DATABASE_URL, createDb, pushSchema, seedCatalogue } from "../src/index.js";

const db = createDb(process.env.DATABASE_URL || LOCAL_DATABASE_URL);
await pushSchema(db);
const n = await seedCatalogue(db);
await db.close();
console.log(`seeded ${n.restaurants} restaurants and ${n.dishes} dishes`);
