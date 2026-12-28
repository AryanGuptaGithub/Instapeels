# Shiprocket Fastrr Checkout: how Nezal does it, and the plan for InstaPeels

Reconstructed from the Nezal code (`AryanZapwms/new-nezal`, commit `dace437`, 26 Dec 2026).
This is what our working code does, not Shiprocket's official document. Ask Shiprocket for the
current "Custom Checkout" API doc and check the items in section 7 against it.

## 1. How it works

1. Shiprocket copies our catalogue by calling APIs on our site. We also notify them on every change.
2. Customer clicks Checkout. Our server sends variant IDs and quantities to Shiprocket and gets a token.
3. The browser opens the Fastrr popup with that token. Fastrr takes phone, address, coupon and payment.
4. Shiprocket sends the finished order to our webhook, and sends the customer to our success page.
5. Our server saves the order, reduces stock, creates the shipment and sends emails, once only.

**Shiprocket charges the price in its copy of the catalogue.** We never send a price at checkout,
so a wrong or old catalogue price means a wrong charge.

## 2. APIs we must build (Shiprocket calls these)

| API | Auth | Nezal file |
|---|---|---|
| `GET /api/shiprocket/products?page=1&limit=100` | `x-api-key` header | `app/api/shiprocket/products/route.ts` |
| `GET /api/shiprocket/products?collection_id=12&page=1&limit=100` | `x-api-key` header | same file |
| `GET /api/shiprocket/collections?page=1&limit=100` | `x-api-key` header | `app/api/shiprocket/collections/route.ts` |
| `POST /api/shiprocket/order-webhook/<secret>` | secret in the URL | `app/api/shiprocket/order-webhook/[secret]/route.ts` |

### Products response (do not rename fields)

```json
{
  "data": {
    "total": 1,
    "products": [{
      "id": 78,
      "title": "Example Peel",
      "body_html": "Description",
      "vendor": "InstaPeels",
      "product_type": "Category name",
      "created_at": "2026-01-01T00:00:00.000Z",
      "updated_at": "2026-01-01T00:00:00.000Z",
      "handle": "example-peel",
      "tags": "tag1,tag2",
      "status": "active",
      "image": { "src": "https://..." },
      "options": [{ "name": "Size", "values": ["30ml"] }],
      "variants": [{
        "id": 78000,
        "title": "30ml",
        "price": "499",
        "compare_at_price": "599",
        "sku": "EX-30",
        "quantity": 20,
        "created_at": "2026-01-01T00:00:00.000Z",
        "updated_at": "2026-01-01T00:00:00.000Z",
        "taxable": true,
        "option_values": { "Size": "30ml" },
        "grams": 300,
        "weight": 0.3,
        "weight_unit": "kg",
        "image": { "src": "https://..." }
      }]
    }]
  }
}
```

- `price` and `compare_at_price` are strings. `compare_at_price` is null when there is no discount.
- A product without sizes gets one variant: title `Default`, `options: []`, `option_values: {}`.

### Collections response

`{ "data": { "total": 1, "collections": [ ... ] } }`, each with `id` (integer), `title`, `handle`,
`body_html`, `image.src`, `published_at`, `updated_at`, `status`.

### Order webhook: fields Nezal reads

`order_id`, `platform_order_id`, `fastrr_order_id`, `payment_status`, `payment_type`, `email`, `phone`,
`cart_data.items[].variant_id`, `cart_data.items[].quantity`, `total_amount_payable`,
`shipping_charges`, `cod_charges`, `total_discount`, `coupon_codes[]`, and `shipping_address` with
`first_name`, `last_name`, `phone`, `line1`, `line2`, `city`, `state`, `pincode`, `country`.

## 3. Shiprocket APIs we call

Base URL: `https://checkout-api.shiprocket.com`

| Purpose | Endpoint |
|---|---|
| Start checkout | `POST /api/v1/access-token/checkout` |
| Product created/updated | `POST /wh/v1/custom/product` (one product, same shape as the feed) |
| Collection created/updated | `POST /wh/v1/custom/collection` |
| Fetch one order (backup) | `POST /api/v1/custom-platform-order/details` (unconfirmed, see section 7) |

Headers on every call:

```
Content-Type: application/json
X-Api-Key: <key>
X-Api-HMAC-SHA256: base64( HMAC-SHA256( exact raw JSON body, secret ) )
```

Sign the exact string you send. Do not run `JSON.stringify` a second time after signing.

### Start checkout

```json
{
  "cart_data": { "items": [{ "variant_id": "78000", "quantity": 1 }], "mobile_app": false },
  "redirect_url": "https://instapeels.com/checkout/success",
  "timestamp": "2026-12-27T10:00:00.123000Z"
}
```

- `variant_id` is a string.
- It must be `redirect_url`. Shiprocket rejected `redirectUrl`.
- `timestamp` is UTC with 6 decimal digits. `toISOString()` gives 3, so add `000`.

Response: `{ "ok": true, "result": { "token": "...", "expires_at": "...", "data": { "order_id": "..." } } }`

### Browser

- Script: `https://checkout-ui.shiprocket.com/assets/js/channels/shopify.js`
- CSS: `https://checkout-ui.shiprocket.com/assets/styles/shopify.css`

```js
window.HeadlessCheckout.addToCart(event, token, {
  fallbackUrl: "https://instapeels.com/checkout",
  isInitiatedFromApp: true,
})
```

After payment the customer returns to `redirect_url?oid=<order id>&ost=SUCCESS`.

## 4. Database changes

- **Product and Collection:** `numericId` (unique integer), because Shiprocket does not take Mongo IDs.
  Nezal uses a counter (`lib/models/counter.ts`) and backfill scripts for existing records.
- **Variant ID:** `numericId * 1000 + position in sizes[]`. After launch, never delete or reorder sizes.
  Hide them and send stock 0. If InstaPeels has no sizes yet, storing a fixed ID on each variant is safer.
- **Order:** `paymentMethod: "shiprocket_checkout"`, `shiprocketPlatformOrderId`, `shiprocketOrderId`
  (Fastrr number), `shiprocketLogisticsOrderId`, `shiprocketPaymentType` (cod/prepaid),
  `checkoutFinalizedAt`, `needsReview`, `reviewNotes`, guest name/email/phone.
- **Unique partial indexes** on the two checkout order IDs, so one checkout can never create two orders.

## 5. Environment variables

| Variable | Who provides it |
|---|---|
| `SHIPROCKET_CHECKOUT_API_KEY`, `SHIPROCKET_CHECKOUT_API_SECRET` | Shiprocket |
| `SHIPROCKET_CATALOG_WEBHOOK_API_KEY`, `SHIPROCKET_CATALOG_WEBHOOK_SECRET` | Shiprocket (may be the same pair, ask) |
| `SHIPROCKET_CATALOG_API_KEY` | Shared key for the feeds. Agree it with Shiprocket |
| `SHIPROCKET_ORDER_WEBHOOK_SECRET` | We generate a new random value |
| `NEXT_PUBLIC_SITE_URL` | `https://instapeels.com` |
| `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`, `SHIPROCKET_PICKUP_PINCODE` | Shipping API user, only if our code creates shipments |

Use new values for InstaPeels. Do not copy Nezal's.

## 6. Plan

**Phase 0: Compare.** Read the InstaPeels code: framework, database, product/size/order models, how price
is calculated, cart, existing checkout. Write down what differs from Nezal before changing anything.

**Phase 1: Catalogue.** Add `numericId` and backfill. Build the mapper, both feeds and the HMAC helper.
Use one shared price function for the site, feed and saved order. Sort the feeds by `numericId`.
*Done when:* every active product appears once across pages with the same price as the site.

**Phase 2: Onboard with Shiprocket.** Send them the feed URLs, webhook URL and domain. Get the keys.
*Done when:* products and prices are visible in the Fastrr dashboard.

**Phase 3: Checkout button.** Build `initiate-checkout`, load the script, add the hook to Cart and Buy Now.
Check stock on the server. Fall back to the normal checkout if Fastrr fails.
*Done when:* the popup opens with the correct items and total.

**Phase 4: Orders.** Build the webhook, shared order upsert and success page. Decide paid/failed from the
server-side order, never from `?ost=SUCCESS`. Run stock, shipment and emails behind a one-time claim.
*Done when:* sending the same webhook twice gives one order and one stock reduction.

**Phase 5: Live sync.** Notify Shiprocket on product create, edit, stock and sale changes, and collection
changes. Never let a failed notification block an admin save.

**Phase 6: Test and launch.** Test prepaid, COD, failed payment, coupon, Buy Now, multiple items, out of
stock, closing the tab after payment, and a duplicate webhook. Place one small real order, then go live.

### Nezal files to port, in order

1. `lib/shiprocket-hmac.ts`, `lib/models/counter.ts`, `scripts/backfill-numeric-ids.ts`, `scripts/backfill-collection-numeric-ids.ts`
2. `lib/shiprocket-mapper.ts` (uses `lib/pricing.ts`, `lib/flashSale.ts`, `lib/product-packs.ts`)
3. `app/api/shiprocket/products/route.ts`, `app/api/shiprocket/collections/route.ts`
4. `lib/shiprocket-checkout.ts`, `app/api/shiprocket/initiate-checkout/route.ts`
5. `lib/shiprocket-checkout-urls.ts`, `components/shiprocket-checkout-assets.tsx`, `components/shiprocket-checkout-script.tsx`, `components/deferred-stylesheet.tsx`, `hooks/use-shiprocket-checkout.ts`
6. `lib/shiprocket-checkout-order.ts`, the order webhook route, `app/checkout/success/*`
7. `lib/shiprocket-webhooks.ts`, `scripts/resync-shiprocket-catalog.ts`
8. Tests: `tests/shiprocket-*.test.ts`

Optional, later: abandoned-cart resume, Meta tracking, WhatsApp, Fastrr customer records, COD payouts.

### Change these, do not copy them

- `lib/shiprocket.ts` has pickup location `"Nezal Mumbai Office"` and SKU prefix `NEZAL-` hardcoded.
- `lib/shiprocket-mapper.ts` has vendor `"Nezal Herbocare"` hardcoded.
- Fallback emails point to Nezal addresses.
- `[SR-ADHOC-DEBUG]` and payload logs print customer name, phone and address. Leave them out.
- Nezal's feeds use `skip`/`limit` without a sort, so products can repeat or go missing between pages.
- Nezal's webhook answers 200 even when saving fails, so recovery depends on logs. Store the raw payload first.
- The shipping login runs for each order. Cache the token, or failed logins can block the API user.

## 7. Ask Shiprocket

1. Please send the latest Custom Checkout API document.
2. Can InstaPeels use our existing company account, or does it need a separate Fastrr account and KYC?
3. Please issue checkout and catalogue webhook keys for instapeels.com. Are they the same pair?
4. Which `x-api-key` value will you send when calling our feeds?
5. Is `POST /api/v1/custom-platform-order/details` the correct order details API?
6. What are all possible values of `payment_status` and `payment_type`?
7. Do you retry the order webhook if our server is down? Is there a signature we can check?
8. Is there a staging environment for testing?
9. Will Fastrr orders create shipments automatically? If yes, our code must not create them too.
10. Please whitelist instapeels.com, and any staging domain.

## 8. Prompt for Claude Code (run inside the InstaPeels project)

> Read FASTRR_INTEGRATION.md. The Nezal project is at `<path to new-nezal>`; treat it as read-only reference.
> Do Phase 0 only: inspect this project and list how its product, size, price, cart, order and checkout
> code differs from Nezal. Then give me a file-by-file plan for Phase 1. Do not change any code yet, and do
> not print or copy any secret values.