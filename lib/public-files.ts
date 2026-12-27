// lib/public-files.ts
//
// Serves files that were uploaded into public/ after the build (see
// IMAGE_ERROR_ON_PRODUCTION.md). Every request is confined to public/: no
// segment may be "..", contain a slash or start with a dot, the resolved path
// (symlinks included) must stay inside the folder it was looked up in, and
// only image and font types are served.
import { promises as fs } from "fs"
import path from "path"
import { NextResponse } from "next/server"

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
}

/** Folders the catch-all routes look in, in order; "" is public/ itself. */
export const PUBLIC_SEARCH_FOLDERS = ["uploads", "arrivals", "blogs", "carousel", "fonts", "shop-by-concern", ""]

function publicRoot() {
  return path.join(process.cwd(), "public")
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child)
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)
}

/**
 * The route's path segments, made safe, or null if any could leave the
 * folder. Next.js has already decoded them once; they are decoded once more
 * because the old routes did, so links that worked before keep working.
 */
export function safeSegments(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const out: string[] = []
  for (const value of raw) {
    if (typeof value !== "string") return null
    let segment: string
    try {
      segment = decodeURIComponent(value)
    } catch {
      return null
    }
    if (
      segment === "" ||
      segment.startsWith(".") || // ".", "..", and hidden files such as .env
      /[/\\\0:]/.test(segment) ||
      segment.length > 255
    ) {
      return null
    }
    out.push(segment)
  }
  return out
}

/**
 * The real path of a servable file at public/<folder>/<segments...>, trying
 * each folder in turn, or null.
 */
export async function findPublicFile(folders: string[], segments: string[]): Promise<string | null> {
  const ext = path.extname(segments[segments.length - 1] ?? "").toLowerCase()
  if (!CONTENT_TYPES[ext]) return null

  const root = publicRoot()
  let realRoot: string
  try {
    realRoot = await fs.realpath(root)
  } catch {
    return null
  }

  for (const folder of folders) {
    const base = path.resolve(root, folder)
    if (base !== root && !isInside(root, base)) continue
    const candidate = path.resolve(base, ...segments)
    if (!isInside(base, candidate)) continue
    try {
      const real = await fs.realpath(candidate)
      const realBase = await fs.realpath(base)
      if (!isInside(realBase, real) || !isInside(realRoot, real)) continue
      const stat = await fs.stat(real)
      if (stat.isFile()) return real
    } catch {
      // not there; try the next folder
    }
  }
  return null
}

export async function servePublicFile(file: string | null): Promise<NextResponse> {
  if (!file) return new NextResponse("File not found", { status: 404 })
  const ext = path.extname(file).toLowerCase()
  const headers: Record<string, string> = {
    "Content-Type": CONTENT_TYPES[ext],
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  }
  // An SVG opened directly must not run scripts
  if (ext === ".svg") headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
  const body = await fs.readFile(file)
  return new NextResponse(body, { status: 200, headers })
}

/** Folders the image manager lists and may delete from (same as /api/admin/images/scan). */
export const DELETABLE_IMAGE_FOLDERS = ["arrivals", "blogs", "carousel", "shop-by-concern", "uploads"]
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".jfif", ".png", ".gif", ".webp", ".avif", ".svg"])

function isSafeSegment(segment: string): boolean {
  return segment !== "" && !segment.startsWith(".") && !/[/\\\0:]/.test(segment) && segment.length <= 255
}

export type ImagePathCheck =
  | { ok: true; file: string; normalized: string }
  | { ok: false; reason: "invalid" | "not_found" }

/**
 * For deleting: an image path as the database stores it ("/uploads/a b.jpg",
 * not URL-encoded) to the file it names. The first segment must be one of
 * `folders`, the file must be an image, a regular file and not a symlink, and
 * its real location must be inside that folder.
 */
export async function resolveImageForDelete(imagePath: unknown, folders = DELETABLE_IMAGE_FOLDERS): Promise<ImagePathCheck> {
  if (typeof imagePath !== "string" || !imagePath.startsWith("/") || imagePath.length > 1024) {
    return { ok: false, reason: "invalid" }
  }
  const segments = imagePath.slice(1).split("/")
  const [folder, ...rest] = segments
  if (!folders.includes(folder) || rest.length === 0 || !rest.every(isSafeSegment)) {
    return { ok: false, reason: "invalid" }
  }
  if (!IMAGE_EXTENSIONS.has(path.extname(rest[rest.length - 1]).toLowerCase())) {
    return { ok: false, reason: "invalid" }
  }

  const folderDir = path.resolve(publicRoot(), folder)
  const candidate = path.resolve(folderDir, ...rest)
  if (!isInside(folderDir, candidate)) return { ok: false, reason: "invalid" }

  try {
    const stat = await fs.lstat(candidate)
    if (stat.isSymbolicLink()) return { ok: false, reason: "invalid" }
    if (!stat.isFile()) return { ok: false, reason: "not_found" }
    // No symlinked folder on the way may lead out of the image folder
    const realFolder = await fs.realpath(folderDir)
    const realParent = await fs.realpath(path.dirname(candidate))
    if (realParent !== realFolder && !isInside(realFolder, realParent)) return { ok: false, reason: "invalid" }
  } catch {
    return { ok: false, reason: "not_found" }
  }
  return { ok: true, file: candidate, normalized: `/${segments.join("/")}` }
}
