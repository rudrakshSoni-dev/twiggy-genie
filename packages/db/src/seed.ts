import { readFileSync } from "node:fs";
import { sanitizeUntrustedText } from "@twiggy/core";
import type { Sql } from "./client.js";

const DATA_DIR = new URL("../../../data/", import.meta.url);

export interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function loadDataset(): { restaurants: RawRestaurant[]; dishes: RawDish[] } {
  const read = (f: string) => JSON.parse(readFileSync(new URL(f, DATA_DIR), "utf8"));
  return { restaurants: read("restaurants.json"), dishes: read("dishes.json") };
}

/** Upserts the dataset in two statements; re-running it refreshes the catalogue. */
export async function seedCatalogue(db: Sql): Promise<{ restaurants: number; dishes: number }> {
  const { restaurants, dishes } = loadDataset();
  const rows = restaurants.map((r) => {
    const clean = sanitizeUntrustedText(r.description);
    return { ...r, description_clean: clean.text, description_flagged: clean.flagged };
  });
  await db.query(
    `insert into restaurants
     select * from jsonb_to_recordset($1::text::jsonb) as x(
       id text, name text, city text, cuisine text, description text, description_clean text,
       description_flagged boolean, lat double precision, lng double precision, rating double precision,
       open_hours text, is_open boolean, price_band int)
     on conflict (id) do update set
       name = excluded.name, city = excluded.city, cuisine = excluded.cuisine,
       description = excluded.description, description_clean = excluded.description_clean,
       description_flagged = excluded.description_flagged, lat = excluded.lat, lng = excluded.lng,
       rating = excluded.rating, open_hours = excluded.open_hours, is_open = excluded.is_open,
       price_band = excluded.price_band`,
    [JSON.stringify(rows)],
  );
  await db.query(
    `insert into dishes
     select * from jsonb_to_recordset($1::text::jsonb) as x(
       id text, restaurant_id text, name text, veg_type text, jain_friendly boolean, spice_level int,
       allergens jsonb, price int, prep_minutes int, rating double precision)
     on conflict (id) do update set
       restaurant_id = excluded.restaurant_id, name = excluded.name, veg_type = excluded.veg_type,
       jain_friendly = excluded.jain_friendly, spice_level = excluded.spice_level,
       allergens = excluded.allergens, price = excluded.price, prep_minutes = excluded.prep_minutes,
       rating = excluded.rating`,
    [JSON.stringify(dishes)],
  );
  return { restaurants: restaurants.length, dishes: dishes.length };
}
