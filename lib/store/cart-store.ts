import { create } from "zustand"
import { persist } from "zustand/middleware"

export interface Size {
  size: string
  unit: "ml" | "l" | "g" | "kg"
  quantity: number
  price: number
  discountPrice?: number
  stock: number
  sku?: string
}

export interface CartItem {
  productId: string
  name: string
  price: number
  discountPrice?: number
  image: string
  quantity: number
  company: { name: string; slug: string }
  selectedSize?: Size
}

/** A price the server says is current (409 from checkout) */
export interface ServerPrice {
  productId: string
  selectedSize?: { size: string; unit?: string; quantity?: number }
  price: number
  discountPrice?: number
}

interface CartStore {
  items: CartItem[]
  applyServerPrices: (prices: ServerPrice[]) => void
  addItem: (item: CartItem) => void
  removeItem: (productId: string, selectedSize?: Size) => void
  updateQuantity: (productId: string, quantity: number, selectedSize?: Size) => void
  clearCart: () => void
  getTotalPrice: () => number
  getTotalItems: () => number
}

const isSameSize = (a?: Size, b?: Size) => {
  if (!a && !b) return true
  if (!a || !b) return false
  return (
    a.size === b.size &&
    a.unit === b.unit &&
    a.quantity === b.quantity &&
    (a.sku ? a.sku === b.sku : true)
  )
}

const cloneSize = (size?: Size) => {
  if (!size) return undefined
  const { size: label, unit, quantity, price, discountPrice, stock, sku } = size
  return { size: label, unit, quantity, price, discountPrice, stock, sku }
}

const matchItem = (item: CartItem, productId: string, selectedSize?: Size) => {
  if (item.productId !== productId) return false
  return isSameSize(item.selectedSize, selectedSize)
}

export const useCartStore = create<CartStore>()(
  persist(
    (set, get) => ({
      items: [],

      addItem: (item: CartItem) => {
        set((state) => {
          const existingItem = state.items.find((i) => matchItem(i, item.productId, item.selectedSize))

          if (existingItem) {
            return {
              items: state.items.map((i) =>
                matchItem(i, item.productId, item.selectedSize)
                  ? { ...i, quantity: i.quantity + item.quantity }
                  : i,
              ),
            }
          }

          return { items: [...state.items, { ...item, selectedSize: cloneSize(item.selectedSize) }] }
        })
      },

      removeItem: (productId: string, selectedSize?: Size) => {
        set((state) => ({
          items: state.items.filter((i) => !matchItem(i, productId, selectedSize)),
        }))
      },

      updateQuantity: (productId: string, quantity: number, selectedSize?: Size) => {
        set((state) => ({
          items: state.items.map((i) =>
            matchItem(i, productId, selectedSize) ? { ...i, quantity } : i,
          ),
        }))
      },

      applyServerPrices: (prices: ServerPrice[]) => {
        set((state) => ({
          items: state.items.map((item) => {
            const match = prices.find(
              (p) =>
                p.productId === item.productId &&
                (!p.selectedSize && !item.selectedSize
                  ? true
                  : !!p.selectedSize &&
                    !!item.selectedSize &&
                    p.selectedSize.size === item.selectedSize.size &&
                    (p.selectedSize.unit === undefined || p.selectedSize.unit === item.selectedSize.unit) &&
                    (p.selectedSize.quantity === undefined || p.selectedSize.quantity === item.selectedSize.quantity)),
            )
            if (!match) return item
            return {
              ...item,
              price: match.price,
              discountPrice: match.discountPrice,
              selectedSize: item.selectedSize
                ? { ...item.selectedSize, price: match.price, discountPrice: match.discountPrice }
                : undefined,
            }
          }),
        }))
      },

      clearCart: () => {
        set({ items: [] })
      },

      getTotalPrice: () => {
        return get().items.reduce((total, item) => {
          const price = item.discountPrice || item.price
          return total + price * item.quantity
        }, 0)
      },

      getTotalItems: () => {
        return get().items.reduce((total, item) => total + item.quantity, 0)
      },
    }),
    {
      name: "cart-storage",
    },
  ),
)
