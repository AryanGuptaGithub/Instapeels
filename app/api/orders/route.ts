import { connectDB } from "@/lib/db";
import { Order } from "@/lib/models/order";
import { User } from "@/lib/models/user";
import { getServerSession } from "next-auth";
import { type NextRequest, NextResponse } from "next/server";
import {
  CheckoutError,
  buildCheckoutQuote,
  matchesExpectedTotal,
  parseShippingAddress,
  priceChangedBody,
  toOrderItem,
} from "@/lib/checkout-quote";
import { createOrderWithNumber } from "@/lib/order-number";
import { sendNewOrderEmails } from "@/lib/order-emails";
import { getEnabledPaymentMethods } from "@/lib/payment-methods";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();

    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    // This endpoint places COD orders only. Razorpay orders are created by
    // /api/razorpay/verify-payment once the payment is checked.
    const paymentMethod = body.paymentMethod ?? "cod";
    if (paymentMethod !== "cod") {
      return NextResponse.json({ error: "Unsupported payment method" }, { status: 400 });
    }

    // Refused when COD is switched off in admin
    if (!(await getEnabledPaymentMethods()).enableCOD) {
      return NextResponse.json(
        { error: "Cash on Delivery is not available right now. Please choose another payment method.", code: "method_disabled" },
        { status: 400 }
      );
    }

    await connectDB();

    const user = await User.findOne({ email: session.user.email });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    let shippingAddress;
    let quote;
    try {
      shippingAddress = parseShippingAddress(body.shippingAddress);
      quote = await buildCheckoutQuote(body.items);
    } catch (error) {
      if (error instanceof CheckoutError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: 400 });
      }
      throw error;
    }

    // The total the customer saw must be the one we charge; otherwise show
    // them the new prices and let them place the order again.
    // (`totalAmount` is what pages loaded before this change send.)
    if (!matchesExpectedTotal(quote, body.expectedTotal ?? body.totalAmount)) {
      return NextResponse.json(priceChangedBody(quote), { status: 409 });
    }

    const order = await createOrderWithNumber({
      user: user._id,
      items: quote.lines.map(toOrderItem),
      totalAmount: quote.total,
      shippingAddress,
      paymentMethod: "cod",
      paymentStatus: "pending",
      orderStatus: "pending",
    });

    await sendNewOrderEmails({ orderId: order._id, user, shippingAddress, kind: "received" });

    return NextResponse.json(
      {
        orderId: order._id,
        orderNumber: order.orderNumber,
        amount: order.totalAmount,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Error creating order:", error);
    return NextResponse.json(
      { error: "Failed to create order" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();

    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await connectDB();

    const user = await User.findOne({ email: session.user.email });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const orders = await Order.find({ 
      user: user._id,
      paymentStatus: { $ne: "failed" }  // Exclude failed orders
    })
      .sort({ createdAt: -1 })
      .populate("items.product");

    return NextResponse.json(orders);
  } catch (error) {
    console.error("Error fetching orders:", error);
    return NextResponse.json(
      { error: "Failed to fetch orders" },
      { status: 500 }
    );
  }
}
