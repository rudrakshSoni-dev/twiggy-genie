import { LOCAL_DATABASE_URL, createDb, pushSchema } from "../src/index.js";

const db = createDb(process.env.DATABASE_URL || LOCAL_DATABASE_URL);
await pushSchema(db);
await db.close();
console.log("schema pushed");
