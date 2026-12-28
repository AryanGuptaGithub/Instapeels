import mongoose from "mongoose"
import { sendEmail, getOrderConfirmationEmail } from "@/lib/email"
import { type NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/app/api/auth/[...nextauth]/route"
import { connectDB } from "@/lib/db"
import { Order } from "@/lib/models/order"
import { User } from "@/lib/models/user"

// Re-sends a fixed email to the signed-in customer's own address. The
// recipient, subject and content all come from the database; nothing the
// request contains is put into the email.
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    const email = session?.user?.email?.toLowerCase()
    if (!email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    if (body?.type !== "order-confirmation") {
      return NextResponse.json({ error: "Invalid email type" }, { status: 400 })
    }
    // Only to your own account address
    if (body.to !== undefined && (typeof body.to !== "string" || body.to.trim().toLowerCase() !== email)) {
      return NextResponse.json({ error: "You can only send emails to your own address" }, { status: 403 })
    }
    const orderId = body.orderId ?? body.data?.orderId
    if (typeof orderId !== "string" || !mongoose.isObjectIdOrHexString(orderId)) {
      return NextResponse.json({ error: "Order is required" }, { status: 400 })
    }

    await connectDB()
    const user = await User.findOne({ email })
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 })
    }
    const order: any = await Order.findOne({ _id: orderId, user: user._id }).populate("items.product").lean()
    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 })
    }

    const html = getOrderConfirmationEmail({
      orderId: order.orderNumber,
      customerName: user.name,
      items: order.items.map((item: any) => ({
        name: item.product?.name || "Product",
        quantity: item.quantity,
        price: item.price,
        selectedSize: item.selectedSize,
      })),
      total: order.totalAmount,
      orderDate: new Date(order.createdAt).toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric" }),
      paymentStatus: order.paymentStatus,
    })

    const sent = await sendEmail({ to: user.email, subject: `Order Confirmation - ${order.orderNumber}`, html })
    if (!sent) {
      return NextResponse.json({ error: "Failed to send email" }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Email API error:", error)
    return NextResponse.json({ error: "Failed to send email" }, { status: 500 })
  }
}
