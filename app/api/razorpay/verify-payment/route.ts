import { connectDB } from "@/lib/db"
import { Order } from "@/lib/models/order"
import { Product } from "@/lib/models/product"
import { User } from "@/lib/models/user"
import { RazorpayCheckout } from "@/lib/models/razorpay-checkout"
import { getServerSession } from "next-auth"
import { type NextRequest, NextResponse } from "next/server"
import { PAID_RAZORPAY_STATUSES, getRazorpay, isValidRazorpaySignature } from "@/lib/razorpay"
import { createOrderWithNumber } from "@/lib/order-number"
import { sendNewOrderEmails } from "@/lib/order-emails"

// A claim older than this is treated as abandoned (the process died midway)
const STALE_CLAIM_MS = 2 * 60 * 1000

const isRazorpayId = (value: unknown, prefix: string): value is string =>
  typeof value === "string" && value.length <= 64 && new RegExp(`^${prefix}_[A-Za-z0-9]+$`).test(value)

function alreadyPlaced(orderId: unknown) {
  return NextResponse.json({ success: true, orderId })
}

// Creates the order once a Razorpay payment is verified. Everything about the
// order comes from the RazorpayCheckout saved by create-order; the browser
// only sends the Razorpay ids and signature.
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession()
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    const razorpayOrderId = body?.razorpayOrderId
    const razorpayPaymentId = body?.razorpayPaymentId
    if (!isRazorpayId(razorpayOrderId, "order") || !isRazorpayId(razorpayPaymentId, "pay")) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 })
    }

    if (!isValidRazorpaySignature(razorpayOrderId, razorpayPaymentId, body.razorpaySignature)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 })
    }

    await connectDB()

    const user = await User.findOne({ email: session.user.email })
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 })
    }

    const checkout: any = await RazorpayCheckout.findOne({ razorpayOrderId })
    if (!checkout) {
      return NextResponse.json(
        { error: "This payment couldn't be matched to an order. Please contact support." },
        { status: 404 }
      )
    }
    if (String(checkout.user) !== String(user._id)) {
      console.error(`[razorpay/verify-payment] ${razorpayOrderId} belongs to another user`)
      return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    }

    // Already placed: the same payment verified twice gives the same order
    const existing = await Order.findOne({ $or: [{ razorpayPaymentId }, { razorpayOrderId }] })
    if (existing) {
      if (existing.razorpayPaymentId !== razorpayPaymentId) {
        console.error(`[razorpay/verify-payment] Second payment ${razorpayPaymentId} for ${razorpayOrderId}`)
        return NextResponse.json(
          { error: "This order has already been paid. Please contact support." },
          { status: 409 }
        )
      }
      return alreadyPlaced(existing._id)
    }
    if (checkout.status === "rejected") {
      return NextResponse.json({ error: "Payment verification failed. Please contact support." }, { status: 400 })
    }

    // Ask Razorpay what was actually paid
    const payment: any = await getRazorpay().payments.fetch(razorpayPaymentId)
    const mismatch =
      payment?.order_id !== razorpayOrderId
        ? "order"
        : Number(payment?.amount) !== checkout.amountPaise
          ? "amount"
          : payment?.currency !== checkout.currency
            ? "currency"
            : !PAID_RAZORPAY_STATUSES.has(payment?.status)
              ? "status"
              : null
    if (mismatch) {
      console.error(`[razorpay/verify-payment] Payment ${razorpayPaymentId} does not match ${razorpayOrderId}: ${mismatch}`)
      if (mismatch !== "status") {
        await RazorpayCheckout.updateOne(
          { _id: checkout._id, status: "created" },
          { $set: { status: "rejected", rejectReason: `payment ${razorpayPaymentId}: ${mismatch} mismatch` } }
        )
      }
      return NextResponse.json({ error: "Payment verification failed. Please contact support." }, { status: 400 })
    }

    // Claim the checkout so two requests for one payment can't both create an order
    const claimed = await RazorpayCheckout.findOneAndUpdate(
      {
        _id: checkout._id,
        $or: [{ status: "created" }, { status: "processing", claimedAt: { $lt: new Date(Date.now() - STALE_CLAIM_MS) } }],
      },
      { $set: { status: "processing", claimedAt: new Date(), razorpayPaymentId } },
      { new: true }
    )
    if (!claimed) {
      const placed = await Order.findOne({ razorpayPaymentId })
      if (placed) return alreadyPlaced(placed._id)
      return NextResponse.json({ error: "Your payment is being processed. Please wait a moment." }, { status: 409 })
    }

    let order: any
    try {
      order = await createOrderWithNumber({
        user: user._id,
        items: checkout.items,
        totalAmount: checkout.totalAmount,
        shippingAddress: checkout.shippingAddress,
        paymentMethod: "razorpay",
        paymentStatus: "completed",
        orderStatus: "processing",
        razorpayOrderId,
        razorpayPaymentId,
      })
    } catch (error: any) {
      // The unique indexes on the Razorpay ids: another request won
      if (error?.code === 11000) {
        const placed = await Order.findOne({ razorpayPaymentId })
        if (placed) return alreadyPlaced(placed._id)
      }
      throw error
    }

    await RazorpayCheckout.updateOne({ _id: checkout._id }, { $set: { status: "completed", order: order._id } })

    // Update product stock (unchanged behaviour; size-level stock is a separate change)
    await Promise.all(
      checkout.items.map(async (item: any) => {
        if (item.quantity && item.product) {
          await Product.findByIdAndUpdate(item.product, { $inc: { stock: -item.quantity } })
        }
      })
    )

    await sendNewOrderEmails({
      orderId: order._id,
      user,
      shippingAddress: checkout.shippingAddress,
      kind: "confirmed",
    })

    return NextResponse.json({ success: true, orderId: order._id })
  } catch (error) {
    console.error("Payment verification error:", error)
    return NextResponse.json({ error: "Payment verification failed" }, { status: 500 })
  }
}
