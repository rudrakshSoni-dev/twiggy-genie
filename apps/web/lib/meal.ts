export type MealSlot = "breakfast" | "lunch" | "evening snacks" | "dinner" | "late night";

/** Breakfast 6–11, lunch 11–15, evening snacks 15–19, dinner 19–23, late night 23–6. */
export function mealSlot(hour: number): MealSlot {
  if (hour >= 6 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 15) return "lunch";
  if (hour >= 15 && hour < 19) return "evening snacks";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late night";
}

export const MEAL_SUGGESTION: Record<MealSlot, string> = {
  breakfast: "Breakfast under ₹200",
  lunch: "A light lunch",
  "evening snacks": "An evening snack under ₹150",
  dinner: "Dinner for two under ₹600",
  "late night": "A light late-night bite",
};

/** All six dataset cities are in IST; servers (Vercel) run in UTC. */
export function mealContext(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = Number(get("hour"));
  return `Now: ${get("weekday")} ${get("hour")}:${get("minute")} IST, ${mealSlot(hour)} time. For open-ended requests, lean towards dishes that suit this meal; never override the user's explicit ask. Timestamps from tools are UTC; when you mention a clock time, convert it to IST (UTC+5:30) or just give the minutes.`;
}
