import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"

const { getServerSession } = vi.hoisted(() => ({ getServerSession: vi.fn() }))
vi.mock("next-auth", async (importOriginal) => ({ ...(await importOriginal<any>()), getServerSession }))

import { clearTestDb, startTestDb, stopTestDb } from "./helpers/db"
import { makeUser } from "./helpers/fixtures"
import { Company } from "@/lib/models/company"
import { Category } from "@/lib/models/category"
import { Product } from "@/lib/models/product"

const routes: Record<string, () => Promise<Response>> = {}

beforeAll(async () => {
  await startTestDb()
  routes.brands = (await import("@/app/api/setup/brands/route")).POST
  routes.categories = (await import("@/app/api/setup/categories/route")).POST
  routes.products = (await import("@/app/api/setup/products/route")).POST
})
afterAll(stopTestDb)
beforeEach(async () => {
  await clearTestDb()
  vi.clearAllMocks()
})

const writes = async () =>
  (await Company.countDocuments()) + (await Category.countDocuments()) + (await Product.countDocuments())

describe.each(["brands", "categories", "products"])("POST /api/setup/%s", (name) => {
  test("401 without a session, and writes nothing", async () => {
    getServerSession.mockResolvedValue(null)
    expect((await routes[name]()).status).toBe(401)
    expect(await writes()).toBe(0)
  })

  test("403 for a logged-in customer", async () => {
    await makeUser("customer@example.com", "user")
    getServerSession.mockResolvedValue({ user: { email: "customer@example.com", role: "admin" } })
    expect((await routes[name]()).status).toBe(403)
    expect(await writes()).toBe(0)
  })

  test("403 for a deactivated admin", async () => {
    await makeUser("old-admin@example.com", "admin", { isActive: false })
    getServerSession.mockResolvedValue({ user: { email: "old-admin@example.com" } })
    expect((await routes[name]()).status).toBe(403)
  })
})

test("an admin can still run the seed", async () => {
  await makeUser("admin@example.com", "admin")
  getServerSession.mockResolvedValue({ user: { email: "admin@example.com" } })
  const res = await routes.brands()
  expect(res.status).toBe(200)
  expect(await Company.countDocuments()).toBeGreaterThan(0)
})
