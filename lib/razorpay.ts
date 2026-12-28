// lib/razorpay.ts
import crypto from "crypto"
import Razorpay from "razorpay"

let client: Razorpay | null = null

/** The Razorpay API client, created on first use so a build never needs the keys. */
export function getRazorpay(): Razorpay {
  if (!client) {
    const key_id = process.env.RAZORPAY_KEY_ID
    const key_secret = process.env.RAZORPAY_KEY_SECRET
    if (!key_id || !key_secret) throw new Error("Razorpay is not configured")
    client = new Razorpay({ key_id, key_secret })
  }
  return client
}

/**
 * Checks Razorpay's checkout signature (HMAC-SHA256 of "order_id|payment_id"
 * with the key secret) in constant time.
 */
export function isValidRazorpaySignature(orderId: string, paymentId: string, signature: unknown): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET
  if (!secret || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false
  const expected = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest()
  const given = Buffer.from(signature, "hex")
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

/** Payment states that mean the money is taken or will be (auto-capture is on). */
export const PAID_RAZORPAY_STATUSES = new Set(["captured", "authorized"])
