// lib/payment-methods.ts
//
// Which checkout payment methods are switched on in admin (Settings). Read by
// the public /api/payment-settings route and enforced by the order routes.
import { connectDB } from "@/lib/db"
import { PaymentSettings } from "@/lib/models/payment-settings"

export interface EnabledPaymentMethods {
  enableCOD: boolean
  enableRazorpay: boolean
}

/** No settings saved yet means both are on (the model's defaults). */
export async function getEnabledPaymentMethods(): Promise<EnabledPaymentMethods> {
  await connectDB()
  const settings: any = await PaymentSettings.findOne().select("enableCOD enableRazorpay").lean()
  return {
    enableCOD: settings?.enableCOD !== false,
    enableRazorpay: settings?.enableRazorpay !== false,
  }
}
