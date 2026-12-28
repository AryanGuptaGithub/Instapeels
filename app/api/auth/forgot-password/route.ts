import { NextResponse } from "next/server"
import { connectDB } from "@/lib/db"
import { User } from "@/lib/models/user"
import { sendOtpEmail } from "@/lib/EmailOtp"
import { hash } from "bcryptjs"
import { generateNumericOtp } from "@/lib/otp"
import { RESET_CODE_TTL_MS } from "@/lib/password-reset"
import { checkLimits, clientIp } from "@/lib/rate-limit"

const WINDOW_MS = 15 * 60 * 1000

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null)
    const email = body?.email
    if (!email || typeof email !== "string") {
      return NextResponse.json({ error: "Email is required" }, { status: 400 })
    }

    const normalizedEmail = email.trim().toLowerCase()

    // At most 3 codes per email and 10 requests per IP every 15 minutes
    const ip = clientIp(req)
    const limited = await checkLimits([
      { key: ip && `reset-request:ip:${ip}`, limit: 10, windowMs: WINDOW_MS },
      { key: `reset-request:email:${normalizedEmail}`, limit: 3, windowMs: WINDOW_MS },
    ])
    if (limited) return limited

    await connectDB()

    const user = await User.findOne({ email: normalizedEmail })
    if (!user) {
      return NextResponse.json({ error: "No account found with that email" }, { status: 404 })
    }

    // A new code replaces the old one and starts a new count of wrong attempts
    const otp = generateNumericOtp(6)
    const otpHash = await hash(otp, 12)
    await User.updateOne(
      { _id: user._id },
      { $set: { resetOtpHash: otpHash, resetOtpExpires: new Date(Date.now() + RESET_CODE_TTL_MS), resetOtpAttempts: 0 } },
    )

    await sendOtpEmail(user.email, user.name, otp)

    return NextResponse.json({ message: "OTP sent successfully" })
  } catch (err) {
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 })
  }
}
