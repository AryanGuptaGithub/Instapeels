import mongoose from "mongoose"
import { NextRequest } from "next/server"
import { Product } from "@/lib/models/product"
import { User } from "@/lib/models/user"

export function jsonRequest(url: string, body: unknown, method = "POST") {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

export async function makeUser(email = "buyer@example.com", role: "user" | "admin" = "user", extra = {}) {
  return User.create({ email, password: "hashed", name: "Test Buyer", role, isVerified: true, phone: "9999999999", ...extra })
}

export const companyId = new mongoose.Types.ObjectId()

/** A product without sizes: ₹500, sold at ₹400 */
export async function makePlainProduct(extra = {}) {
  return Product.create({
    name: "Plain Peel",
    slug: "plain-peel",
    price: 500,
    discountPrice: 400,
    stock: 20,
    company: companyId,
    isActive: true,
    ...extra,
  })
}

/** A product with two sizes: 30ml ₹600 (₹450 sale) and 50ml ₹900 */
export async function makeSizedProduct(extra = {}) {
  return Product.create({
    name: "Sized Serum",
    slug: "sized-serum",
    price: 600,
    company: companyId,
    isActive: true,
    sizes: [
      { size: "30ml", unit: "ml", quantity: 30, price: 600, discountPrice: 450, stock: 10, sku: "SS-30" },
      { size: "50ml", unit: "ml", quantity: 50, price: 900, stock: 10, sku: "SS-50" },
    ],
    ...extra,
  })
}

export const address = {
  name: "Test Buyer",
  phone: "+91 98765 43210",
  street: "1 Test Street",
  city: "Mumbai",
  state: "Maharashtra",
  zipCode: "400001",
  country: "India",
}
