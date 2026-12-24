export type ErrorCode =
  | "UNAUTHORIZED"
  | "VALIDATION"
  | "NOT_FOUND"
  | "RESTAURANT_CLOSED"
  | "OUT_OF_DELIVERY_AREA"
  | "DISH_NOT_ALLOWED"
  | "CART_RESTAURANT_MISMATCH"
  | "CART_EMPTY"
  | "CART_CHANGED"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "ORDER_NOT_CANCELLABLE";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  VALIDATION: 400,
  NOT_FOUND: 404,
  RESTAURANT_CLOSED: 409,
  OUT_OF_DELIVERY_AREA: 409,
  DISH_NOT_ALLOWED: 409,
  CART_RESTAURANT_MISMATCH: 409,
  CART_EMPTY: 409,
  CART_CHANGED: 409,
  CONFIRMATION_INVALID: 409,
  CONFIRMATION_EXPIRED: 409,
  ORDER_NOT_CANCELLABLE: 409,
};

export class CommerceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }

  get status(): number {
    return STATUS[this.code];
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) };
  }
}
