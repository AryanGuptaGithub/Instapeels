import { NextRequest, NextResponse } from "next/server"
import crypto from "crypto"
import fs from "fs/promises"
import path from "path"
import { requireAdmin } from "@/lib/require-admin"
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES, UPLOAD_FOLDERS, detectImageType } from "@/lib/image-upload"

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function POST(request: NextRequest) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin()
    if (!admin.ok) return admin.response

    // Refuse an oversized body before reading it
    const declared = Number(request.headers.get("content-length") || 0)
    if (declared > MAX_UPLOAD_FILES * MAX_UPLOAD_BYTES + 1024 * 1024) {
      return fail("The upload is too large.", 413)
    }

    const formData = await request.formData().catch(() => null)
    if (!formData) return fail("Invalid upload")

    const folder = formData.get("folder") ?? "uploads"
    if (typeof folder !== "string" || !UPLOAD_FOLDERS.includes(folder)) {
      return fail("Invalid upload folder")
    }

    const files = formData.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f)
    if (files.length === 0) return fail("No files provided")
    if (files.length > MAX_UPLOAD_FILES) return fail(`Upload at most ${MAX_UPLOAD_FILES} images at a time.`)

    // Check every file before writing any
    const checked: { buffer: Buffer; ext: string }[] = []
    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) return fail("Each image must be less than 5MB", 413)
      const buffer = Buffer.from(await file.arrayBuffer())
      if (buffer.length > MAX_UPLOAD_BYTES) return fail("Each image must be less than 5MB", 413)
      const ext = detectImageType(buffer)
      if (!ext) return fail("Only JPG, PNG, WebP, GIF or AVIF images can be uploaded.")
      checked.push({ buffer, ext })
    }

    const publicDir = path.join(process.cwd(), "public")
    const uploadsDir = path.join(publicDir, folder)
    await fs.mkdir(uploadsDir, { recursive: true })
    // The folder itself must not be a link to somewhere else
    const realPublic = await fs.realpath(publicDir)
    const realDir = await fs.realpath(uploadsDir)
    if (path.dirname(realDir) !== realPublic) return fail("Invalid upload folder")

    const uploadedUrls: string[] = []
    for (const { buffer, ext } of checked) {
      // Names are made here; nothing from the uploaded file name is used
      const filename = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}.${ext}`
      await fs.writeFile(path.join(realDir, filename), buffer, { flag: "wx" })
      uploadedUrls.push(`/${folder}/${filename}`)
    }

    return NextResponse.json({
      success: true,
      urls: uploadedUrls,
    })
  } catch (error) {
    console.error("Error uploading files:", error)
    return NextResponse.json(
      { error: "Failed to upload files" },
      { status: 500 }
    )
  }
}
