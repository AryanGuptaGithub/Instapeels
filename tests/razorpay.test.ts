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
import { address, jsonRequest, makePlainProduct, makeSizedProduct, makeUser } from "./helpers/fixtures"
import { Order } from "@/lib/models/order"
import { Product } from "@/lib/models/product"
import { RazorpayCheckout } from "@/lib/models/razorpay-checkout"
import { isValidRazorpaySignature } from "@/lib/razorpay"

const SECRET = "test_secret_not_real"
let createOrder: (req: any) => Promise<Response>
let verifyPayment: (req: any) => Promise<Response>
let orderCounter = 0

const sign = (orderId: string, paymentId: string, secret = SECRET) =>
  crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex")

const as = (email: string | null) => getServerSession.mockResolvedValue(email ? { user: { email } } : null)

beforeAll(async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_dummy"
  process.env.RAZORPAY_KEY_SECRET = SECRET
  await startTestDb()
  await Order.init() // build the unique indexes before the race tests
  ;({ POST: createOrder } = await import("@/app/api/razorpay/create-order/route"))
  ;({ POST: verifyPayment } = await import("@/app/api/razorpay/verify-payment/route"))
})
afterAll(stopTestDb)
beforeEach(async () => {
  await clearTestDb()
  vi.clearAllMocks()
  ordersCreate.mockImplementation(async (o: any) => ({ id: `order_T${++orderCounter}`, amount: o.amount, currency: o.currency }))
  as("buyer@example.com")
  await makeUser()
})

/** Starts a payment for 2 × the plain product (₹800) and returns the Razorpay order id. */
async function startPayment(extra: Record<string, unknown> = {}) {
  const plain = await makePlainProduct()
  const res = await createOrder(
    jsonRequest("/api/razorpay/create-order", {
      items: [{ productId: String(plain._id), quantity: 2 }],
      shippingAddress: address,
      expectedTotal: 800,
      ...extra,
    }),
  )
  expect(res.status).toBe(200)
  const body = await res.json()
  return { razorpayOrderId: body.id as string, product: plain }
}

function paidPayment(razorpayOrderId: string, paymentId: string, extra = {}) {
  paymentsFetch.mockResolvedValue({ id: paymentId, order_id: razorpayOrderId, amount: 80000, currency: "INR", status: "captured", ...extra })
}

const verify = (body: Record<string, unknown>) => verifyPayment(jsonRequest("/api/razorpay/verify-payment", body))

describe("isValidRazorpaySignature", () => {
  test("accepts the right signature only", () => {
    expect(isValidRazorpaySignature("order_A", "pay_B", sign("order_A", "pay_B"))).toBe(true)
    expect(isValidRazorpaySignature("order_A", "pay_B", sign("order_A", "pay_C"))).toBe(false)
    expect(isValidRazorpaySignature("order_A", "pay_B", sign("order_A", "pay_B", "other"))).toBe(false)
    expect(isValidRazorpaySignature("order_A", "pay_B", "abc")).toBe(false)
    expect(isValidRazorpaySignature("order_A", "pay_B", "z".repeat(64))).toBe(false)
    expect(isValidRazorpaySignature("order_A", "pay_B", undefined)).toBe(false)
  })
})

describe("POST /api/razorpay/create-order", () => {
  test("charges the server total and saves what the payment is for", async () => {
    const { razorpayOrderId } = await startPayment({ amount: 1 })
    expect(ordersCreate).toHaveBeenCalledWith(expect.objectContaining({ amount: 80000, currency: "INR" }))
    const checkout: any = await RazorpayCheckout.findOne({ razorpayOrderId }).lean()
    expect(checkout).toMatchObject({ amountPaise: 80000, totalAmount: 800, currency: "INR", status: "created" })
    expect(checkout.items[0]).toMatchObject({ quantity: 2, price: 400 })
    expect(checkout.shippingAddress.city).toBe("Mumbai")
  })

  test("stops with 409 when the total differs, before contacting Razorpay", async () => {
    const plain = await makePlainProduct()
    const res = await createOrder(
      jsonRequest("/api/razorpay/create-order", {
        items: [{ productId: String(plain._id), quantity: 1 }],
        shippingAddress: address,
        expectedTotal: 1,
      }),
    )
    expect(res.status).toBe(409)
    expect((await res.json()).total).toBe(400)
    expect(ordersCreate).not.toHaveBeenCalled()
  })

  test("rejects invalid items and needs a login", async () => {
    const sized = await makeSizedProduct()
    const bad = await createOrder(
      jsonRequest("/api/razorpay/create-order", {
        items: [{ productId: String(sized._id), quantity: 1, selectedSize: { size: "9L" } }],
        shippingAddress: address,
        expectedTotal: 450,
      }),
    )
    expect(bad.status).toBe(400)
    as(null)
    const anon = await createOrder(jsonRequest("/api/razorpay/create-order", {}))
    expect(anon.status).toBe(401)
    expect(ordersCreate).not.toHaveBeenCalled()
  })
})

describe("POST /api/razorpay/verify-payment", () => {
  test("creates the order from the saved checkout, not from the request", async () => {
    const { razorpayOrderId, product } = await startPayment()
    paidPayment(razorpayOrderId, "pay_OK1")
    const res = await verify({
      razorpayOrderId,
      razorpayPaymentId: "pay_OK1",
      razorpaySignature: sign(razorpayOrderId, "pay_OK1"),
      items: [{ product: String(product._id), quantity: 50, price: 1 }],
      totalAmount: 1,
    })
    expect(res.status).toBe(200)
    const saved: any = await Order.findOne().lean()
    expect(saved).toMatchObject({ totalAmount: 800, paymentStatus: "completed", paymentMethod: "razorpay", razorpayPaymentId: "pay_OK1" })
    expect(saved.items).toHaveLength(1)
    expect(saved.items[0]).toMatchObject({ quantity: 2, price: 400 })
    expect((await RazorpayCheckout.findOne({ razorpayOrderId }).lean() as any).status).toBe("completed")
    // customer + admin email (the admin email used to fail on every Razorpay order)
    expect(sendEmail).toHaveBeenCalledTimes(2)
  })

  test("rejects a bad signature", async () => {
    const { razorpayOrderId } = await startPayment()
    paidPayment(razorpayOrderId, "pay_X")
    const res = await verify({ razorpayOrderId, razorpayPaymentId: "pay_X", razorpaySignature: sign(razorpayOrderId, "pay_Y") })
    expect(res.status).toBe(400)
    expect(paymentsFetch).not.toHaveBeenCalled()
    expect(await Order.countDocuments()).toBe(0)
  })

  test("rejects malformed ids", async () => {
    const res = await verify({ razorpayOrderId: { $ne: null }, razorpayPaymentId: "pay_X", razorpaySignature: "00" })
    expect(res.status).toBe(400)
  })

  test("rejects a payment started by another user", async () => {
    const { razorpayOrderId } = await startPayment()
    await makeUser("other@example.com")
    as("other@example.com")
    paidPayment(razorpayOrderId, "pay_O")
    const res = await verify({ razorpayOrderId, razorpayPaymentId: "pay_O", razorpaySignature: sign(razorpayOrderId, "pay_O") })
    expect(res.status).toBe(403)
    expect(await Order.countDocuments()).toBe(0)
  })

  test("rejects an unknown Razorpay order", async () => {
    paidPayment("order_UNKNOWN", "pay_U")
    const res = await verify({ razorpayOrderId: "order_UNKNOWN", razorpayPaymentId: "pay_U", razorpaySignature: sign("order_UNKNOWN", "pay_U") })
    expect(res.status).toBe(404)
  })

  test.each([
    ["the amount paid differs", { amount: 100 }],
    ["the currency differs", { currency: "USD" }],
    ["the payment is for another order", { order_id: "order_OTHER" }],
  ])("rejects and blocks the checkout when %s", async (_label, change) => {
    const { razorpayOrderId } = await startPayment()
    paidPayment(razorpayOrderId, "pay_M", change)
    const res = await verify({ razorpayOrderId, razorpayPaymentId: "pay_M", razorpaySignature: sign(razorpayOrderId, "pay_M") })
    expect(res.status).toBe(400)
    expect(await Order.countDocuments()).toBe(0)
    expect((await RazorpayCheckout.findOne({ razorpayOrderId }).lean() as any).status).toBe("rejected")
  })

  test("a payment that is not captured yet can be verified again later", async () => {
    const { razorpayOrderId } = await startPayment()
    paidPayment(razorpayOrderId, "pay_P", { status: "created" })
    const body = { razorpayOrderId, razorpayPaymentId: "pay_P", razorpaySignature: sign(razorpayOrderId, "pay_P") }
    expect((await verify(body)).status).toBe(400)
    paidPayment(razorpayOrderId, "pay_P")
    expect((await verify(body)).status).toBe(200)
    expect(await Order.countDocuments()).toBe(1)
  })

  test("verifying the same payment twice gives one order and one stock change", async () => {
    const { razorpayOrderId, product } = await startPayment()
    paidPayment(razorpayOrderId, "pay_R")
    const body = { razorpayOrderId, razorpayPaymentId: "pay_R", razorpaySignature: sign(razorpayOrderId, "pay_R") }
    const first = await (await verify(body)).json()
    const second = await (await verify(body)).json()
    expect(second.orderId).toBe(first.orderId)
    expect(await Order.countDocuments()).toBe(1)
    expect((await Product.findById(product._id).lean() as any).stock).toBe(18)
    expect(sendEmail).toHaveBeenCalledTimes(2)
  })

  test("two verifications at the same moment create one order", async () => {
    const { razorpayOrderId, product } = await startPayment()
    paidPayment(razorpayOrderId, "pay_C")
    const body = { razorpayOrderId, razorpayPaymentId: "pay_C", razorpaySignature: sign(razorpayOrderId, "pay_C") }
    const responses = await Promise.all([verify(body), verify(body), verify(body)])
    const bodies = await Promise.all(responses.map((r) => r.json()))
    expect(await Order.countDocuments()).toBe(1)
    const ids = new Set(bodies.filter((b) => b.orderId).map((b) => b.orderId))
    expect(ids.size).toBe(1)
    for (const r of responses) expect([200, 409]).toContain(r.status)
    expect((await Product.findById(product._id).lean() as any).stock).toBe(18)
  })

  test("a second, different payment for a paid order is refused", async () => {
    const { razorpayOrderId } = await startPayment()
    paidPayment(razorpayOrderId, "pay_FIRST")
    await verify({ razorpayOrderId, razorpayPaymentId: "pay_FIRST", razorpaySignature: sign(razorpayOrderId, "pay_FIRST") })
    paidPayment(razorpayOrderId, "pay_SECOND")
    const res = await verify({ razorpayOrderId, razorpayPaymentId: "pay_SECOND", razorpaySignature: sign(razorpayOrderId, "pay_SECOND") })
    expect(res.status).toBe(409)
    expect(await Order.countDocuments()).toBe(1)
  })

  test("the database refuses two orders with one payment id", async () => {
    const base = { user: (await makeUser("db@example.com"))._id, totalAmount: 1, paymentMethod: "razorpay" }
    await Order.create({ ...base, orderNumber: "ORD-1", razorpayPaymentId: "pay_DUP", razorpayOrderId: "order_D1" })
    await expect(
      Order.create({ ...base, orderNumber: "ORD-2", razorpayPaymentId: "pay_DUP", razorpayOrderId: "order_D2" }),
    ).rejects.toMatchObject({ code: 11000 })
    // COD orders have no Razorpay ids and are not affected
    await Order.create({ ...base, orderNumber: "ORD-3", paymentMethod: "cod" })
    await Order.create({ ...base, orderNumber: "ORD-4", paymentMethod: "cod" })
  })

  test("needs a login", async () => {
    as(null)
    const res = await verify({ razorpayOrderId: "order_A", razorpayPaymentId: "pay_B", razorpaySignature: sign("order_A", "pay_B") })
    expect(res.status).toBe(401)
  })
})
