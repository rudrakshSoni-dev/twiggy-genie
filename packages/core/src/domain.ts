import { z } from "zod";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;

export const Diet = z.enum(DIETS);
export const Allergen = z.enum(ALLERGENS);
export const City = z.enum(CITIES);
export const VegType = z.enum(VEG_TYPES);

export type Diet = z.infer<typeof Diet>;
export type Allergen = z.infer<typeof Allergen>;
export type City = z.infer<typeof City>;
export type VegType = z.infer<typeof VegType>;

/** Map free-text allergen names ("peanuts", "nuts", "milk") onto the dataset's allergen ids. */
const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  peanut: ["peanut"], peanuts: ["peanut"], groundnut: ["peanut"], groundnuts: ["peanut"],
  tree_nut: ["tree_nut"], tree_nuts: ["tree_nut"], treenut: ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"],
  // "no nuts" from a user is safest read as both kinds.
  nut: ["peanut", "tree_nut"], nuts: ["peanut", "tree_nut"],
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"],
  soy: ["soy"], soya: ["soy"],
  egg: ["egg"], eggs: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], prawns: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"],
};

export function normalizeAllergen(raw: string): Allergen[] {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ALLERGEN_ALIASES[key] ?? [];
}

export function normalizeAllergens(raw: readonly string[]): Allergen[] {
  return [...new Set(raw.flatMap(normalizeAllergen))];
}

export interface DishFacts {
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: readonly string[];
}

export interface DietProfile {
  diet: Diet;
  allergens: readonly Allergen[];
}

export type ConflictReason =
  | { code: "DIET_CONFLICT"; message: string }
  | { code: "ALLERGEN_CONFLICT"; allergen: Allergen; message: string };

export function dietAllows(diet: Diet, dish: Pick<DishFacts, "veg_type" | "jain_friendly">): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
  }
}

/**
 * The single guardrail check every tool runs before a dish can be shown as allowed,
 * added to a cart, previewed or ordered. `extraAvoid` can only tighten the profile.
 */
export function checkDish(dish: DishFacts, profile: DietProfile, extraAvoid: readonly Allergen[] = []): ConflictReason[] {
  const reasons: ConflictReason[] = [];
  if (!dietAllows(profile.diet, dish)) {
    reasons.push({
      code: "DIET_CONFLICT",
      message: `Not suitable for a ${profile.diet} diet (dish is ${dish.veg_type}${profile.diet === "jain" && !dish.jain_friendly ? ", not Jain-friendly" : ""}).`,
    });
  }
  const avoid = new Set<Allergen>([...profile.allergens, ...extraAvoid]);
  for (const a of normalizeAllergens(dish.allergens)) {
    if (avoid.has(a)) reasons.push({ code: "ALLERGEN_CONFLICT", allergen: a, message: `Contains ${a}, which you avoid.` });
  }
  return reasons;
}

/** Orders above this total need a second, explicit confirmation. */
export const HIGH_VALUE_THRESHOLD = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
export const DELIVERY_FEE = 30;
