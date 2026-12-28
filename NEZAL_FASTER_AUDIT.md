# Nezal Fastrr integration: audit of FASTERR_INTEGARTION.md against the code

Checked against the working tree at commit `dace437` (27 Dec 2026). No code was changed and no `.env` file was opened.

- The document's file name is `FASTERR_INTEGARTION.md`, misspelled twice. The prompt in its section 8 says `FASTRR_INTEGRATION.md`, so a Claude Code run in the InstaPeels project will not find the file unless it is renamed.
- **Not confirmed** marks anything the code alone cannot prove, such as Shiprocket's behaviour, production config or runtime timing.
- Tests: `tests/shiprocket-mapper-pricing.test.ts` and `tests/shiprocket-address.test.ts` pass. The five database-backed files (`shiprocket-checkout-order`, `shiprocket-initiate-checkout`, `shiprocket-payment-method`, `fastrr-customers`, `admin-users-fastrr`) could not run on this machine because MongoMemoryServer's `mongod` aborts (SIGABRT). That is a problem with this machine, not a code failure, but whether those tests pass is **Not confirmed**.

---

## 1. The full flow, traced through the code

### 1.1 Catalogue feeds (Shiprocket calls us)

| Step | Code |
|---|---|
| `GET /api/shiprocket/products?page&limit[&collection_id]` | [app/api/shiprocket/products/route.ts](app/api/shiprocket/products/route.ts) |
| Auth: `x-api-key` must equal `SHIPROCKET_CATALOG_API_KEY` (plain `!==`, not constant-time) | same file, line 26 |
| Query: `isActive: true, numericId: {$exists: true}`. `skip`/`limit` with **no `.sort()`**. `limit` has no upper bound | lines 36–66 |
| `collection_id` → `Collection.findOne({numericId})` → filters `Product.collectionSlug === collection.slug`. Unknown id → empty list | lines 42–58 |
| Mapping: `mapProductToShiprocket(product, flashSaleMap)` | [lib/shiprocket-mapper.ts](lib/shiprocket-mapper.ts) |
| Price: `resolveCurrentPrice()` from [lib/pricing.ts](lib/pricing.ts) (flash sale, size `discountPrice`, sale %). `compare_at_price` = full price only when discounted | mapper lines 37–45 |
| Variant id `numericId*1000 + sizeIndex`. A product with no sizes gets `numericId*1000`, the **same id as `sizes[0]`** of a sized product | mapper lines 23–27 |
| Hidden sizes and packs (`size.hidden === true`) are still listed, with `quantity: 0` | mapper line 63 |
| `vendor` = `company.name`, falling back to `"Nezal Herbocare"`. `tags` = `skinTypes + concerns` | mapper lines 109, 114 |
| `GET /api/shiprocket/collections` uses the same auth and paging, also unsorted | [app/api/shiprocket/collections/route.ts](app/api/shiprocket/collections/route.ts) |
| Collection: `body_html` = `tagline \|\| storyText`, `image.src` = `heroImage`, `published_at` = `createdAt` | mapper lines 129–139 |

### 1.2 Product and collection webhooks (we notify Shiprocket)

- [lib/shiprocket-webhooks.ts](lib/shiprocket-webhooks.ts) posts the mapped product **unwrapped**, the same object as one feed entry, to `${SHIPROCKET_WEBHOOK_BASE_URL or https://checkout-api.shiprocket.com}/wh/v1/custom/product`. Collections go to `/wh/v1/custom/collection`.
- Signing: `X-Api-Key` = `SHIPROCKET_CATALOG_WEBHOOK_API_KEY`, and `X-Api-HMAC-SHA256` = base64 HMAC of the exact body with `SHIPROCKET_CATALOG_WEBHOOK_SECRET` ([lib/shiprocket-hmac.ts](lib/shiprocket-hmac.ts)). Without credentials the call is skipped with a warning. It never throws.
- Places that send a notification (fire-and-forget, `void`):
  - Product create: [app/api/products/route.ts:217](app/api/products/route.ts#L217). Seed: [app/api/setup/products/route.ts:303](app/api/setup/products/route.ts#L303)
  - Product active toggle (PATCH) and full edit (PUT): [app/api/products/[id]/route.ts:96](app/api/products/[id]/route.ts#L96), [:284](app/api/products/[id]/route.ts#L284)
  - Collection sales: [lib/sale.ts](lib/sale.ts) lines 170, 214, 260, 285. Direct sale deliberately relies on the PUT route's notification.
  - Stock after a Fastrr order: [lib/shiprocket-checkout-order.ts:472](lib/shiprocket-checkout-order.ts#L472). After a Razorpay order: [app/api/razorpay/verify-payment/route.ts:166](app/api/razorpay/verify-payment/route.ts#L166)
  - Collection create and update: [app/api/admin/collections/route.ts:70](app/api/admin/collections/route.ts#L70), [app/api/admin/collections/[slug]/route.ts:99](app/api/admin/collections/[slug]/route.ts#L99), [:142](app/api/admin/collections/[slug]/route.ts#L142)
- **Never sent:** product DELETE ([app/api/products/[id]/route.ts:314](app/api/products/[id]/route.ts#L314), a hard `findByIdAndDelete`) and collection DELETE ([app/api/admin/collections/[slug]/route.ts:164](app/api/admin/collections/[slug]/route.ts#L164)).
- Bulk resync script: [scripts/resync-shiprocket-catalog.ts](scripts/resync-shiprocket-catalog.ts). Dry-run by default; `--send --confirm-db=<name>` sends.

### 1.3 Initiate checkout

1. Cart page: `initiateCheckout(event, items, "/checkout")` at [app/cart/page.tsx:468](app/cart/page.tsx#L468).
   Buy Now: `initiateCheckout(event, [item], "/checkout?buy-now=1", "/checkout/success/buy-now")` at [product-detail-client.tsx:562](app/shop/[company]/product/[id]/product-detail-client.tsx#L562).
2. [hooks/use-shiprocket-checkout.ts](hooks/use-shiprocket-checkout.ts) waits up to 8 s for `window.HeadlessCheckout`, then POSTs `{cartItems:[{productId, quantity, selectedSize:{size, sku}}], redirectPath, metaEventId, cartRef}` to `/api/shiprocket/initiate-checkout`. `cartRef` is sent for cart checkouts only.
3. [app/api/shiprocket/initiate-checkout/route.ts](app/api/shiprocket/initiate-checkout/route.ts) has no auth and no rate limit. It calls `initiateShiprocketCheckout()`, sends the Meta CAPI InitiateCheckout in `after()`, links the cart (`recordCartCheckout`) and returns `{token, orderId, tracking}`.
4. [lib/shiprocket-checkout.ts](lib/shiprocket-checkout.ts) does the following:
   - Re-reads each product.
   - Requires a `numericId`.
   - Matches the size by label (and sku if given), and rejects hidden sizes.
   - Checks stock.
   - Builds `variant_id` as a string.
   - Builds `redirect_url = NEXT_PUBLIC_SITE_URL (or http://localhost:3000) + redirectPath`. **`redirectPath` is not validated**; see risk R3.
   - Builds a 6-digit timestamp.
   - Signs with `SHIPROCKET_CHECKOUT_API_SECRET` and POSTs to `https://checkout-api.shiprocket.com/api/v1/access-token/checkout`.
   - Reads `result.token`, `result.expires_at` and `result.data.order_id`.
   - Logs the raw body as `"Shiprocket payload:"`. The body holds variant ids only, no PII.
5. Validation errors return 400. Shiprocket or config errors return 502. Either way the hook falls back to `router.push(fallbackPath)` and beacons the reason to [app/api/checkout-fallback/route.ts](app/api/checkout-fallback/route.ts), which only logs it.

### 1.4 Checkout popup

- Script and CSS URLs: [lib/shiprocket-checkout-urls.ts](lib/shiprocket-checkout-urls.ts). Production is `checkout-ui.shiprocket.com`. `SHIPROCKET_CHECKOUT_ENV=staging` switches to `customcheckoutfastrr.netlify.app`.
- Loaded only on `/cart` and product pages, through [components/shiprocket-checkout-assets.tsx](components/shiprocket-checkout-assets.tsx). That component does `react-dom` `preload` plus [components/shiprocket-checkout-script.tsx](components/shiprocket-checkout-script.tsx) (next/script afterInteractive) plus [components/deferred-stylesheet.tsx](components/deferred-stylesheet.tsx). It is used in [app/cart/layout.tsx](app/cart/layout.tsx) and [app/shop/[company]/product/[id]/layout.tsx](app/shop/[company]/product/[id]/layout.tsx).
- Abandoned-cart links (`?cart-resume-id=`) load the widget on any page through [components/shiprocket-cart-resume.tsx](components/shiprocket-cart-resume.tsx), mounted in [app/layout.tsx:149](app/layout.tsx#L149).
- Open: `window.HeadlessCheckout.addToCart(event, token, { fallbackUrl: origin + fallbackPath, isInitiatedFromApp: true })`.

### 1.5 Order webhook

- [app/api/shiprocket/order-webhook/[secret]/route.ts](app/api/shiprocket/order-webhook/[secret]/route.ts) checks the path secret against `SHIPROCKET_ORDER_WEBHOOK_SECRET` with `timingSafeEqual`.
  - Wrong secret → 401. Bad JSON → 400. No order id → 400.
  - Any other error → **200** `{ok:true, error:"internal_error_logged"}`, with the **full payload, PII included,** written to the log.
- It calls `upsertShiprocketCheckoutOrder(payload, "webhook")` in [lib/shiprocket-checkout-order.ts](lib/shiprocket-checkout-order.ts):
  - **Ids:** `platformOrderId` = `order_id`, falling back to `platform_order_id`. `fastrrOrderId` = numeric `fastrr_order_id`.
  - **Payment:** `classifyCheckoutPayment` returns failed, cod, paid or pending. The matching is case-insensitive against guessed sets of values. The full list of values Shiprocket sends is **Not confirmed**.
  - **Create:** an atomic `findOneAndUpdate` upsert with `$setOnInsert`, backed by the partial unique indexes in [lib/models/order.ts:254-264](lib/models/order.ts#L254-L264). Items, address and totals are written **only on insert**.
  - **Line items:** each `variant_id` is reversed (`/1000`, `%1000`), the product looked up by `numericId`, and the price **recomputed from the current catalogue**. `totalAmount` comes from the payload's `total_amount_payable`. The two are never compared.
  - **Existing order:** `applyPaymentTransition` only moves forward: pending/failed → completed, pending → processing, pending → failed.
  - **Paid or COD:** runs `convertCartForCheckout`, then `finalizeConfirmedOrder`, then `saveFastrrCustomer`.

### 1.6 Success page

- `/checkout/success` ([page.tsx](app/checkout/success/page.tsx)) and `/checkout/success/buy-now` ([buy-now/page.tsx](app/checkout/success/buy-now/page.tsx)) both render [checkout-success.tsx](app/checkout/success/checkout-success.tsx).
- `oid` is checked against `/^[A-Za-z0-9_-]{1,64}$/`. The order is looked up by `shiprocketPlatformOrderId`, or by numeric `shiprocketOrderId`.
- If the order is not confirmed and not failed, the page calls `syncShiprocketCheckoutOrderFromApi(oid)`:
  - It POSTs `{order_id, timestamp}`, signed with the checkout secret, to `SHIPROCKET_CHECKOUT_ORDER_DETAILS_URL` (default `/api/v1/custom-platform-order/details`; the endpoint is **Not confirmed**).
  - It is throttled to once per 4 s per oid, in memory, per process.
  - It upserts through the same function the webhook uses.
- Page states come from the server-side order. `ost` is trusted only in the negative direction, with one exception, R10.
  - The page polls with `<meta refresh>` every 3 s, 10 tries at most.
  - Confirmed orders: cart conversion (not for Buy Now), the browser Meta Purchase and a server CAPI Purchase sent once (`metaPurchaseSentAt` claim).

### 1.7 Stock update, shipment and emails (`finalizeConfirmedOrder`)

- **One-time claim:** sets `checkoutFinalizedAt` to now where it `$exists` and is null. Orders from before the refactor have no such field and are never claimed.
- **Stock:**
  - Finds the size by **label** (`s.size === item.selectedSize.size`), not by the variant index.
  - Decrements with `$inc`, with no floor, so stock can go negative. Short stock only flags `needsReview`.
  - Then notifies Shiprocket of the new stock.
- **Shipment:**
  - `createShiprocketOrderForOrder()` in [lib/shiprocket.ts](lib/shiprocket.ts) logs in to `https://apiv2.shiprocket.in/v1/external/auth/login` with `SHIPROCKET_EMAIL`/`SHIPROCKET_PASSWORD`. The token is **cached in memory for 9 days per process**.
  - It POSTs to `/orders/create/adhoc` with `pickup_location: "Nezal Mumbai Office"`. COD or Prepaid comes from `resolveShiprocketPaymentMethod`. The COD fee is folded into `shipping_charges`.
  - The result is saved to `shiprocketLogisticsOrderId`, `shiprocketShipmentId`, `awbCode` and `trackingUrl`. On failure the code sets `shippingStatus: "needs_attention"` and flags the order.
- **WhatsApp:** `sendOrderConfirmationWhatsApp`, fire-and-forget ([lib/whatsapp-order.ts](lib/whatsapp-order.ts)).
- **Emails** through [lib/email.tsx](lib/email.tsx) → [lib/mailer.ts](lib/mailer.ts) (nodemailer) with templates from [lib/email-templates.ts](lib/email-templates.ts):
  - Customer: skipped for `<phone>@fastrr.com` placeholders and for orders with zero items.
  - Admin: sent to `GMAIL_EMAIL`, falling back to `"nezal@gmail.com"`.
- All of this runs **inside the webhook request**, before the response.

---

## 2. What the document gets wrong, leaves out or has out of date

### Wrong

| # | Document says | Code says |
|---|---|---|
| W1 | §6: "The shipping login runs for each order. Cache the token." | The token **is** cached in memory for 9 days ([lib/shiprocket.ts:272-313](lib/shiprocket.ts#L272-L313)). The real gaps: the cache is per PM2 worker, it is lost on restart, and a revoked token is **not refreshed on 401**. Calls fail until the 9 days run out or the process restarts. |
| W2 | §5: `SHIPROCKET_PICKUP_PINCODE` is needed "only if our code creates shipments" | It is read only by `getShippingRate()` ([lib/shiprocket.ts:537](lib/shiprocket.ts#L537)). Shipment creation uses the **hardcoded** `pickup_location: "Nezal Mumbai Office"` ([lib/shiprocket.ts:399](lib/shiprocket.ts#L399)). |
| W3 | §8 prompt: "Read FASTRR_INTEGRATION.md" | The file is `FASTERR_INTEGARTION.md`. |
| W4 | §6 "Optional, later: abandoned-cart resume, Meta tracking, WhatsApp, Fastrr customer records" | These are **hard imports** of the core files. `lib/shiprocket-checkout-order.ts` imports `whatsapp-order`, `meta-capi`, `meta-purchase`, `fastrr-customers`, `cart-server` and `cod-status`. The initiate route imports `meta-capi` and `cart-server`. The hook imports `facebook-pixel` and `cart-sync`. `app/layout.tsx` mounts the cart-resume component. They have to be ported or stubbed out before the core flow compiles. |

### Missing

| # | Missing item | Where |
|---|---|---|
| M1 | Env vars not listed in §5: `SHIPROCKET_CHECKOUT_ENV` (staging switch), `SHIPROCKET_WEBHOOK_BASE_URL`, `SHIPROCKET_CHECKOUT_ORDER_DETAILS_URL`, `SHIPROCKET_FALLBACK_EMAIL`, `GMAIL_EMAIL` (admin order email), and the mailer vars (`SMTP_HOST/PORT/USER/PASS`, `GMAIL_APP_PASSWORD`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO`, `EMAIL_MESSAGE_ID_DOMAIN`), `MONGODB_URI` | shiprocket-checkout-urls.ts, shiprocket-webhooks.ts, shiprocket-checkout-order.ts:648 and :551, shiprocket.ts:160, mailer.ts:50-122 |
| M2 | Staging widget URLs (`customcheckoutfastrr.netlify.app`) | [lib/shiprocket-checkout-urls.ts](lib/shiprocket-checkout-urls.ts) |
| M3 | Buy Now uses a second success route, `/checkout/success/buy-now`, which leaves the saved cart alone | [app/checkout/success/buy-now/page.tsx](app/checkout/success/buy-now/page.tsx) |
| M4 | The order-details call body (`{order_id, timestamp}`), its 8 s timeout, the per-oid 4 s throttle, and the check that the response is for the same oid | [lib/shiprocket-checkout-order.ts:640-738](lib/shiprocket-checkout-order.ts#L640-L738) |
| M5 | Missing from the port list in §6: `app/api/checkout-fallback/route.ts` (the hook beacons to it), `components/shiprocket-cart-resume.tsx`, `lib/shiprocket-address.ts` (imported by `lib/shiprocket.ts`), `lib/fastrr-email.ts`, `app/api/shiprocket/order-webhook/[secret]/route.ts` (named only as "the order webhook route"), and the success-page UI components (`clear-cart-on-success`, `clear-buy-now-on-success`, `meta-purchase-tracker`, `order-summary-totals`) | — |
| M6 | A product without sizes has variant id `numericId*1000`, the same as `sizes[0]` of a sized product. Which one is meant is decided from the product's **current** `sizes[]`. | mapper lines 25–27, checkout-order lines 48–76 |
| M7 | Product and collection **deletes** do not notify Shiprocket, so a deleted product stays buyable at Shiprocket's last price and stock. §4 warns against deleting sizes but not products. | [app/api/products/[id]/route.ts:314](app/api/products/[id]/route.ts#L314) |
| M8 | Fastrr sends `<phone>@fastrr.com` when the customer skips email. Nezal stores it, sends no customer email to it, and creates a User from it. | [lib/fastrr-email.ts](lib/fastrr-email.ts), [lib/fastrr-customers.ts](lib/fastrr-customers.ts) |
| M9 | Order fields not in §4: `metaPurchaseSentAt`, `codTracking`, `shiprocketShipmentId`, `awbCode`, `courierName`, `trackingUrl`, `shippingStatus`, `shiprocketError`, `gstPercent/taxableValue/gstAmount` per line, `totalTaxableValue`, `totalGstAmount`. The numeric unique index is partial and scoped to `paymentMethod: "shiprocket_checkout"`. | [lib/models/order.ts](lib/models/order.ts) |
| M10 | Coupons apply inside Fastrr. Nezal keeps `coupon_codes[0]` as a record only and does **not** redeem or count it against its own Coupon collection, so InstaPeels coupons must be set up in the Fastrr dashboard. | [lib/shiprocket-checkout-order.ts:390-392](lib/shiprocket-checkout-order.ts#L390-L392) |
| M11 | Webhook HTTP behaviour: 401 for a bad secret, 400 for bad JSON or a missing id, 200 for everything else. | webhook route |
| M12 | `tags` come from Nezal's `skinTypes` and `concerns`. `product_type` comes from the category, `vendor` from the company. | mapper line 109–114 |
| M13 | GST is split per line from `product.gstPercent`. Shipment items take `hsn`, `gstPercent` and per-size weight and dimensions (defaults 0.3 kg, 10×10×10). | checkout-order lines 338–348, shiprocket.ts lines 90–106 |

### Outdated or imprecise

| # | Item |
|---|---|
| O1 | §6 says the debug logs print customer data. The places are [lib/shiprocket.ts](lib/shiprocket.ts) (`[SR-ADHOC-DEBUG] REQUEST … body=`, `"Full payload"`, `"Order items with dimensions"`, `RESPONSE … body=`), [lib/shiprocket-checkout-order.ts](lib/shiprocket-checkout-order.ts) lines 232–240 and 436–440, and the webhook error log. That last one, [order-webhook route:79-83](app/api/shiprocket/order-webhook/[secret]/route.ts#L79-L83), dumps the **whole payload** with name, phone, email and address, and the document does not list it. |
| O2 | §1.5 says side effects run "once only". True only in part: the claim is set **before** stock, shipment and emails run, so a crash or timeout midway leaves them half done and nothing retries them (R6). |
| O3 | §3: the order-details endpoint is marked unconfirmed. The code also lets you override it with `SHIPROCKET_CHECKOUT_ORDER_DETAILS_URL`, which the document does not mention. |
| O4 | The comment at the top of the webhook route says to register the URL under `https://nezalherbocare.com/...`. Correct for Nezal, but copying it as-is would point InstaPeels at the wrong domain. |

Confirmed as correct in the document: the endpoints, the headers and HMAC, the snake_case `redirect_url`, the 6-digit timestamp, the `result` envelope, the feed field shapes, the `numericId` counter, the variant formula, hidden sizes sent with stock 0, the unique partial indexes, `skip`/`limit` without a sort, the webhook answering 200 on internal errors, and the hardcoded vendor, pickup location and SKU prefix.

---

## 3. Port classification per file

**Copy as is** means it can be copied unchanged. **Needs changes** means it is portable logic with Nezal-specific parts to edit. **Nezal-only** means InstaPeels should rewrite it or use its own version; copy only the pattern.

### Core flow

| File | Verdict | Local imports | npm / built-ins | What to change |
|---|---|---|---|---|
| [lib/shiprocket-hmac.ts](lib/shiprocket-hmac.ts) | Copy as is | — | `crypto` | — |
| [lib/models/counter.ts](lib/models/counter.ts) | Copy as is | — | `mongoose` | `returnDocument` needs a recent Mongoose (repo runs 9.8.1) |
| [scripts/backfill-numeric-ids.ts](scripts/backfill-numeric-ids.ts), [scripts/backfill-collection-numeric-ids.ts](scripts/backfill-collection-numeric-ids.ts) | Needs changes | `../lib/db`, `../lib/models/product` or `collection`, `../lib/models/counter` | `dotenv/config`, `mongoose`; run with `tsx` (not in package.json; **Not confirmed** how Nezal ran them) | Model paths. They load `.env` through dotenv. Add a dry-run mode. |
| [lib/shiprocket-mapper.ts](lib/shiprocket-mapper.ts) | Needs changes | `@/lib/pricing`, `@/lib/flashSale` (type), `@/lib/product-packs` | — | Vendor fallback, `tags` source, field names (`name`, `slug`, `sizes[].size/stock/sku/weight`, `image/images`, `company`, `category`, `isActive`, collection `tagline/storyText/heroImage`) |
| [lib/pricing.ts](lib/pricing.ts) | Nezal-only | `@/lib/flashSale`, `@/lib/product-packs` | — | Swap in InstaPeels' single price function |
| [lib/flashSale.ts](lib/flashSale.ts) | Nezal-only | `@/lib/models/flashsale` | — | Remove, or swap in InstaPeels' sale logic |
| [lib/product-packs.ts](lib/product-packs.ts) | Nezal-only | — | — | Only `isHiddenSize()` is needed |
| [app/api/shiprocket/products/route.ts](app/api/shiprocket/products/route.ts) | Needs changes | `@/lib/db`, `@/lib/models/product`, `@/lib/models/collection`, `@/lib/shiprocket-mapper`, `@/lib/flashSale` | `next/server` | Add `.sort({numericId:1})`, cap `limit`, use a constant-time key compare, make the collection relation fit InstaPeels |
| [app/api/shiprocket/collections/route.ts](app/api/shiprocket/collections/route.ts) | Needs changes | `@/lib/db`, `@/lib/models/collection`, `@/lib/shiprocket-mapper` | `next/server` | Same: sort and cap |
| [lib/shiprocket-checkout.ts](lib/shiprocket-checkout.ts) | Needs changes | `@/lib/models/product`, `@/lib/shiprocket-mapper`, `@/lib/shiprocket-hmac`, `@/lib/flashSale`, `@/lib/pricing`, `@/lib/product-packs` | — | Validate `redirectPath` (R3), remove the `"Shiprocket payload:"` log, share the timestamp helper, size matching |
| [app/api/shiprocket/initiate-checkout/route.ts](app/api/shiprocket/initiate-checkout/route.ts) | Needs changes | `@/lib/db`, `@/lib/shiprocket-checkout`, `@/lib/meta-capi`, `@/lib/cart-server` | `next/server` (`after`, Next 15+) | Remove or replace Meta CAPI and the server cart link. Add a rate limit. |
| [lib/shiprocket-checkout-urls.ts](lib/shiprocket-checkout-urls.ts) | Copy as is | — | — | — |
| [components/shiprocket-checkout-assets.tsx](components/shiprocket-checkout-assets.tsx) | Copy as is | `@/components/deferred-stylesheet`, `@/components/shiprocket-checkout-script`, `@/lib/shiprocket-checkout-urls` | `react-dom` (`preload`, React 19) | Must be a server component (reads a server-only env var) |
| [components/shiprocket-checkout-script.tsx](components/shiprocket-checkout-script.tsx) | Copy as is | — | `next/script` | — |
| [components/deferred-stylesheet.tsx](components/deferred-stylesheet.tsx) | Copy as is | — | `react` | — |
| [components/shiprocket-cart-resume.tsx](components/shiprocket-cart-resume.tsx) | Copy as is (if abandoned-cart resume is wanted) | `@/components/deferred-stylesheet`, `@/components/shiprocket-checkout-script` | `react` | Mounted from `app/layout.tsx` |
| [hooks/use-shiprocket-checkout.ts](hooks/use-shiprocket-checkout.ts) | Needs changes | `@/hooks/use-toast`, `@/lib/store/cart-store` (type), `@/lib/store/cart-sync`, `@/lib/facebook-pixel` | `react`, `next/navigation`; toast is shadcn (`@radix-ui/react-toast`) | Cart item type, `ensureCartRef`, pixel, toast |
| [app/api/checkout-fallback/route.ts](app/api/checkout-fallback/route.ts) | Copy as is | — | `next/server` | — |
| [lib/shiprocket-checkout-order.ts](lib/shiprocket-checkout-order.ts) | Needs changes (heavy) | `@/lib/db`, `@/lib/models/order`, `product`, `user`, `@/lib/flashSale`, `@/lib/pricing`, `@/lib/email`, `@/lib/email-templates`, `@/lib/shiprocket-webhooks`, `@/lib/shiprocket`, `@/lib/whatsapp-order`, `@/lib/shiprocket-mapper`, `@/lib/shiprocket-hmac`, `@/lib/meta-capi`, `@/lib/meta-purchase`, `@/lib/fastrr-customers`, `@/lib/product-packs`, `@/lib/cart-server`, `@/lib/cod-status` | — | Strip optional imports, admin email fallback, debug logs, stock by variant index, raw payload store, retryable finalization; see section 5 |
| [app/api/shiprocket/order-webhook/[secret]/route.ts](app/api/shiprocket/order-webhook/[secret]/route.ts) | Needs changes (small) | `@/lib/shiprocket-checkout-order` | `crypto`, `next/server` | Store the raw payload before processing, stop logging PII, update the domain comment |
| [app/checkout/success/page.tsx](app/checkout/success/page.tsx), [buy-now/page.tsx](app/checkout/success/buy-now/page.tsx) | Copy as is | `./checkout-success` | — | — |
| [app/checkout/success/checkout-success.tsx](app/checkout/success/checkout-success.tsx) | Needs changes | `@/components/ui/button`, `@/lib/db`, `@/lib/models/order`, `@/lib/models/product`, `@/lib/config`, `@/components/clear-cart-on-success`, `@/components/clear-buy-now-on-success`, `@/components/meta-purchase-tracker`, `@/components/order-summary-totals`, `@/lib/size-label`, `@/lib/shiprocket-checkout-order`, `@/lib/meta-capi`, `@/lib/meta-purchase`, `@/lib/fastrr-customers`, `@/lib/cart-server` | `lucide-react`, `next/link`, `next/image`, `next/headers`, `next/server` | Nezal colours (`#1e3a28`, `#1e6636`, `#f7faf7` and others, inline), `BRAND`, the "Payment received" copy (R10), Meta, cart |
| [lib/shiprocket-webhooks.ts](lib/shiprocket-webhooks.ts) | Copy as is (if the mapper is kept) | `@/lib/shiprocket-mapper`, `@/lib/shiprocket-hmac`, `@/lib/flashSale` | — | Only the flash-sale lookup |
| [scripts/resync-shiprocket-catalog.ts](scripts/resync-shiprocket-catalog.ts) | Needs changes | `@/lib/models/product`, `company`, `category`, `@/lib/flashSale`, `@/lib/shiprocket-mapper`, `@/lib/shiprocket-webhooks` | `mongoose`, run with `npx tsx@4.19.2` | The "old price" comparison is Nezal-specific; the usage notes are for PowerShell |
| [lib/shiprocket.ts](lib/shiprocket.ts) | Needs changes (only if our code creates shipments) | `@/lib/models/order`, `@/lib/models/product`, `@/lib/shiprocket-address` | — | Pickup location, SKU prefix, fallback email, debug logs, token refresh on 401, box sizing |
| [lib/shiprocket-address.ts](lib/shiprocket-address.ts) | Copy as is | — | — | Mumbai appears only in comments and examples |
| [lib/fastrr-email.ts](lib/fastrr-email.ts) | Copy as is | — | — | — |
| [lib/fastrr-customers.ts](lib/fastrr-customers.ts) | Nezal-only (optional) | `@/lib/models/user`, `@/lib/models/order`, `@/lib/imported-users`, `@/lib/fastrr-email` | — | Depends on Nezal's User and imported-user model |

### Supporting files that are Nezal-only (copy the pattern, not the file)

| File | Why |
|---|---|
| [lib/models/order.ts](lib/models/order.ts), [lib/models/product.ts](lib/models/product.ts), [lib/models/collection.ts](lib/models/collection.ts) | Copy only the Fastrr fields and the two partial unique indexes (order.ts lines 254–264), plus `numericId: {unique, sparse}` |
| [lib/config.ts](lib/config.ts) | The `BRAND` constant: all Nezal |
| [lib/email.tsx](lib/email.tsx), [lib/mailer.ts](lib/mailer.ts), [lib/email-templates.ts](lib/email-templates.ts) | Nezal branding and copy; nodemailer setup |
| [lib/cart-server.ts](lib/cart-server.ts), `lib/store/cart-store`, `lib/store/cart-sync` | Nezal's server cart mirror (uses `next-auth`, `zustand`) |
| [lib/meta-capi.ts](lib/meta-capi.ts), [lib/meta-purchase.ts](lib/meta-purchase.ts), [lib/facebook-pixel.ts](lib/facebook-pixel.ts) | Meta tracking (optional) |
| [lib/whatsapp-order.ts](lib/whatsapp-order.ts), [lib/cod-status.ts](lib/cod-status.ts) | ScaleChat WhatsApp and COD tracking (optional) |
| [lib/db.ts](lib/db.ts) | Imports Nezal models; InstaPeels has its own connection |

### npm packages the flow needs

`next` (repo `^16.0.1`, installed 16.2.12; uses `after`, async `params`/`searchParams`, `next/script`), `react` and `react-dom` `^19.2.0` (`preload`), `mongoose` (**`"latest"`, unpinned**; installed 9.8.1), `nodemailer` (**`"latest"`**), `lucide-react` (success page), `@radix-ui/react-toast` (toast in the hook). Also `zustand` and `next-auth` if the cart and session parts are ported. Dev: `dotenv`, `vitest`, `mongodb-memory-server` (tests), `tsx` (scripts; not in package.json). No Shiprocket SDK is used; everything is `fetch` plus Node `crypto`.

---

## 4. Hardcoded Nezal values

| Value | File:line |
|---|---|
| Vendor fallback `"Nezal Herbocare"` | [lib/shiprocket-mapper.ts:109](lib/shiprocket-mapper.ts#L109) |
| Pickup location `"Nezal Mumbai Office"` | [lib/shiprocket.ts:399](lib/shiprocket.ts#L399) |
| SKU fallback prefix `NEZAL-<productId>` | [lib/shiprocket.ts:97](lib/shiprocket.ts#L97) |
| Shipment email fallback `orders@nezalherbocare.com` (after `SHIPROCKET_FALLBACK_EMAIL`) | [lib/shiprocket.ts:160](lib/shiprocket.ts#L160) |
| Admin order email fallback `nezal@gmail.com` (after `GMAIL_EMAIL`) | [lib/shiprocket-checkout-order.ts:551](lib/shiprocket-checkout-order.ts#L551) |
| Webhook URL in a comment, `https://nezalherbocare.com/api/shiprocket/order-webhook/...` | [order-webhook route:15](app/api/shiprocket/order-webhook/[secret]/route.ts#L15) |
| `BRAND`: name `Nezal`, legal name `Nezal Herbocare Private Limited`, registered address (Kandivali East, Mumbai 400101), domain `https://nezalherbocare.com`, support email `info@nezalherbocare.com`, phone `+917710076400`, WhatsApp `7710076400`, Instagram and Facebook URLs | [lib/config.ts:2-20](lib/config.ts#L2-L20). Used by the success page (support email, phone, Meta `eventSourceUrl`), the mailer and the templates |
| Mail "from" name `"Nezal Herbocare"` | [lib/mailer.ts:20](lib/mailer.ts#L20) |
| Email logo `nezallogo.png`, alt `"Nezal Herbocare"`; subjects "Your Nezal order … is confirmed" and others; admin footer "Nezal Order Management System" | [lib/email-templates.ts:80](lib/email-templates.ts#L80), 400, 433, 473, 506, 544–620, 988 |
| Admin email subject `🚨 NEW ORDER (Shiprocket)` / `⚠️ NEEDS REVIEW` (generic, but the format is Nezal's) | [lib/shiprocket-checkout-order.ts:552-554](lib/shiprocket-checkout-order.ts#L552-L554) |
| Nezal colours, inline (`#1e3a28`, `#1e6636`, `#6b7c70`, `#f7faf7`, `#e0f0e4` and others) | [app/checkout/success/checkout-success.tsx](app/checkout/success/checkout-success.tsx) throughout |
| Product tags from Nezal's taxonomy (`skinTypes`, `concerns`) | [lib/shiprocket-mapper.ts:114](lib/shiprocket-mapper.ts#L114) |
| Default weight 0.3 kg and box 10×10×10 cm (Nezal product defaults) | mapper lines 53, 78; [lib/shiprocket.ts:100-104](lib/shiprocket.ts#L100-L104) |
| Default country `"India"`; `+91` phone handling | [lib/shiprocket.ts:164](lib/shiprocket.ts#L164); `sanitizePhone` (3 copies) |
| Tracking URL host `https://shiprocket.co/tracking/` (Shiprocket's, not Nezal's; listed so it gets checked) | [lib/shiprocket-checkout-order.ts:494](lib/shiprocket-checkout-order.ts#L494) |

No secrets are hardcoded in the integration files. All keys come from `process.env`.

---

## 5. Bugs and risks not to carry over

High first.

| # | Risk | Where | What to do in InstaPeels |
|---|---|---|---|
| R1 | **A paid order can be lost to logs only.** Any error other than a missing id returns 200, so Shiprocket does not retry; the payload exists only in the log line. | webhook route 77–84 | Save the raw payload first (an inbox collection keyed by order id), answer 200 once it is stored, process from there, and alert on failure. |
| R2 | **`orderNumber` collision loses the order.** `ORD-${Date.now()}-${rand 0–999}` is unique-indexed. A collision raises 11000, the code reads it as a lost race, `findOne(filter)` returns nothing, it rethrows, and R1 applies. | checkout-order 194–208, 380 | Use a counter or retry on an `orderNumber` collision specifically. |
| R3 | **Open redirect in `redirect_url`.** `redirectPath` from the client is appended to the site URL unchecked. `"@evil.com/x"` gives `https://nezalherbocare.com@evil.com/x`, whose host is evil.com. Whether Shiprocket rejects domains it has not whitelisted is **Not confirmed**. | lib/shiprocket-checkout.ts 160–161; initiate route 45 | Allow only `/checkout/success` and `/checkout/success/buy-now`. |
| R4 | **Line prices vs amount paid.** Items are re-priced from the catalogue when the webhook arrives; `totalAmount` comes from Shiprocket. If a sale starts or ends between checkout and webhook, the items disagree with the total, and the shipment `sub_total` (goods at the current price) can differ from what was charged. Nothing compares the two. | checkout-order 335–336, 386; shiprocket.ts 168–188 | Use Shiprocket's line prices if the payload has them (**Not confirmed** that it does). Otherwise flag `needsReview` when the sums disagree. |
| R5 | **The order is frozen at the first payload.** `$setOnInsert` writes items, address and totals once. If the first delivery or pull is pending or partial, later complete payloads only move the status forward. Whether Shiprocket sends partial payloads is **Not confirmed**. | checkout-order 195–214, 241–275 | Update the details while the order is unfinalized. |
| R6 | **Finalization is claim-first with no retry.** `checkoutFinalizedAt` is set before stock, shipment and email. A crash, deploy or timeout midway leaves a confirmed order with no shipment and no email, and it is never claimed again. | checkout-order 429–440 | Track each step (`stockAppliedAt`, `shipmentCreatedAt`, `emailsSentAt`) and add a retry job. |
| R7 | **Slow work inside the webhook request.** The shipping login, shipment creation, two emails and stock notifications all run before the response. A Shiprocket webhook timeout or retry policy is **Not confirmed**. | checkout-order 220–230 | Store, acknowledge, then do the work in the background (`after()` or a queue) behind the idempotent claim. |
| R8 | **Stock is decremented by size label, not by variant index**, can go negative, and is never restored on cancellation (no restock code found anywhere). | checkout-order 448–466 | Use the index decoded from `variant_id`, guard with `stock >= qty`, restock on cancel and notify Shiprocket. |
| R9 | **Stock is out of sync with other order paths (pre-existing, outside Fastrr).** Razorpay lowers `product.stock` even for sized items (`sizes[].stock` stays the same). No stock decrement was found for own-checkout COD or CCAvenue. The Fastrr feed sends `sizes[].stock`, so Shiprocket's stock drifts. | [razorpay/verify-payment/route.ts:157-161](app/api/razorpay/verify-payment/route.ts#L157-L161); [app/api/orders/route.ts](app/api/orders/route.ts) and [ccavenue/response/route.ts](app/api/ccavenue/response/route.ts) have no `$inc` on stock | One stock function for every order path. |
| R10 | **The success page trusts `ost=SUCCESS` once polling runs out.** After 10 tries with no order, it says "Payment received — we'll email your confirmation". Anyone can type that URL. | checkout-success 124–126, 215–229 | Neutral copy: "We're still confirming your payment". |
| R11 | **Product and collection deletes are not sent to Shiprocket.** The deleted item stays buyable, and the webhook then creates an order with no items. | products/[id] DELETE, collections/[slug] DELETE | Soft-delete (`isActive:false`, notify with status draft and stock 0), never hard-delete. |
| R12 | **Unsorted, unbounded feed paging.** `skip`/`limit` with no sort can repeat or skip products. `limit` has no cap. A negative `page` gives a negative skip and a 500. | products and collections routes | Sort by `numericId`, clamp `page ≥ 1` and `1 ≤ limit ≤ 250`. |
| R13 | **Customer data in logs.** `[SR-ADHOC-DEBUG]` request and response bodies, `"Full payload"`, `"Order items with dimensions"`, and the full webhook payload on error. | shiprocket.ts 78, 110, 131, 192, 279–297, 456–491; checkout-order 232–240, 436–440; webhook 79–83 | Log ids and status only. |
| R14 | **Variant id `N*1000` means two things.** It is either a product's no-size default or its `sizes[0]`, decided from today's `sizes[]`. Adding sizes to a product that had none, or reordering, deleting or inserting sizes, silently changes what an existing id means (a cart in Shiprocket, an in-flight order). | mapper 25–27; checkout-order 54–76 | Store a fixed `variantId` on each size and on the default. |
| R15 | **Shipping token not refreshed on 401.** The cache lasts 9 days per process; a revoked or expired token fails every call until restart. Each PM2 worker logs in separately. | shiprocket.ts 272–313 | Clear the cache and retry once on 401; cache in Redis if there are several workers. |
| R16 | **The shipment may be created twice.** Nezal creates a logistics order for every Fastrr order. If Fastrr also creates one automatically, you get duplicates. **Not confirmed**: this is question 9 in the document. | checkout-order 483–505 | Confirm with Shiprocket before porting `lib/shiprocket.ts`. |
| R17 | **Guessed payment classification.** The `payment_status` sets and the COD regex are guesses. Anything unknown becomes "pending" and never confirms. **Not confirmed**. | checkout-order 83–109 | Get the full list from Shiprocket and alert on unknown values. |
| R18 | **Webhook auth is a secret in the URL path**, which ends up in proxy and access logs. There is no signature check. | webhook route | Keep the secret, but scrub it from access logs and ask Shiprocket whether HMAC is available. |
| R19 | **`initiate-checkout` is open.** No rate limit; each call makes a signed Shiprocket request and queues a Meta event. | initiate route | Rate-limit by IP or session. |
| R20 | **Success page as an oracle.** Anyone who knows an `oid` sees the order's items and email and starts a Shiprocket pull. The throttle is in memory, per process. | checkout-success 22–26, 114–117; checkout-order 711–726 | Hide the email partly; use a shared throttle. |
| R21 | **Unpinned dependencies.** `mongoose`, `nodemailer`, `next-auth` and `zustand` are on `"latest"`. | package.json | Pin exact versions. |
| R22 | **Duplicated helpers.** `formatShiprocketTimestamp` (checkout.ts 35, checkout-order 636) and `sanitizePhone` (3 copies). | — | One shared module each. |
| R23 | **Coupons are not counted.** Fastrr coupon use never touches the local Coupon collection, so usage limits there do not apply. | checkout-order 390–392 | Manage coupons only in Fastrr, or record usage from the webhook. |
| R24 | **The `checkoutFinalizedAt` legacy gate.** Orders without the field are never finalized. That is intended for Nezal's pre-refactor orders. If InstaPeels' schema leaves the field out on insert, no order will ever finalize. | checkout-order 429–434 | Always write `checkoutFinalizedAt: null` on insert (Nezal does, at line 412). |
