import { randomInt } from "node:crypto";

export const WORK_ORDER_NO_PATTERN = /^WO-\d{8}-[A-Z0-9]{6}$/;
const WORK_ORDER_NO_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function isValidWorkOrderNo(value: unknown): value is string {
  return typeof value === "string" && WORK_ORDER_NO_PATTERN.test(value);
}

export function generateWorkOrderNo(now = new Date()) {
  const year = String(now.getUTCFullYear()).padStart(4, "0");
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  let suffix = "";
  for (let index = 0; index < 6; index += 1) {
    suffix += WORK_ORDER_NO_ALPHABET[randomInt(WORK_ORDER_NO_ALPHABET.length)];
  }
  return `WO-${year}${month}${day}-${suffix}`;
}
