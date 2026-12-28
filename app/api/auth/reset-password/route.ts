import { NextResponse } from "next/server"
import { connectDB } from "@/lib/db"
import { User } from "@/lib/models/user"
import { hashPassword } from "@/lib/auth"
import { checkResetCode } from "@/lib/password-reset"
import { checkLimits, clientIp } from "@/lib/rate-limit"

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null)
    const { email, otp, newPassword } = body ?? {}

    if (!email || typeof email !== "string" || !otp || !newPassword) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }
    // Same rule as registration
    if (typeof newPassword !== "string" || newPassword.length < 6 || newPassword.length > 128) {
      return NextResponse.json({ error: "Password must be at least 6 characters" }, { status: 400 })
    }

    // Shared with verify-reset-otp: 30 code checks per IP every 15 minutes
    const limited = await checkLimits([
      { key: clientIp(req) && `reset-verify:ip:${clientIp(req)}`, limit: 30, windowMs: 15 * 60 * 1000 },
    ])
    if (limited) return limited

    await connectDB()

    // Counts against the same 5 wrong codes as verify-reset-otp
    const result = await checkResetCode(email.trim().toLowerCase(), otp)
    if (!result.ok) {
      return NextResponse.json({ error: result.error, code: result.code }, { status: 400 })
    }

    // Set the password and use up the code in one step; a code works only once
    const updated = await User.updateOne(
      { _id: result.user._id, resetOtpHash: result.user.resetOtpHash },
      {
        $set: { password: await hashPassword(newPassword), resetOtpAttempts: 0 },
        $unset: { resetOtpHash: 1, resetOtpExpires: 1 },
      },
    )
    if (updated.modifiedCount !== 1) {
      return NextResponse.json({ error: "Invalid or expired code. Please request a new one." }, { status: 400 })
    }

    return NextResponse.json({ message: "Password reset successfully" })
  } catch (err) {
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 })
  }
}
