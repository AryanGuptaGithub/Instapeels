import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest"
import mongoose from "mongoose"
import { clearTestDb, startTestDb, stopTestDb } from "./helpers/db"
import { address, makePlainProduct, makeSizedProduct } from "./helpers/fixtures"
import {
  CheckoutError,
  MAX_LINE_QUANTITY,
  buildCheckoutQuote,
  matchesExpectedTotal,
  parseShippingAddress,
  priceChangedBody,
} from "@/lib/checkout-quote"

beforeAll(startTestDb)
afterAll(stopTestDb)
beforeEach(clearTestDb)

async function rejects(items: unknown, code: string) {
  const error = await buildCheckoutQuote(items).catch((e) => e)
  expect(error).toBeInstanceOf(CheckoutError)
  expect(error.code).toBe(code)
}

describe("buildCheckoutQuote", () => {
  test("prices from the database and ignores prices sent by the browser", async () => {
    const plain = await makePlainProduct()
    const sized = await makeSizedProduct()
    const quote = await buildCheckoutQuote([
      { productId: String(plain._id), quantity: 2, price: 1, discountPrice: 1 },
      { product: String(sized._id), quantity: 1, selectedSize: { size: "30ml", unit: "ml", quantity: 30, price: 1 } },
      { productId: String(sized._id), quantity: 1, selectedSize: { size: "50ml", unit: "ml", quantity: 50 } },
    ])
    // 2 × 400 + 450 + 900
    expect(quote.total).toBe(2150)
    expect(quote.totalPaise).toBe(215000)
    expect(quote.lines.map((l) => l.price)).toEqual([400, 450, 900])
    expect(quote.lines[1].selectedSize).toMatchObject({ size: "30ml", price: 600, discountPrice: 450 })
  })

  test("uses the price when there is no discount price", async () => {
    const plain = await makePlainProduct({ discountPrice: undefined })
    const quote = await buildCheckoutQuote([{ productId: String(plain._id), quantity: 1 }])
    expect(quote.total).toBe(500)
  })

  test("rounds to the paisa without floating-point drift", async () => {
    const plain = await makePlainProduct({ price: 0.1, discountPrice: undefined })
    const quote = await buildCheckoutQuote([{ productId: String(plain._id), quantity: 3 }])
    expect(quote.totalPaise).toBe(30)
    expect(quote.total).toBe(0.3)
  })

  test.each([
    ["zero", 0],
    ["negative", -1],
    ["fraction", 1.5],
    ["a string", "2"],
    ["too many", MAX_LINE_QUANTITY + 1],
    ["missing", undefined],
    ["NaN", Number.NaN],
  ])("rejects a quantity that is %s", async (_label, quantity) => {
    const plain = await makePlainProduct()
    await rejects([{ productId: String(plain._id), quantity }], "invalid_quantity")
  })

  test("counts the same product and size on two lines together", async () => {
    const plain = await makePlainProduct()
    const id = String(plain._id)
    await rejects(
      [
        { productId: id, quantity: MAX_LINE_QUANTITY },
        { productId: id, quantity: 1 },
      ],
      "invalid_quantity",
    )
  })

  test("rejects an inactive product", async () => {
    const plain = await makePlainProduct({ isActive: false })
    await rejects([{ productId: String(plain._id), quantity: 1 }], "unavailable")
  })

  test("rejects a product that does not exist or a bad id", async () => {
    await rejects([{ productId: String(new mongoose.Types.ObjectId()), quantity: 1 }], "unavailable")
    await rejects([{ productId: "not-an-id", quantity: 1 }], "unavailable")
    await rejects([{ productId: { $ne: null }, quantity: 1 }], "unavailable")
  })

  test("rejects an unknown size", async () => {
    const sized = await makeSizedProduct()
    await rejects([{ productId: String(sized._id), quantity: 1, selectedSize: { size: "1L" } }], "unknown_size")
    await rejects(
      [{ productId: String(sized._id), quantity: 1, selectedSize: { size: "30ml", unit: "ml", quantity: 31 } }],
      "unknown_size",
    )
  })

  test("requires a size for a product that has sizes", async () => {
    const sized = await makeSizedProduct()
    await rejects([{ productId: String(sized._id), quantity: 1 }], "size_required")
  })

  test("rejects a size on a product without sizes", async () => {
    const plain = await makePlainProduct()
    await rejects([{ productId: String(plain._id), quantity: 1, selectedSize: { size: "30ml" } }], "unknown_size")
  })

  test("rejects a product with no valid price", async () => {
    const plain = await makePlainProduct({ price: 0, discountPrice: undefined })
    await rejects([{ productId: String(plain._id), quantity: 1 }], "unpriced")
  })

  test("rejects an empty or missing cart", async () => {
    await rejects([], "empty_cart")
    await rejects(undefined, "empty_cart")
    await rejects("cart", "empty_cart")
  })
})

describe("matchesExpectedTotal", () => {
  test("matches to the paisa only", async () => {
    const plain = await makePlainProduct()
    const quote = await buildCheckoutQuote([{ productId: String(plain._id), quantity: 1 }])
    expect(matchesExpectedTotal(quote, 400)).toBe(true)
    expect(matchesExpectedTotal(quote, 400.004)).toBe(true)
    expect(matchesExpectedTotal(quote, 399.99)).toBe(false)
    expect(matchesExpectedTotal(quote, "400")).toBe(false)
    expect(matchesExpectedTotal(quote, undefined)).toBe(false)
  })

  test("the 409 body carries the new prices for the cart", async () => {
    const sized = await makeSizedProduct()
    const quote = await buildCheckoutQuote([
      { productId: String(sized._id), quantity: 2, selectedSize: { size: "30ml", unit: "ml", quantity: 30 } },
    ])
    const body = priceChangedBody(quote)
    expect(body.code).toBe("price_changed")
    expect(body.total).toBe(900)
    expect(body.error).toContain("₹900.00")
    expect(body.lines[0]).toEqual({
      productId: String(sized._id),
      selectedSize: { size: "30ml", unit: "ml", quantity: 30 },
      price: 600,
      discountPrice: 450,
    })
  })
})

describe("parseShippingAddress", () => {
  test("accepts a normal address and maps the extra fields", () => {
    expect(parseShippingAddress(address)).toMatchObject({ address: "1 Test Street", pincode: "400001", country: "India" })
  })

  test.each([
    ["missing name", { ...address, name: "" }],
    ["bad phone", { ...address, phone: "call me" }],
    ["bad PIN", { ...address, zipCode: "<script>" }],
    ["not an object", "address"],
    ["an operator object", { ...address, city: { $gt: "" } }],
  ])("rejects %s", (_label, value) => {
    expect(() => parseShippingAddress(value)).toThrow(CheckoutError)
  })
})
