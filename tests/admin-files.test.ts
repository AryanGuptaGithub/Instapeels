// DELETE /api/admin/images/delete, POST /api/upload and POST /api/email/send,
// run against a throwaway project folder (public/ plus files outside it).
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { NextRequest } from "next/server"

const { getServerSession, sendEmail } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  sendEmail: vi.fn(async () => true),
}))
vi.mock("next-auth", async (importOriginal) => ({ ...(await importOriginal<any>()), getServerSession }))
vi.mock("@/lib/email", async (importOriginal) => ({ ...(await importOriginal<any>()), sendEmail }))

import { clearTestDb, startTestDb, stopTestDb } from "./helpers/db"
import { jsonRequest, makePlainProduct, makeUser } from "./helpers/fixtures"
import { Order } from "@/lib/models/order"
import { detectImageType, MAX_UPLOAD_BYTES } from "@/lib/image-upload"

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)])

let dir: string
let deleteImage: (req: any) => Promise<Response>
let upload: (req: any) => Promise<Response>
let sendEmailRoute: (req: any) => Promise<Response>

const as = (email: string | null, role?: string) =>
  getServerSession.mockResolvedValue(email ? { user: { email, ...(role ? { role } : {}) } } : null)

function layout() {
  rmSync(path.join(dir, "public"), { recursive: true, force: true })
  rmSync(path.join(dir, "outside"), { recursive: true, force: true })
  for (const d of ["public/uploads/nested", "public/blogs", "public/companies", "outside"]) {
    mkdirSync(path.join(dir, d), { recursive: true })
  }
  writeFileSync(path.join(dir, "package.json"), "{}")
  writeFileSync(path.join(dir, ".env"), "SECRET=1")
  writeFileSync(path.join(dir, "secret.jpg"), "outside")
  writeFileSync(path.join(dir, "outside/secret.jpg"), "outside")
  writeFileSync(path.join(dir, "public/uploads/unused.jpg"), "IMG")
  writeFileSync(path.join(dir, "public/uploads/Alpha Glow.jpg"), "IMG")
  writeFileSync(path.join(dir, "public/uploads/nested/deep.png"), "IMG")
  writeFileSync(path.join(dir, "public/uploads/notes.json"), "{}")
  writeFileSync(path.join(dir, "public/companies/logo.jpg"), "IMG")
  symlinkSync(path.join(dir, "secret.jpg"), path.join(dir, "public/uploads/link.jpg"))
  symlinkSync(path.join(dir, "outside"), path.join(dir, "public/uploads/linkdir"))
}

const outsideIntact = () =>
  ["package.json", ".env", "secret.jpg", "outside/secret.jpg"].every((f) => existsSync(path.join(dir, f)))

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "instapeels-admin-files-"))
  vi.spyOn(process, "cwd").mockReturnValue(dir)
  await startTestDb()
  deleteImage = (await import("@/app/api/admin/images/delete/route")).DELETE
  upload = (await import("@/app/api/upload/route")).POST
  sendEmailRoute = (await import("@/app/api/email/send/route")).POST
})
afterAll(async () => {
  await stopTestDb()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})
beforeEach(async () => {
  await clearTestDb()
  vi.clearAllMocks()
  layout()
  await makeUser("admin@example.com", "admin")
  await makeUser("buyer@example.com", "user")
  as("admin@example.com")
})

const del = (p: unknown) => deleteImage(jsonRequest("/api/admin/images/delete", { path: p }, "DELETE"))

describe("DELETE /api/admin/images/delete", () => {
  test("needs an admin, checked in the database", async () => {
    as(null)
    expect((await del("/uploads/unused.jpg")).status).toBe(401)
    as("buyer@example.com", "admin") // the token claims admin, the database says user
    expect((await del("/uploads/unused.jpg")).status).toBe(403)
    expect(existsSync(path.join(dir, "public/uploads/unused.jpg"))).toBe(true)
  })

  const attacks = [
    "/../package.json",
    "/../.env",
    "/uploads/../../package.json",
    "/uploads/../../secret.jpg",
    "/uploads/..%2f..%2fsecret.jpg",
    "/uploads/%2e%2e%2f%2e%2e%2fsecret.jpg",
    "/uploads/%252e%252e%252fsecret.jpg",
    "/uploads/..\\..\\secret.jpg",
    "/uploads\\..\\..\\secret.jpg",
    "/uploads/link.jpg", // symlink to a file outside
    "/uploads/linkdir/secret.jpg", // symlinked folder pointing outside
    "/uploads/.env",
    "/uploads/notes.json", // not an image
    "/companies/logo.jpg", // not an image-manager folder
    "uploads/unused.jpg", // must start with /
    "C:\\secret.jpg",
    { $ne: null },
  ]
  test.each(attacks)("refuses %s and deletes nothing outside", async (p) => {
    const res = await del(p)
    expect([400, 404]).toContain(res.status)
    expect(outsideIntact()).toBe(true)
    expect(existsSync(path.join(dir, "public/uploads/link.jpg"))).toBe(true)
    expect(existsSync(path.join(dir, "public/companies/logo.jpg"))).toBe(true)
  })

  test("refuses an absolute path to a real image outside public", async () => {
    const res = await del(`/${path.join(dir, "secret.jpg")}`)
    expect([400, 404]).toContain(res.status)
    expect(outsideIntact()).toBe(true)
  })

  test("deletes an unused image, including names with spaces and nested files", async () => {
    expect((await del("/uploads/unused.jpg")).status).toBe(200)
    expect((await del("/uploads/Alpha Glow.jpg")).status).toBe(200)
    expect((await del("/uploads/nested/deep.png")).status).toBe(200)
    expect(readdirSync(path.join(dir, "public/uploads")).sort()).toEqual(["link.jpg", "linkdir", "nested", "notes.json"])
  })

  test("keeps an image that a product still uses", async () => {
    await makePlainProduct({ image: "/uploads/unused.jpg" })
    const res = await del("/uploads/unused.jpg")
    expect(res.status).toBe(400)
    expect(existsSync(path.join(dir, "public/uploads/unused.jpg"))).toBe(true)
  })

  test("a missing image is 404", async () => {
    expect((await del("/uploads/missing.jpg")).status).toBe(404)
  })
})

function uploadRequest(files: { bytes: Buffer; name: string; type?: string }[], folder?: string) {
  const form = new FormData()
  for (const f of files) form.append("files", new File([new Uint8Array(f.bytes)], f.name, { type: f.type ?? "image/png" }))
  if (folder !== undefined) form.append("folder", folder)
  return new NextRequest("http://localhost/api/upload", { method: "POST", body: form })
}

describe("POST /api/upload", () => {
  test("needs an admin, checked in the database", async () => {
    as(null)
    expect((await upload(uploadRequest([{ bytes: PNG, name: "a.png" }]))).status).toBe(401)
    as("buyer@example.com", "admin")
    expect((await upload(uploadRequest([{ bytes: PNG, name: "a.png" }]))).status).toBe(403)
  })

  test("saves an image under a name made by the server", async () => {
    const res = await upload(uploadRequest([{ bytes: PNG, name: "../../evil name.png" }], "blogs"))
    expect(res.status).toBe(200)
    const { urls } = await res.json()
    expect(urls).toHaveLength(1)
    expect(urls[0]).toMatch(/^\/blogs\/\d+-[a-f0-9]{16}\.png$/)
    expect(readdirSync(path.join(dir, "public/blogs"))).toEqual([urls[0].split("/")[2]])
    expect(existsSync(path.join(dir, "evil name.png"))).toBe(false)
  })

  test("defaults to uploads and names the file by its real type", async () => {
    const res = await upload(uploadRequest([{ bytes: JPG, name: "photo.png" }]))
    const { urls } = await res.json()
    expect(urls[0]).toMatch(/^\/uploads\/\d+-[a-f0-9]{16}\.jpg$/)
  })

  test.each(["../", "..", "../outside", "uploads/../..", "secret", "/etc", "uploads\\..", ""])(
    "refuses the folder %j",
    async (folder) => {
      const res = await upload(uploadRequest([{ bytes: PNG, name: "a.png" }], folder))
      expect(res.status).toBe(400)
      expect(readdirSync(path.join(dir, "outside"))).toEqual(["secret.jpg"])
    },
  )

  test("refuses SVG and files that are not images, whatever their name", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    expect((await upload(uploadRequest([{ bytes: svg, name: "a.svg", type: "image/svg+xml" }]))).status).toBe(400)
    expect((await upload(uploadRequest([{ bytes: Buffer.from("<?php ?>"), name: "a.jpg", type: "image/jpeg" }]))).status).toBe(400)
    expect(readdirSync(path.join(dir, "public/uploads")).filter((f) => /^\d+-/.test(f))).toEqual([])
  })

  test("refuses an image over 5MB and writes nothing from that request", async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(MAX_UPLOAD_BYTES)])
    const res = await upload(uploadRequest([{ bytes: PNG, name: "ok.png" }, { bytes: big, name: "big.png" }]))
    expect(res.status).toBe(413)
    expect(readdirSync(path.join(dir, "public/uploads")).filter((f) => /^\d+-/.test(f))).toEqual([])
  })

  test("refuses more than 10 files at once", async () => {
    const files = Array.from({ length: 11 }, (_, i) => ({ bytes: PNG, name: `${i}.png` }))
    expect((await upload(uploadRequest(files))).status).toBe(400)
  })

  test("refuses a folder that is a link to somewhere else", async () => {
    rmSync(path.join(dir, "public/blogs"), { recursive: true })
    symlinkSync(path.join(dir, "outside"), path.join(dir, "public/blogs"))
    const res = await upload(uploadRequest([{ bytes: PNG, name: "a.png" }], "blogs"))
    expect(res.status).toBe(400)
    expect(readdirSync(path.join(dir, "outside"))).toEqual(["secret.jpg"])
  })

  test("detects image types from their bytes", () => {
    expect(detectImageType(PNG)).toBe("png")
    expect(detectImageType(JPG)).toBe("jpg")
    expect(detectImageType(Buffer.from("GIF89a......"))).toBe("gif")
    expect(detectImageType(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp")
    expect(detectImageType(Buffer.from("\0\0\0\x1cftypavif"))).toBe("avif")
    expect(detectImageType(Buffer.from("<svg></svg>"))).toBeNull()
    expect(detectImageType(Buffer.alloc(0))).toBeNull()
  })
})

describe("POST /api/email/send", () => {
  async function ownOrder() {
    const buyer: any = await (await import("@/lib/models/user")).User.findOne({ email: "buyer@example.com" })
    const product = await makePlainProduct({ name: "Real Product" })
    return Order.create({
      orderNumber: "ORD-1",
      user: buyer._id,
      items: [{ product: product._id, quantity: 1, price: 400 }],
      totalAmount: 400,
      paymentMethod: "cod",
    })
  }
  const send = (body: unknown) => sendEmailRoute(jsonRequest("/api/email/send", body))

  test("sends the fixed template to the customer's own address only", async () => {
    const order = await ownOrder()
    as("buyer@example.com")
    const res = await send({
      type: "order-confirmation",
      orderId: String(order._id),
      to: "Buyer@Example.com",
      subject: "Your account is locked, click here",
      data: { customerName: "<a href='https://evil.example'>Click</a>", items: [{ name: "Free iPhone" }] },
    })
    expect(res.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledTimes(1)
    const sent = (sendEmail.mock.calls[0] as any)[0]
    expect(sent.to).toBe("buyer@example.com")
    expect(sent.subject).toBe("Order Confirmation - ORD-1")
    expect(sent.html).toContain("Real Product")
    expect(sent.html).not.toContain("evil.example")
    expect(sent.html).not.toContain("Free iPhone")
  })

  test("refuses another recipient", async () => {
    const order = await ownOrder()
    as("buyer@example.com")
    const res = await send({ type: "order-confirmation", orderId: String(order._id), to: "victim@example.com" })
    expect(res.status).toBe(403)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  test("refuses someone else's order", async () => {
    const order = await ownOrder()
    await makeUser("other@example.com")
    as("other@example.com")
    const res = await send({ type: "order-confirmation", orderId: String(order._id) })
    expect(res.status).toBe(404)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  test("refuses unknown templates, missing orders and anonymous callers", async () => {
    as("buyer@example.com")
    expect((await send({ type: "custom", html: "<b>hi</b>" })).status).toBe(400)
    expect((await send({ type: "order-confirmation" })).status).toBe(400)
    expect((await send({ type: "order-confirmation", orderId: { $ne: null } })).status).toBe(400)
    as(null)
    expect((await send({ type: "order-confirmation", orderId: "0".repeat(24) })).status).toBe(401)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  test("reports a failed send", async () => {
    const order = await ownOrder()
    as("buyer@example.com")
    sendEmail.mockResolvedValueOnce(false)
    expect((await send({ type: "order-confirmation", orderId: String(order._id) })).status).toBe(500)
  })
})
