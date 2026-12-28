import { type NextRequest, NextResponse } from "next/server"
import mongoose from "mongoose"
import { getServerSession } from "next-auth"
import { connectDB } from "@/lib/db"
import { User } from "@/lib/models/user"
import { RazorpayCheckout } from "@/lib/models/razorpay-checkout"
import {
  CheckoutError,
  buildCheckoutQuote,
  matchesExpectedTotal,
  parseShippingAddress,
  priceChangedBody,
  toOrderItem,
} from "@/lib/checkout-quote"
import { getRazorpay } from "@/lib/razorpay"
import { getEnabledPaymentMethods } from "@/lib/payment-methods"

// Starts a Razorpay payment. The amount is worked out here from the database;
// what it is for (items, total, address, user) is saved so verify-payment can
// check the payment against it instead of trusting the browser.
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession()
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 })
    }

    // Refused when online payment is switched off in admin. (verify-payment
    // never refuses: by then the customer has paid.)
    if (!(await getEnabledPaymentMethods()).enableRazorpay) {
      return NextResponse.json(
        { error: "Online payment is not available right now. Please choose another payment method.", code: "method_disabled" },
        { status: 400 }
      )
    }

    await connectDB()
    const user = await User.findOne({ email: session.user.email })
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 })
    }

    let shippingAddress
    let quote
    try {
      shippingAddress = parseShippingAddress(body.shippingAddress)
      quote = await buildCheckoutQuote(body.items)
    } catch (error) {
      if (error instanceof CheckoutError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: 400 })
      }
      throw error
    }

    if (!matchesExpectedTotal(quote, body.expectedTotal ?? body.amount)) {
      return NextResponse.json(priceChangedBody(quote), { status: 409 })
    }
    // Razorpay's minimum is ₹1
    if (quote.totalPaise < 100) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 })
    }

    const checkoutId = new mongoose.Types.ObjectId()
    const razorpayOrder = await getRazorpay().orders.create({
      amount: quote.totalPaise,
      currency: "INR",
      receipt: `ip_${checkoutId.toString()}`,
      payment_capture: true, // auto-capture after successful payment
      notes: { checkoutId: checkoutId.toString() },
    })

    if (Number(razorpayOrder.amount) !== quote.totalPaise || razorpayOrder.currency !== "INR") {
      console.error(`[razorpay/create-order] Razorpay order ${razorpayOrder.id} has an unexpected amount or currency`)
      return NextResponse.json({ error: "Failed to create Razorpay order" }, { status: 502 })
    }

    await RazorpayCheckout.create({
      _id: checkoutId,
      razorpayOrderId: razorpayOrder.id,
      user: user._id,
      items: quote.lines.map(toOrderItem),
      totalAmount: quote.total,
      amountPaise: quote.totalPaise,
      currency: "INR",
      shippingAddress,
    })

    return NextResponse.json({
      id: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
    })
  } catch (error) {
    console.error("Razorpay error:", error)
    return NextResponse.json({ error: "Failed to create Razorpay order" }, { status: 500 })
  }
}
