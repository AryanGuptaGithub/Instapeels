# InstaPeels × Shiprocket Fastrr checkout: analysis and plan

Prepared 27 Dec 2026 against InstaPeels commit `201a081` (branch `main`, clean) and the Nezal reference at commit `dace437`.

**Status (27 Dec 2026):** your decisions are recorded in section 6. Phase 0.5 (security fixes) is done on branch `fix/security-before-fastrr`, committed locally and not pushed. Phase 1 has not started. No `.env` file was opened. Nezal was read and never written to.

Notes on the inputs:

- The two reference docs in this repo are named `FASTERR_INTEGRATION.md` and `NEZAL_FASTER_AUDIT.md`, not `FASTRR_INTEGRATION.md` / `NEZAL_FASTRR_AUDIT.md`. Both were read.
- `D:\Aryan Project\new-nezal` is a Windows path and does not exist on this Mac. I used the local copy at `/Users/apple/Desktop/Aryan/new-nezal` instead. Its commit is `dace437`, the same commit the audit was written against.
- I could not see production data, because the database URI is in `.env`. Section 4 therefore lists the gaps the schema allows. It also gives read-only queries for you to run to get the real counts.
- **Not confirmed** marks anything the code alone cannot prove.

---

## 1. The project

| Area | What InstaPeels uses | Evidence |
|---|---|---|
| Framework | **Next.js 16** (locked 16.0.8, range `^16.0.1`), React 19.2.1, TypeScript 5 | `package.json`, `package-lock.json` |
| Router | **App Router** (`app/`). Route handlers in `app/api/**/route.ts`. Next 16 `proxy.ts` instead of `middleware.ts` | `proxy.ts` |
| Build | `typescript.ignoreBuildErrors: true`, so type errors do not fail the build. `images.unoptimized: true`. Rewrites send `/uploads`, `/arrivals`, `/blogs`, `/carousel`, `/fonts`, `/shop-by-concern` to `/api/serve-files/...` | `next.config.mjs` |
| Database | **MongoDB via Mongoose** (locked 9.0.1, range `"latest"`). Single cached connection from `MONGODB_URI` | `lib/db.ts`, `lib/models/*` |
| Auth | **next-auth v4** (4.24.13), Credentials provider (email + bcrypt password), JWT sessions, `role: user/admin` on the token. Email OTP on signup and password reset | `app/api/auth/[...nextauth]/route.ts`, `lib/otp.ts`, `lib/EmailOtp.ts` |
| Route guard | `proxy.ts` sends any visitor without a session to `/` for `/profile/*`, `/admin/*` **and `/checkout/*`**. Non-admins on `/admin/*` also go to `/` | `proxy.ts` |
| State | **Zustand 5** cart, persisted to `localStorage` (`cart-storage`). No server cart | `lib/store/cart-store.ts` |
| UI | Tailwind 4 + shadcn/Radix components, `lucide-react`, toast (`hooks/use-toast.ts`) | `components/ui/*` |
| Payments | **Razorpay** (standard checkout.js) and **COD**. Admin toggles in `PaymentSettings` | `app/api/razorpay/*`, `lib/models/payment-settings.ts` |
| Email | **nodemailer over Gmail** (`GMAIL_EMAIL` + `GMAIL_APP_PASSWORD`). HTML templates in one file | `lib/email.tsx` |
| Analytics | GTM `GTM-KTP32WN`, Google Ads `AW-602275335` (conversion on order success), Meta Pixel `997663834042843` (browser only; no server CAPI) | `app/layout.tsx`, `lib/facebook-pixel.ts`, `app/order-success/[id]/page.tsx` |
| Uploads | Files go to `public/<folder>/` on local disk. URLs are saved as **relative paths** (`/uploads/x.jpg`) | `app/api/upload/route.ts` |
| Hosting | A **CyberPanel server** running `next start` (port 3004 from `package.json`). `IMAGE_ERROR_ON_PRODUCTION.md` describes it. The domain is `https://instapeels.com` (fallback in `app/layout.tsx`); `care.instapeels.com` is also allowed for images | `IMAGE_ERROR_ON_PRODUCTION.md`, `next.config.mjs` |
| Docker | A `Dockerfile` exists (node 22, `pnpm install --frozen-lockfile`, port 3000). But `pnpm-lock.yaml` holds only a header, so that build would fail or install nothing. It is probably not the real deploy path (**Not confirmed**) | `Dockerfile`, `pnpm-lock.yaml` |
| Process model | No PM2 `ecosystem.config.js` here. Nezal runs a 2-worker PM2 cluster. Whether InstaPeels runs one process or several is **Not confirmed**. It matters for in-memory caches and throttles | — |
| Tests | **None.** No test runner, no `tests/` folder | — |
| Brands | One store with **three brands** stored as `Company` docs: InstaPeels, DermaFlay and Vibrissa. Routes are `/shop/[company]/[category]` and `/shop/[company]/product/[id]` | `app/layout.tsx` metadata, `app/shop/*` |

Overall, InstaPeels is an **earlier copy of the same codebase Nezal grew from**. The models, folder layout and docs (`AuthFlow.md`, `CheckoutFlow.md`, `IMAGE_ERROR_ON_PRODUCTION.md`) all match. Porting will be easier because of that. But Nezal added a lot after the split: collections, coupons, flash sales, weight/GST fields, guest checkout, logistics and tests. InstaPeels has none of these.

---

## 2. How each part works today

### Products — `lib/models/product.ts`

- Fields: `name`, `slug`, `description`, `price` (required), `discountPrice`, `image`, `images[]`, `category` (optional ref), `company` (required ref), `stock` (default 0), `sku` (optional), `ingredients[]`, `benefits[]`, `usage`, `suitableFor[]`, `results[]`, `sizes[]` and `isActive`.
- **No** numeric id, weight, dimensions, HSN, GST, tags or vendor fields.
- `slug` is **not unique**. The setup route only checks for duplicates per company.
- The schema puts its indexes under a schema option called `indexes: [...]`. That is not a Mongoose option, so these indexes are most likely **never created**. Check with `db.products.getIndexes()`. Category and Company use the same pattern.
- API:
  - `GET /api/products` (list, paged, in-memory cache for 2 minutes per process) — `app/api/products/route.ts`.
  - `GET/PUT/DELETE /api/products/[id]` — `app/api/products/[id]/route.ts`. PUT does a full `$set` of every field, including the whole `sizes` array. **DELETE is a hard `findByIdAndDelete`.**
  - `POST /api/products` (admin) — same file as the list route.
- Seed: `POST /api/setup/products` (`app/api/setup/products/route.ts`) has **no auth check**, so anyone can call it. The same goes for `setup/brands` and `setup/categories`.

### Sizes / variants — `product.sizes[]`

- Each size is a Mongoose subdocument with an auto `_id`. Fields: `size` (label, e.g. "50ml"), `unit` (enum `ml/l/g/kg`, default `ml`), `quantity`, `price`, `discountPrice`, `stock` and `sku` (optional).
- **No hidden or active flag** and no weight.
- Admin edit (`app/admin/products/edit/[id]/page.tsx`):
  - Sizes are kept in local state. **Remove** is `filter((_, i) => i !== index)`, a real delete.
  - New sizes are appended.
  - The UI has no reorder control, but the array the client sends is saved exactly as sent.
  - Existing sizes keep their `_id`, because the client spreads `...s` back. New sizes get a new `_id`.
- Products with sizes ignore product-level `price` and `stock` on the size dropdown. The product card shows the lowest size price.
- Products without sizes use the product-level `price`, `discountPrice` and `stock`.

### Prices and discounts

- There is no shared price function. The same rule is written inline in each place:
  - Selling price is `discountPrice || price`.
  - Strike-through price is `price` when `discountPrice` is set.
- Places it appears:
  - Product page: `app/shop/[company]/product/[id]/page.tsx` lines 626–632.
  - Product card: `components/product-card.tsx` lines 55–62.
  - Cart store: `lib/store/cart-store.ts` line 100.
  - Cart and checkout pages.
- There are **no sales, flash sales or coupons**. `Promo` (`lib/models/promo.ts`) is only the promo text bar.
- **The browser sets the price on orders.** The cart stores the price from the moment the item was added, in `localStorage`. COD (`POST /api/orders`) and Razorpay (`/api/razorpay/create-order` and `/verify-payment`) take `items[].price` and `totalAmount` from the request body without checking them against the database. This is outside Fastrr, but see R1 in section 6.
- Tax is shown as ₹0. Whether prices include GST is **Not confirmed**.

### Stock

- `product.stock` and `sizes[].stock` are numbers. Nothing stops them going negative.
- The rules for "out of stock" are not the same everywhere:
  - Product page button: out at `stock <= 1`. Its label says "Out of stock" at `< 3`, and it refuses to add only at `=== 0`.
  - Product card: out at `< 3`.
- Decrements:
  - **Razorpay only**: `$inc: { stock: -qty }` on `product.stock`, even for sized items, so `sizes[].stock` never moves (`app/api/razorpay/verify-payment/route.ts:98-105`).
  - **COD never decrements stock.**
  - Nothing restocks on cancel.
- The quantity picker on the product page has no upper limit.

### Collections / categories

- **No Collection model.**
- `Category` (`lib/models/category.ts`) belongs to one `company`. It has an optional `parent`, so there are two levels, plus `name`, `slug` (not unique), `description`, `image` and `isActive`.
- A product links to **one** category. A main category's listing also includes products from its sub-categories (`app/api/products/route.ts:61-77`).
- `Company` (`lib/models/company.ts`) is the brand. It also stores the home-page carousels, new arrivals and shop-by-concern.
- Category and Company DELETE are hard deletes.

### Cart — `lib/store/cart-store.ts`, `app/cart/page.tsx`

- Client-only Zustand store. A `CartItem` has `productId`, name, price, discountPrice, image, quantity, company and `selectedSize` (a copy of the size object).
- A line is matched by `productId` plus the size's `size + unit + quantity (+ sku)`. **No variant id.**
- The cart has a hard **5-item limit**, which opens a "bulk order, call us" dialog. Shipping is shown as "Free".
- "Proceed to Checkout" calls `router.push("/checkout")`.

### Checkout — `app/checkout/page.tsx`, `components/checkout-form.tsx`

- Login is required, both in `proxy.ts` and on the page.
- Flow: shipping address form, then a choice of Razorpay or COD (filtered by `PaymentSettings`), then:
  - COD: `POST /api/orders`, then `/order-success/[id]`.
  - Razorpay: `create-order`, then the popup, then `verify-payment` (which creates the order), then `/order-success/[id]`.
- **No Buy Now.**

### Payments

- **Razorpay**:
  - The server checks the signature on verify (`verify-payment/route.ts:14-20`). The comparison is plain `!==`, not constant-time.
  - The amount comes from the client.
  - There is no Razorpay webhook. If the browser closes after payment, no order is created.
- **COD**: an order is created with `paymentStatus: "pending"`.

### Orders — `lib/models/order.ts`

- Fields: `orderNumber` (unique, `ORD-${Date.now()}`), `user` (**required** ref), `items[] {product, quantity, price, selectedSize}`, `totalAmount`, `shippingAddress {name, phone, address, street, city, state, pincode, zipCode, country}`, `paymentStatus` (`pending/completed/failed`), `paymentMethod` (**enum `cod`, `razorpay`**), `orderStatus` (`pending/processing/shipped/delivered/cancelled`), `razorpayOrderId` and `razorpayPaymentId`.
- **No guest orders.** No email or phone on the order itself. No name snapshot on items. No variant id, shipping charge or discount fields.
- Customer views: `app/profile/orders/*` and `GET /api/orders` (the user's own orders, excluding failed ones).

### Shipping

- **No shipping integration at all.** There is no Shiprocket logistics code, no rate calculation and no AWB or tracking.
- Shipping is shown as "Free". `orderStatus` is changed by hand in admin.

### Emails — `lib/email.tsx`

- Built with `sendEmail`, `getOrderConfirmationEmail`, `getAdminOrderNotificationEmail`, `getOrderStatusUpdateEmail` and `getWelcomeEmail`.
- The admin copy goes to `GMAIL_EMAIL`, falling back to the hardcoded `instapeels@gmail.com`.
- Emails are sent inside the request, after the order is saved. A failure is logged and does not block the order.
- The transport sets `tls.rejectUnauthorized: false`.

### Admin panel — `app/admin/*`

- Dashboard and analytics, products (list, add, edit, delete), categories, companies (with new arrivals and shop-by-concern), orders, promos, reviews, users, images, blogs, settings (payment toggles) and setup (seed).
- Orders page (`app/admin/orders/page.tsx`):
  - Lists all orders, with `user` populated.
  - Dropdowns change `orderStatus` and `paymentStatus` through `PUT /api/orders/[id]`, which also emails the customer.
  - **No filters, no "needs review" view, and no handling of orders without a `user`.**

---

## 3. InstaPeels vs Nezal

| Part | Status | InstaPeels today | Nezal | What is needed for Fastrr |
|---|---|---|---|---|
| Stack (Next 16, React 19, Mongoose, next-auth v4, Zustand) | **Same** | — | — | Nothing. `after()`, `preload` and async params all exist |
| Product numeric id | **Missing** | Mongo `_id` only | `numericId` from a counter + backfill script | Add `numericId`, a `Counter` model and a backfill |
| Variant id | **Missing** | Size `_id` only; cart matches by label | `numericId*1000 + index` (fragile, audit R14) | Store a fixed integer `variantId` on each size, plus `defaultVariantId` for products without sizes (section 5, Phase 1) |
| Hidden / retired sizes | **Missing** | Remove = hard delete | `sizes[].hidden`, sent with stock 0 | Add `sizes[].isHidden`; the server refuses to drop a size that has a `variantId` |
| Price function | **Different** | Inline `discountPrice \|\| price` in about 6 places | `lib/pricing.ts` with flash sales and sale % | One small `lib/pricing.ts` (no sales), used by the site, the feed and orders |
| Sales / flash sales | **Missing** (simpler) | None | `lib/flashSale.ts`, `lib/sale.ts` | Do not port. Leave out the flash-sale parameters |
| Coupons | **Missing** (simpler) | None | Local Coupon model; Fastrr coupons not counted against it | Manage coupons only in the Fastrr dashboard |
| Collections | **Different** | `Category` (per brand, 2 levels) and `Company` (brand) | Separate `Collection` model, `product.collectionSlug` | Map Fastrr collections to **categories** (recommended) and/or brands. Add `numericId` to the chosen model(s). Question Q3 |
| Weight / dimensions | **Missing** | None | `weight` (0.3 kg default), L/B/H, per-size weight | Add `weightGrams` on product and size, with a default. Needed for Fastrr shipping rates |
| SKU | **Different** | Optional on product and size, not unique | Required on product | Add a feed-time fallback (`IP-<variantId>`), a duplicate audit and an admin warning |
| HSN / GST | **Missing** | None | `hsn`, `gstPercent`, GST split per order line | Optional. Only needed if our code creates invoices or shipments. Q9 |
| Images | **Different** | Relative paths, served through a rewrite to `/api/serve-files` | Bunny CDN or absolute | Build absolute `https://instapeels.com/...` URLs in the mapper, URL-encode them, and check Shiprocket can fetch them |
| Product delete | **Same problem** | Hard delete, no notification | Hard delete, no notification (audit R11) | Soft-delete (`isActive:false`) and notify Shiprocket |
| Catalogue feeds | **Missing** | — | `app/api/shiprocket/products`, `collections` | Port, with a sort by `numericId`, a capped `limit` and a constant-time key compare |
| Catalogue webhooks | **Missing** | — | `lib/shiprocket-webhooks.ts`, called on create, edit, stock and collection changes | Port. Call it from product POST/PUT/DELETE, category changes and stock changes |
| HMAC helper | **Missing** | — | `lib/shiprocket-hmac.ts` | Copy as is |
| Cart | **Different** | localStorage only, no variant id, 5-item limit, stale prices | Server cart mirror, `cartRef`, live prices | Add `variantId` to `CartItem` (optional field). The server finds the variant for old carts. No server cart needed |
| Checkout entry | **Different** | Login required (`proxy.ts`), own form | Guest allowed (`/checkout` removed from the `proxy.ts` matcher) | Guests allowed (Q1): exclude `/checkout/success*` from the matcher (Phase 6) |
| Buy Now | **Missing** | No button | Buy Now → Fastrr with its own success route | Optional. Q6 |
| Initiate checkout | **Missing** | — | `lib/shiprocket-checkout.ts` + route + hook | Port. Remove Meta CAPI, the server cart and `cartRef`. Validate `redirectPath`. Add a rate limit |
| Popup assets | **Missing** | — | `shiprocket-checkout-assets/script`, `deferred-stylesheet`, `shiprocket-checkout-urls` | Copy as is |
| Payment methods | **Different** | Razorpay + COD | Razorpay, COD, CCAvenue, `shiprocket_checkout` | Add `shiprocket_checkout` to the enum |
| Orders model | **Different** | `user` required, no guest fields, no Fastrr ids | Guest fields, Fastrr ids, partial unique indexes, `needsReview`, `checkoutFinalizedAt` | Add those fields. Make `user` optional. Store a raw webhook inbox. Use a counter for `orderNumber` |
| Order webhook | **Missing** | — | `order-webhook/[secret]`; returns 200 on errors (audit R1) | Port, but save the raw payload first and process it afterwards |
| Order upsert / finalize | **Missing** | — | `lib/shiprocket-checkout-order.ts`, large and full of Nezal-only imports | Write a slimmer version: upsert, step-tracked finalize (stock → emails), retry script |
| Success page | **Different** | `/order-success/[id]`, needs login, reads `/api/orders/[id]` | `/checkout/success?oid=`, guest-safe, polls, pulls from the API | New `/checkout/success`, neutral "still confirming" text (audit R10), Google Ads and Pixel purchase events |
| Stock decrement | **Different / broken** | Razorpay changes `product.stock` only; COD none | Fastrr changes size by label (audit R8) | One `lib/product-stock.ts` keyed by variant, guarded at `>= qty`, used by every order path (Q8) |
| Shipping / logistics | **Missing** | None | `lib/shiprocket.ts` creates the adhoc order + AWB | **Do not port at first.** Ask Shiprocket whether Fastrr orders reach the Shiprocket panel on their own (Q9, audit R16) |
| Emails | **Same pattern** | Gmail nodemailer; templates exist | Similar mailer + templates | Reuse `getOrderConfirmationEmail` / `getAdminOrderNotificationEmail`. Skip `<phone>@fastrr.com` addresses |
| WhatsApp, Meta CAPI, COD payouts, Fastrr customer records | **Missing** | Pixel in the browser only | Present | Leave out. Port later if wanted |
| Admin orders | **Different** | No filters, assumes `user` | `needsReview`, Fastrr ids, shipping status | Show guest name and phone, a Fastrr badge, a "needs review" filter and the Fastrr ids |
| Tests | **Added in Phase 0.5** | vitest 4.0.18 + mongodb-memory-server 11.0.1 (MongoDB 7.0.14 binary) | vitest + mongodb-memory-server | Extend per phase |
| Scripts runner | **Added in Phase 0.5** | `tsx` pinned as a dev package | `npx tsx@4.19.2 scripts/...` | Scripts are `.ts`, run with `npx tsx` |

---

## 4. Data problems that would break Fastrr

### 4a. Problems the schema allows

| # | Problem | Why it breaks Fastrr | Fix |
|---|---|---|---|
| D1 | **No numeric id** on products, sizes or categories | Shiprocket wants integer product, variant and collection ids | Counter + backfill (Phase 1) |
| D2 | **Sizes can be deleted** (admin "remove" is `filter`) and the PUT saves the array exactly as sent, in any order | A deleted or moved size breaks any id that depends on position. A cart or in-flight order in Shiprocket then points at nothing, or at the wrong size | Store a fixed `variantId` per size. The server keeps `variantId` by matching `_id` and never trusts the client's value. Removing a size that has a `variantId` becomes "hide" |
| D3 | **Products and categories are hard-deleted** | Shiprocket keeps selling the deleted product at its last price and stock; the webhook then has no product to match | Soft-delete and notify Shiprocket with status `draft` and stock 0 |
| D4 | **Price can be missing or wrong on sizes.** `sizes[].price` is not required. The form checks `price > 0` but the API does not. `discountPrice` can be `>= price` or `0` | Feed `price` = `"NaN"`/`"0"`, or a negative "discount". Shiprocket charges what the feed says | Mapper drops (and logs) variants with no valid price. API validation on PUT/POST. Treat `discountPrice` as valid only if `0 < discountPrice < price` |
| D5 | **Product-level `price` is used when there are no sizes**, but a sized product also has a product-level price and stock that the site mostly ignores | If the mapper reads the wrong level, the wrong price goes out | Rule: sizes present → one variant per size and product-level values ignored; no sizes → one default variant |
| D6 | **SKU optional and not unique** at both levels | Fastrr and Shiprocket show and ship by SKU; duplicates or blanks confuse picking and reports | Feed fallback `IP-<variantId>`; duplicate audit; admin warning. Making it required is Q5 |
| D7 | **No weight** anywhere | Fastrr needs a weight for shipping charges and serviceability | Add `weightGrams` (size → product → default from env); Q4 for the default |
| D8 | **Images can be missing** (`image` optional) and are **relative paths** with possible spaces in file names | Shiprocket needs an absolute, fetchable `https` URL | Mapper builds `NEXT_PUBLIC_SITE_URL + encodeURI(path)` and falls back to `images[0]`, then the brand logo. Check that images under `/uploads` are reachable from outside |
| D9 | **Stock can be negative**, COD never decrements, and Razorpay decrements the wrong field (`product.stock` for sized items) | The feed sends `sizes[].stock`, which is never reduced by website orders, so Fastrr can oversell | One stock function for every path (Q8); clamp the feed to `max(0, stock)` |
| D10 | **Out-of-stock thresholds disagree** (`<= 1` on the product page, `< 3` on the card, `=== 0` on add) | Fastrr will sell down to 0 unless we send a buffer | Pick one rule (Q7) and apply it in the feed (`quantity = max(0, stock - reserve)`) |
| D11 | **Size identity in the cart is the label** (`size + unit + quantity + sku`) | Two sizes with the same label, or a label edited by admin, cannot be resolved to one variant | Add `variantId` to the cart; the server resolves old carts by label and rejects ambiguous ones |
| D12 | **Duplicate size labels** within one product are allowed | Same as D11 | Audit; block in admin validation |
| D13 | **`slug` not unique** (only per company in the seed) | Feed `handle` may repeat across brands. Whether Shiprocket needs unique handles is **Not confirmed** | Use `slug`; if a duplicate exists, use `<company-slug>-<slug>` |
| D14 | **`unit` enum is `ml/l/g/kg` only** | Kits, packs and "1 piece" products have no correct unit, so labels may be faked | Option label = the `size` text; `unit` is not sent to Fastrr |
| D15 | **Products whose `company` or `category` was deleted** (hard deletes) | `vendor` and `product_type` come out empty; collection filter misses them | Fallbacks (`InstaPeels`, `Uncategorized`) + audit |
| D16 | **Schema `indexes` option is ignored** (very likely) | No index on `isActive`, `category` etc.; feed queries scan the collection | New indexes declared with `schema.index()` in Phase 1 |
| D17 | **`Order.user` is required** and `paymentMethod` enum lacks a Fastrr value | Guest Fastrr orders fail validation | Make `user` optional, add guest fields and the enum value |
| D18 | **`orderNumber = ORD-${Date.now()}`** | Two orders in the same millisecond collide on the unique index (Nezal audit R2) | Counter-based order numbers for new orders |

### 4b. Read-only checks to run on production (mongosh)

Run these against a backup or a read-only user, and send me only the numbers. They change nothing.

```js
// D4: sizes with missing or non-positive price
db.products.countDocuments({ sizes: { $elemMatch: { $or: [ { price: { $exists: false } }, { price: null }, { price: { $lte: 0 } } ] } } })
// D4: products without sizes and no valid price
db.products.countDocuments({ $or: [ { sizes: { $size: 0 } }, { sizes: { $exists: false } } ], $or: [ { price: { $lte: 0 } }, { price: null } ] })
// D4: discount >= price (size level)
db.products.aggregate([{ $unwind: "$sizes" }, { $match: { $expr: { $and: [ { $gt: ["$sizes.discountPrice", 0] }, { $gte: ["$sizes.discountPrice", "$sizes.price"] } ] } } }, { $count: "n" }])
// D6: blank SKUs, then duplicate SKUs across products and sizes
db.products.aggregate([{ $unwind: { path: "$sizes", preserveNullAndEmptyArrays: true } }, { $project: { sku: { $ifNull: ["$sizes.sku", "$sku"] } } }, { $group: { _id: { $ifNull: ["$sku", ""] }, n: { $sum: 1 } } }, { $match: { $or: [ { _id: "" }, { n: { $gt: 1 } } ] } }])
// D8: active products with no image
db.products.countDocuments({ isActive: true, $and: [ { $or: [ { image: { $in: [null, ""] } }, { image: { $exists: false } } ] }, { $or: [ { images: { $size: 0 } }, { images: { $exists: false } } ] } ] })
// D9: negative stock
db.products.countDocuments({ $or: [ { stock: { $lt: 0 } }, { "sizes.stock": { $lt: 0 } } ] })
// D12: duplicate size labels in one product
db.products.aggregate([{ $unwind: "$sizes" }, { $group: { _id: { p: "$_id", s: "$sizes.size", q: "$sizes.quantity", u: "$sizes.unit" }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $count: "n" }])
// D13: duplicate slugs
db.products.aggregate([{ $group: { _id: "$slug", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
// D15: products pointing at a missing company or category
db.products.aggregate([{ $lookup: { from: "companies", localField: "company", foreignField: "_id", as: "c" } }, { $match: { c: { $size: 0 } } }, { $count: "n" }])
db.products.aggregate([{ $match: { category: { $ne: null } } }, { $lookup: { from: "categories", localField: "category", foreignField: "_id", as: "c" } }, { $match: { c: { $size: 0 } } }, { $count: "n" }])
// D16: which indexes really exist
db.products.getIndexes(); db.categories.getIndexes(); db.orders.getIndexes()
// Size of the job
db.products.countDocuments({ isActive: true }); db.products.aggregate([{ $project: { n: { $size: { $ifNull: ["$sizes", []] } } } }, { $group: { _id: null, sizes: { $sum: "$n" } } }])
```

Phase 1 also adds a script, `scripts/fastrr/audit-catalog`, that runs the same checks from Node in dry-run mode.

---

## 5. Phased plan

Design choices behind the phases:

- **Variant ids are stored, not computed.** Each size gets a fixed integer `variantId` from a counter, and each product gets a `defaultVariantId` for the no-size case. Ids are never reused or recomputed. This avoids Nezal's `numericId*1000 + index` problems (audit R14, M6). There is no need to stay compatible with Nezal's formula, because InstaPeels gets its own Shiprocket catalogue.
- **`sizes.variantId` gets a unique, partial index:** `{ "sizes.variantId": 1 }`, `unique: true`, `partialFilterExpression: { "sizes.variantId": { $type: "number" } }`. `defaultVariantId` gets the same treatment. Two notes:
  - A plain unique index would see every product without sizes as having the value "missing" and refuse the second one. The partial filter avoids that.
  - MongoDB enforces a unique multikey index **across documents only**. Two sizes inside one product with the same `variantId` are not caught by the index. The counter has to prevent that, and the Phase 1 audit script checks for it.
- **`SHIPROCKET_CHECKOUT_ENABLED` and `SHIPROCKET_CHECKOUT_ENV` are read at request time, never at build time.**
  - Read them through one server-only helper, `lib/fastrr-config.ts`, that reads `process.env` each time it is called.
  - Call it only from code that runs per request: the initiate-checkout route, and a cart layout marked `export const dynamic = "force-dynamic"`. Never from a statically rendered page and never as `NEXT_PUBLIC_*`, because those are fixed into the build.
  - Turning Fastrr off, or switching staging to production, is then an env change and a restart.
  - **Test:** build once, start with the flag off, change only the env and restart, and check that the button and widget URLs change with no rebuild. Repeat for `SHIPROCKET_CHECKOUT_ENV`.
- **Fastrr stays off in production until Phase 6 has been fully tested on staging.** Phases 1–6 can be deployed with `SHIPROCKET_CHECKOUT_ENABLED` unset in production. The flag is turned on only in Phase 8.
- **The existing Razorpay/COD checkout stays** as the fallback until launch is stable.
- **No logistics code** until Shiprocket answers Q9.
- **Store first, then process.** The webhook saves the raw payload, answers 200, and processes it afterwards. Finalisation is tracked step by step so it can be retried.
- **File names follow Nezal**, so each port can be diffed against its source.

### Phase 0 — Decisions and prerequisites (no code)

- Answer the questions in section 6.
- Send Shiprocket the questions in `FASTERR_INTEGRATION.md` §7. Get the current Custom Checkout API doc, the staging keys and whitelisting for the domains.
- Run the read-only queries in 4b and fix any bad data in admin.
- Take a **full `mongodump`** of production and keep it as the restore point for every phase.
- *Done when:* the answers are written down, staging keys are in hand, the data counts are known and a backup exists.

### Phase 0.5 — Security fixes before Fastrr (done, branch `fix/security-before-fastrr`)

1. **COD and Razorpay are priced on the server** (`lib/checkout-quote.ts`).
   - Prices and totals come from the database, using the same `discountPrice || price` rule the site shows.
   - Rejected with 400: invalid quantities (allowed range 1–50 per product and size, as in Nezal), inactive or unknown products, and unknown or missing sizes.
   - If the total differs from what the customer saw, the server answers 409. The checkout page shows the new total and updates the cart.
2. **Razorpay:**
   - `create-order` needs a login and saves a `RazorpayCheckout` record: user, items, total, amount in paise, currency and address.
   - `verify-payment`:
     - Checks the signature in constant time.
     - Matches the payment to that record and its user.
     - Re-reads the payment from Razorpay and checks the amount, currency, order id and status.
     - Claims the record atomically, so one payment can create only one order. Partial unique indexes on `razorpayPaymentId` and `razorpayOrderId` back this up in the database.
   - This also fixes the bug that stopped every admin email for Razorpay orders.
3. **`/api/setup/*` requires an admin.** The role is read from the database. The audit of the other write APIs is in section 6, "Findings from Phase 0.5". Those routes were reported, not changed.
4. **Path traversal fixed.** It was real and confirmed with `curl` against a local build: any project file, including `.env`, could be read through the image URLs. `/api/[...path]`, `/api/serve-files` and `/api/serve-upload` now share `lib/public-files.ts`.
5. **Packages:** the `"latest"` packages are pinned to the lockfile versions. `vitest` 4.0.18, `mongodb-memory-server` 11.0.1 and `tsx` were added as dev packages, chosen so that no existing package version changed. Tests are in `tests/`.

**Rollback:** revert the branch's commits. Two things can stay harmlessly:
- the `razorpaycheckouts` collection;
- the two partial unique indexes on orders. Drop them with `db.orders.dropIndex("uniq_razorpayPaymentId")` / `("uniq_razorpayOrderId")` if wanted.

### Phase 1 — Schema, ids and backfill (customers see no change)

**Create**

| File | Purpose | Source |
|---|---|---|
| `lib/models/counter.ts` | Atomic counters (`product`, `variant`, `category`, `order`) | Nezal, copy as is |
| `lib/catalog-ids.ts` | `assignProductIds(doc)`: gives `numericId`, `defaultVariantId` and any missing `sizes[].variantId` from the counters | New |
| `scripts/fastrr/audit-catalog.ts` | Read-only checks from 4b | New |
| `scripts/fastrr/backfill-ids.ts` | Dry-run by default; `--apply --confirm-db=<name>` writes product, variant and category ids | Adapted from Nezal's two backfill scripts |
| `scripts/fastrr/ensure-indexes.ts` | Runs `syncIndexes()` for the new indexes only and prints what changed | New |

**Change**

| File | Change |
|---|---|
| `lib/models/product.ts` | Add `numericId`, `defaultVariantId`, `weightGrams`, and per size `variantId`, `isHidden: {default false}` and `weightGrams`. Indexes, declared with `schema.index()`: `numericId`, `defaultVariantId` and `sizes.variantId` each **unique with `partialFilterExpression: {<field>: {$type: "number"}}`** (not `sparse`, which does not work for array subfields); plus `{isActive:1, numericId:1}` and `{category:1}` |
| `lib/models/category.ts` | Add `numericId: {Number, unique, sparse}` (and on `company.ts` if brands become collections, Q3) |
| `app/api/products/route.ts` (POST) | Call `assignProductIds` before saving |
| `app/api/products/[id]/route.ts` (PUT) | Load the current product. Keep each `variantId` by matching size `_id`. Give new ids to new sizes. **Turn a dropped size that has a `variantId` into `isHidden: true`** instead of removing it. Never accept `variantId` or `numericId` from the body |
| `app/admin/products/edit/[id]/page.tsx`, `add/page.tsx` | Add a weight input and show a "Hidden" badge plus an "Unhide" button for hidden sizes. Remove becomes Hide for sizes that have been synced |
| Product page, product card, cart | Hide sizes where `isHidden` is true |

**Migrations:** `backfill-ids` (products sorted by `createdAt` so ids are predictable, then categories), then `ensure-indexes`. Both are idempotent and only fill fields that are missing.

**Env:** none new. The scripts use `MONGODB_URI`.

**Test:**
- Run the dry-run against a copy of production and read its report.
- Apply to the copy and run `audit-catalog`: every active product should have a `numericId`, every size a `variantId`, and there should be no duplicates.
- In admin: edit a product, then re-order, remove and re-add sizes. Check that existing `variantId`s never change and that a removed size becomes hidden.
- **Index tests (vitest):**
  - Two products with **no sizes** both save; the partial index ignores them.
  - Two products whose sizes share a `variantId` are refused with error 11000.
  - Two products without `numericId` both save.
  - The audit script reports a duplicate `variantId` inside one product.

**Rollback:** the new fields are additive and unused by old code. Revert the commit; the extra fields stay harmlessly, or `$unset` them. To remove the indexes, use `dropIndex`. Restore from the Phase 0 dump only if something unexpected was written.

### Phase 1.5 — Stock in the old checkout (its own change, after Phase 1; decided Q8)

- One `lib/product-stock.ts`, used by COD and Razorpay. It works by `variantId`, decrementing `sizes[].stock` for sized products and `stock` otherwise, guarded with `stock >= qty`.
- COD starts decrementing too.
- Cancelling an order restocks it.
- Phase 6 reuses the same module for Fastrr.
- **Test:** COD and Razorpay orders lower the right stock exactly once. A replayed verify does not lower it again. Ordering more than the stock is refused. Cancelling restocks.
- **Rollback:** revert the commit. No data migration is involved.

### Phase 2 — Price function, mapper and catalogue feeds

**Create**

| File | Purpose | Source |
|---|---|---|
| `lib/pricing.ts` | `resolveVariantPrice(product, size?) → { price, compareAt }`: the one rule, validated (D4) | New (Nezal's is Nezal-only) |
| `lib/shiprocket-hmac.ts` | base64 HMAC-SHA256 of the exact body | Nezal, copy as is |
| `lib/shiprocket-mapper.ts` | Product → Fastrr product, category → collection. Absolute image URLs, SKU fallback, weight fallback, hidden → qty 0, stock reserve (Q7), vendor = company name or `InstaPeels` | Nezal, adapted (no flash sale, no packs, no `skinTypes`; tags from `suitableFor`/`benefits`) |
| `app/api/shiprocket/products/route.ts` | Paged feed, `collection_id` filter (main category includes its subcategories), `.sort({numericId:1})`, `1 ≤ limit ≤ 250`, `page ≥ 1`, constant-time key compare | Nezal, adapted |
| `app/api/shiprocket/collections/route.ts` | Paged collections feed, sorted | Nezal, adapted |

**Change:** product page, product card, cart and checkout use `lib/pricing.ts` instead of inline `discountPrice || price`. The numbers stay the same if the data is valid.

**Env:** `SHIPROCKET_CATALOG_API_KEY` (we create it and share it with Shiprocket), `NEXT_PUBLIC_SITE_URL`, `FASTRR_DEFAULT_WEIGHT_GRAMS`, `FASTRR_STOCK_RESERVE`.

**Test:**
- `curl` both feeds locally with and without the key (expect 401 without it).
- Walk every page and check each active product appears **exactly once**.
- Check that the feed price equals the price on the product page for a sample of products, both sized and unsized.
- Check that image URLs open from outside the server.
- Check that hidden sizes appear with quantity 0.

**Rollback:** the routes are new and unused until Shiprocket is told about them. Delete them or unset the key, which makes them answer 401.

### Phase 3 — Onboard with Shiprocket (staging first)

- Send Shiprocket the feed URLs, the `x-api-key`, the domain list and the webhook URL from Phase 5 (it can be registered before it goes live).
- Receive the checkout and catalogue-webhook key pairs.
- **Env:** `SHIPROCKET_CHECKOUT_API_KEY`, `SHIPROCKET_CHECKOUT_API_SECRET`, `SHIPROCKET_CATALOG_WEBHOOK_API_KEY`, `SHIPROCKET_CATALOG_WEBHOOK_SECRET`, `SHIPROCKET_CHECKOUT_ENV=staging`.
- Set up shipping charges, the COD rules (to replace `PaymentSettings`) and any coupons in the Fastrr dashboard.
- *Done when:* the Fastrr dashboard shows every product with the right price, stock, image and weight.
- **Rollback:** ask Shiprocket to pause the integration. Nothing on our side has changed.

### Phase 4 — Live catalogue sync and safe deletes

This comes **before** the checkout button, because a stale catalogue means a wrong charge.

**Create:** `lib/shiprocket-webhooks.ts` (Nezal, copy as is minus flash sale) and `scripts/fastrr/resync-catalog.ts` (dry-run by default).

**Change**

| File | Change |
|---|---|
| `app/api/products/route.ts` POST, `app/api/products/[id]/route.ts` PUT | After saving, `void notifyShiprocketProduct(product)` (fire-and-forget; never blocks the admin save) |
| `app/api/products/[id]/route.ts` DELETE | Becomes a **soft delete** (`isActive:false`) + notify with status `draft`/stock 0. A real purge can stay as a separate admin-only action |
| `app/admin/products/page.tsx` | Rename "Delete" to "Archive" and add an "Show archived" toggle |
| `app/api/categories/route.ts`, `app/api/categories/[id]/route.ts` | Give `numericId` on create, notify on create, update and delete. DELETE becomes soft |
| `app/api/setup/*/route.ts` | **Require admin**, and assign ids on seed |

**Env:** `SHIPROCKET_WEBHOOK_BASE_URL` (optional override), `SHIPROCKET_CATALOG_SYNC_ENABLED` (kill switch).

**Test:**
- Edit a price in admin and check that the Fastrr dashboard updates within a minute.
- Hide a size and check it shows 0 stock.
- Archive a product and check it is no longer buyable in Fastrr.
- With the Shiprocket keys removed, check that admin saves still succeed and a warning is logged.

**Rollback:** `SHIPROCKET_CATALOG_SYNC_ENABLED=false`. Soft delete can stay; it is safer than the old behaviour.

### Phase 5 — Checkout button (behind a flag)

**Create**

| File | Purpose | Source |
|---|---|---|
| `lib/shiprocket-checkout.ts` | Re-reads products, resolves each cart line to a `variantId` (prefers a stored id, falls back to label match, rejects hidden or ambiguous sizes), checks stock, builds the signed request with a 6-digit timestamp, allows only known `redirect_url`s | Nezal, adapted (fixes audit R3 and R22; no payload log) |
| `lib/shiprocket-time.ts` | Shared `formatShiprocketTimestamp` | From Nezal (audit R22) |
| `app/api/shiprocket/initiate-checkout/route.ts` | POST endpoint, simple in-memory rate limit per IP (or Redis if there are several processes), no Meta CAPI, no server cart | Nezal, adapted |
| `lib/shiprocket-checkout-urls.ts`, `components/shiprocket-checkout-assets.tsx`, `components/shiprocket-checkout-script.tsx`, `components/deferred-stylesheet.tsx` | Widget script and CSS | Nezal, copy as is |
| `hooks/use-shiprocket-checkout.ts` | Waits for `HeadlessCheckout`, calls initiate, opens the popup, falls back to `/checkout` with a toast | Nezal, adapted (cart type; uses the existing `lib/facebook-pixel.ts` `trackInitiateCheckout`) |
| `app/api/checkout-fallback/route.ts` | Logs the fallback reason | Nezal, copy as is |
| `lib/fastrr-config.ts` | `isFastrrEnabled()` and `fastrrEnv()`: read `process.env` on every call, server-only | New |
| `app/cart/layout.tsx` | `export const dynamic = "force-dynamic"`. Mounts the assets only when `isFastrrEnabled()` is true, and passes the flag to the cart page as a prop | New, pattern from Nezal |

**Change**

| File | Change |
|---|---|
| `lib/store/cart-store.ts` | Add optional `variantId` to `Size`/`CartItem` and keep it in `cloneSize`; old carts keep working |
| `app/shop/[company]/product/[id]/page.tsx`, `components/product-card.tsx` | Pass `variantId` when adding to cart (and Buy Now if Q6 = yes) |
| `app/cart/page.tsx` | When the flag is on, "Proceed to Checkout" calls `initiateCheckout`; otherwise it keeps `router.push("/checkout")`. **If Fastrr fails:** a logged-in customer goes to the old `/checkout` (Q10). A guest stays on the cart and sees a clear message with a "Log in to check out" button (Q1) |
| `app/api/shiprocket/initiate-checkout/route.ts` | Answers 404 when `isFastrrEnabled()` is false, so the API cannot be used while the button is hidden |

**Env:** `SHIPROCKET_CHECKOUT_ENABLED` and `SHIPROCKET_CHECKOUT_ENV`, both read at request time through `lib/fastrr-config.ts`. **Production keeps the flag unset in this phase.**

**Test (staging):**
- Build once. Flip `SHIPROCKET_CHECKOUT_ENABLED` and `SHIPROCKET_CHECKOUT_ENV` with restarts only, and check the button, the widget URLs and the API (404 when off) follow each change with no rebuild.
- As a guest, make initiate fail (wrong key): the guest stays on the cart with the message and the login button.
- Check the popup opens with the correct items, sizes and total, for one item, several items, mixed sized and unsized products, and an old cart without `variantId`.
- Check that an out-of-stock item is refused with a clear toast.
- Check that wrong keys fall back to `/checkout`.
- Check that a tampered `redirectPath` is rejected.

**Rollback:** `SHIPROCKET_CHECKOUT_ENABLED=false` and a restart. The old checkout is untouched.

### Phase 6 — Orders: webhook, upsert, finalise, success page

**Create**

| File | Purpose |
|---|---|
| `lib/models/shiprocket-webhook-event.ts` | Raw inbox: `{ orderId, receivedAt, payload, source, processedAt, error, attempts }`, unique on `orderId + hash` |
| `app/api/shiprocket/order-webhook/[secret]/route.ts` | Timing-safe secret check. **Saves the raw payload first**, then answers 200 (or 500 if the save fails, so Shiprocket retries), then processes it in `after()`. Logs ids only (fixes audit R1, R7, R13) |
| `lib/shiprocket-checkout-order.ts` | A slim port: classify payment (alert on unknown values, audit R17); atomic upsert keyed by the partial unique indexes; writes `checkoutFinalizedAt: null` on insert (audit R24); updates line details while the order is not finalised (audit R5); uses Shiprocket's line prices when present, otherwise flags `needsReview` if the item sum ≠ `total_amount_payable` (audit R4); saves the order as a **guest order**. It links it to an existing `User` **only** when the email matches an account with `isVerified: true`. It never links by phone alone, never links `<phone>@fastrr.com` placeholders, and never creates accounts (Q2) |
| `lib/order-finalize.ts` | Step-tracked side effects: `stockAppliedAt` → `emailsSentAt` (→ `shipmentCreatedAt` later if Q9 needs it). Each step claims its own timestamp, so a crash midway can be retried (audit R6) |
| `lib/product-stock.ts` | `decrementVariantStock(variantId, qty)` guarded with `stock >= qty`; short stock sets `needsReview`; notifies Shiprocket of the new stock. `restockVariant` for cancellations (audit R8) |
| `lib/fastrr-email.ts` | Detects `<phone>@fastrr.com` placeholders (Nezal, copy as is) |
| `lib/order-number.ts` | Counter-based `IP-000123` numbers (fixes D18 / audit R2) |
| `app/checkout/success/page.tsx` + `checkout-success.tsx` | Server page: checks the format of `oid`, looks up the order and shows its server-side state; pulls from the order-details API when pending (if Shiprocket confirms the endpoint); polls with meta refresh; neutral "still confirming" text (audit R10); masks the email (audit R20); clears the cart only once confirmed; fires the Google Ads conversion and the Meta Pixel Purchase once in the browser, as `/order-success` does today. **No Meta CAPI** (Q15). InstaPeels styling, not Nezal colours |
| `scripts/fastrr/retry-unfinalized.ts` | Finds confirmed orders with missing steps or unprocessed inbox events and re-runs them (dry-run by default) |

**Change**

| File | Change |
|---|---|
| `lib/models/order.ts` | `user` optional; `paymentMethod` enum adds `shiprocket_checkout`; adds `guestName`, `guestEmail`, `guestPhone`, `shiprocketPlatformOrderId`, `shiprocketOrderId`, `shiprocketPaymentType`, `shippingCharges`, `codCharges`, `discountTotal`, `couponCode`, `needsReview`, `reviewNotes[]`, `checkoutFinalizedAt`, `stockAppliedAt`, `emailsSentAt`; items add `variantId`, `name`, `sku`. Partial unique indexes on the two Fastrr ids scoped to `paymentMethod: "shiprocket_checkout"` |
| `proxy.ts` | Guests are allowed (Q1). Keep the login requirement for the old `/checkout` page, but take `/checkout/success*` out of the matcher (for example `"/checkout"` plus a negative-lookahead pattern for the success pages), so guests returning from Fastrr reach the success page. Test both paths as a guest |
| `lib/email.tsx` | Admin fallback from `ADMIN_ORDER_EMAIL`; templates accept an order without `user` (guest name and phone) |
| `app/api/orders/[id]/route.ts` PUT | Status email goes to `user.email` **or** `guestEmail`, skipping placeholders; cancelling a Fastrr order calls `restockVariant` |

**Migrations:** `ensure-indexes` again for the order partial indexes and the inbox collection. Existing orders need no backfill, because the new fields are optional and the finaliser only ever touches `shiprocket_checkout` orders.

**Env:** `SHIPROCKET_ORDER_WEBHOOK_SECRET` (new random value), `SHIPROCKET_CHECKOUT_ORDER_DETAILS_URL` (only if Shiprocket confirms it), `ADMIN_ORDER_EMAIL`.

**Test (staging):**
- Prepaid success; COD; failed payment; coupon from the Fastrr dashboard.
- Close the tab right after paying: the order must still be created by the webhook.
- Send the **same webhook twice**, and the webhook and success-page pull at the same time: expect exactly one order, one stock decrement and one set of emails.
- Wrong secret → 401. Database down → 500, then retried once it is back.
- Kill the process between the stock and email steps, then run `retry-unfinalized`: emails are sent and stock is not decremented again.
- A placeholder email gets no customer email.
- An unknown `payment_status` shows up as `needsReview`.

**Rollback:** turn off `SHIPROCKET_CHECKOUT_ENABLED` so no new Fastrr checkouts start. **Keep the webhook route live** until every in-flight Fastrr order has arrived, or paid orders will be lost. The model changes are additive; old orders are not touched.

### Phase 7 — Admin visibility

**Change:**

- `app/admin/orders/page.tsx` and `app/api/admin/orders/route.ts`:
  - Filters for method, payment status and `needsReview`.
  - Guest name and phone when `user` is null.
  - A Fastrr badge with both Shiprocket ids.
  - Review notes and a "mark reviewed" action.
- `app/profile/orders/*`: Fastrr orders linked to the user (verified email match only, Q2) show up in their order history.

**Test:** a guest Fastrr order shows correctly; the old Razorpay and COD orders look the same as before.

**Rollback:** revert the commit; this is UI and query only.

### Phase 8 — Launch

1. **Gate:** Fastrr stays off in production until every Phase 6 test has passed on staging. Then switch the env to production keys (`SHIPROCKET_CHECKOUT_ENV` unset).
2. Run `resync-catalog --send` once, and compare the dashboard with the site.
3. Place **one small real prepaid order and one COD order**. Check the order, stock, emails and the dashboard, then cancel and refund.
4. Turn on `SHIPROCKET_CHECKOUT_ENABLED`.
5. Watch the inbox collection, `needsReview` and the fallback logs every day for the first week.
6. The old Razorpay/COD checkout stays as the fallback (Q10).

**Rollback:** the flag goes off, and the cart goes back to the old checkout immediately. Keep the webhook live for in-flight orders.

### All new environment variables

| Variable | Phase | Source |
|---|---|---|
| `SHIPROCKET_CATALOG_API_KEY` | 2 | We generate it and share it with Shiprocket |
| `FASTRR_DEFAULT_WEIGHT_GRAMS`, `FASTRR_STOCK_RESERVE` | 2 | Our choice (Q4, Q7) |
| `SHIPROCKET_CHECKOUT_API_KEY`, `SHIPROCKET_CHECKOUT_API_SECRET` | 3 | Shiprocket |
| `SHIPROCKET_CATALOG_WEBHOOK_API_KEY`, `SHIPROCKET_CATALOG_WEBHOOK_SECRET` | 3 | Shiprocket (maybe the same pair) |
| `SHIPROCKET_CHECKOUT_ENV` | 3 | `staging` or unset |
| `SHIPROCKET_WEBHOOK_BASE_URL` | 4 | Optional override |
| `SHIPROCKET_CATALOG_SYNC_ENABLED` | 4 | Kill switch |
| `SHIPROCKET_CHECKOUT_ENABLED` | 5 | Kill switch |
| `SHIPROCKET_ORDER_WEBHOOK_SECRET` | 6 | We generate a new random value |
| `SHIPROCKET_CHECKOUT_ORDER_DETAILS_URL` | 6 | Only if Shiprocket confirms the endpoint |
| `ADMIN_ORDER_EMAIL` | 6 | Our choice |
| `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`, `SHIPROCKET_PICKUP_LOCATION` | Later | Only if our code creates shipments (Q9) |

Existing variables that are reused: `MONGODB_URI`, `NEXT_PUBLIC_SITE_URL`, `GMAIL_EMAIL`, `GMAIL_APP_PASSWORD`, `EMAIL_FROM`. Use new values for InstaPeels; do not copy Nezal's.

---

## 6. Risks and questions

### Risks

High first.

| # | Risk | Mitigation |
|---|---|---|
| R1 | **Existing checkout trusts browser prices.** COD and Razorpay take `items[].price` and `totalAmount` from the request, so a customer can pay ₹1. This exists today and is separate from Fastrr, but it stays live while the old checkout is the fallback | **Fixed in Phase 0.5.** |
| R2 | **Wrong charge from a stale catalogue.** Shiprocket charges its copy, not our price | Phase 4 before Phase 5; resync script; one price function; post-launch spot checks |
| R3 | **Overselling.** COD never decrements; Razorpay decrements the wrong field; Fastrr would sell from `sizes[].stock` | `lib/product-stock.ts` for every order path (Q8), stock reserve in the feed |
| R4 | **Lost paid orders** if the webhook fails | Inbox first; 500 on a storage failure; retry script; daily inbox check |
| R5 | **Guest customers hit the login wall.** `proxy.ts` sends anyone without a session on `/checkout/*` to `/`, including the success page | Change the matcher in Phase 6 (guests allowed, Q1) |
| R6 | **Variant ids move** if admin removes or re-orders sizes | Stored `variantId`, server-side merge, hide instead of delete (Phase 1) |
| R7 | **Duplicate shipments** if both Fastrr and our code create them | Do not port logistics until Q9 is answered |
| R8 | **Several processes** (if the server runs more than one) make in-memory rate limits and throttles per process | Confirm the process model (Q13); use Mongo- or Redis-backed limits if needed |
| R9 | **Unauthenticated setup routes** can create products, which Phase 4 would then push to Shiprocket | **Fixed in Phase 0.5.** |
| R10 | **Build ignores TypeScript errors**, so a broken new file can ship | Run `npx tsc --noEmit` on every phase before deploying |
| R11 | **Unpinned dependencies** (`mongoose`, `next-auth`, `zustand`, `nodemailer` and others on `"latest"`) and a broken pnpm lockfile: a fresh install can pull breaking majors | **Pinned in Phase 0.5.** The lockfile only installs with `npm ci --force` (a `vaul` peer conflict that was already there). `pnpm-lock.yaml` is still an empty stub |
| R12 | **Image URLs not reachable** by Shiprocket (rewrite through `/api/serve-files`, spaces in names) | Check in Phase 2 from outside the server |
| R13 | **The 5-item cart limit** may not hold inside the Fastrr popup if it lets customers change quantity (**Not confirmed**) | Ask Shiprocket; or accept that bulk orders can come through Fastrr |
| R14 | **Payment classification is guesswork** until Shiprocket lists every `payment_status`/`payment_type` | Unknown values → `needsReview` + admin email |
| R15 | **Webhook secret in the URL** ends up in access logs | Scrub it from the CyberPanel/proxy logs; ask whether HMAC signing exists |
| R16 | **Pre-existing:** the `/api/[...path]` file server joins user input into a path under `public/`, a likely path-traversal risk; `tls.rejectUnauthorized: false` in the mailer | Path traversal **fixed in Phase 0.5**. The mailer TLS setting is unchanged |

### Decisions (27 Dec 2026)

| # | Decision |
|---|---|
| Q1 | **Guests may use Fastrr.** If Fastrr fails, a guest stays on the cart with a clear message and a login option. A logged-in customer falls back to the old `/checkout` |
| Q2 | **Save guest orders.** Link to an existing user only when the email matches a **verified** account. Never link by phone alone. Never create accounts |
| Q3 | **Categories are the collections**, and a main category includes its sub-categories |
| Q5 | **Automatic SKU fallback** (`IP-<variantId>`) for now, with a warning in admin for sizes without a SKU |
| Q6 | **Buy Now comes after launch** (not in Phases 1–8) |
| Q8 | **Fix stock in the old checkout** as its own change after Phase 1 (Phase 1.5) |
| Q10 | **Keep the old checkout** as the fallback |
| Q11 | **Fix price checks now, before Phase 1.** Done in Phase 0.5 |
| Q12 | **Yes** to `vitest`, `mongodb-memory-server` and `tsx` as dev packages, and to pinning the `"latest"` packages. Done in Phase 0.5 |
| Q15 | **Keep the Google Ads and Meta Pixel purchase events** on the success page. **No Meta CAPI** for now |

### Still open (not guessed)

- **Q4 Weight.** Typical pack weights, and whether one default is acceptable until admin fills in real values.
- **Q7 Stock threshold.** The real "out of stock" rule (the site uses ≤1 and <3 in different places), and whether Fastrr should hold back a buffer.
- **Q9 Shipping.** Whether Fastrr orders should reach Shiprocket logistics automatically (this depends on Shiprocket's answer). The InstaPeels shipping account and pickup location. Whether prices include GST and whether HSN/GST is needed on orders.
- **Q13 Hosting.** How the app is deployed (CyberPanel `next start`, PM2 or Docker), how many processes run, whether Redis exists, and whether there is a staging domain.
- **Q14 Shiprocket account.** A new Fastrr account or the Nezal company account, and who contacts Shiprocket for keys and the API document.

### Findings from Phase 0.5 (reported, not changed)

High first. You asked for these to be reported before anything is changed.

| # | Route | Finding | Suggested fix |
|---|---|---|---|
| F1 | `DELETE /api/admin/images/delete` | **No auth check at all.** It deletes `public` + the path from the request body, so anyone can delete images, and `"/../<file>"` deletes files outside `public/` if no product, blog or company refers to the path. Critical | `requireAdmin()` + the same containment check as `lib/public-files.ts` |
| F2 | `GET /api/admin/images/scan` | No auth check. Lists every file in the public folders and where it is used | `requireAdmin()` |
| F3 | `POST /api/email/send` | Any logged-in customer can send the order-confirmation email, with any subject and content, to any address, from the store's Gmail account | Admin-only, or remove it (nothing in the app calls it; check) |
| F4 | `POST /api/auth/reset-password` | No limit on wrong codes, so the 6-digit reset code can be guessed by trying them all within its lifetime | Count attempts the way `verify-otp` does (5) and clear the code after that |
| F5 | `POST /api/upload` | Admin-only, but `folder` and the file name come from the request unchecked, so an admin session can write outside `public/` | Allow-list folders, sanitise names |
| F6 | `GET /api/admin/payment-settings` | Admin-only, but the checkout page reads it for every customer. Customers get 403, the page falls back to "both enabled", and **turning COD or Razorpay off in admin has never affected customers** | A public read-only endpoint for the two flags, and enforce them on the server |
| F7 | `/api/users/[id]` PUT/DELETE, `/api/products/*`, `/api/promos/*`, `/api/companies/*` and others | They check `session.user.role` from the token, not the database. A demoted admin keeps access until the session expires (24 h) | Move to `requireAdmin()` over time |
| F8 | `POST /api/products/[id]/reviews`, `PUT /api/users/profile` | They require a login. That is correct; nothing to change | — |
| F9 | `/api/auth/register`, `verify-otp`, `resend-otp`, `forgot-password`, `verify-reset-otp` | Public by design. Register always creates `role: "user"` | — |

Also found and fixed while rewriting `verify-payment`: the admin "NEW ORDER" email for **Razorpay orders was never sent**. `mappedAddress` was used outside the block that defined it, so it threw every time (TypeScript error TS2304 in the baseline). The customer email was sent first, so only the admin copy was lost.

*Next step: your review of Phase 0.5 and answers to the open questions. Phase 1 will not start before then.*
