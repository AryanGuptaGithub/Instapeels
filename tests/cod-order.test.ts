import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"

const { getServerSession, sendEmail } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  sendEmail: vi.fn(async () => true),
}))
vi.mock("next-auth", async (importOriginal) => ({ ...(await importOriginal<any>()), getServerSession }))
vi.mock("@/lib/email", async (importOriginal) => ({ ...(await importOriginal<any>()), sendEmail }))

import { clearTestDb, startTestDb, stopTestDb } from "./helpers/db"
import { address, jsonRequest, makePlainProduct, makeSizedProduct, makeUser } from "./helpers/fixtures"
import { Order } from "@/lib/models/order"
import { Product } from "@/lib/models/product"

let POST: (req: any) => Promise<Response>

beforeAll(async () => {
  await startTestDb()
  ;({ POST } = await import("@/app/api/orders/route"))
})
afterAll(stopTestDb)
beforeEach(async () => {
  await clearTestDb()
  vi.clearAllMocks()
  getServerSession.mockResolvedValue({ user: { email: "buyer@example.com" } })
  await makeUser()
})

const order = (body: Record<string, unknown>) => POST(jsonRequest("/api/orders", { paymentMethod: "cod", shippingAddress: address, ...body }))

describe("POST /api/orders (COD)", () => {
  test("saves server prices and total, not the ones the browser sent", async () => {
    const plain = await makePlainProduct()
    const sized = await makeSizedProduct()
    const res = await order({
      items: [
        { product: String(plain._id), quantity: 2, price: 1 },
        { productId: String(sized._id), quantity: 1, price: 1, selectedSize: { size: "50ml", unit: "ml", quantity: 50, price: 1 } },
      ],
      expectedTotal: 1700,
      totalAmount: 1,
    })
    expect(res.status).toBe(201)
    const saved: any = await Order.findOne().lean()
    expect(saved.totalAmount).toBe(1700)
    expect(saved.items.map((i: any) => i.price)).toEqual([400, 900])
    expect(saved.items[1].selectedSize).toMatchObject({ size: "50ml", price: 900 })
    expect(saved.paymentMethod).toBe("cod")
    expect(saved.paymentStatus).toBe("pending")
    expect(saved.shippingAddress).toMatchObject({ city: "Mumbai", pincode: "400001" })
    expect(sendEmail).toHaveBeenCalledTimes(2)
  })

  test("still accepts totalAmount from pages loaded before this change", async () => {
    const plain = await makePlainProduct()
    const res = await order({ items: [{ product: String(plain._id), quantity: 1 }], totalAmount: 400 })
    expect(res.status).toBe(201)
  })

  test("stops with 409 and the new price when the total differs", async () => {
    const plain = await makePlainProduct()
    const res = await order({ items: [{ productId: String(plain._id), quantity: 1 }], expectedTotal: 1 })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe("price_changed")
    expect(body.total).toBe(400)
    expect(body.lines[0]).toMatchObject({ productId: String(plain._id), price: 500, discountPrice: 400 })
    expect(await Order.countDocuments()).toBe(0)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  test.each([
    ["an invalid quantity", async () => [{ productId: String((await makePlainProduct())._id), quantity: -2 }]],
    ["an inactive product", async () => [{ productId: String((await makePlainProduct({ isActive: false }))._id), quantity: 1 }]],
    [
      "an unknown size",
      async () => [{ productId: String((await makeSizedProduct())._id), quantity: 1, selectedSize: { size: "5L" } }],
    ],
  ])("rejects %s with 400 and saves nothing", async (_label, makeItems) => {
    const res = await order({ items: await makeItems(), expectedTotal: 400 })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBeTruthy()
    expect(await Order.countDocuments()).toBe(0)
  })

  test("rejects a bad address", async () => {
    const plain = await makePlainProduct()
    const res = await order({ items: [{ productId: String(plain._id), quantity: 1 }], expectedTotal: 400, shippingAddress: { name: "x" } })
    expect(res.status).toBe(400)
    expect(await Order.countDocuments()).toBe(0)
  })

  test("only places COD orders", async () => {
    const plain = await makePlainProduct()
    const res = await order({ items: [{ productId: String(plain._id), quantity: 1 }], expectedTotal: 400, paymentMethod: "razorpay" })
    expect(res.status).toBe(400)
    expect(await Order.countDocuments()).toBe(0)
  })

  test("needs a login", async () => {
    getServerSession.mockResolvedValue(null)
    const plain = await makePlainProduct()
    const res = await order({ items: [{ productId: String(plain._id), quantity: 1 }], expectedTotal: 400 })
    expect(res.status).toBe(401)
  })

  test("does not change stock (unchanged behaviour, fixed separately)", async () => {
    const plain = await makePlainProduct()
    await order({ items: [{ productId: String(plain._id), quantity: 3 }], expectedTotal: 1200 })
    expect((await Product.findById(plain._id).lean() as any).stock).toBe(20)
  })
})
