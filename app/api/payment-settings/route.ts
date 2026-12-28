import { NextResponse } from "next/server"
import { getEnabledPaymentMethods } from "@/lib/payment-methods"

export const dynamic = "force-dynamic"

// Public and read-only: only which payment methods are on. The COD limits and
// everything else stay behind /api/admin/payment-settings.
export async function GET() {
  try {
    const methods = await getEnabledPaymentMethods()
    return NextResponse.json(methods, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Error fetching payment methods:", error)
    return NextResponse.json({ error: "Failed to fetch payment methods" }, { status: 500 })
  }
}
