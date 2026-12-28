// lib/image-upload.ts
//
// What /api/upload accepts.

/** Folders the admin pages upload into ("uploads" is the default). */
export const UPLOAD_FOLDERS = ["uploads", "arrivals", "blogs", "carousel", "companies", "shop-by-concern"]
/** Same limit the image field already shows in admin */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
export const MAX_UPLOAD_FILES = 10

/**
 * The image type from the file's first bytes, or null. The name and the
 * browser's Content-Type are not trusted. SVG is not accepted: it can carry scripts.
 */
export function detectImageType(bytes: Buffer): "jpg" | "png" | "gif" | "webp" | "avif" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg"
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png"
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("latin1"))) return "gif"
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "webp"
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp" && /^avi[fs]$/.test(bytes.subarray(8, 12).toString("latin1"))) return "avif"
  return null
}
