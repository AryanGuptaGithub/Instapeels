// The three file-serving routes, run against a throwaway folder laid out like
// the project: public/ with uploads, plus secrets beside and inside it.
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { safeSegments } from "@/lib/public-files"

let dir: string
const routes: Record<string, (req: any, ctx: any) => Promise<Response>> = {}

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "instapeels-public-"))
  mkdirSync(path.join(dir, "public/uploads/nested"), { recursive: true })
  mkdirSync(path.join(dir, "public/companies"), { recursive: true })
  mkdirSync(path.join(dir, "public/fonts"), { recursive: true })
  writeFileSync(path.join(dir, ".env"), "SECRET=leaked")
  writeFileSync(path.join(dir, "package.json"), '{"name":"secret"}')
  writeFileSync(path.join(dir, "secret.jpg"), "outside public")
  writeFileSync(path.join(dir, "public/.env"), "SECRET=leaked")
  writeFileSync(path.join(dir, "public/uploads/Glycolic Body Wash – Coffee.jpg"), "IMG1")
  writeFileSync(path.join(dir, "public/uploads/nested/deep.png"), "IMG2")
  writeFileSync(path.join(dir, "public/uploads/notes.json"), "{}")
  writeFileSync(path.join(dir, "public/companies/logo.webp"), "IMG3")
  writeFileSync(path.join(dir, "public/fonts/brand.otf"), "FONT")
  writeFileSync(path.join(dir, "public/companylogo.jpg"), "ROOT")
  writeFileSync(path.join(dir, "public/icon.svg"), "<svg/>")
  symlinkSync(path.join(dir, "secret.jpg"), path.join(dir, "public/uploads/link.jpg"))
  // A folder inside public/ that is a link to a folder outside it
  mkdirSync(path.join(dir, "outside"), { recursive: true })
  writeFileSync(path.join(dir, "outside/secret.jpg"), "outside public")
  symlinkSync(path.join(dir, "outside"), path.join(dir, "public/uploads/linkdir"))
  vi.spyOn(process, "cwd").mockReturnValue(dir)

  routes.catchAll = (await import("@/app/api/[...path]/route")).GET
  routes.serveUpload = (await import("@/app/api/serve-upload/[...path]/route")).GET
  routes.serveFiles = (await import("@/app/api/serve-files/[...path]/route")).GET
})
afterAll(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

/** Calls a route the way Next.js does: params are the URL segments, decoded once. */
async function get(route: string, urlPath: string) {
  const segments = urlPath.split("/").filter(Boolean).map((s) => decodeURIComponent(s))
  const res = await routes[route]({} as any, { params: Promise.resolve({ path: segments }) })
  return { status: res.status, body: res.status === 200 ? await res.text() : "", type: res.headers.get("content-type") }
}

const traversals = [
  "..%2f.env",
  "..%2F..%2Fpackage.json",
  "..%2fpackage.json",
  "%2e%2e%2fpackage.json",
  "%252e%252e%252fpackage.json", // decoded twice by the old code
  "..%5c..%5cpackage.json",
  "uploads/..%2f..%2f.env",
  ".env",
  "%2eenv",
  "uploads%2f..%2f..%2fsecret.jpg",
  "uploads/link.jpg", // symlink pointing outside public
  "..%00.jpg",
  "%2fetc%2fpasswd",
  "../package.json", // literal, in case a proxy passes it through
  "uploads/../../package.json",
  "uploads/linkdir/secret.jpg", // symlinked folder pointing outside public
]

// An absolute path to a real image outside public/, as one encoded segment
const absolute = () => encodeURIComponent(path.join(dir, "secret.jpg"))

describe.each(["catchAll", "serveUpload"])("%s", (route) => {
  test.each(traversals)("refuses %s", async (p) => {
    const res = await get(route, p)
    expect(res.status).toBe(404)
    expect(res.body).not.toContain("secret")
    expect(res.body).not.toContain("leaked")
  })

  test("still serves uploads, nested files, fonts and root images", async () => {
    expect(await get(route, "Glycolic%20Body%20Wash%20%E2%80%93%20Coffee.jpg")).toMatchObject({ status: 200, body: "IMG1", type: "image/jpeg" })
    expect(await get(route, "nested/deep.png")).toMatchObject({ status: 200, body: "IMG2", type: "image/png" })
    expect(await get(route, "brand.otf")).toMatchObject({ status: 200, body: "FONT" })
    expect(await get(route, "companylogo.jpg")).toMatchObject({ status: 200, body: "ROOT" })
    expect(await get(route, "uploads/nested/deep.png")).toMatchObject({ status: 200, body: "IMG2" })
  })

  test("refuses an absolute path to a real file outside public", async () => {
    const res = await get(route, absolute())
    expect(res.status).toBe(404)
    expect(res.body).toBe("")
  })

  test("serves only image, font and text types", async () => {
    expect((await get(route, "notes.json")).status).toBe(404)
  })
})

describe("serveFiles (/api/serve-files/<folder>/<file>)", () => {
  test.each([
    "uploads/..%2f..%2fpackage.json",
    "uploads/%252e%252e%252f%252e%252e%252fpackage.json",
    "uploads/..%2f..%2f.env",
    "..%2f..%2f/package.json",
    "../secret.jpg",
    "uploads/../../secret.jpg",
    "uploads/link.jpg",
    "uploads/linkdir/secret.jpg",
    "uploads/..%5c..%5csecret.jpg",
    "uploads",
    ".%2e/secret.jpg",
  ])("refuses %s", async (p) => {
    const res = await get("serveFiles", p)
    expect(res.status).toBe(404)
    expect(res.body).not.toContain("secret")
  })

  test("still serves every folder that exists, including companies", async () => {
    expect(await get("serveFiles", "uploads/Glycolic%20Body%20Wash%20%E2%80%93%20Coffee.jpg")).toMatchObject({ status: 200, body: "IMG1" })
    expect(await get("serveFiles", "companies/logo.webp")).toMatchObject({ status: 200, body: "IMG3", type: "image/webp" })
    expect(await get("serveFiles", "uploads/nested/deep.png")).toMatchObject({ status: 200, body: "IMG2" })
  })

  test("an SVG cannot run scripts when opened directly", async () => {
    const res = await routes.catchAll({} as any, { params: Promise.resolve({ path: ["icon.svg"] }) })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-security-policy")).toContain("sandbox")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
  })
})

describe("safeSegments", () => {
  test("rejects anything that could leave the folder", () => {
    for (const bad of [[".."], ["."], ["a/b"], ["a\\b"], [".env"], ["%2e%2e"], ["a%2fb"], ["%E0%A4%A"], [""], [], [1]]) {
      expect(safeSegments(bad)).toBeNull()
    }
    expect(safeSegments(["uploads", "Alpha Glow.jpg"])).toEqual(["uploads", "Alpha Glow.jpg"])
  })
})
