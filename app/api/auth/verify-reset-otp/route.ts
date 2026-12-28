import { NextResponse } from "next/server"
import { connectDB } from "@/lib/db"
import { checkResetCode } from "@/lib/password-reset"
import { checkLimits, clientIp } from "@/lib/rate-limit"

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null)
    const { email, otp } = body ?? {}

    if (!email || typeof email !== "string" || !otp) {
      return NextResponse.json({ error: "Email and OTP are required" }, { status: 400 })
    }

    // Shared with reset-password: 30 code checks per IP every 15 minutes
    const limited = await checkLimits([
      { key: clientIp(req) && `reset-verify:ip:${clientIp(req)}`, limit: 30, windowMs: 15 * 60 * 1000 },
    ])
    if (limited) return limited

    await connectDB()

    // Counts against the same 5 wrong codes as reset-password; does not use up the code
    const result = await checkResetCode(email.trim().toLowerCase(), otp)
    if (!result.ok) {
      return NextResponse.json({ error: result.error, code: result.code }, { status: 400 })
    }

    return NextResponse.json({ message: "OTP verified successfully" })
  } catch (err) {
    console.error("[VERIFY_RESET_OTP]", err)
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 })
  }
}
