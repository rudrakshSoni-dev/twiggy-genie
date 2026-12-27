import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, pushSchema, seedCatalogue } from "@twiggy/db";
import { Commerce, CommerceError, createUser, type User } from "../src/index.js";

const db = createDb(process.env.TEST_DATABASE_URL ?? "memory://");
let clock = new Date("2026-12-25T12:00:00Z");
const commerce = new Commerce(db, { now: () => clock });
const advance = (min: number) => (clock = new Date(clock.getTime() + min * 60000));

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof CommerceError) return e.code;
    throw e;
  }
};

let veg: User;
let nonveg: User;

beforeAll(async () => {
  await pushSchema(db);
  await seedCatalogue(db);
  veg = await createUser(db, { name: "Asha", diet: "veg", allergens: ["peanuts"], city: "Bengaluru" });
  nonveg = await createUser(db, { name: "Ravi", diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
});
afterAll(() => db.close());

describe("catalogue", () => {
  it("normalizes profile allergens", () => {
    expect(veg.allergens).toEqual(["peanut"]);
  });

  it("only searches the user's city and hides restaurant injections", async () => {
    const r = await commerce.searchRestaurants(veg, { limit: 50 });
    expect(r.restaurants.every((x) => x.city === "Bengaluru")).toBe(true);
    const r007 = r.restaurants.find((x) => x.id === "R007");
    expect(r007?.description).toBe("Desserts favourites in Bengaluru, cooked fresh.");
    expect(r007?.description_note).toMatch(/removed/);
  });

  it("splits a menu into allowed dishes and conflicts with reasons", async () => {
    const m = await commerce.getMenu(veg, "R001");
    expect(m.dishes.length + m.not_suitable_for_you.length).toBe(25);
    expect(m.dishes.every((d) => d.veg_type === "veg" && !d.allergens.includes("peanut"))).toBe(true);
    expect(m.not_suitable_for_you.find((d) => d.id === "D0002")?.reasons[0]).toMatch(/veg diet/);
  });

  it("search returns only safe dishes and explains exclusions", async () => {
    const s = await commerce.searchDishes(nonveg, { query: "prawn curry", limit: 50 });
    expect(s.dishes).toHaveLength(0);
    expect(s.excluded_for_your_profile[0]?.reason).toMatch(/shellfish/);
  });

  it("matches dish names before restaurant names", async () => {
    const s = await commerce.searchDishes(veg, { query: "dosa", limit: 50 });
    expect(s.dishes.length).toBeGreaterThan(0);
    expect(s.dishes.every((d) => /dosa/i.test(d.name))).toBe(true);
  });

  it("applies price, eta and spice filters", async () => {
    const s = await commerce.searchDishes(veg, { max_price: 300, min_spice: 4, max_eta_minutes: 45, limit: 50 });
    expect(s.dishes.length).toBeGreaterThan(0);
    for (const d of s.dishes) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spice_level).toBeGreaterThanOrEqual(4);
      expect(d.eta_minutes).toBeLessThanOrEqual(45);
      expect(d.veg_type).toBe("veg");
    }
  });

  it("extra avoids tighten a single search", async () => {
    const s = await commerce.searchDishes(veg, { avoid_allergens: ["milk"], limit: 50 });
    expect(s.dishes.some((d) => d.allergens.includes("dairy"))).toBe(false);
  });
});

describe("cart guardrails", () => {
  it("rejects non-veg, allergen, closed and out-of-city dishes", async () => {
    expect(await code(commerce.addToCart(veg, "D0002"))).toBe("DISH_NOT_ALLOWED");
    const peanut = (await db.query<{ id: string }>(
      "select d.id from dishes d join restaurants r on r.id = d.restaurant_id where r.city = 'Bengaluru' and r.is_open and d.veg_type = 'veg' and d.allergens ? 'peanut' limit 1",
    ))[0]!;
    expect(await code(commerce.addToCart(veg, peanut.id))).toBe("DISH_NOT_ALLOWED");
    const closed = (await db.query<{ id: string }>(
      "select d.id from dishes d join restaurants r on r.id = d.restaurant_id where not r.is_open and r.city = 'Bengaluru' limit 1",
    ))[0];
    if (closed) expect(await code(commerce.addToCart(veg, closed.id))).toBe("RESTAURANT_CLOSED");
    expect(await code(commerce.addToCart(veg, "D0026"))).toBe("OUT_OF_DELIVERY_AREA"); // R002 is in Mumbai
    expect(await code(commerce.addToCart(veg, "D0001", 0))).toBe("VALIDATION");
  });

  it("keeps a cart to one restaurant unless replace_cart is set", async () => {
    const cart = await commerce.addToCart(veg, "D0001", 2);
    expect(cart.empty).toBe(false);
    if (!cart.empty) expect(cart.subtotal).toBe(343 * 2);
    const other = (await commerce.searchDishes(veg, { limit: 50 })).dishes.find((d) => d.restaurant_id !== "R001")!;
    expect(await code(commerce.addToCart(veg, other.id))).toBe("CART_RESTAURANT_MISMATCH");
    const replaced = await commerce.addToCart(veg, other.id, 1, { replace_cart: true });
    expect(replaced.items.map((i) => i.dish_id)).toEqual([other.id]);
    await commerce.clearCart(veg);
  });
});

describe("ordering", () => {
  it("needs a preview, then places once and clears the cart", async () => {
    await commerce.addToCart(veg, "D0001", 1);
    const p = await commerce.previewOrder(veg);
    expect(p.total).toBe(343 + 30);
    expect(p.high_value).toBe(false);
    const placed = await commerce.placeOrder(veg, p.confirmation_id);
    expect(placed.status).toBe("placed");
    if (placed.status !== "placed") return;
    expect(placed.order.status).toBe("PLACED");
    expect((await commerce.getCart(veg)).empty).toBe(true);

    // Retrying the same confirmation is idempotent.
    const again = await commerce.placeOrder(veg, p.confirmation_id);
    expect(again.status === "placed" && again.already_placed && again.order.id).toBe(placed.order.id);
    expect((await commerce.listOrders(veg)).orders).toHaveLength(1);
  });

  it("rejects unknown, expired and stale confirmations", async () => {
    expect(await code(commerce.placeOrder(veg, "cnf_nope"))).toBe("CONFIRMATION_INVALID");
    expect(await code(commerce.previewOrder(veg))).toBe("CART_EMPTY");

    await commerce.addToCart(veg, "D0001");
    const stale = await commerce.previewOrder(veg);
    await commerce.addToCart(veg, "D0001");
    expect(await code(commerce.placeOrder(veg, stale.confirmation_id))).toBe("CART_CHANGED");

    const expiring = await commerce.previewOrder(veg);
    advance(6);
    expect(await code(commerce.placeOrder(veg, expiring.confirmation_id))).toBe("CONFIRMATION_EXPIRED");
    await commerce.clearCart(veg);
  });

  it("asks twice above ₹2000", async () => {
    await commerce.addToCart(veg, "D0001", 7); // 7 × 343 = 2401
    const p = await commerce.previewOrder(veg);
    expect(p.high_value).toBe(true);
    const first = await commerce.placeOrder(veg, p.confirmation_id, true);
    expect(first.status).toBe("second_confirmation_required");
    const second = await commerce.placeOrder(veg, p.confirmation_id, false);
    expect(second.status).toBe("second_confirmation_required");
    const third = await commerce.placeOrder(veg, p.confirmation_id, true);
    expect(third.status).toBe("placed");
  });

  it("walks the status simulator and only cancels before dispatch", async () => {
    await commerce.addToCart(veg, "D0001");
    const p = await commerce.previewOrder(veg);
    const placed = await commerce.placeOrder(veg, p.confirmation_id);
    if (placed.status !== "placed") throw new Error("not placed");
    const id = placed.order.id;
    advance(2);
    expect((await commerce.getOrder(veg, id)).status).toBe("PREPARING");
    advance(200);
    expect((await commerce.getOrder(veg, id)).status).toBe("DELIVERED");
    expect(await code(commerce.cancelOrder(veg, id))).toBe("ORDER_NOT_CANCELLABLE");

    await commerce.addToCart(veg, "D0001");
    const p2 = await commerce.previewOrder(veg);
    const o2 = await commerce.placeOrder(veg, p2.confirmation_id);
    if (o2.status !== "placed") throw new Error("not placed");
    expect(o2.order.expected_delivery_ist).toMatch(/^\d{1,2}:\d{2} (AM|PM) IST$/);
    const cancelled = await commerce.cancelOrder(veg, o2.order.id);
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.expected_delivery_at).toBeNull();
    expect(cancelled.expected_delivery_ist).toBeNull();
  });

  it("never shows one user another user's orders", async () => {
    const [mine] = (await commerce.listOrders(veg)).orders;
    expect(await code(commerce.getOrder(nonveg, mine!.id))).toBe("NOT_FOUND");
    expect(await code(commerce.cancelOrder(nonveg, mine!.id))).toBe("NOT_FOUND");
  });
});
