// lib/require-admin.ts
import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { connectDB } from "@/lib/db"
import { User } from "@/lib/models/user"

type AdminCheck = { ok: true; user: any } | { ok: false; response: NextResponse }

/**
 * For admin-only API routes. The role is read from the database, not only
 * from the session token, so a demoted or deactivated admin loses access at once.
 */
export async function requireAdmin(): Promise<AdminCheck> {
  const session = await getServerSession(authOptions)
  const email = session?.user?.email
  if (!email) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }

  await connectDB()
  const user = await User.findOne({ email: email.toLowerCase() })
  if (!user || user.role !== "admin" || user.isActive === false) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Access denied. Admin privileges required." }, { status: 403 }),
    }
  }
  return { ok: true, user }
}
