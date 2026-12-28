// lib/password-reset.ts
//
// One check for the password-reset code, used by both verify-reset-otp and
// reset-password, so wrong guesses on either count against the same limit.
// The count lives on the user in the database.
import { compare } from "bcryptjs"
import { User } from "@/lib/models/user"

/** Wrong codes allowed per code; the last wrong one cancels it. */
export const MAX_RESET_ATTEMPTS = 5
export const RESET_CODE_TTL_MS = 10 * 60 * 1000

export type ResetCheck =
  | { ok: true; user: any }
  | { ok: false; error: string; code: "invalid" | "incorrect" | "expired" | "cancelled" }

/** Removes the code, if it is still the one given (a newer code is left alone). */
export async function cancelResetCode(userId: unknown, otpHash: string) {
  await User.updateOne(
    { _id: userId, resetOtpHash: otpHash },
    { $unset: { resetOtpHash: 1, resetOtpExpires: 1 }, $set: { resetOtpAttempts: 0 } },
  )
}

export async function checkResetCode(email: string, otp: unknown): Promise<ResetCheck> {
  const code = typeof otp === "string" || typeof otp === "number" ? String(otp).trim() : ""
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: "Please enter the 6-digit code.", code: "invalid" }
  }

  // Claim one attempt before comparing, so guesses sent in parallel cannot
  // get past the limit
  const now = new Date()
  const user: any = await User.findOneAndUpdate(
    {
      email,
      resetOtpHash: { $type: "string" },
      resetOtpExpires: { $gt: now },
      $or: [{ resetOtpAttempts: { $exists: false } }, { resetOtpAttempts: { $lt: MAX_RESET_ATTEMPTS } }],
    },
    { $inc: { resetOtpAttempts: 1 } },
    { new: true },
  )

  if (!user) {
    const existing: any = await User.findOne({ email }).select("resetOtpHash resetOtpExpires resetOtpAttempts")
    if (existing?.resetOtpHash) {
      await cancelResetCode(existing._id, existing.resetOtpHash)
      if (existing.resetOtpExpires && existing.resetOtpExpires <= now) {
        return { ok: false, error: "This code has expired. Please request a new one.", code: "expired" }
      }
      return {
        ok: false,
        error: "Too many incorrect codes. This code has been cancelled. Please request a new one.",
        code: "cancelled",
      }
    }
    return { ok: false, error: "Invalid or expired code. Please request a new one.", code: "invalid" }
  }

  if (await compare(code, user.resetOtpHash)) {
    // A right code does not use up an attempt (verify, then reset, checks it twice)
    await User.updateOne({ _id: user._id, resetOtpHash: user.resetOtpHash }, { $inc: { resetOtpAttempts: -1 } })
    return { ok: true, user }
  }

  if (user.resetOtpAttempts >= MAX_RESET_ATTEMPTS) {
    await cancelResetCode(user._id, user.resetOtpHash)
    return {
      ok: false,
      error: "Too many incorrect codes. This code has been cancelled. Please request a new one.",
      code: "cancelled",
    }
  }
  const left = MAX_RESET_ATTEMPTS - user.resetOtpAttempts
  return { ok: false, error: `Incorrect code. ${left} ${left === 1 ? "attempt" : "attempts"} left.`, code: "incorrect" }
}
