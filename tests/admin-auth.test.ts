// Every admin-only API handler checks the role in the database.
// Handlers are found by reading the route sources: any exported handler that
// calls requireAdmin() is tested, so a new admin route is covered automatically.
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import { readFileSync, readdirSync, statSync } from "fs"
import path from "path"
import { NextRequest } from "next/server"

const { getServerSession } = vi.hoisted(() => ({ getServerSession: vi.fn() }))
vi.mock("next-auth", async (importOriginal) => ({ ...(await importOriginal<any>()), getServerSession }))

import { clearTestDb, startTestDb, stopTestDb } from "./helpers/db"
import { makeUser } from "./helpers/fixtures"

const API_DIR = path.join(process.cwd(), "app/api")

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? routeFiles(full) : name === "route.ts" ? [full] : []
  })
}

/** [file, method] for each exported handler whose body calls requireAdmin() */
function adminHandlers(): [string, string][] {
  const found: [string, string][] = []
  for (const file of routeFiles(API_DIR)) {
    const src = readFileSync(file, "utf8")
    const starts = [...src.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\b/g)]
    starts.forEach((m, i) => {
      const body = src.slice(m.index!, starts[i + 1]?.index ?? src.length)
      if (body.includes("requireAdmin(")) found.push([path.relative(process.cwd(), file), m[1]])
    })
  }
  return found.sort()
}

const handlers = adminHandlers()

// What must stay admin-only. If a check is removed, this list catches it.
const EXPECTED = [
  "app/api/admin/analytics/route.ts GET",
  "app/api/admin/images/delete/route.ts DELETE",
  "app/api/admin/images/scan/route.ts GET",
  "app/api/admin/orders/route.ts GET",
  "app/api/admin/payment-settings/route.ts GET",
  "app/api/admin/payment-settings/route.ts PUT",
  "app/api/admin/reviews/[id]/reply/route.ts POST",
  "app/api/admin/reviews/route.ts GET",
  "app/api/blogs/[slug]/route.ts DELETE",
  "app/api/blogs/[slug]/route.ts PUT",
  "app/api/blogs/route.ts POST",
  "app/api/categories/[id]/route.ts DELETE",
  "app/api/categories/[id]/route.ts PUT",
  "app/api/categories/route.ts POST",
  "app/api/companies/[id]/carousel/[imageId]/route.ts DELETE",
  "app/api/companies/[id]/carousel/route.ts POST",
  "app/api/companies/[id]/new-arrivals/[productId]/route.ts DELETE",
  "app/api/companies/[id]/new-arrivals/[productId]/route.ts PUT",
  "app/api/companies/[id]/new-arrivals/reorder/route.ts PUT",
  "app/api/companies/[id]/new-arrivals/route.ts POST",
  "app/api/companies/[id]/new-arrivals/settings/route.ts PUT",
  "app/api/companies/[id]/route.ts DELETE",
  "app/api/companies/[id]/route.ts PUT",
  "app/api/companies/[id]/shop-by-concern/[itemId]/route.ts DELETE",
  "app/api/companies/[id]/shop-by-concern/[itemId]/route.ts PUT",
  "app/api/companies/[id]/shop-by-concern/reorder/route.ts PUT",
  "app/api/companies/[id]/shop-by-concern/route.ts POST",
  "app/api/companies/[id]/shop-by-concern/settings/route.ts PUT",
  "app/api/companies/migrate/route.ts POST",
  "app/api/companies/reorder/route.ts POST",
  "app/api/companies/route.ts POST",
  "app/api/orders/[id]/route.ts PUT",
  "app/api/products/[id]/route.ts DELETE",
  "app/api/products/[id]/route.ts PUT",
  "app/api/products/route.ts POST",
  "app/api/promos/[id]/route.ts DELETE",
  "app/api/promos/[id]/route.ts PUT",
  "app/api/promos/route.ts POST",
  "app/api/setup/brands/route.ts POST",
  "app/api/setup/categories/route.ts POST",
  "app/api/setup/products/route.ts POST",
  "app/api/upload/route.ts POST",
  "app/api/users/[id]/route.ts DELETE",
  "app/api/users/[id]/route.ts PUT",
  "app/api/users/route.ts GET",
]

const ID = "0".repeat(24)
const context = { params: Promise.resolve({ id: ID, imageId: ID, productId: ID, itemId: ID, slug: "x" }) }

async function call(file: string, method: string) {
  const mod: any = await import(/* @vite-ignore */ path.join(process.cwd(), file))
  const req = new NextRequest(`http://localhost/${file}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : "{}",
  })
  return mod[method](req, context) as Promise<Response>
}

beforeAll(startTestDb)
afterAll(stopTestDb)
beforeEach(async () => {
  await clearTestDb()
  vi.clearAllMocks()
  await makeUser("customer@example.com", "user")
  await makeUser("former-admin@example.com", "admin", { isActive: false })
})

test("every expected admin handler uses requireAdmin()", () => {
  const names = handlers.map(([f, m]) => `${f} ${m}`)
  expect(names).toEqual(expect.arrayContaining(EXPECTED))
})

test("no API route trusts the role in the session token", () => {
  // The NextAuth config is where the role is put into the token; it is not a check
  for (const file of routeFiles(API_DIR).filter((f) => !f.includes("[...nextauth]"))) {
    const src = readFileSync(file, "utf8")
    expect(src, file).not.toMatch(/session\??\.user\??\.role/)
    expect(src, file).not.toMatch(/token\??\.role/)
  }
})

describe.each(handlers)("%s %s", (file, method) => {
  test("401 without a session", async () => {
    getServerSession.mockResolvedValue(null)
    expect((await call(file, method)).status).toBe(401)
  })

  test("403 when the token says admin but the database says customer", async () => {
    getServerSession.mockResolvedValue({ user: { email: "customer@example.com", role: "admin" } })
    expect((await call(file, method)).status).toBe(403)
  })

  test("403 for a deactivated admin", async () => {
    getServerSession.mockResolvedValue({ user: { email: "former-admin@example.com", role: "admin" } })
    expect((await call(file, method)).status).toBe(403)
  })
})
