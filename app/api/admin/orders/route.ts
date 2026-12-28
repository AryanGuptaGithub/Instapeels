import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models/order";
import { User } from "@/lib/models/user";
import { getServerSession } from "next-auth";
import { type NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-admin";

export async function GET(request: NextRequest) {
  try {
    // Admins only; the role is checked in the database
    const admin = await requireAdmin();
    if (!admin.ok) return admin.response;

    // Fetch all orders for admin
    const orders = await Order.find({})
      .sort({ createdAt: -1 })
      .populate("user", "name email phone")
      .populate("items.product", "name price image");

    return NextResponse.json(orders);
  } catch (error) {
    console.error("Error fetching admin orders:", error);
    return NextResponse.json(
      { error: "Failed to fetch orders" },
      { status: 500 }
    );
  }
}
