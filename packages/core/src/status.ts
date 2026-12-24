export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderTiming {
  placedAt: Date;
  prepMinutes: number;
  etaMinutes: number;
  cancelledAt?: Date | null;
}

const ACCEPT_AFTER_S = 20;
const PREPARE_AFTER_S = 60;

/**
 * Minute offsets (from placement) at which each status begins, in simulated time.
 * Status is derived from the clock rather than stored by a background job, so it
 * survives restarts and works on serverless hosts.
 */
export function statusSchedule(t: Pick<OrderTiming, "prepMinutes" | "etaMinutes">): Array<[OrderStatus, number]> {
  const prepared = PREPARE_AFTER_S / 60 + t.prepMinutes;
  return [
    ["PLACED", 0],
    ["ACCEPTED", ACCEPT_AFTER_S / 60],
    ["PREPARING", PREPARE_AFTER_S / 60],
    ["OUT_FOR_DELIVERY", prepared],
    ["DELIVERED", Math.max(t.etaMinutes, prepared + 1)],
  ];
}

/** `speed` > 1 runs the simulation faster than real time (SIM_SPEED). */
export function deriveStatus(t: OrderTiming, now: Date, speed = 1): OrderStatus {
  if (t.cancelledAt && t.cancelledAt <= now) return "CANCELLED";
  const elapsedMin = ((now.getTime() - t.placedAt.getTime()) / 60000) * speed;
  let current: OrderStatus = "PLACED";
  for (const [status, at] of statusSchedule(t)) {
    if (elapsedMin >= at) current = status;
  }
  return current;
}

/** Real-world time at which the order is expected to arrive. */
export function expectedDeliveryAt(t: OrderTiming, speed = 1): Date {
  const deliveredAt = statusSchedule(t).at(-1)![1];
  return new Date(t.placedAt.getTime() + (deliveredAt * 60000) / speed);
}

export function canCancel(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}
