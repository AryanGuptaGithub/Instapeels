// lib/order-number.ts
import { Order } from "@/lib/models/order"

function isOrderNumberClash(error: any): boolean {
  return error?.code === 11000 && !!(error?.keyPattern?.orderNumber || /orderNumber/.test(String(error?.message)))
}

/**
 * Creates an order with the usual ORD-<milliseconds> number. Two orders in the
 * same millisecond would clash on the unique index and fail after the
 * customer has paid, so a clash is retried with a new number.
 */
export async function createOrderWithNumber(data: Record<string, unknown>) {
  for (let attempt = 0; ; attempt++) {
    const orderNumber = `ORD-${Date.now() + attempt}`
    try {
      return await Order.create({ ...data, orderNumber })
    } catch (error) {
      if (!isOrderNumberClash(error) || attempt >= 4) throw error
    }
  }
}
