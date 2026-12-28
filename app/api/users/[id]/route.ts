import { connectDB } from "@/lib/db"
import { User } from "@/lib/models/user"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { NextResponse } from "next/server"
import { requireAdmin } from "@/lib/require-admin"

export async function PUT(request: Request, { params }: { params: { id: string } }) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin()
    if (!admin.ok) return admin.response

    await connectDB()

    const body = await request.json()
    const { role, isActive } = body

    const user = await User.findByIdAndUpdate(
      params.id,
      {
        role,
        isActive,
      },
      { new: true },
    ).select("-password")

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 })
    }

    return NextResponse.json(user)
  } catch (error) {
    console.error("Error updating user:", error)
    return NextResponse.json({ error: "Failed to update user" }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin()
    if (!admin.ok) return admin.response

    await connectDB()

    const user = await User.findByIdAndDelete(params.id)

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 })
    }

    return NextResponse.json({ message: "User deleted successfully" })
  } catch (error) {
    console.error("Error deleting user:", error)
    return NextResponse.json({ error: "Failed to delete user" }, { status: 500 })
  }
}
