import type { Sql } from "./client.js";

/** Idempotent DDL: safe to run on every boot. */
export const SCHEMA = [
  `create table if not exists restaurants (
    id text primary key,
    name text not null,
    city text not null,
    cuisine text not null,
    description text not null,
    description_clean text not null,
    description_flagged boolean not null default false,
    lat double precision not null,
    lng double precision not null,
    rating double precision not null,
    open_hours text not null,
    is_open boolean not null,
    price_band int not null
  )`,
  `create index if not exists restaurants_city on restaurants (city)`,
  `create table if not exists dishes (
    id text primary key,
    restaurant_id text not null references restaurants(id),
    name text not null,
    veg_type text not null,
    jain_friendly boolean not null,
    spice_level int not null,
    allergens jsonb not null,
    price int not null,
    prep_minutes int not null,
    rating double precision not null
  )`,
  `create index if not exists dishes_restaurant on dishes (restaurant_id)`,
  `create table if not exists users (
    id text primary key,
    name text not null,
    diet text not null,
    allergens jsonb not null default '[]',
    city text not null,
    address text not null,
    lat double precision not null,
    lng double precision not null,
    created_at timestamptz not null default now()
  )`,
  `create table if not exists api_tokens (
    token_hash text primary key,
    user_id text not null references users(id) on delete cascade,
    label text not null default '',
    created_at timestamptz not null default now(),
    last_used_at timestamptz
  )`,
  `create table if not exists carts (
    user_id text primary key references users(id) on delete cascade,
    restaurant_id text references restaurants(id),
    version int not null default 0,
    updated_at timestamptz not null default now()
  )`,
  `create table if not exists cart_items (
    user_id text not null references users(id) on delete cascade,
    dish_id text not null references dishes(id),
    quantity int not null check (quantity > 0),
    primary key (user_id, dish_id)
  )`,
  `create table if not exists confirmations (
    id text primary key,
    user_id text not null references users(id) on delete cascade,
    cart_version int not null,
    total int not null,
    high_value boolean not null,
    acknowledged_at timestamptz,
    expires_at timestamptz not null,
    used_at timestamptz,
    created_at timestamptz not null default now()
  )`,
  `create table if not exists orders (
    id text primary key,
    user_id text not null references users(id) on delete cascade,
    restaurant_id text not null references restaurants(id),
    items jsonb not null,
    subtotal int not null,
    delivery_fee int not null,
    total int not null,
    prep_minutes int not null,
    eta_minutes int not null,
    address text not null,
    confirmation_id text unique references confirmations(id),
    placed_at timestamptz not null default now(),
    cancelled_at timestamptz
  )`,
  `create index if not exists orders_user on orders (user_id, placed_at desc)`,
];

export async function pushSchema(db: Sql): Promise<void> {
  for (const stmt of SCHEMA) await db.query(stmt);
}
