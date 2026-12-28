import mongoose from "mongoose"

// What a Razorpay payment was started for, saved when the Razorpay order is
// created. verify-payment reads the items, total and address from here, never
// from the browser, and checks the payment belongs to the same user.
const razorpayCheckoutSchema = new mongoose.Schema(
  {
    razorpayOrderId: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    items: [
      {
        _id: false,
        product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
        quantity: Number,
        price: Number,
        selectedSize: {
          size: String,
          unit: { type: String, enum: ["ml", "l", "g", "kg"] },
          quantity: Number,
          price: Number,
          discountPrice: Number,
        },
      },
    ],
    totalAmount: { type: Number, required: true },
    amountPaise: { type: Number, required: true },
    currency: { type: String, required: true, default: "INR" },
    shippingAddress: {
      name: String,
      phone: String,
      address: String,
      street: String,
      city: String,
      state: String,
      pincode: String,
      zipCode: String,
      country: String,
    },
    // created → processing (verify claimed it) → completed (order saved) or rejected
    status: {
      type: String,
      enum: ["created", "processing", "completed", "rejected"],
      default: "created",
    },
    razorpayPaymentId: String,
    claimedAt: Date,
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
    rejectReason: String,
  },
  { timestamps: true },
)

export const RazorpayCheckout =
  mongoose.models.RazorpayCheckout || mongoose.model("RazorpayCheckout", razorpayCheckoutSchema)
