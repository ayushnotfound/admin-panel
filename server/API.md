# Admin Panel API: the contract

This is the **promise** between the React app and our Express server. It lists every endpoint: what you send, what you get back, who may call it, and what can go wrong. We write it **before** the code, so both sides know what to build. Think of it as a restaurant menu that's printed before anyone starts cooking.

> **Status:** everything below is built and covered by the automated tests in `server/test/`. If you change an endpoint, update this file too.

---

## 1. Basics

| Topic | Rule |
|---|---|
| **Base URL** | `/api`. In development, open the app at `http://localhost:5173` and Vite forwards `/api/...` to the server at `http://127.0.0.1:5000`. |
| **Format** | JSON in, JSON out (`Content-Type: application/json`). |
| **IDs** | Every object has a string `id` (MongoDB's `_id`, renamed). |
| **Dates** | ISO 8601 strings in UTC, e.g. `"2026-10-14T09:30:00.000Z"`. |
| **Money** | Whole **cents** as integers: `priceCents: 1999` means $19.99. Computers can't store 0.10 exactly, but integers are always exact. |
| **Login** | Two **httpOnly cookies**, set by the server and sent back by the browser automatically. JavaScript can't read them, so there are no tokens in `localStorage` and no `Authorization` header. |
| **Unknown fields** | Ignored. For example, sending `{ "role": "admin" }` to `PATCH /auth/me` does nothing. |

### Cookies

| Cookie | Holds | Lifetime | Sent to |
|---|---|---|---|
| `access_token` | JWT `{ sub: userId }` | 15 minutes | every `/api/...` request |
| `refresh_token` | JWT `{ sub: userId, ver: tokenVersion }` | 7 days (renewed on every refresh) | only `/api/auth/...` |

Both cookies are `HttpOnly` and `SameSite=Strict`, and in production also `Secure` (HTTPS only).

**Why two cookies?** The access token works like a **day pass**: it's shown on every request and expires quickly, so a stolen one is soon useless. The refresh token works like the **membership card** you show at the front desk to get a new day pass. Each user has a `tokenVersion` number. Logging out or changing a password increases it, which makes **every** old membership card invalid at once.

### Errors

Every error has the same shape:

```json
{
  "message": "Please check the highlighted fields",
  "errors": { "email": "Enter a valid email" },
  "code": "PASSWORD_CHANGE_REQUIRED"
}
```

`message` is always there and is written for people. `errors` (one message per field) appears only for validation problems. `code` appears only in special cases a program needs to recognize.

| Status | Meaning | Example |
|---|---|---|
| `400` | The request is wrong | missing field, bad email, wrong current password, bad JSON |
| `401` | Not logged in, or the session has ended | no cookie, expired token, wrong email/password at login |
| `403` | Logged in, but not allowed | a viewer tries to add a product, a temporary password must be changed first |
| `404` | Doesn't exist | unknown id or route |
| `409` | Conflicts with the current data | email already used, not enough stock, last admin |
| `413` | Request body too large | over 100 kB |
| `429` | Too many tries | 10 failed logins in 15 minutes |
| `500` | Bug on the server | (details are logged on the server, never sent) |

⚠️ **The React app treats `401` as "session expired"**: it tries to refresh and, if that fails, logs the user out. That's why a **wrong current password** in change-password returns `400`, not `401`.

### Lists (pagination)

List endpoints take `?page=1&limit=20` (`limit` is 1–100, default 20) and return:

```json
{ "items": [ ... ], "total": 57, "page": 1, "pages": 3, "limit": 20 }
```

---

## 2. Roles and permissions

There are 4 roles, ranked from lowest to highest: **viewer (1) < employee (2) < manager (3) < admin (4)**. The server decides what each role may do. React only *asks* (`can('...')`) and hides buttons, and the server checks again on every request.

| Permission | What it unlocks | Admin | Manager | Employee | Viewer |
|---|---|:-:|:-:|:-:|:-:|
| `view_reports` | Dashboard | ✅ | ✅ | ✅ | ✅ |
| `view_products` | Products list | ✅ | ✅ | ✅ | ✅ |
| `manage_products` | Add / edit / archive products | ✅ | ✅ | | |
| `adjust_stock` | Change stock with a reason: deliveries, damage, losses, shelf counts | ✅ | ✅ | ✅ | |
| `view_orders` | Orders and Customers lists | ✅ | ✅ | ✅ | ✅ |
| `create_orders` | New order | ✅ | ✅ | ✅ | |
| `update_orders` | Move an order forward (pending → paid → shipped → delivered) | ✅ | ✅ | ✅ | |
| `cancel_orders` | Cancel an order (puts the stock back) | ✅ | ✅ | | |
| `manage_returns` | Take a return on a delivered order and refund it | ✅ | ✅ | | |
| `manage_discounts` | Create & edit discount codes | ✅ | ✅ | | |
| `export_data` | Download the CSV exports | ✅ | ✅ | | |
| `view_users` | Users list | ✅ | ✅ | | |
| `manage_users` | Add / edit / deactivate users, reset passwords | ✅ | ✅ | | |
| `delete_users` | Delete a user permanently | ✅ | | | |
| `view_activity` | Activity log (who did what, and when) | ✅ | | | |
| `manage_settings` | Settings page | ✅ | | | |

**Rules for managing users** (checked on the server):
1. **Rank:** you can only manage users ranked **below** you, and only give out roles below your own. **Admins** are the exception: they can manage everyone, including other admins. So a manager can only add, edit or deactivate employees and viewers.
2. **Not yourself:** nobody can change their own role, deactivate themselves or delete themselves from the Users page. Your own name, phone and password are changed through `/auth/me` and `/auth/change-password`.
3. **Last admin:** the last *active* admin can't be demoted, deactivated or deleted, so the system can never be left without an admin.

`assignableRoles` in the session (below) is the list of roles you're allowed to hand out under rule 1.

---

## 3. Health

### `GET /health`
Public. Tells you whether the server and database are up.

`200` → `{ "status": "ok", "database": "connected" }` (`database` is `"disconnected"` if MongoDB is down)

---

## 4. Auth

### The "session" object
Login, `GET /auth/me`, `PATCH /auth/me` and change-password all return this:

```json
{
  "user": {
    "id": "6710c0ffee0000000000a001",
    "name": "Ava Admin",
    "email": "admin@demo.com",
    "role": "admin",
    "phone": "",
    "isActive": true,
    "mustChangePassword": false,
    "lastLoginAt": "2026-10-14T09:30:00.000Z",
    "createdAt": "2026-10-14T09:00:00.000Z",
    "updatedAt": "2026-10-14T09:30:00.000Z"
  },
  "permissions": ["view_reports", "view_products", "manage_products", "..."],
  "assignableRoles": ["admin", "manager", "employee", "viewer"]
}
```

A user object **never** contains the password hash or `tokenVersion`.

**Password rule** (used everywhere a password is chosen): **8–72 characters, with at least one letter and one number.** Bcrypt only reads the first 72 bytes of a password, so anything longer would silently be ignored.

### `POST /auth/login`
Public. Rate limit: **10 failed attempts per 15 minutes per IP address** (successful logins don't count).

Request: `{ "email": "admin@demo.com", "password": "Admin@123" }`. The email is trimmed and lower-cased, so `" ADMIN@demo.com"` works too.

| Result | Status | Body |
|---|---|---|
| Success | `200` | session object, plus both cookies are set |
| Missing or invalid fields | `400` | `errors.email` / `errors.password` |
| Wrong email **or** wrong password | `401` | `"Wrong email or password"`. The same message is used for both on purpose, so an attacker can't find out which emails exist |
| Account deactivated | `403` | `"This account has been deactivated. Ask an admin for help."` |
| Too many failed tries | `429` | `"Too many login attempts. Please wait 15 minutes and try again."` |

### `POST /auth/refresh`
Uses the `refresh_token` cookie. No body.

- `204`: new `access_token` and `refresh_token` cookies are set.
- `401`: the cookie is missing, expired, tampered with or revoked (old `tokenVersion`), or the user is deactivated or deleted. Both cookies are cleared.

### `POST /auth/logout`
No body, and no login is needed, so it works even with an expired access token. If the refresh cookie is valid, the user's `tokenVersion` goes up, which **logs them out on every device**. Both cookies are always cleared.

`204`

### `GET /auth/me`
Answers "who am I?" and is called when the app starts.

| Situation | Status | Body |
|---|---|---|
| Logged in | `200` | session object (also while `mustChangePassword` is `true`) |
| No cookies at all (a first visit) | `200` | `{ "user": null }`. This isn't an error, just "nobody here" |
| Access cookie missing or expired, but a refresh cookie exists | `401` | the app refreshes and asks again |
| Access cookie invalid, or the user was deactivated or deleted | `401` | |

### `PATCH /auth/me`
Logged in. Lets you change **your own** name and phone. Email and role can't be changed here.

Request (both optional): `{ "name": "Ava A. Admin", "phone": "+1 555 0100" }`. `name` is 2–80 characters and `phone` is at most 30 characters (an empty string removes it).

`200` → session object. `400` → field errors.

### `POST /auth/change-password`
Logged in. **Still allowed** while `mustChangePassword` is `true`.

Request: `{ "currentPassword": "Temp-1234", "newPassword": "MyN3wPassword" }`. `newPassword` must follow the password rule and be different from the current one.

| Result | Status | Body |
|---|---|---|
| Success | `200` | session object (`mustChangePassword` is now `false`), plus new cookies. **Other devices are logged out.** |
| Current password wrong | `400` | `errors.currentPassword: "Current password is wrong"` |
| New password breaks the rule or is the same as the old one | `400` | `errors.newPassword` |

### Temporary passwords (`mustChangePassword`)
When an admin creates an account or resets a password, the user gets a **temporary password** and `mustChangePassword: true`. Until they choose their own password, every endpoint **except** `GET /auth/me`, `POST /auth/change-password`, `POST /auth/logout` and `POST /auth/refresh` answers:

`403` → `{ "message": "Please choose a new password first", "code": "PASSWORD_CHANGE_REQUIRED" }`

---

## 5. Roles

### `GET /roles`
Permission: `manage_settings`. Returns the table from section 2, which the Settings page shows.

```json
{
  "roles": ["admin", "manager", "employee", "viewer"],
  "permissions": [
    { "key": "view_reports", "label": "View dashboard & reports" },
    { "key": "manage_products", "label": "Add, edit & archive products" }
  ],
  "rolePermissions": {
    "admin": ["view_reports", "..."],
    "viewer": ["view_reports", "view_products", "view_orders"]
  }
}
```

---

## 6. Users

The user object looks like `session.user` above. Text is sorted ignoring capital letters, and rows with equal values are kept in a fixed order, so nobody appears on two pages.

### `GET /users`
Permission: `view_users`.

Query: `search` (matches name or email), `role`, `status` (`active` | `inactive`), `sort` (`name` | `email` | `role` | `createdAt` | `lastLoginAt`, default `name`), `order` (`asc` | `desc`), `page`, `limit`.

`200` → list of users.

### `POST /users`
Permission: `manage_users` + rank rule.

Request: `{ "name": "Ella Employee", "email": "ella@demo.com", "role": "employee", "phone": "" }`

`201` → `{ "user": { ... }, "temporaryPassword": "Kq7-mPz2-Xw9" }`. The server **generates** the temporary password and shows it **only this once**. The creator passes it on, and the new user must change it at first login.

Errors: `400` fields, `403` role not allowed for you, `409` `"That email is already in use"`.

### `PATCH /users/:id`
Permission: `manage_users` + all three rules.

Request (all optional): `{ "name", "email", "phone", "role", "isActive" }`

`200` → `{ "user": { ... } }`. Deactivating someone ends their session on their next request and cancels their refresh tokens, so after being reactivated they must log in again. Admins may edit their *own* name, email and phone here, but not their role or status.

Errors: `403` (`"You can only manage employees and viewers"`, `"You can't give someone the manager role"`, `"You can't change your own role"`, `"You can't deactivate yourself"`), `404` (unknown or malformed id), `409` (`"The last active admin must stay an active admin"`, `"That email is already in use"`).

### `POST /users/:id/reset-password`
Permission: `manage_users` + rank rule. Not for yourself (`403 "To change your own password, use My profile"`).

`200` → `{ "temporaryPassword": "..." }`. Also logs that user out everywhere and sets `mustChangePassword`.

### `DELETE /users/:id`
Permission: `delete_users`. You can't delete yourself (`403 "You can't delete your own account"`) or the last active admin (`409`). **Deactivating is usually better**, because orders keep pointing at the person.

`204`. Errors: `403`, `404`, `409`.

---

## 7. Products

```json
{
  "id": "...",
  "name": "Wireless Mouse",
  "sku": "WM-100",
  "category": "Accessories",
  "priceCents": 2499,
  "stock": 42,
  "reorderLevel": 20,
  "isActive": true,
  "createdAt": "...",
  "updatedAt": "..."
}
```

`sku` is unique and stored in UPPERCASE. `isActive: false` means **archived**: the product is hidden from new orders but kept for old ones. Products are never deleted.

**Running low** means `stock <= reorderLevel` (each product has its own level, default 5: three laptops left is fine, three cables is not). Out of stock (`stock: 0`) counts as running low too.

**Stock only changes with a reason.** After a product is created, its `stock` can't be edited directly: orders take and return it, and people use `POST /products/:id/adjust-stock`. Every change is saved as a **stock movement** (below), so a product's movements always add up to its stock, like the lines of a bank statement add up to the balance.

### `GET /products`
Permission: `view_products`.

Query: `search` (name or SKU), `category`, `archived` (`false` default = active only | `true` = archived only | `all`), `stock` (`low` = running low, out of stock included | `out` = out of stock only), `sort` (`name` | `sku` | `category` | `priceCents` | `stock` | `createdAt`, default `name`), `order`, `page`, `limit`.

`200` → list of products.

### `GET /products/categories`
Permission: `view_products`. `200` → `{ "categories": ["Accessories", "Audio", "..."] }` (A→Z), used for the filter drop-down.

### `GET /products/:id`
Permission: `view_products`. `200` → `{ "product": { ... } }`. `404` if not found.

### `POST /products`
Permission: `manage_products`.

Request: `{ "name", "sku", "category", "priceCents", "stock", "reorderLevel"? }`. Rules: `name` 2–100 characters, `sku` 2–30 letters/digits/dashes, `category` 2–40 characters, `priceCents` a whole number from 0 to 100,000,000, `stock` (the **starting** stock) and `reorderLevel` (optional, default 5) whole numbers from 0 to 1,000,000.

`201` → `{ "product": { ... } }`. A starting stock above 0 is saved as an `initial` stock movement. `400` → field errors (e.g. `errors.priceCents: "Price must be in whole cents"`). `409` → `errors.sku: "That sku is already in use"`, whatever the capitals.

### `PATCH /products/:id`
Permission: `manage_products`. Takes any of `name`, `sku`, `category`, `priceCents`, `reorderLevel`, plus `isActive` (archive or restore). `200` → `{ "product": { ... } }`.

Sending `stock` is a `400` with `errors.stock: "Stock can't be typed in here: use Adjust stock, so every change has a reason"`.

### Stock movements

```json
{
  "id": "...",
  "product": "productId",
  "reason": "received",
  "change": 12,
  "stockAfter": 54,
  "note": "Delivery from TechSupply",
  "order": { "id": "...", "orderNumber": "ORD-01543" },
  "by": { "id": "...", "name": "Ella Employee" },
  "createdAt": "..."
}
```

| `reason` | Written by | `change` |
|---|---|---|
| `received` | a person (*Adjust stock*): a delivery arrived | `+quantity` |
| `damaged` | a person: broken, can't be sold | `−quantity` |
| `lost` | a person: lost or stolen | `−quantity` |
| `count` | a person counted the shelf: the stock **becomes** what they counted | the difference, can be `0` |
| `initial` | the server: a new product's starting stock | `+stock` |
| `sold` | the server: an order took it (`order` is set) | `−quantity` |
| `cancelled` | the server: a cancelled order put it back (`order` is set) | `+quantity` |
| `returned` | the server: a delivered order came back and went on the shelf again (`order` is set) | `+quantity` |

`order` only appears on `sold`, `cancelled` and `returned`. `note` is `""` when none was typed. `by` is a copy of the person's name, like on orders. Movements are written **after** the stock has changed, and best effort, like the activity log: if writing one fails, the change still counts and the server logs the problem.

### `POST /products/:id/adjust-stock`
Permission: `adjust_stock`. Works on archived products too (a count or a breakage still happens).

```json
{ "reason": "received", "quantity": 12, "note": "Delivery from TechSupply" }
```

Rules: `reason` is `received` | `damaged` | `lost` | `count`; `quantity` a whole number up to 1,000,000, at least 1 (for `count` it is the number counted, so 0 is allowed); `note` optional, at most 200 characters. The change happens in **one MongoDB step**: removing 2 only succeeds if at least 2 are left, so two people can't both remove the last one.

`200` → `{ "product": { ... } }` (with the new `stock`). Also writes a stock movement and a `product.stock_adjusted` activity entry. Errors: `400` field errors (`errors.quantity: "Quantity must be at least 1"`), `404`, `409` `"Only 3 left of Wireless Mouse"` / `"Mini PC has no stock to remove"`.

### `GET /products/:id/stock-history`
Permission: `view_products`. Query: `page`, `limit`. That product's stock movements, **newest first**. `200` → list of stock movements. `404` if the product doesn't exist.

---

## 8. Orders

```json
{
  "id": "...",
  "orderNumber": "ORD-01001",
  "customer": { "name": "Sam Shopper", "email": "sam@example.com", "phone": "" },
  "items": [
    { "product": "productId", "name": "Wireless Mouse", "sku": "WM-100", "priceCents": 2499, "quantity": 2, "returnedQuantity": 0 }
  ],
  "subtotalCents": 4998,
  "discountCents": 500,
  "discount": { "code": "SAVE10", "type": "percent", "value": 1000, "description": "10% off" },
  "taxCents": 382,
  "taxRateBasisPoints": 850,
  "totalCents": 4880,
  "itemCount": 2,
  "status": "pending",
  "nextStatuses": ["paid", "cancelled"],
  "shippingAddress": { "line1": "12 Main Street", "line2": "", "city": "Bristol", "postcode": "BS1 4ST", "country": "United Kingdom" },
  "paymentMethod": "card",
  "trackingNumber": "FP44218003",
  "carrier": "FastPost",
  "notes": "Ring the bell twice",
  "returns": [],
  "refundedCents": 0,
  "returnedCount": 0,
  "returnState": "none",
  "createdBy": { "id": "...", "name": "Ella Employee" },
  "history": [
    { "status": "pending", "by": { "id": "...", "name": "Ella Employee" }, "at": "..." }
  ],
  "createdAt": "...",
  "updatedAt": "..."
}
```

`name`, `sku` and `priceCents` in each item are **copied at the moment of purchase**, like a printed receipt, so changing a product later never changes old orders. `createdBy` and `history[].by` keep the person's name too, so they still read correctly if that account is deleted.

**The money.** An order holds four numbers that always fit together: `subtotal − discount + tax = total`. Tax is charged on what the customer really pays, so **after** the discount. The `discount` and `taxRateBasisPoints` are **copies**, like the prices — switching a code off or changing the shop's tax rate never changes an old order. `discount` is `null` when no code was used, and orders saved before this existed answer with `subtotalCents` equal to their total, no discount and no tax. Details in **section 14**.

**The paperwork.** Besides the receipt (items and total), an order carries what the staff need *after* it was placed:

| Field | Meaning |
|---|---|
| `shippingAddress` | Where the parcel goes: `line1`, `line2`, `city`, `postcode`, `country`. Every part may be `""` — a sale at the counter has no address at all. |
| `paymentMethod` | `cash` \| `card` \| `bank_transfer` \| `online`. Default `cash`. Just a note of how the money arrived; the shop doesn't take payments itself. |
| `trackingNumber`, `carrier` | The parcel's number and who delivers it. Empty until it has actually been sent. |
| `notes` | A note for colleagues ("gift wrap"). The customer never sees it; it isn't on the invoice. |

Orders saved before these fields existed answer with the defaults (`cash`, empty address, empty note).

**Returns and refunds.** Once an order is `delivered`, items can come back:

| Field | Meaning |
|---|---|
| `returns` | One entry per return — an order can have several (two items back today, one more next week). Each holds `items` (`product`, `name`, `sku`, `quantity`, `refundCents`), `reason`, `note`, `restocked`, `refundCents`, `by` and `at`. |
| `items[].returnedQuantity` | How many of that line came back. Never more than `quantity`, and it only grows. |
| `refundedCents`, `returnedCount` | Running totals, so lists and the Dashboard don't have to add up every return. |
| `returnState` | Worked out by the server: `none`, `partial` or `full`. The app shows a badge from it instead of comparing numbers itself. |

A return never changes the `status`: a delivered order stays delivered — it just has money and items back on it. Returns are never un-booked; a mistake is fixed by selling the item again.

**Status flow:** `pending → paid → shipped → delivered`. An order can also be `cancelled` while it is `pending` or `paid`. Cancelling **puts the stock back**. `delivered` and `cancelled` are final. **`nextStatuses`** lists the statuses the order may move to right now. The server decides this, so the app shows only the buttons that make sense, and only to people with the permission.

### `GET /orders`
Permission: `view_orders`.

Query: `search` (order number, customer name or email), `customerEmail` (exact match, ignoring capitals: one customer's orders, used by the Customers page), `status`, `returned` (`true` = only orders something came back from), `from` / `to` (`YYYY-MM-DD` in UTC, by creation date; `to` includes the whole day), `sort` (`createdAt` | `totalCents` | `orderNumber`, default `createdAt`), `order` (default `desc`, newest first), `page`, `limit`.

`200` → list of orders.

### `GET /orders/:id`
Permission: `view_orders`. `200` → `{ "order": { ... } }`. `404` if not found.

### `POST /orders`
Permission: `create_orders`.

```json
{
  "customer": { "name": "Sam Shopper", "email": "sam@example.com", "phone": "" },
  "items": [ { "productId": "...", "quantity": 2 } ],
  "shippingAddress": { "line1": "12 Main Street", "city": "Bristol", "postcode": "BS1 4ST" },
  "paymentMethod": "card",
  "notes": "Gift wrap requested",
  "discountCode": "SAVE10"
}
```

`shippingAddress`, `paymentMethod`, `notes` and `discountCode` are all optional — leave them out for a plain sale at the counter. A `discountCode` is looked up, checked and applied by the server (section 14); the browser never sends an amount. A `trackingNumber` can't be sent here: the parcel doesn't exist yet (use `PATCH /orders/:id` below).

Rules: 1–20 lines, `quantity` a whole number 1–1000, each product at most once, `customer.name` 2–80 characters, and `customer.email`/`phone` optional (empty string allowed). **Prices come from the database, never from the browser**, and any `priceCents` sent is ignored. The stock is taken immediately. If one line fails, the stock taken by earlier lines is put back. Once the order is saved, each line writes a `sold` stock movement (section 7).

`201` → `{ "order": { ... } }`. Errors:
- `400`: field errors (`errors["customer.name"]`, `errors.items: "Each product can only be added once"`, `"Add at least one product"`), `"Mini PC is archived and can't be ordered"`, or `"A product in this order no longer exists"`
- `409`: `"Only 3 left of Wireless Mouse"` or `"Mini PC is out of stock"`

### `PATCH /orders/:id`
Permission: `update_orders`. The **paperwork only** — never the items, the total or the status.

```json
{
  "shippingAddress": { "line1": "2 New Road", "city": "Bath", "postcode": "BA1 1AA" },
  "paymentMethod": "bank_transfer",
  "trackingNumber": "FP44218003",
  "carrier": "FastPost",
  "notes": "Left with the neighbour"
}
```

Everything is optional: send only what changes. `shippingAddress` **replaces the whole address**, so send all five parts — a part left out becomes `""`. Anything else (`items`, `totalCents`, `status`, …) is silently dropped by the validation, exactly as it is everywhere else: the receipt is never rewritten, and the status has its own endpoint.

A **cancelled** order is finished, so only its `notes` may still change — that's where "customer changed their mind" belongs.

`200` → `{ "order": { ... } }`. Errors: `400` (field errors, e.g. `errors.paymentMethod`), `403`, `404`, `409` `"A cancelled order can only have its note changed"`.

### `PATCH /orders/:id/status`
Permission: `update_orders`. Setting `cancelled` also needs `cancel_orders` (`403 "You don't have permission to cancel orders"`).

Request: `{ "status": "paid" }`

Cancelling puts each line's stock back and writes a `cancelled` stock movement per line.

`200` → `{ "order": { ... } }`. Errors: `403`, `404`, `409` (`"A shipped order can't be changed to paid"`, or `"Someone else just changed this order. Reload it and try again."` when two people click at the same moment).

### `POST /orders/:id/returns`
Permission: `manage_returns` (admins and managers — a return pays money back, like cancelling).

```json
{
  "items": [ { "productId": "...", "quantity": 1 } ],
  "reason": "not_needed",
  "note": "Changed their mind",
  "restock": true
}
```

- `reason`: `damaged` | `wrong_item` | `not_needed` | `other`. `restock` is required and is a real choice, not guessed from the reason: the person at the counter can see whether the item is still sellable. Damaged goods normally **don't** go back on the shelf.
- **The refund is worked out by the server** from the prices stored *on the order*, so a price change since the sale can never pay the customer more (or less). No amount is ever sent by the browser.
- Rules: 1–20 lines, each product at most once, and never more than is left of that line (`quantity - returnedQuantity`).
- When `restock` is true, each line's stock goes back up and writes a `returned` stock movement with the order's number (section 7). The stock follows the paperwork here, the other way round from creating an order: if putting it back failed, the customer would still rightly have their refund.
- **Safe against double clicks:** the update only happens if the order still has exactly as many returns as we just read (`returns: { $size: n }`), so two people clicking together produce one `201` and one `409` — never two refunds.

`201` → `{ "order": { ... } }` (the whole order, with the new return on it). Errors:
- `400`: field errors, or `"That product is not on this order"`
- `403`: without `manage_returns`
- `404`: no such order
- `409`: `"Only delivered orders can be returned — this one is pending"`, `"Only 2 of Mouse can still be returned"`, `"Mouse has already been returned"`, or `"Someone else just changed this order. Reload it and try again."`

Logs `order.returned` (section 11).

---

## 9. Dashboard

### `GET /dashboard`
Permission: `view_reports`. Cancelled orders are left out of every number. Months are calendar months in UTC.

```json
{
  "stats": {
    "users":        { "value": 23,     "change": 9.5 },
    "itemsSold":    { "value": 69,     "change": 38 },
    "revenueCents": { "value": 879414, "change": 43.3 },
    "orders":       { "value": 28,     "change": null }
  },
  "monthly": [
    { "month": "2025-11", "label": "Nov", "orders": 24, "revenueCents": 1520000, "itemsSold": 52 }
  ],
  "lowStock": [ { "id": "...", "name": "Mini PC", "sku": "PC-MINI", "stock": 0, "reorderLevel": 3, "...": "..." } ],
  "recentOrders": [ { "id": "...", "orderNumber": "ORD-01543", "...": "..." } ]
}
```

- `revenueCents` and `itemsSold` are **net**: money paid back and items that came back (section 8) are subtracted. A refund counts against the month of the **order**, not the month it was paid back, so each month keeps showing what the shop really earned from the orders it took.
- `itemsSold`, `revenueCents` and `orders` cover **this month so far**. `change` compares them with the **same days of last month**, so on the 14th, Oct 1–14 is compared with Sep 1–14 and a half-finished month doesn't look like a drop. It is rounded to 1 decimal, and `null` when last month had nothing to compare with.
- `users` is the number of active accounts. Its `change` is the % growth since the 1st of this month.
- `monthly` always has **12 entries**, from oldest to newest, ending with the current month. Months with no orders appear with zeros.
- `lowStock` lists at most 5 active products that are running low (`stock <= reorderLevel`, section 7), lowest stock first. `recentOrders` is the 5 newest orders (all statuses).

---

## 10. Customers

There is **no customers collection**. Every order keeps its own copy of the customer, like a receipt, and this endpoint builds the customer list from those copies: all orders with the same email address belong to one customer.

```json
{
  "email": "sarah.lee@example.com",
  "name": "Sarah Lee",
  "phone": "+1 555 4821",
  "orderCount": 7,
  "spentCents": 41286,
  "firstOrderAt": "2025-11-03T10:12:00.000Z",
  "lastOrderAt": "2026-10-09T15:40:00.000Z"
}
```

- The **email is the customer's identity** (there is no `id`). Orders without an email (walk-in sales) belong to nobody and aren't listed.
- `name` comes from the customer's **newest** order, and `phone` from their newest order **that has one**, so a corrected spelling or a new number shows up after their next order.
- `orderCount` counts every order, cancelled ones too. `spentCents` leaves cancelled orders out, like the dashboard.

### `GET /customers`
Permission: `view_orders`. The page shows nothing the Orders list doesn't already show to the same people, so it has no permission of its own.

Query: `search` (name or email, contains), `email` (exact match, ignoring capitals: at most one customer), `sort` (`name` | `orderCount` | `spentCents` | `lastOrderAt`, default `lastOrderAt`), `order` (default `desc`), `page`, `limit`.

`200` → a list of customers, plus `ordersWithoutEmail`: how many orders (in the whole shop, not just this search) have no email and so aren't counted for any customer.

```json
{ "items": [ { "email": "...", "...": "..." } ], "total": 102, "page": 1, "pages": 6, "limit": 20, "ordersWithoutEmail": 81 }
```

To list one customer's orders, use `GET /orders?customerEmail=...`.

---

## 11. Activity log

Every change made through the API leaves an **entry**: who did what, to what, and when. It works like the visitor book at a front desk: the server writes in it, and nobody can edit or remove a line.

```json
{
  "id": "...",
  "area": "products",
  "action": "product.updated",
  "actor": { "id": "...", "name": "Max Manager" },
  "target": { "id": "...", "label": "Wireless Mouse" },
  "changes": [
    { "field": "priceCents", "from": 2499, "to": 1999 },
    { "field": "reorderLevel", "from": 5, "to": 20 }
  ],
  "createdAt": "2026-10-15T09:30:00.000Z"
}
```

- `actor` and `target.label` are **copies** of the names at that moment, like on orders, so entries still read correctly after a user is deleted or a product renamed. `target.label` is the user's name, the product's name or the order number.
- `changes` holds **only the fields that really changed**. An edit that changes nothing writes no entry. For *created* events it holds the main starting values, with `from: null`.
- **Passwords never appear**, not even temporary ones, and neither do hashes. The entry only says that a password was reset or changed.
- Only **successful** requests write an entry. A request that fails (400, 403, 409, …) writes nothing.
- The entry is written **after** the change itself. If writing it fails, the change still counts; the server logs the problem.

| `area` | `action` | `target` | `changes` |
|---|---|---|---|
| `users` | `user.created` | the new user | `role`, `email` (from `null`) |
| `users` | `user.updated` | the user | any of `name`, `email`, `phone`, `role`, `isActive` |
| `users` | `user.password_reset` | the user | none |
| `users` | `user.deleted` | the user (copied before deleting) | none |
| `products` | `product.created` | the product | `priceCents`, `stock` (from `null`) |
| `products` | `product.updated` | the product | any of `name`, `sku`, `category`, `priceCents`, `reorderLevel`, `isActive` |
| `products` | `product.stock_adjusted` | the product | `stock` (from → to), then `reason` and, if one was typed, `note` (from `null`) |
| `orders` | `order.created` | the order (`label` = order number) | `customer` (the name), `totalCents`, and `discount` (the code) when one was used — all from `null` |
| `orders` | `order.status_changed` | the order | `status` |
| `orders` | `order.updated` | the order | any of `shippingAddress` (as one readable line), `paymentMethod`, `trackingNumber`, `carrier`, `notes` |
| `orders` | `order.returned` | the order | `refundedCents` and `returnedCount` (the running totals, from → to, so one return's amount is the difference), then `reason`, `restocked` and, if one was typed, `note` (from `null`) |
| `account` | `account.signed_in` | yourself | none |
| `account` | `account.password_changed` | yourself | none |
| `account` | `account.profile_updated` | yourself | `name` and/or `phone` |
| `settings` | `settings.updated` | the shop details (`label` = "Store details") | any of `storeName`, `storeAddress`, `storeEmail`, `storePhone`, `invoiceFooter`, `taxRateBasisPoints`, `taxLabel` |
| `discounts` | `discount.created` | the code (`label` = the code) | `type`, `value` (from `null`) |
| `discounts` | `discount.updated` | the code | any of `description`, `type`, `value`, `minSubtotalCents`, `startsAt`, `endsAt`, `maxUses`, `isActive` |

Stock that changes **because of an order** (taken when it's created, put back when it's cancelled) isn't logged here: the order entry already explains it, and the product's stock history (section 7) shows every unit.

### `GET /activity`
Permission: `view_activity` (admins only: the log also shows what every admin did).

Query: `area` (`users` | `products` | `orders` | `account` | `settings` | `discounts`), `search` (the person's name or the target's label, contains), `from` / `to` (`YYYY-MM-DD` in UTC; `to` includes the whole day), `page`, `limit`. Always newest first.

`200` → a list of entries.

---

## 12. Shop settings

The shop's **own** details — the name and address printed at the top of an invoice. Not a person's preferences (dark mode lives in the browser), and not secret.

There is only ever **one** settings document, like the sign above the door. The first request creates it with the defaults, in one single step, so two requests arriving together can never make two of them.

```json
{
  "storeName": "Bright Electronics",
  "storeAddress": "14 Fairfax Street
Bristol BS1 3DB
United Kingdom",
  "storeEmail": "hello@bright-electronics.test",
  "storePhone": "+44 117 496 0100",
  "invoiceFooter": "Thanks for shopping with us! Returns accepted within 30 days with this invoice.",
  "taxRateBasisPoints": 2000,
  "taxLabel": "VAT",
  "createdAt": "...",
  "updatedAt": "..."
}
```

`storeAddress` is one text box with line breaks, so each shop can lay its address out the way it likes. `invoiceFooter` is printed under the total.

**`taxRateBasisPoints`** is the tax added to every **new** order, in basis points — hundredths of a percent as a whole number: `2000` = 20%, `850` = 8.5%. Whole numbers for the same reason money is in cents: `8.5` cannot be stored exactly, `850` always can. `0` means this shop charges no tax, and then no tax line is printed at all. `taxLabel` is what it's called on the invoice ("VAT", "Sales tax", "GST"). Each order keeps a copy of the rate it was charged, so changing this never changes an old order.

### `GET /settings`
**Any signed-in user** — no permission needed. Whoever may print an invoice needs the shop's name on it.

`200` → `{ "settings": { ... } }`.

### `PATCH /settings`
Permission: `manage_settings` (admins).

Request: any of the seven fields; send only what changes. An empty text is allowed — that's how a line is cleared. `storeEmail` is trimmed and lower-cased before it's checked, and `""` skips the check.

`taxRateBasisPoints` must be a whole number between 0 and 10000 (`400 "Tax rate must be a whole number of basis points (850 = 8.5%)"` / `"Tax rate can't be more than 100%"`).

`200` → `{ "settings": { ... } }`. Errors: `400` (field errors, e.g. `errors.storeName`), `403`. Logs `settings.updated` (section 11).

---

## 13. Reports and CSV exports

The Dashboard (section 9) answers *"how are we doing this month?"*. Reports answer *"what happened between these two dates?"* — and can hand the rows to a spreadsheet.

Every number here is **net**, exactly like the Dashboard: items that came back and money that went back don't count as sales, and **cancelled orders never count at all**.

How one line's net sale is worked out: each order line keeps `returnedQuantity` (section 8), so

```
sold    = quantity − returnedQuantity
revenue = priceCents × sold
```

That same subtraction gives the figure for one product, one category or the whole shop.

### `GET /reports`
Permission: `view_reports` — the same as the Dashboard, because it answers the same kind of question.

Query: `from` / `to` (`YYYY-MM-DD`, whole UTC days). Both default to **the last 30 days ending today**. `from` must be on or before `to`, and the range can cover at most **366 days** (a longer chart is unreadable, and a lot of rows to build).

```json
{
  "range": { "from": "2026-10-02", "to": "2026-10-31" },
  "summary": {
    "orders": 68,
    "revenueCents": 412300,
    "grossCents": 429800,
    "refundedCents": 17500,
    "discountCents": 9400,
    "taxCents": 68700,
    "itemsSold": 131,
    "ordersWithReturns": 4,
    "averageOrderCents": 6063
  },
  "daily": [ { "date": "2026-10-02", "orders": 3, "revenueCents": 18700 } ],
  "topProducts": [ { "productId": "...", "name": "Mini PC", "sku": "PC-MINI", "quantitySold": 4, "revenueCents": 179600 } ],
  "byCategory": [ { "category": "Computers", "quantitySold": 7, "revenueCents": 489300 } ],
  "byStaff": [ { "name": "Ella Employee", "orders": 31, "revenueCents": 198400 } ],
  "byPaymentMethod": [ { "method": "card", "orders": 40, "revenueCents": 254100 } ]
}
```

- `revenueCents` = `grossCents − refundedCents`: what actually went through the till, tax included and discounts already off. `averageOrderCents` is that divided by the number of orders (0 when there are none).
- `discountCents` and `taxCents` are reported beside it, because tax isn't the shop's money to keep.
- `daily` has **one row per day in the range**, quiet days included with zeros — a chart with gaps lies about the shape.
- `topProducts` is the 10 products that brought in the most money. `byCategory` uses a `$lookup` on the products, because an order line doesn't store the category (a receipt doesn't need it); a product that no longer exists lands under `"Unknown"`.
- `byStaff` groups on the **name copied onto the order**, so it still reads correctly after someone's account is deleted.
- An empty period answers `200` with zeros and empty lists — not an error.

`400`: `errors.from` `"'from' must be on or before 'to'"`, `errors.to` `"A report can cover at most 366 days"`, or a date that isn't `YYYY-MM-DD`.

### The CSV downloads
Permission: **`export_data`** (admins and managers). Everyone can *see* these numbers on screen; a CSV is a file of hundreds of people's details that leaves the building, so taking one needs more.

| Endpoint | Query | One row per |
|---|---|---|
| `GET /reports/orders.csv` | `from`, `to`, `status` | order — subtotal, discount code, discount, tax and total, with its lines in one "Products" cell |
| `GET /reports/products.csv` | `search`, `category`, `archived` | product (including a "Stock value" = stock × price) |
| `GET /reports/customers.csv` | `from`, `to` | customer, grouped by email like section 10 (walk-ins without an email aren't customers) |

Each answers with `Content-Type: text/csv` and `Content-Disposition: attachment; filename="orders-2026-10-31.csv"`, so the browser offers "Save as…". The filters are the same ones the matching list page uses, so **what you see is what you get**. Cancelled orders *are* in the orders file unless `status` filters them out: an accountant wants to see them. At most **5000 rows** per file.

Three details that matter for a file a person opens in Excel:
1. A cell containing a comma, a quote or a line break is wrapped in double quotes, and its own quotes are doubled.
2. A cell starting with `=`, `+`, `-` or `@` gets a `'` in front, so Excel shows it as text instead of **running it as a formula**.
3. The file starts with a byte order mark, or Excel on Windows reads it in its own old encoding and shows `Ã©` instead of `é`.

Money is written as a plain number (`24.99`, no `$`) so a spreadsheet can add it up, and dates as `2026-10-31 14:05` in UTC.

---

## 14. Discount codes

A code the customer says at the till: `WELCOME10`, `SAVE5`. Codes are stored in **capitals**, so "save10" and "SAVE10" are the same one, and they are **never deleted** — old orders name them.

```json
{
  "id": "...",
  "code": "WELCOME10",
  "description": "10% off a first order",
  "type": "percent",
  "value": 1000,
  "minSubtotalCents": 0,
  "startsAt": "2025-12-01T00:00:00.000Z",
  "endsAt": null,
  "maxUses": 0,
  "usedCount": 31,
  "isActive": true,
  "createdAt": "...",
  "updatedAt": "..."
}
```

`value` means something different for each `type`, and both are whole numbers so nothing can round wrongly:

| `type` | `value` holds | Example |
|---|---|---|
| `percent` | **basis points** — hundredths of a percent | `1000` = 10%, `750` = 7.5% |
| `fixed` | **cents** off | `500` = $5.00 off |

- `minSubtotalCents`: the code only works on an order of at least this much (`0` = no minimum).
- `startsAt` / `endsAt`: either may be `null` — no start means "already running", no end means "until someone switches it off".
- `maxUses`: how many times it may be used in total (`0` = unlimited). `usedCount` is only ever changed by the server, when an order claims the code.
- `isActive: false` = switched off, like an archived product.

A fixed code never takes off more than the order is worth: `$5 off` on a `$3` order makes it free, not `−$2`.

### `GET /discounts`
Permission: `manage_discounts` (admins and managers).

Query: `search` (code or description, contains), `status` (`active` | `off`), `sort` (`code` | `createdAt` | `usedCount` | `endsAt`, default `createdAt`), `order` (default `desc`), `page`, `limit`.

`200` → a list of codes. Whether a code is usable **today** also depends on its dates and `usedCount`; the list page works that out per row rather than filtering on it.

### `POST /discounts`
Permission: `manage_discounts`.

```json
{ "code": "spring-25", "description": "Spring sale", "type": "percent", "value": 2500, "minSubtotalCents": 0, "startsAt": "", "endsAt": "", "maxUses": 100, "isActive": true }
```

Rules: `code` 3–24 letters, digits or dashes (saved in capitals); `type` is `percent` or `fixed`; `value` at least 1, and **at most 10000 for a percentage** (100%); dates may be `""` or `null` for "no limit", and the start must be before the end.

`201` → `{ "discount": { ... } }`. Errors: `400` (field errors), `403`, `409` `"That code is already in use"` (the unique index is the final guard, even if two admins save at the same moment). Logs `discount.created`.

### `PATCH /discounts/:id`
Permission: `manage_discounts`. Everything is optional — send only what changes.

**The code itself can't be changed** (`400 "A code can't be renamed: switch this one off and make a new one"`): old orders name it, and a code that quietly became a different one would make them lie. `usedCount` can't be set either — only the server counts up.

`200` → `{ "discount": { ... } }`. Errors: `400`, `403`, `404`. Logs `discount.updated` (nothing is logged when nothing changed).

### `POST /discounts/check`
Permission: **`create_orders`** — whoever may take an order may try a code on it.

Request: `{ "code": "save10", "subtotalCents": 4998 }`

"Would this code work on an order of this much, and what would it take off?" It **changes nothing and claims nothing** — the code is only really used when the order is created, and the server checks it again there with the same rules. It exists so the person at the till sees the price before saving.

`200` → `{ "discount": { "code", "type", "value", "description" }, "discountCents": 500 }`. Errors: `404` `"There's no code SAVE10"`, `409` with the reason it can't be used (see below).

### Using a code on an order
`POST /orders` takes an optional `discountCode`. The browser **never sends an amount** — the server looks the code up, checks it and works out what it takes off.

The order then stores the money as four numbers that always fit together:

```
subtotal − discount + tax = total
```

Tax is charged on what the customer really pays, so **after** the discount: a $100 order with a 10% code and 8.5% tax costs `$100 − $10 + $7.65 = $97.65`.

The order also keeps a **copy** of the code (`discount: { code, type, value, description }`) and of the tax rate (`taxRateBasisPoints`), exactly like it copies prices — switching a code off or changing the shop's tax rate next year never changes what an old order says it cost.

**Claiming a use is safe against two tills at once.** `usedCount` goes up by one in a single MongoDB step that only succeeds while the code hasn't run out (`maxUses` is 0, or `usedCount` is still below it), so a "first 50 customers" code can never be used 51 times. It happens *after* the stock is safely taken; if the claim fails, the stock the order took is put back, so nothing is half-done.

Errors on `POST /orders`: `400` `errors.discountCode` `"There's no code NOPE"`, or `409` with one of

- `"Code SAVE10 is no longer active"`
- `"Code LATER isn't valid yet"`
- `"Code GONE has expired"`
- `"Code FIRST50 has been used up"`
- `"Code BIGSPEND needs an order of at least 50.00"`

### Refunds on an order with a discount or tax
A return gives back **the share the customer really paid**, not the shelf price: with a 10% code and 8.5% tax on a $200 order (paid: $195.30), returning one of two items refunds `$97.65`.

Each line is rounded on its own, so several returns could add up to a cent more or less than the order cost. So the return that brings the **whole** order back gives back exactly what is still unrefunded — everything in, everything out, to the cent — and an order can never be refunded more than it cost.
