import crypto from "crypto";

/** A numeric code from a cryptographically secure source. */
export function generateNumericOtp(length = 6) {
  let result = "";
  for (let i = 0; i < length; i++) {
    result += crypto.randomInt(0, 10).toString();
  }
  return result;
}

export function hashOtp(otp: string) {
  return crypto.createHash("sha256").update(otp).digest("hex");
}

export function isExpired(date: Date) {
  return new Date() > date;
}
