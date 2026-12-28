import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import crypto from "crypto"
import { compare } from "bcryptjs"

const { sendOtpEmail } = vi.hoisted(() => ({ sendOtpEmail: vi.fn(async () => ({ success: true })) }))
vi.mock("@/lib/EmailOtp", async (importOriginal) => ({ ...(await importOriginal<any>()), sendOtpEmail }))

import { clearTestDb, startTestDb, stopTestDb } from "./helpers/db"
import { makeUser } from "./helpers/fixtures"
import { User } from "@/lib/models/user"
import { MAX_RESET_ATTEMPTS } from "@/lib/password-reset"
import { generateNumericOtp } from "@/lib/otp"
import { NextRequest } from "next/server"

const EMAIL = "reset@example.com"
let forgot: (req: any) => Promise<Response>
let verify: (req: any) => Promise<Response>
let reset: (req: any) => Promise<Response>

function req(url: string, body: unknown, ip?: string) {
  return new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(ip ? { "x-forwarded-for": `${ip}, 10.0.0.1` } : {}) },
    body: JSON.stringify(body),
  })
}
const askForCode = (email = EMAIL, ip?: string) => forgot(req("/api/auth/forgot-password", { email }, ip))
const verifyCode = (otp: string, ip?: string) => verify(req("/api/auth/verify-reset-otp", { email: EMAIL, otp }, ip))
const resetWith = (otp: string, newPassword = "new-password-1", ip?: string) =>
  reset(req("/api/auth/reset-password", { email: EMAIL, otp, newPassword }, ip))

/** Requests a code and returns it (as emailed). */
async function freshCode() {
  sendOtpEmail.mockClear()
  expect((await askForCode()).status).toBe(200)
  return (sendOtpEmail.mock.calls[0] as any)[2] as string
}
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0")
const stored = async () => (await User.findOne({ email: EMAIL }).lean()) as any

beforeAll(async () => {
  await startTestDb()
  forgot = (await import("@/app/api/auth/forgot-password/route")).POST
  verify = (await import("@/app/api/auth/verify-reset-otp/route")).POST
  reset = (await import("@/app/api/auth/reset-password/route")).POST
})
afterAll(stopTestDb)
beforeEach(async () => {
  await clearTestDb()
  vi.clearAllMocks()
  await makeUser(EMAIL)
})

describe("the reset code", () => {
  test("is 6 digits from crypto.randomInt", async () => {
    const spy = vi.spyOn(crypto, "randomInt")
    const code = generateNumericOtp(6)
    expect(code).toMatch(/^\d{6}$/)
    expect(spy).toHaveBeenCalledTimes(6)
    spy.mockRestore()
    expect(await freshCode()).toMatch(/^\d{6}$/)
  })

  test("verify then reset works, and the code works only once", async () => {
    const code = await freshCode()
    expect((await verifyCode(code)).status).toBe(200)
    expect((await resetWith(code)).status).toBe(200)
    const user = await stored()
    expect(await compare("new-password-1", user.password)).toBe(true)
    expect(user.resetOtpHash).toBeUndefined()
    expect((await resetWith(code, "another-password")).status).toBe(400)
  })

  test("5 wrong codes across both routes cancel the code", async () => {
    const code = await freshCode()
    for (let i = 0; i < 2; i++) expect((await (await verifyCode(wrong(code))).json()).code).toBe("incorrect")
    for (let i = 0; i < 2; i++) expect((await (await resetWith(wrong(code))).json()).code).toBe("incorrect")
    expect((await stored()).resetOtpAttempts).toBe(4)
    const fifth = await (await verifyCode(wrong(code))).json()
    expect(fifth.code).toBe("cancelled")
    expect((await stored()).resetOtpHash).toBeUndefined()
    // The right code no longer works anywhere
    expect((await verifyCode(code)).status).toBe(400)
    expect((await resetWith(code)).status).toBe(400)
    // The password was not changed (the fixture stores the placeholder "hashed")
    expect((await stored()).password).toBe("hashed")
  })

  test("the right code still works after 4 wrong ones, and a right check does not use an attempt", async () => {
    const code = await freshCode()
    for (let i = 0; i < MAX_RESET_ATTEMPTS - 1; i++) await verifyCode(wrong(code))
    expect((await verifyCode(code)).status).toBe(200)
    expect((await stored()).resetOtpAttempts).toBe(4)
    expect((await resetWith(code)).status).toBe(200)
  })

  test("guesses sent in parallel cannot get past the limit", async () => {
    const code = await freshCode()
    const results = await Promise.all(Array.from({ length: 20 }, () => verifyCode(wrong(code)).then((r) => r.json())))
    expect(results.filter((r) => r.code === "incorrect")).toHaveLength(MAX_RESET_ATTEMPTS - 1)
    // The rest find the code used up: cancelled, or already gone
    expect(results.filter((r) => r.code === "cancelled" || r.code === "invalid")).toHaveLength(20 - (MAX_RESET_ATTEMPTS - 1))
    expect(results.some((r) => r.code === "cancelled")).toBe(true)
    expect((await verifyCode(code)).status).toBe(400)
  })

  test("a new code starts a new count", async () => {
    const first = await freshCode()
    for (let i = 0; i < MAX_RESET_ATTEMPTS; i++) await verifyCode(wrong(first))
    const second = await freshCode()
    expect((await stored()).resetOtpAttempts).toBe(0)
    expect((await verifyCode(second)).status).toBe(200)
  })

  test("an expired code is refused and removed", async () => {
    const code = await freshCode()
    await User.updateOne({ email: EMAIL }, { $set: { resetOtpExpires: new Date(Date.now() - 1000) } })
    expect((await (await verifyCode(code)).json()).code).toBe("expired")
    expect((await stored()).resetOtpHash).toBeUndefined()
  })

  test("a malformed code or a short password does not use up an attempt", async () => {
    const code = await freshCode()
    expect((await verifyCode("12ab")).status).toBe(400)
    expect((await resetWith(code, "123")).status).toBe(400)
    expect((await stored()).resetOtpAttempts).toBe(0)
  })

  test("an unknown email is refused", async () => {
    const res = await verify(req("/api/auth/verify-reset-otp", { email: "nobody@example.com", otp: "123456" }))
    expect(res.status).toBe(400)
  })
})

describe("request limits", () => {
  test("at most 3 codes per email every 15 minutes", async () => {
    for (let i = 0; i < 3; i++) expect((await askForCode()).status).toBe(200)
    const res = await askForCode()
    expect(res.status).toBe(429)
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0)
    expect(sendOtpEmail).toHaveBeenCalledTimes(3)
  })

  test("at most 10 code requests per IP, across emails", async () => {
    for (let i = 0; i < 10; i++) await askForCode(`user${i}@example.com`, "203.0.113.7")
    expect((await askForCode("user99@example.com", "203.0.113.7")).status).toBe(429)
    expect((await askForCode("user99@example.com", "198.51.100.1")).status).not.toBe(429)
  })

  test("at most 30 code checks per IP across verify and reset", async () => {
    await freshCode()
    for (let i = 0; i < 15; i++) await verifyCode("000000", "203.0.113.9")
    for (let i = 0; i < 15; i++) await resetWith("000000", "new-password-1", "203.0.113.9")
    expect((await verifyCode("000000", "203.0.113.9")).status).toBe(429)
    expect((await resetWith("000000", "new-password-1", "203.0.113.9")).status).toBe(429)
  })
})
