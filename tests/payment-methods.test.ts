import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import crypto from "crypto"

const { getServerSession, sendEmail, ordersCreate, paymentsFetch } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  sendEmail: vi.fn(async () => true),
  ordersCreate: vi.fn(),
  paymentsFetch: vi.fn(),
}))
vi.mock("next-auth", async (importOriginal) => ({ ...(await importOriginal<any>()), getServerSession }))
vi.mock("@/lib/email", async (importOriginal) => ({ ...(await importOriginal<any>()), sendEmail }))
vi.mock("razorpay", () => ({
  default: class {
    orders = { create: ordersCreate }
    payments = { fetch: paymentsFetch }
  },
}))

import { clearTestDb, startTestDb, stopTestDb } from "./helpers/db"
import { address, jsonRequest, makePlainProduct, makeUser } from "./helpers/fixtures"
import { Order } from "@/lib/models/order"
import { PaymentSettings } from "@/lib/models/payment-settings"

const SECRET = "test_secret_not_real"
let publicSettings: () => Promise<Response>
let adminSettings: (req: any) => Promise<Response>
let codOrder: (req: any) => Promise<Response>
let createOrder: (req: any) => Promise<Response>
let verifyPayment: (req: any) => Promise<Response>

beforeAll(async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_dummy"
  process.env.RAZORPAY_KEY_SECRET = SECRET
  await startTestDb()
  publicSettings = (await import("@/app/api/payment-settings/route")).GET
  adminSettings = (await import("@/app/api/admin/payment-settings/route")).GET
  codOrder = (await import("@/app/api/orders/route")).POST
  createOrder = (await import("@/app/api/razorpay/create-order/route")).POST
  verifyPayment = (await import("@/app/api/razorpay/verify-payment/route")).POST
})
afterAll(stopTestDb)
beforeEach(async () => {
  await clearTestDb()
  vi.clearAllMocks()
  ordersCreate.mockImplementation(async (o: any) => ({ id: `order_PM${Date.now()}`, amount: o.amount, currency: o.currency }))
  getServerSession.mockResolvedValue({ user: { email: "buyer@example.com" } })
  await makeUser()
})

const settings = (s: Record<string, unknown>) =>
  PaymentSettings.create({ enableCOD: true, enableRazorpay: true, minCODAmount: 250, maxCODAmount: 5000, ...s })

describe("GET /api/payment-settings (public)", () => {
  test("shows only which methods are on, without a login", async () => {
    getServerSession.mockResolvedValue(null)
    await settings({ enableCOD: false })
    const res = await publicSettings()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ enableCOD: false, enableRazorpay: true })
    expect(res.headers.get("cache-control")).toBe("no-store")
  })

  test("both are on when nothing is saved yet", async () => {
    expect(await (await publicSettings()).json()).toEqual({ enableCOD: true, enableRazorpay: true })
  })

  test("the full settings stay admin-only", async () => {
    const res = await adminSettings(new Request("http://localhost/api/admin/payment-settings"))
    expect(res.status).toBe(403)
  })
})

describe("the server refuses switched-off methods", () => {
  async function cart() {
    const plain = await makePlainProduct()
    return { items: [{ productId: String(plain._id), quantity: 1 }], shippingAddress: address, expectedTotal: 400 }
  }

  test("COD off: no COD order", async () => {
    await settings({ enableCOD: false })
    const res = await codOrder(jsonRequest("/api/orders", { ...(await cart()), paymentMethod: "cod" }))
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe("method_disabled")
    expect(await Order.countDocuments()).toBe(0)
  })

  test("Razorpay off: no payment is started", async () => {
    await settings({ enableRazorpay: false })
    const res = await createOrder(jsonRequest("/api/razorpay/create-order", await cart()))
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe("method_disabled")
    expect(ordersCreate).not.toHaveBeenCalled()
  })

  test("the other method still works", async () => {
    await settings({ enableRazorpay: false })
    expect((await codOrder(jsonRequest("/api/orders", { ...(await cart()), paymentMethod: "cod" }))).status).toBe(201)
  })

  test("a payment already made is still turned into an order after Razorpay is switched off", async () => {
    const created = await createOrder(jsonRequest("/api/razorpay/create-order", await cart()))
    const { id: razorpayOrderId } = await created.json()
    await settings({ enableRazorpay: false })
    paymentsFetch.mockResolvedValue({ id: "pay_LATE", order_id: razorpayOrderId, amount: 40000, currency: "INR", status: "captured" })
    const signature = crypto.createHmac("sha256", SECRET).update(`${razorpayOrderId}|pay_LATE`).digest("hex")
    const res = await verifyPayment(
      jsonRequest("/api/razorpay/verify-payment", { razorpayOrderId, razorpayPaymentId: "pay_LATE", razorpaySignature: signature }),
    )
    expect(res.status).toBe(200)
    expect(await Order.countDocuments()).toBe(1)
  })
})
