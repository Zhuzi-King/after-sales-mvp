export const WORK_ORDER_NO_PATTERN = /^WO-\d{8}-[A-Z0-9]{6}$/;

export function isValidWorkOrderNo(value: unknown): value is string {
  return typeof value === "string" && WORK_ORDER_NO_PATTERN.test(value);
}
