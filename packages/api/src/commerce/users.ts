import { createHash, randomBytes, randomUUID } from "node:crypto";
import { CITY_CENTRES, normalizeAllergens, type City, type Diet } from "@twiggy/core";
import type { Sql } from "@twiggy/db";
import { CommerceError } from "./errors.js";
import type { User } from "./types.js";

export interface NewUser {
  name?: string;
  diet?: Diet;
  allergens?: string[];
  city?: City;
  address?: string;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

interface UserRow extends Omit<User, "allergens"> {
  allergens: string[];
}

const toUser = (r: UserRow): User => ({ ...r, allergens: normalizeAllergens(r.allergens) });

export async function createUser(db: Sql, input: NewUser): Promise<User> {
  const city = input.city ?? "Bengaluru";
  const centre = CITY_CENTRES[city];
  const [row] = await db.query<UserRow>(
    `insert into users (id, name, diet, allergens, city, address, lat, lng)
     values ($1, $2, $3, $4::text::jsonb, $5, $6, $7, $8)
     returning id, name, diet, allergens, city, address, lat, lng`,
    [
      randomUUID(),
      input.name?.trim() || "Twiggy user",
      input.diet ?? "veg",
      JSON.stringify(normalizeAllergens(input.allergens ?? [])),
      city,
      input.address?.trim() || `${city} city centre`,
      centre.lat,
      centre.lng,
    ],
  );
  return toUser(row!);
}

/** Tokens are shown once and stored only as a SHA-256 hash. */
export async function issueToken(db: Sql, userId: string, label = ""): Promise<string> {
  const token = `tw_${randomBytes(24).toString("base64url")}`;
  await db.query("insert into api_tokens (token_hash, user_id, label) values ($1, $2, $3)", [hashToken(token), userId, label]);
  return token;
}

export async function authenticate(db: Sql, token: string | undefined): Promise<User> {
  if (!token) throw new CommerceError("UNAUTHORIZED", "Missing bearer token.");
  const [row] = await db.query<UserRow>(
    `update api_tokens t set last_used_at = now()
     from users u
     where t.token_hash = $1 and u.id = t.user_id
     returning u.id, u.name, u.diet, u.allergens, u.city, u.address, u.lat, u.lng`,
    [hashToken(token)],
  );
  if (!row) throw new CommerceError("UNAUTHORIZED", "Invalid or revoked token.");
  return toUser(row);
}

export async function getUser(db: Sql, id: string): Promise<User> {
  const [row] = await db.query<UserRow>("select id, name, diet, allergens, city, address, lat, lng from users where id = $1", [id]);
  if (!row) throw new CommerceError("NOT_FOUND", "User not found.");
  return toUser(row);
}
