import { connectDB } from "@/lib/db"
import { User } from "@/lib/models/user"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/require-admin"

export async function GET(request: Request) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin()
    if (!admin.ok) return admin.response

    await connectDB()

    const users = await User.find({}).select("-password").sort({ createdAt: -1 })

    return NextResponse.json(users)
  } catch (error) {
    console.error("Error fetching users:", error)
    return NextResponse.json({ error: "Failed to fetch users" }, { status: 500 })
  }
}
