// lib/order-emails.ts
//
// The customer and admin emails sent when an order is placed. Same templates,
// subjects and recipients as before; a failure is logged and never fails the order.
import { Order } from "@/lib/models/order"
import { sendEmail, getOrderConfirmationEmail, getAdminOrderNotificationEmail } from "@/lib/email"

export async function sendNewOrderEmails(params: {
  orderId: unknown
  user: { name: string; email: string; phone?: string }
  shippingAddress: {
    name: string
    phone: string
    street: string
    city: string
    state: string
    zipCode: string
    country: string
  }
  /** "received" for COD, "confirmed" once a payment is verified */
  kind: "received" | "confirmed"
}) {
  const { orderId, user, shippingAddress, kind } = params
  try {
    const order: any = await Order.findById(orderId).populate("items.product").lean()
    if (!order) return

    const itemsData = order.items.map((item: any) => ({
      name: item.product?.name || "Product",
      quantity: item.quantity,
      price: item.price,
      selectedSize: item.selectedSize,
    }))
    const orderDate = new Date(order.createdAt).toLocaleDateString("en-IN", {
      year: "numeric",
      month: "long",
      day: "numeric",
    })

    await sendEmail({
      to: user.email,
      subject: kind === "confirmed" ? `Order Confirmation - ${order.orderNumber}` : `Order Received - ${order.orderNumber}`,
      html: getOrderConfirmationEmail({
        orderId: order.orderNumber,
        customerName: user.name,
        items: itemsData,
        total: order.totalAmount,
        orderDate,
        ...(kind === "confirmed" ? { paymentStatus: "completed" } : {}),
      }),
    })

    await sendEmail({
      to: process.env.GMAIL_EMAIL || "instapeels@gmail.com",
      subject: `🚨 NEW ORDER - ${order.orderNumber}`,
      html: getAdminOrderNotificationEmail({
        customerName: user.name,
        customerEmail: user.email,
        customerPhone: user.phone || "N/A",
        orderId: order.orderNumber,
        items: itemsData,
        totalAmount: order.totalAmount,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod,
        shippingAddress,
        orderDate,
      }),
    })
  } catch (emailError) {
    console.error("Failed to send order emails:", emailError)
  }
}
