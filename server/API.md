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
| `view_orders` | Orders and Customers lists | ✅ | ✅ | ✅ | ✅ |
| `create_orders` | New order | ✅ | ✅ | ✅ | |
| `update_orders` | Move an order forward (pending → paid → shipped → delivered) | ✅ | ✅ | ✅ | |
| `cancel_orders` | Cancel an order (puts the stock back) | ✅ | ✅ | | |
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
  "isActive": true,
  "createdAt": "...",
  "updatedAt": "..."
}
```

`sku` is unique and stored in UPPERCASE. `isActive: false` means **archived**: the product is hidden from new orders but kept for old ones. Products are never deleted.

### `GET /products`
Permission: `view_products`.

Query: `search` (name or SKU), `category`, `archived` (`false` default = active only | `true` = archived only | `all`), `sort` (`name` | `sku` | `category` | `priceCents` | `stock` | `createdAt`, default `name`), `order`, `page`, `limit`.

`200` → list of products.

### `GET /products/categories`
Permission: `view_products`. `200` → `{ "categories": ["Accessories", "Audio", "..."] }` (A→Z), used for the filter drop-down.

### `GET /products/:id`
Permission: `view_products`. `200` → `{ "product": { ... } }`. `404` if not found.

### `POST /products`
Permission: `manage_products`.

Request: `{ "name", "sku", "category", "priceCents", "stock" }`. Rules: `name` 2–100 characters, `sku` 2–30 letters/digits/dashes, `category` 2–40 characters, `priceCents` a whole number from 0 to 100,000,000, `stock` a whole number from 0 to 1,000,000.

`201` → `{ "product": { ... } }`. `400` → field errors (e.g. `errors.priceCents: "Price must be in whole cents"`). `409` → `errors.sku: "That sku is already in use"`, whatever the capitals.

### `PATCH /products/:id`
Permission: `manage_products`. Takes any of the fields above plus `isActive` (archive or restore). `200` → `{ "product": { ... } }`.

---

## 8. Orders

```json
{
  "id": "...",
  "orderNumber": "ORD-01001",
  "customer": { "name": "Sam Shopper", "email": "sam@example.com", "phone": "" },
  "items": [
    { "product": "productId", "name": "Wireless Mouse", "sku": "WM-100", "priceCents": 2499, "quantity": 2 }
  ],
  "totalCents": 4998,
  "itemCount": 2,
  "status": "pending",
  "nextStatuses": ["paid", "cancelled"],
  "createdBy": { "id": "...", "name": "Ella Employee" },
  "history": [
    { "status": "pending", "by": { "id": "...", "name": "Ella Employee" }, "at": "..." }
  ],
  "createdAt": "...",
  "updatedAt": "..."
}
```

`name`, `sku` and `priceCents` in each item are **copied at the moment of purchase**, like a printed receipt, so changing a product later never changes old orders. `createdBy` and `history[].by` keep the person's name too, so they still read correctly if that account is deleted.

**Status flow:** `pending → paid → shipped → delivered`. An order can also be `cancelled` while it is `pending` or `paid`. Cancelling **puts the stock back**. `delivered` and `cancelled` are final. **`nextStatuses`** lists the statuses the order may move to right now. The server decides this, so the app shows only the buttons that make sense, and only to people with the permission.

### `GET /orders`
Permission: `view_orders`.

Query: `search` (order number, customer name or email), `customerEmail` (exact match, ignoring capitals: one customer's orders, used by the Customers page), `status`, `from` / `to` (`YYYY-MM-DD` in UTC, by creation date; `to` includes the whole day), `sort` (`createdAt` | `totalCents` | `orderNumber`, default `createdAt`), `order` (default `desc`, newest first), `page`, `limit`.

`200` → list of orders.

### `GET /orders/:id`
Permission: `view_orders`. `200` → `{ "order": { ... } }`. `404` if not found.

### `POST /orders`
Permission: `create_orders`.

```json
{
  "customer": { "name": "Sam Shopper", "email": "sam@example.com", "phone": "" },
  "items": [ { "productId": "...", "quantity": 2 } ]
}
```

Rules: 1–20 lines, `quantity` a whole number 1–1000, each product at most once, `customer.name` 2–80 characters, and `customer.email`/`phone` optional (empty string allowed). **Prices come from the database, never from the browser**, and any `priceCents` sent is ignored. The stock is taken immediately. If one line fails, the stock taken by earlier lines is put back.

`201` → `{ "order": { ... } }`. Errors:
- `400`: field errors (`errors["customer.name"]`, `errors.items: "Each product can only be added once"`, `"Add at least one product"`), `"Mini PC is archived and can't be ordered"`, or `"A product in this order no longer exists"`
- `409`: `"Only 3 left of Wireless Mouse"` or `"Mini PC is out of stock"`

### `PATCH /orders/:id/status`
Permission: `update_orders`. Setting `cancelled` also needs `cancel_orders` (`403 "You don't have permission to cancel orders"`).

Request: `{ "status": "paid" }`

`200` → `{ "order": { ... } }`. Errors: `403`, `404`, `409` (`"A shipped order can't be changed to paid"`, or `"Someone else just changed this order. Reload it and try again."` when two people click at the same moment).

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
  "lowStock": [ { "id": "...", "name": "Mini PC", "sku": "PC-MINI", "stock": 0, "...": "..." } ],
  "lowStockLimit": 5,
  "recentOrders": [ { "id": "...", "orderNumber": "ORD-01543", "...": "..." } ]
}
```

- `itemsSold`, `revenueCents` and `orders` cover **this month so far**. `change` compares them with the **same days of last month**, so on the 14th, Oct 1–14 is compared with Sep 1–14 and a half-finished month doesn't look like a drop. It is rounded to 1 decimal, and `null` when last month had nothing to compare with.
- `users` is the number of active accounts. Its `change` is the % growth since the 1st of this month.
- `monthly` always has **12 entries**, from oldest to newest, ending with the current month. Months with no orders appear with zeros.
- `lowStock` lists at most 5 active products with `stock <= lowStockLimit`, lowest first. `recentOrders` is the 5 newest orders (all statuses).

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
    { "field": "stock", "from": 140, "to": 120 }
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
| `products` | `product.updated` | the product | any of `name`, `sku`, `category`, `priceCents`, `stock`, `isActive` |
| `orders` | `order.created` | the order (`label` = order number) | `customer` (the name), `totalCents` (from `null`) |
| `orders` | `order.status_changed` | the order | `status` |
| `account` | `account.signed_in` | yourself | none |
| `account` | `account.password_changed` | yourself | none |
| `account` | `account.profile_updated` | yourself | `name` and/or `phone` |

Stock that changes **because of an order** (taken when it's created, put back when it's cancelled) isn't logged as a product edit: the order entry already explains it.

### `GET /activity`
Permission: `view_activity` (admins only: the log also shows what every admin did).

Query: `area` (`users` | `products` | `orders` | `account`), `search` (the person's name or the target's label, contains), `from` / `to` (`YYYY-MM-DD` in UTC; `to` includes the whole day), `page`, `limit`. Always newest first.

`200` → a list of entries.
