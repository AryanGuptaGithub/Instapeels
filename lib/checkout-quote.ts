// lib/checkout-quote.ts
//
// Prices an order on the server from the database. Only the product id, the
// chosen size and the quantity are read from the request; prices and totals
// sent by the browser are never used. Used by COD (POST /api/orders) and
// Razorpay (POST /api/razorpay/create-order).
import mongoose from "mongoose"
import { z } from "zod"
import { Product } from "@/lib/models/product"

/** The most of one product and size in an order. Bigger orders go through the team. */
export const MAX_LINE_QUANTITY = 50
/** The most different lines in one order. */
export const MAX_ORDER_LINES = 50

/** Something the customer has to fix. `message` is safe to show them. */
export class CheckoutError extends Error {
  constructor(message: string, readonly code: string = "invalid_cart") {
    super(message)
  }
}

export interface QuoteSize {
  size: string
  unit?: string
  quantity?: number
  price: number
  discountPrice?: number
  sku?: string
}

export interface QuoteLine {
  product: mongoose.Types.ObjectId
  productId: string
  name: string
  quantity: number
  /** What one costs: the discount price when set, otherwise the price */
  price: number
  /** The undiscounted price, as the cart stores it */
  listPrice: number
  discountPrice?: number
  selectedSize?: QuoteSize
}

export interface CheckoutQuote {
  lines: QuoteLine[]
  /** Rupees, to the paisa */
  total: number
  totalPaise: number
}

/** The selling price, by the same rule the product page, card and cart use. */
export function sellingPrice(price: number, discountPrice?: number | null): number {
  return discountPrice ? discountPrice : price
}

export function toPaise(rupees: number): number {
  return Math.round(rupees * 100)
}

function isValidPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
}

function isLineQuantity(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_LINE_QUANTITY
}

/** Finds the size the cart line means: by label, unit and amount; SKU only breaks a tie. */
function findSize(product: any, wanted: any): any | null {
  if (!wanted || typeof wanted !== "object" || typeof wanted.size !== "string") return null
  let matches = (product.sizes ?? []).filter(
    (s: any) =>
      s.size === wanted.size &&
      (wanted.unit === undefined || s.unit === wanted.unit) &&
      (wanted.quantity === undefined || s.quantity === wanted.quantity),
  )
  if (matches.length > 1 && typeof wanted.sku === "string" && wanted.sku) {
    matches = matches.filter((s: any) => s.sku === wanted.sku)
  }
  return matches.length === 1 ? matches[0] : null
}

/**
 * Checks every line and prices it from the database. Throws CheckoutError
 * for anything the customer must change. Needs a connected database.
 */
export async function buildCheckoutQuote(items: unknown): Promise<CheckoutQuote> {
  if (!Array.isArray(items) || items.length === 0) {
    throw new CheckoutError("Your cart is empty.", "empty_cart")
  }
  if (items.length > MAX_ORDER_LINES) {
    throw new CheckoutError(`An order can have at most ${MAX_ORDER_LINES} different items.`)
  }

  const ids = items.map((item: any) => String(item?.productId ?? item?.product ?? ""))
  const validIds = ids.filter((id) => mongoose.isObjectIdOrHexString(id))
  const found = await Product.find({ _id: { $in: validIds } }).lean()
  const products = new Map<string, any>((found as any[]).map((p) => [String(p._id), p]))

  const lines: QuoteLine[] = []
  const perVariant = new Map<string, number>()

  items.forEach((item: any, i: number) => {
    const product = products.get(ids[i])
    if (!product || product.isActive === false) {
      throw new CheckoutError(
        product
          ? `${product.name} is no longer available. Please remove it from your cart.`
          : "An item in your cart is no longer available. Please remove it and try again.",
        "unavailable",
      )
    }

    const hasSizes = Array.isArray(product.sizes) && product.sizes.length > 0
    const wanted = item?.selectedSize
    let size: any = null
    if (hasSizes) {
      if (!wanted) {
        throw new CheckoutError(`Please choose a size for ${product.name}.`, "size_required")
      }
      size = findSize(product, wanted)
      if (!size) {
        throw new CheckoutError(
          `The selected size of ${product.name} is no longer available. Please remove it and add it again.`,
          "unknown_size",
        )
      }
    } else if (wanted) {
      throw new CheckoutError(
        `The selected size of ${product.name} is no longer available. Please remove it and add it again.`,
        "unknown_size",
      )
    }

    const label = size ? `${product.name} (${size.size})` : product.name
    const key = `${ids[i]}|${size ? String(size._id) : ""}`
    const combined = (perVariant.get(key) ?? 0) + (isLineQuantity(item?.quantity) ? item.quantity : 0)
    perVariant.set(key, combined)
    if (!isLineQuantity(item?.quantity) || combined > MAX_LINE_QUANTITY) {
      throw new CheckoutError(
        `Please choose a quantity from 1 to ${MAX_LINE_QUANTITY} for ${label}.`,
        "invalid_quantity",
      )
    }

    const listPrice = size ? size.price : product.price
    const discountPrice = size ? size.discountPrice : product.discountPrice
    if (!isValidPrice(listPrice) || (discountPrice != null && discountPrice !== 0 && !isValidPrice(discountPrice))) {
      throw new CheckoutError(`${label} can't be ordered right now. Please contact us.`, "unpriced")
    }
    const price = sellingPrice(listPrice, discountPrice)

    lines.push({
      product: product._id,
      productId: String(product._id),
      name: product.name,
      quantity: item.quantity,
      price,
      listPrice,
      discountPrice: discountPrice || undefined,
      selectedSize: size
        ? {
            size: size.size,
            unit: size.unit,
            quantity: size.quantity,
            price: size.price,
            discountPrice: size.discountPrice || undefined,
            sku: size.sku || undefined,
          }
        : undefined,
    })
  })

  const totalPaise = lines.reduce((sum, line) => sum + toPaise(line.price) * line.quantity, 0)
  return { lines, total: totalPaise / 100, totalPaise }
}

/** Whether the total the customer saw is the total we will charge, to the paisa. */
export function matchesExpectedTotal(quote: CheckoutQuote, expected: unknown): boolean {
  return typeof expected === "number" && Number.isFinite(expected) && toPaise(expected) === quote.totalPaise
}

/** The body of a 409 reply: the new prices, so the page can show them. */
export function priceChangedBody(quote: CheckoutQuote) {
  return {
    error: `Some prices have changed. Your new total is ₹${quote.total.toFixed(2)}. Please check your order and place it again.`,
    code: "price_changed",
    total: quote.total,
    lines: quote.lines.map((line) => ({
      productId: line.productId,
      selectedSize: line.selectedSize
        ? { size: line.selectedSize.size, unit: line.selectedSize.unit, quantity: line.selectedSize.quantity }
        : undefined,
      price: line.listPrice,
      discountPrice: line.discountPrice,
    })),
  }
}

/** The order `items` entry for a priced line (matches lib/models/order.ts). */
export function toOrderItem(line: QuoteLine) {
  return {
    product: line.product,
    quantity: line.quantity,
    price: line.price,
    selectedSize: line.selectedSize
      ? {
          size: line.selectedSize.size,
          unit: line.selectedSize.unit,
          quantity: line.selectedSize.quantity,
          price: line.selectedSize.price,
          discountPrice: line.selectedSize.discountPrice,
        }
      : undefined,
  }
}

const text = (max: number) => z.string().trim().min(1).max(max)

const shippingAddressSchema = z.object({
  name: text(100),
  phone: z.string().trim().regex(/^\+?[0-9][0-9 -]{6,19}$/, "Please enter a valid phone number"),
  street: text(300),
  city: text(100),
  state: text(100),
  zipCode: z.string().trim().regex(/^[A-Za-z0-9 -]{3,12}$/, "Please enter a valid PIN code"),
  country: z.string().trim().max(60).optional(),
})

export type ShippingAddress = z.infer<typeof shippingAddressSchema>

/** The address fields the order needs, checked. Throws CheckoutError. */
export function parseShippingAddress(value: unknown) {
  const result = shippingAddressSchema.safeParse(value)
  if (!result.success) {
    const field = result.error.issues[0]?.path[0]
    throw new CheckoutError(
      `Please check the ${field ? String(field).replace("zipCode", "PIN code") : "shipping address"} and try again.`,
      "invalid_address",
    )
  }
  const a = result.data
  return {
    name: a.name,
    phone: a.phone,
    street: a.street,
    address: a.street,
    city: a.city,
    state: a.state,
    zipCode: a.zipCode,
    pincode: a.zipCode,
    country: a.country || "India",
  }
}
