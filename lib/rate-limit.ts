// lib/rate-limit.ts
//
// Fixed-window request limits kept in MongoDB, so they hold across restarts
// and across several server processes. Old windows are removed by a TTL index.
import mongoose from "mongoose"
import { NextResponse } from "next/server"
import { connectDB } from "@/lib/db"

const rateLimitSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  count: { type: Number, required: true },
  resetAt: { type: Date, required: true, expires: 0 },
})

export const RateLimit = mongoose.models.RateLimit || mongoose.model("RateLimit", rateLimitSchema)

export interface RateLimitResult {
  allowed: boolean
  retryAfterSeconds: number
}

/** Counts one request for `key`; allowed while the window holds at most `limit`. */
export async function hitRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  await connectDB()
  const now = new Date()
  const newReset = new Date(now.getTime() + windowMs)
  const live = { $gt: ["$resetAt", now] }
  const update = [
    {
      $set: {
        count: { $cond: [live, { $add: ["$count", 1] }, 1] },
        resetAt: { $cond: [live, "$resetAt", newReset] },
      },
    },
  ]
  let doc: any
  try {
    doc = await RateLimit.findOneAndUpdate({ key }, update, { upsert: true, new: true, lean: true, updatePipeline: true })
  } catch (error: any) {
    // Two first requests at once both tried to insert; the second one updates
    if (error?.code !== 11000) throw error
    doc = await RateLimit.findOneAndUpdate({ key }, update, { new: true, lean: true, updatePipeline: true })
  }
  const retryAfterSeconds = Math.max(1, Math.ceil((new Date(doc.resetAt).getTime() - now.getTime()) / 1000))
  return { allowed: doc.count <= limit, retryAfterSeconds }
}

/**
 * The client's IP from the reverse proxy's header, or null. Without a proxy
 * header there is no reliable IP, and an IP limit is skipped rather than
 * putting every visitor in one shared bucket.
 */
export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
  const ip = forwarded || request.headers.get("x-real-ip")?.trim()
  return ip && ip.length <= 64 ? ip : null
}

export function tooManyRequests(result: RateLimitResult, message = "Too many attempts. Please try again later.") {
  return NextResponse.json(
    { error: message },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
  )
}

/** Applies each limit in turn; the first that is exceeded gives the 429 reply. */
export async function checkLimits(limits: { key: string | null; limit: number; windowMs: number }[]) {
  for (const { key, limit, windowMs } of limits) {
    if (!key) continue
    const result = await hitRateLimit(key, limit, windowMs)
    if (!result.allowed) return tooManyRequests(result)
  }
  return null
}
