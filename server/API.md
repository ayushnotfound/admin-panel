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
| `413` | Request body too large | over 100 kB — or over **32 kB** for a webhook body (section 18) |
| `422` | Understood, but unusable | a webhook payload that can't become a lead, e.g. no email anywhere in it (section 18) |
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

There are 3 roles, ranked from lowest to highest: **employee (1) < manager (2) < admin (3)**. The server decides what each role may do. React only *asks* (`can('...')`) and hides buttons, and the server checks again on every request.

> **The `viewer` role was removed in Phase 18.** It can no longer be created or assigned, but accounts that had it still exist — see *Legacy viewer accounts* at the end of this section.

| Permission | What it unlocks | Admin | Manager | Employee |
|---|---|:-:|:-:|:-:|
| `view_reports` | Dashboard | ✅ | ✅ | ✅ |
| `view_products` | Products list | ✅ | ✅ | ✅ |
| `manage_products` | Add / edit / archive products | ✅ | ✅ | |
| `adjust_stock` | Change stock with a reason: deliveries, damage, losses, shelf counts | ✅ | ✅ | ✅ |
| `view_orders` | Orders and Customers lists (seeing a customer record included) | ✅ | ✅ | ✅ |
| `create_orders` | New order | ✅ | ✅ | ✅ |
| `update_orders` | Move an order forward (pending → paid → shipped → delivered) | ✅ | ✅ | ✅ |
| `cancel_orders` | Cancel an order (puts the stock back) | ✅ | ✅ | |
| `manage_returns` | Take a return on a delivered order and refund it | ✅ | ✅ | |
| `manage_own_customers` | Add, edit & delete the customer **records in your scope** (section 10) | ✅ | ✅ | ✅ |
| `assign_customers` | Hand a customer or a lead to somebody else (section 10) | ✅ | ✅ | |
| `manage_discounts` | Create & edit discount codes | ✅ | ✅ | |
| `review_reports` | Read a colleague's weekly report and reply to it (section 17) | ✅ | ✅ | |
| `export_data` | Download the CSV exports | ✅ | ✅ | |
| `view_users` | Users list | ✅ | ✅ | |
| `manage_users` | Add / edit / deactivate users, reset passwords | ✅ | ✅ | |
| `delete_users` | Delete a user permanently | ✅ | | |
| `view_activity` | Activity log (who did what, and when) | ✅ | | |
| `create_chat_groups` | Start a group chat (section 16) | ✅ | ✅ | |
| `manage_integrations` | Connect external websites & apps that send us leads (section 18) | ✅ | | |
| `manage_settings` | Settings page | ✅ | | |

**Rules for managing users** (checked on the server):
1. **Rank:** you can only manage users ranked **below** you, and only give out roles below your own. **Admins** are the exception: they can manage everyone, including other admins. So a manager can only add, edit or deactivate employees — and, since Phase 19, **only the employees on their own team** (`403` `"You can only manage your own team"`). That covers renaming, deactivating, resetting a password and deleting: a manager runs a team, they don't run the shop.
2. **Not yourself:** nobody can change their own role, deactivate themselves or delete themselves from the Users page. Your own name, phone and password are changed through `/auth/me` and `/auth/change-password`.
3. **Last admin:** the last *active* admin can't be demoted, deactivated or deleted, so the system can never be left without an admin.

`assignableRoles` in the session (below) is the list of roles you're allowed to hand out under rule 1.

### Teams: who reports to whom

Phase 19 gave the shop a shape: **admin → managers → employees**.

| Role | `manager` | Why |
|---|---|---|
| employee | **exactly one**, an active manager | Everybody has somebody to report to, and every order has a team it belongs to (Phase 21 leans on this) |
| manager | **none** | Managers report to the admin, which is the one relationship that needs no field |
| admin | **none** | Nobody above them |

The field holds a **reference**, not a copy: `manager: ObjectId`. This is the one place in the
app that deliberately breaks the "copy the name onto the record" convention used by orders and
stock movements — those are receipts of something that happened, while a reporting line is a
*current* fact, and a copied name would quietly go stale the day the manager is renamed. The
name is resolved when it is read.

**The rules, all checked on the server:**

1. A manager reference must point to a user who is **active** and whose role is **manager**.
   Anything else is a `400` on `managerId`.
2. Nobody is their own manager (`400`), and no chain deeper than admin → manager → employee
   exists, because only employees may have a manager at all.
3. **An admin** assigns and moves freely. **A manager** creating an employee gets themselves
   as the manager automatically and may not name anybody else (`403`); they cannot move an
   employee to another team, and cannot clear a manager.
4. A **role change moves somebody between levels**, so the hierarchy moves with it:
   promoting an employee to manager clears their `manager`; demoting a manager to employee
   requires a `managerId` in the same request (`400` without one).
5. A manager who still has employees **cannot be deactivated, demoted or deleted** — `409`
   `"Move their 4 employees first."` The admin reassigns the team first. (Deleting the
   manager would leave their employees pointing at nobody; deactivating them would leave a
   team reporting to somebody who can't log in.)

### `GET /team`
Permission: none beyond being logged in — everybody is entitled to know who they report to.

`200` → `{ "manager": { id, name, email, phone, role } | null, "members": [user], "counts": { "members": 6 } }`

What is in it depends on who asks, which is why it is one endpoint and not three:

| Role | `manager` | `members` |
|---|---|---|
| employee | their manager (or `null` if they have not been assigned one yet) | `[]` — an employee has no team under them |
| manager | `null` (they report to the admin) | their own employees, active and inactive, by name |
| admin | `null` | every **manager**, by name — the admin's "team" is the managers |

An employee's own `GET /team` is the only way they can see somebody else's details, and it is
deliberately narrow: one person, the one they report to.

### Legacy viewer accounts

`viewer` used to be a fourth, read-only role. It was removed in Phase 18, but the accounts
that had it were **deactivated, not deleted** — their orders, stock movements and activity
entries name them, and deleting the user would leave that history pointing at nobody.

So the role still exists in the database and nowhere else:

| Where | What happens |
|---|---|
| `POST /users`, `PATCH /users/:id` with `role: "viewer"` | **400** `errors.role` `"Choose a valid role"` — zod only accepts the three real roles |
| `assignableRoles` in the session | never contains it, so it is in no dropdown |
| `permissionsFor('viewer')` | `[]` — a legacy account can do nothing at all |
| `POST /auth/login` as a legacy account | **403** `"This account type is no longer supported. Ask an admin to give you a role."` — before any password is accepted as valid, so it cannot be used as a way in |
| An access token for a legacy account | **401** on every request (`requireAuth` refuses an unsupported role, so a session opened before the upgrade dies at its next request) |
| `GET /users` | they are **still listed**, showing `viewer`, deactivated — an admin can see them and convert them to a real role |
| `GET /users?role=viewer` | **400** — the filter takes only real roles; the unfiltered list is how you find them |
| Managing one | admins only: a legacy role is in nobody's `assignableRoles`, and `ensureCanManage` makes an explicit exception for admins so these accounts aren't stranded |

**The migration** (run once, by hand, safe to repeat):

```bash
npm run migrate -w server -- remove-viewers
```

It deactivates every account whose role is `viewer` and bumps each one's `tokenVersion`, which
revokes their refresh tokens the same way an admin deactivating somebody does. It touches
nothing else: no other user, no order, no activity entry, and never the role itself. Running
it twice changes nothing the second time — it only matches accounts that are still active —
and it prints what it did.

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
  "manager": null,
  "permissions": ["view_reports", "view_products", "manage_products", "..."],
  "assignableRoles": ["admin", "manager", "employee"]
}
```

`manager` is `{ id, name, email }` for an **employee** and `null` for a manager or an admin
(who report to nobody) — so the browser knows who you report to without asking a second
endpoint. It sits next to `user` rather than inside it because it is a *resolved* value, not a
stored field: `user.manager` in the database is just an id.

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

Query: `search` (matches name or email), `role`, `status` (`active` | `inactive`), `manager` (a manager's id — whose team to show), `sort` (`name` | `email` | `role` | `createdAt` | `lastLoginAt`, default `name`), `order` (`asc` | `desc`), `page`, `limit`.

**Who you see depends on who you are** (Phase 19): an **admin** sees everybody; a **manager**
sees themselves and their own employees, and nothing of another manager's team — the filter is
applied in the database query, so there is no page size or search term that reaches past it.
`manager` narrows that further; a manager asking about another manager's team gets their own
scope back, which is an empty list.

Each user carries `manager: { id, name, email } | null`, resolved from the reference (one
`populate`, not a stored copy).

`200` → list of users.

### `POST /users`
Permission: `manage_users` + rank rule.

Request: `{ "name": "Ella Employee", "email": "ella@demo.com", "role": "employee", "phone": "", "managerId": "6710…a002" }`

`managerId` follows the hierarchy rules above:

| Creator | Role being created | `managerId` |
|---|---|---|
| admin | `employee` | **required** — `400` `errors.managerId` `"Choose a manager"` |
| admin | `manager` / `admin` | must be absent — `400` if sent |
| manager | `employee` | **ignored, and set to the creator**. Naming somebody else is a `403` |
| manager | anything else | `403` (rank rule) |

`201` → `{ "user": { ... }, "temporaryPassword": "Kq7-mPz2-Xw9" }`. The server **generates** the temporary password and shows it **only this once**. The creator passes it on, and the new user must change it at first login.

Errors: `400` fields, `403` role or manager not allowed for you, `409` `"That email is already in use"`.

### `PATCH /users/:id`
Permission: `manage_users` + all three rules + the hierarchy rules.

Request (all optional): `{ "name", "email", "phone", "role", "isActive", "managerId" }`

`200` → `{ "user": { ... } }`. Deactivating someone ends their session on their next request and cancels their refresh tokens, so after being reactivated they must log in again. Admins may edit their *own* name, email and phone here, but not their role or status.

**Moving somebody between teams** is `managerId`, and it is an **admin-only** field: a manager
may edit their own employees but not hand them to somebody else (`403`). A successful move
writes its own activity entry, `user.manager_changed`, with the two names (section 11) — it is
not folded into `user.updated`, because "Ella moved from Max to Priya" is the thing somebody
reading the log wants to see, not a pair of object ids.

Errors: `403` (`"You can only manage employees"`, `"You can't give someone the manager role"`, `"You can't change your own role"`, `"You can't deactivate yourself"`, `"Only an admin can move somebody to another manager"`), `404` (unknown or malformed id), `409` (`"The last active admin must stay an active admin"`, `"That email is already in use"`, `"Move their 4 employees first."`), `400` (`errors.managerId`: `"Choose a manager"`, `"That person isn't an active manager"`, `"Somebody can't be their own manager"`, `"Only employees have a manager"`).

### `POST /users/:id/reset-password`
Permission: `manage_users` + rank rule. Not for yourself (`403 "To change your own password, use My profile"`).

`200` → `{ "temporaryPassword": "..." }`. Also logs that user out everywhere and sets `mustChangePassword`.

### `DELETE /users/:id`
Permission: `delete_users`. You can't delete yourself (`403 "You can't delete your own account"`) or the last active admin (`409`). **Deactivating is usually better**, because orders keep pointing at the person.

`204`. Errors: `403`, `404`, `409`.

### `GET /team`
Permission: none beyond being logged in. Documented with the hierarchy in section 2 — what
comes back depends on whether you are an employee (your manager), a manager (your employees)
or an admin (the managers).

`200` → `{ "manager": { id, name, email, phone, role } | null, "members": [user], "counts": { "members": 6 } }`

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

A **manager who still has employees** can't be deleted either: `409` `"Move their 4 employees first."` Deleting them would leave their team pointing at a user who no longer exists.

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

### Whose orders you can see (Phase 24)

An order is **yours** in either of two ways, and the list below is the two added together:

1. **you took it** — `createdBy.id` is you (or, for a manager, somebody on their team);
2. **it belongs to a customer you look after** — the order's `customer.email` matches a record whose `owner` (section 10) is you or somebody on your team.

The second half is the one that is easy to forget and would be missed at once: somebody who walked in and gave an email may have been served by whichever colleague was free that day, and the person who looks after them is still the one who will be asked about the order. So the two scope questions in `utils/scope.js` are deliberately **different** — the lists and one-order endpoints ask *"whose business is this?"*, while the Dashboard and Reports ask the narrower *"whose work was this?"*, because a number that counted one order for two people would not add up.

The same three scopes as everywhere else: an employee their own, a manager their team's, an admin the shop's. The scope is applied **inside the database query**, so no search term and no page size can reach past it, and `GET /orders` says which one it used in `scope`.

**An order outside your scope is a `404`, word for word the same as an id that never existed** — on reading it *and* on every write below. A `403` would confirm the order exists, and "is there an order with this id?" is not a question another team's employee should be able to ask. (The same rule as a customer record out of scope, and as a chat you are not in.)

### `GET /orders`
Permission: `view_orders`.

Query: `search` (order number, customer name or email), `customerEmail` (exact match, ignoring capitals: one customer's orders, used by the Customers page), `status`, `returned` (`true` = only orders something came back from), `from` / `to` (`YYYY-MM-DD` in UTC, by creation date; `to` includes the whole day), `sort` (`createdAt` | `totalCents` | `orderNumber`, default `createdAt`), `order` (default `desc`, newest first), `page`, `limit`.

`200` → list of orders, plus **`scope`** (`own` | `team` | `shop`) so the page can say whose orders these are. `total` is scoped too — it is the number of orders *you* can see, not the shop's.

### `GET /orders/:id`
Permission: `view_orders`. `200` → `{ "order": { ... } }`. `404` if not found **or out of your scope** (see above).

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

**There are three dashboards behind this one endpoint** (Phase 21), and the **server** decides which one you get from who is asking — there is no parameter for it, so there is nothing to tamper with. It says which it chose in `scope`:

| `scope` | Who gets it | What the numbers cover |
|---|---|---|
| `own` | an employee | the orders **they** took |
| `team` | a manager | the orders **they or their employees** took |
| `shop` | an admin | everything |

It is the **same pipeline** every time, with one extra `$match` on `createdBy.id` (`scopeFor` / `scopedOrders` in `utils/scope.js` — the same three-way split as `GET /team` and as the Users list's filter). An order belongs to a team through **who took it, looked up now**: move somebody to another team and their past orders move with them, because "how is my team doing" is a question about today. What is *not* scoped is `lowStock` — an empty shelf is the shop's problem, and the person who unpacks the delivery is usually the employee.

Since **Phase 24** the Reports page (section 13), the Orders list (section 8) and the CSV files are scoped the same way, so this is now how the whole app works rather than one screen's idea. That changed the Phase 16 decision on purpose: *"everyone may read the shop's numbers"* became *"everyone may read **their own** numbers"*, because once an employee has their own customers (section 10) a shop-wide report is no longer the thing they came to read. `export_data` still decides who may take a **file** out of the building; the scope decides **whose rows** are in it.

### One person instead of a whole scope: `?person=` (Phase 24)

`GET /dashboard?person=<userId>` answers with that one person's numbers. Who you may ask about is the server's decision (`resolvePerson` in `utils/scope.js`), never the browser's:

| Asking | May name | What happens otherwise |
|---|---|---|
| an **employee** | nobody | the parameter is **ignored** — their own world is one person already, and answering `403` to "show me my own numbers" would be a lie about what happened |
| a **manager** | themselves, or somebody on their team | **`404 "Person not found"`** — not a `403`: "is there a user with this id?" is not a question another team may ask |
| an **admin** | anybody who exists | `404` for an id that is nobody |

The answer carries **`person`**: `{ id, name }` when the numbers are about one person, `null` when they cover a whole team or the shop. An employee's own dashboard always has one, because it always was one person's.

`scope` stays the **asker's** (`team` for a manager looking at one of their employees) — narrowing doesn't demote anybody, and the page's wording is built from the scope.

**The cards that describe a whole scope aren't sent for one person**: no `users`, no `teamSize` and no `team` table. A table with a single row that repeats the totals above it is not a table, and — the rule this app already follows — *a figure that isn't sent simply isn't drawn*.

```json
{
  "scope": "team",
  "person": null,
  "stats": {
    "revenueCents": { "value": 879414, "change": 43.3 },
    "orders":       { "value": 28,     "change": null },
    "itemsSold":    { "value": 69,     "change": 38 },
    "teamSize":     { "value": 6,      "change": null }
  },
  "monthly": [
    { "month": "2025-11", "label": "Nov", "orders": 24, "revenueCents": 1520000, "itemsSold": 52 }
  ],
  "team": [
    { "id": "...", "name": "Ella Employee", "role": "employee", "isActive": true, "isYou": false,
      "lastLoginAt": "2026-11-01T08:12:00.000Z", "orders": 24, "itemsSold": 41, "revenueCents": 198000 }
  ],
  "lowStock": [ { "id": "...", "name": "Mini PC", "sku": "PC-MINI", "stock": 0, "reorderLevel": 3, "...": "..." } ],
  "recentOrders": [ { "id": "...", "orderNumber": "ORD-01543", "...": "..." } ]
}
```

- `revenueCents` and `itemsSold` are **net**: money paid back and items that came back (section 8) are subtracted. A refund counts against the month of the **order**, not the month it was paid back, so each month keeps showing what was really earned from the orders it took.
- `itemsSold`, `revenueCents` and `orders` cover **this month so far**. `change` compares them with the **same days of last month**, so on the 14th, Oct 1–14 is compared with Sep 1–14 and a half-finished month doesn't look like a drop. It is rounded to 1 decimal, and `null` when last month had nothing to compare with.
- **The fourth stat depends on the scope, and a stat that isn't sent simply isn't shown.** `users` (`shop` only) is the number of active accounts, with its growth since the 1st of this month. `teamSize` (`team` only) counts the manager's employees **plus themselves**, and has no `change` — a team's size has no sensible percentage.
- `monthly` always has **12 entries**, from oldest to newest, ending with the current month. Months with no orders appear with zeros. It is scoped like everything else, so an employee's charts are their own.
- `team` is sent **only** for `scope: 'team'`. One row per person, **busiest first** (ties by name), and built from the team rather than from the orders — so somebody who took nothing this month is still listed, with zeros, instead of quietly dropping off their manager's dashboard. The manager's own row carries `isYou: true`, which is what makes the rows add up to the totals above them. A **deactivated** employee stays on the list (`isActive: false`): the work they did still counts for the team. `lastLoginAt` is included here but **not** in `GET /team`, because there the asker may be an employee looking at their manager, while here it is a manager looking at their own team — people they already see a "Last login" column for on the Users page.
- `lowStock` lists at most 5 active products that are running low (`stock <= reorderLevel`, section 7), lowest stock first. `recentOrders` is the 5 newest orders **in scope** (all statuses — a cancelled order is news too).

---

## 10. Customers

A customer has **two halves**, and the API keeps them apart on purpose:

| | Where it comes from | Who writes it |
|---|---|---|
| **The orders half** — `orderCount`, `spentCents`, `firstOrderAt`, `lastOrderAt` | Added up from the orders themselves, on every request. All orders with the same email address are one customer. | Nobody. It is worked out. |
| **The record half** — `record`: company, address, how we met them, notes, **who looks after them**, **which stage a lead has reached** | The `customers` collection (Phase 20, extended in Phase 23) | A person, through the endpoints below |

Each half can be missing:

- Somebody who bought something and gave an email appears here from their **first order**, with `record: null`. That was the whole of this page before Phase 20, and it still works exactly that way.
- A record with **no orders yet** is a **lead** — somebody we have spoken to but who hasn't bought anything. A pile of receipts can't hold such a person, which is the reason the collection exists at all.

So **`status` is not stored anywhere**: it is `orderCount > 0 ? "customer" : "lead"`, worked out per request. A stored status would be a second copy of something the orders already know, and a copy is a thing that can disagree with what it was copied from. **`stage` works the same way** — see below.

```json
{
  "email": "sarah.lee@example.com",
  "name": "Dr Sarah Lee",
  "phone": "+1 555 4821",
  "status": "customer",
  "stage": "won",
  "owner": { "id": "...", "name": "Ella Employee" },
  "orderCount": 7,
  "spentCents": 41286,
  "firstOrderAt": "2025-11-03T10:12:00.000Z",
  "lastOrderAt": "2026-10-09T15:40:00.000Z",
  "record": {
    "id": "6710...",
    "name": "Dr Sarah Lee",
    "email": "sarah.lee@example.com",
    "phone": "+1 555 4821",
    "company": "Lee Dental Practice",
    "address": { "line1": "14 Fairfax Street", "line2": "", "city": "Bristol", "postcode": "BS1 3DB", "country": "United Kingdom" },
    "source": "referral",
    "stage": "new",
    "owner": { "id": "...", "name": "Ella Employee" },
    "assignedBy": { "id": "...", "name": "Max Manager" },
    "assignedAt": "2026-10-28T08:15:00.000Z",
    "notes": "Prefers a call before delivery",
    "createdBy": { "id": "...", "name": "Ella Employee" },
    "createdAt": "2025-11-05T09:20:00.000Z",
    "updatedAt": "2026-06-02T11:02:00.000Z"
  }
}
```

- The **email is the customer's identity**. A customer has no `id` of its own (the record does, and that is the id the write endpoints take). Orders without an email (walk-in sales) belong to nobody and aren't listed.
- `name` and `phone` come from the **record** when there is one — somebody is keeping those up to date — and otherwise from the orders: the name from the **newest** order, the phone from the newest order **that has one**. A record with an empty phone still falls back to the orders.
- `orderCount` counts every order, cancelled ones too. `spentCents` leaves cancelled orders out, like the dashboard.
- `source` is one of `walk_in` | `referral` | `website` | `phone` | `other` (`CUSTOMER_SOURCES` in `models/Customer.js`). The **wording** lives in `client/src/utils/customers.js`, like the stock and return reasons.
- `notes` are for colleagues: they are on no invoice and in no CSV export.
- `owner` and `stage` are lifted to the top level beside `status`, so a list row needn't dig into `record`. Both are `null` for somebody known only from their orders — nobody has written them down, so nobody owns them yet.

### Who looks after a customer: `owner` (Phase 23)

`owner` is a **reference** — `ObjectId` → `User`, resolved to `{ id, name }` when it is read. That is the same deliberate exception as `User.manager` (section 2), and the opposite of the `createdBy` sitting right next to it:

| Field | Shape | Why |
|---|---|---|
| `createdBy` | a **copy** of `{ id, name }` | "Written down by Ella Employee" is *history*. It must still read correctly after Ella's account is deleted. |
| `owner` | a **reference** | "Ella looks after them" is a *current fact*. A copied name goes stale the day Ella is renamed, and the record would quietly claim something untrue. |

A record always gets an owner when it is created: whoever wrote it down, unless an admin or a manager named somebody else (`ownerId` in the body). Records written **before** Phase 23 have none until `npm run migrate -w server -- assign-customer-owners` is run — see the README.

### Which stage a lead has reached: `stage` (Phase 23)

`new` → `contacted` → `interested`, or `lost`. Those four, and only those four, can be **stored** (`LEAD_STAGES` in `models/Customer.js`); the default for a new record is `new`.

**`won` can never be typed in.** Sending it is a `400` — *"A lead is won by ordering something, not by being told so."* — the same way a discount code refuses to be renamed. The stage you read back is `orderCount > 0 ? "won" : stage`, worked out per request, exactly as `status` is. So:

- their **first order** turns a lead into a `customer` at stage `won`, with **nothing written** to the record and nothing to migrate — the orders already said so;
- cancel that order and they are a lead again at the stage they had, because the stored value was never overwritten;
- "leads won this week" has one honest meaning: the people whose **first order** fell in that week.

### Who can see whom (Phase 23)

The same three scopes as the dashboard (`scopeFor` in `utils/scope.js`): `own`, `team`, `shop`. A customer is in your scope when **either half** of them is:

1. **you own the record** (a manager: anybody on their team owns it; an admin: everybody), **or**
2. **your scope took one of their orders**.

The second half is what keeps the page honest: somebody who walked in, gave an email and bought something has no record and so no owner at all, and without rule 2 they would drop off the page of the very person who served them.

The filter is applied **inside the aggregation**, so no search term and no page size can reach past it, and `ordersWithoutEmail` is counted within your scope too.

**A record outside your scope is a `404`, not a `403`**, on every write endpoint below. A 403 would confirm that a record with that id exists, and whose customers another team has is not a question this app answers.

### `GET /customers`
Permission: `view_orders`. The page shows nothing the Orders list doesn't already show to the same people, so **seeing** customers has no permission of its own — what you see is decided by your scope, not by a permission.

Query: `search` (name or email, contains — it finds leads too), `email` (exact match, ignoring capitals: at most one customer, with their record), `status` (`lead` | `customer`), `stage` (`new` | `contacted` | `interested` | `won` | `lost`), `owner` (a user id, or `me`), `sort` (`name` | `orderCount` | `spentCents` | `lastOrderAt` | `createdAt`, default `lastOrderAt`), `order` (default `desc`), `page`, `limit`.

`createdAt` is when the **record** was written down (`null` for somebody known only from their orders). A lead has no `lastOrderAt`, so under the default sort leads come **after** everybody who has ordered.

`owner` narrows *within* your scope; it never widens it. An employee asking for somebody else's customers gets an empty page rather than an error — they asked a question about a world they can't see.

`200` → a list of customers, plus `ordersWithoutEmail`: how many orders **in your scope** have no email and so aren't counted for any customer.

```json
{ "items": [ { "email": "...", "...": "..." } ], "total": 102, "page": 1, "pages": 6, "limit": 20, "ordersWithoutEmail": 81 }
```

To list one customer's orders, use `GET /orders?customerEmail=...`.

### `POST /customers`
Permission: **`manage_own_customers`** (admins, managers **and employees** — the person at the counter is the one who hears "my new number is…", and who writes down somebody who hasn't bought anything yet).

Body: `name` and `email` are required; `phone`, `company`, `source`, `stage`, `notes`, `address` (five optional parts) and `ownerId` are not. The email is trimmed and lower-cased, so it can meet the copy on an order.

- `stage` must be one of the four storable ones (`won` is a `400`).
- `ownerId` needs **`assign_customers`**; without it the owner is **you**. An admin may name anybody active, a manager only their own team or themselves (a `400` on `ownerId` otherwise).

`201` → `{ customer }` (the record). A second record for the same email is a **`409`** with `errors.email`: two records for one person would both claim their orders.

Nothing else in the app creates a record. Placing an order for a new email address does **not** write one — an order already carries its own copy of the customer, and a record is something a person decides to keep.

### `PATCH /customers/:id`
Permission: `manage_own_customers`, and the record must be **in your scope** (`404` otherwise). Everything optional — send only what changes. `address` replaces **the whole address** (all five parts together), so a part left out is cleared, exactly like an order's shipping address.

**The email can't be changed** — `400` `"An email can't be changed: it's what joins the record to their orders. Add a new record instead."` It is the only thing joining the record to the orders, and changing it here wouldn't move them; it would quietly cut the record loose. (Like a discount code, which can't be renamed.)

**The owner can't be changed here either** — `400`, pointing at `/assign` below. Handing somebody over is a different act from correcting their phone number: it moves work between people, it needs `assign_customers`, and it is worth its own line in the activity log.

Moving the stage writes a `customer.stage_changed` entry rather than a `customer.updated` one, so "who worked this lead, and when" reads as its own story in the log.

`200` → `{ customer }`.

### `POST /customers/:id/assign`
Permission: **`assign_customers`** (admins and managers). Body: `{ "ownerId": "..." }`.

The record must be in your scope (`404`), and so must the person you hand it to: an admin may assign to anybody active, a **manager only to their own team or themselves** (`400` on `ownerId`). Assigning somebody the owner they already have changes nothing and writes no log entry.

The record keeps **`assignedBy`** (a copy of `{ id, name }`, like `createdBy` — it is history) and **`assignedAt`**. Those two are what let the notification bell say *"Max assigned you a lead: Priya Shah"* with **no stored notification at all** (section 15): "who handed this to me, and when" is a fact about the record itself, not a copy of one.

`200` → `{ customer }`. Logs `customer.assigned` with the two people's **names**.

### `DELETE /customers/:id`
Permission: `manage_own_customers`, and the record must be **in your scope** (`404` otherwise). `204` → nothing.

This deletes the **record**, not the customer. The orders are untouched, so somebody who has bought something stays on the page, worked out from their orders again, as before Phase 20. A lead has no orders, so their row really does disappear — there was nothing else to them.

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
| `users` | `user.manager_changed` | the employee who moved | `manager` (the two managers' **names**, or `null` when they had none) |
| `users` | `user.password_reset` | the user | none |
| `users` | `user.deleted` | the user (copied before deleting) | none |
| `products` | `product.created` | the product | `priceCents`, `stock` (from `null`) |
| `products` | `product.updated` | the product | any of `name`, `sku`, `category`, `priceCents`, `reorderLevel`, `isActive` |
| `products` | `product.stock_adjusted` | the product | `stock` (from → to), then `reason` and, if one was typed, `note` (from `null`) |
| `orders` | `order.created` | the order (`label` = order number) | `customer` (the name), `totalCents`, and `discount` (the code) when one was used — all from `null` |
| `orders` | `order.status_changed` | the order | `status` |
| `orders` | `order.updated` | the order | any of `shippingAddress` (as one readable line), `paymentMethod`, `trackingNumber`, `carrier`, `notes` |
| `orders` | `order.returned` | the order | `refundedCents` and `returnedCount` (the running totals, from → to, so one return's amount is the difference), then `reason`, `restocked` and, if one was typed, `note` (from `null`) |
| `customers` | `customer.created` | the record (`label` = the customer's name) | `email`, `source` (from `null`) |
| `customers` | `customer.updated` | the record | any of `name`, `phone`, `company`, `source`, `notes`, and `address` as one readable line |
| `customers` | `customer.stage_changed` | the record | `stage` (e.g. `new` → `contacted`) |
| `customers` | `customer.assigned` | the record | `owner` (the two people's **names**, `null` when nobody owned them) |
| `customers` | `customer.deleted` | the record (copied before deleting) | none |
| `account` | `account.signed_in` | yourself | none |
| `account` | `account.password_changed` | yourself | none |
| `account` | `account.profile_updated` | yourself | `name` and/or `phone` |
| `reports` | `weekly_report.submitted` | the week (`label` = `2026-W44`) | the three paragraphs (from `null`) |
| `reports` | `weekly_report.updated` | the week | whichever paragraphs changed |
| `reports` | `weekly_report.reviewed` | the week | `author` (the writer's **name**, like `customer.assigned`) |
| `settings` | `settings.updated` | the shop details (`label` = "Store details") | any of `storeName`, `storeAddress`, `storeEmail`, `storePhone`, `invoiceFooter`, `taxRateBasisPoints`, `taxLabel` |
| `discounts` | `discount.created` | the code (`label` = the code) | `type`, `value` (from `null`) |
| `discounts` | `discount.updated` | the code | any of `description`, `type`, `value`, `minSubtotalCents`, `startsAt`, `endsAt`, `maxUses`, `isActive` |
| `integrations` | `integration.created` | the integration (`label` = its name) | `platform`, `authMode` (from `null`) |
| `integrations` | `integration.updated` | the integration | any of `name`, `platform`, `isActive`, `authMode`, `assignmentMode`, `onDuplicate`, `mapping` (the **number** of mapped fields, never the table itself) |
| `integrations` | `integration.secret_regenerated` | the integration | none — never the key, not even its length |
| `integrations` | `integration.deleted` | the integration (copied before deleting) | none |

A **webhook delivery is not in this log**, and that is on purpose. Every entry here needs an `actor` — a real user id and a real name — because the whole question this log answers is *who did this*. A webhook has nobody: it is an unauthenticated POST from a machine in another building, and inventing an actor for it would break the promise every other line makes. So the split is by who acted: a **person** connecting, editing or deleting an integration is logged here; a **machine** delivering a lead is logged in that integration's own delivery log (section 18), which can also keep the payload and the outcome — things an activity entry has nowhere to put.

Stock that changes **because of an order** (taken when it's created, put back when it's cancelled) isn't logged here: the order entry already explains it, and the product's stock history (section 7) shows every unit.

### `GET /activity`
Permission: `view_activity` (admins only: the log also shows what every admin did).

Query: `area` (`users` | `products` | `orders` | `customers` | `account` | `reports` | `settings` | `discounts`), `search` (the person's name or the target's label, contains), `from` / `to` (`YYYY-MM-DD` in UTC; `to` includes the whole day), `page`, `limit`. Always newest first.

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

### Whose numbers are in a report (Phase 24)

The same three scopes as the Dashboard, from the same place (`utils/scope.js`): an employee's report covers **the orders they took**, a manager's **their team's**, an admin's **the shop's**. The permission and the scope answer two different questions — `view_reports` is *"may you open this page?"*, the scope is *"whose numbers are on it?"* — and **the CSV files follow the very same scope**, so a download can never be a way around the page.

Reports ask the narrower of the two scope questions: *whose **work** was this?* An order counts for exactly one person, whoever took it, which is what makes the per-person rows add up to the team's total. (The Orders list asks the wider one — see section 8.)

`?person=<userId>` narrows a report to one person, with exactly the rules the Dashboard's does (section 9): ignored for an employee, their own team for a manager, anybody for an admin, and **`404`, never `403`**, out of reach. It works on `GET /reports`, `GET /reports/weekly` and `GET /reports/weekly.csv`.

### `GET /reports`
Permission: `view_reports` — the same as the Dashboard, because it answers the same kind of question.

Query: `from` / `to` (`YYYY-MM-DD`, whole UTC days). Both default to **the last 30 days ending today**. `from` must be on or before `to`, and the range can cover at most **366 days** (a longer chart is unreadable, and a lot of rows to build). Plus `person` (above).

```json
{
  "range": { "from": "2026-10-02", "to": "2026-10-31" },
  "scope": "shop",
  "person": null,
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
  "byManager": [ { "name": "Max Manager", "orders": 44, "revenueCents": 281700 } ],
  "byPaymentMethod": [ { "method": "card", "orders": 40, "revenueCents": 254100 } ]
}
```

- `revenueCents` = `grossCents − refundedCents`: what actually went through the till, tax included and discounts already off. `averageOrderCents` is that divided by the number of orders (0 when there are none).
- `discountCents` and `taxCents` are reported beside it, because tax isn't the shop's money to keep.
- `daily` has **one row per day in the range**, quiet days included with zeros — a chart with gaps lies about the shape.
- `topProducts` is the 10 products that brought in the most money. `byCategory` uses a `$lookup` on the products, because an order line doesn't store the category (a receipt doesn't need it); a product that no longer exists lands under `"Unknown"`.
- `byStaff` groups on the **name copied onto the order**, so it still reads correctly after someone's account is deleted. It is **absent** for one person's report (`?person=`, and an employee's own), because a one-row table only repeats the totals above it.
- `byManager` is one row per **team**, and is sent **only** for the shop's own report (`scope: 'shop'` with no `person`) — a manager's view *is* one team and an employee's is one person. An order belongs to a team through the person who took it, **looked up now**: move somebody to another team and their past orders move with them, the same rule as `User.manager` (section 2) and the dashboard's scope. A manager's own sales land in their own team's row, an admin's in a row of their own.
- An empty period answers `200` with zeros and empty lists — not an error.

`400`: `errors.from` `"'from' must be on or before 'to'"`, `errors.to` `"A report can cover at most 366 days"`, or a date that isn't `YYYY-MM-DD`.

### The CSV downloads
Permission: **`export_data`** (admins and managers). Everyone can *see* these numbers on screen; a CSV is a file of hundreds of people's details that leaves the building, so taking one needs more.

| Endpoint | Query | One row per |
|---|---|---|
| `GET /reports/orders.csv` | `from`, `to`, `status` | order — subtotal, discount code, discount, tax and total, with its lines in one "Products" cell |
| `GET /reports/products.csv` | `search`, `category`, `archived` | product (including a "Stock value" = stock × price) |
| `GET /reports/customers.csv` | `from`, `to` | customer, grouped by email like section 10 (walk-ins without an email aren't customers) |

`orders.csv` and `customers.csv` are **scoped** like the pages they mirror (above), so a manager's file holds their team's orders and the customers their team has served — not the shop's whole address book. `products.csv` is **not**: the shelves belong to the shop, not to anybody's work, the same decision as the dashboard's *Running low* card.

Each answers with `Content-Type: text/csv` and `Content-Disposition: attachment; filename="orders-2026-10-31.csv"`, so the browser offers "Save as…". The filters are the same ones the matching list page uses, so **what you see is what you get**. Cancelled orders *are* in the orders file unless `status` filters them out: an accountant wants to see them. At most **5000 rows** per file.

Three details that matter for a file a person opens in Excel:
1. A cell containing a comma, a quote or a line break is wrapped in double quotes, and its own quotes are doubled.
2. A cell starting with `=`, `+`, `-` or `@` gets a `'` in front, so Excel shows it as text instead of **running it as a formula**.
3. The file starts with a byte order mark, or Excel on Windows reads it in its own old encoding and shows `Ã©` instead of `é`.

Money is written as a plain number (`24.99`, no `$`) so a spreadsheet can add it up, and dates as `2026-10-31 14:05` in UTC.

### `GET /reports/weekly`
Permission: `view_reports`.

The weekly report (Phase 22) answers the question a shop asks on a Monday morning: **"how did last week go, and was it better than the week before?"** — about a real **calendar week, Monday to Sunday** (`utils/weeks.js`), not about "the last 7 days", which on a Wednesday is half of one week and half of another.

Query: `week`, as ISO 8601 writes it — `2026-W44`. Left out, you get **the week we are in**. Plus `person` (above).

**Nothing is stored.** The week is worked out from the orders each time it is asked for, like the Customers page and the notification bell. That has a quiet advantage: a return booked late lands in the week of the order it belongs to, so a week's figure corrects itself instead of a saved snapshot and the orders disagreeing for ever. It also means the same two dates on `GET /reports` give exactly the same totals — both use one shared definition (`summaryGroup` in the controller), so the two screens can never drift apart.

Like the rest of Reports it is **scoped** (Phase 24, above): your own week, your team's week, or the shop's — and `?person=` narrows it to one person, whose week then comes without a `byStaff` table.

```json
{
  "scope": "team",
  "person": null,
  "week": { "key": "2026-W44", "year": 2026, "number": 44, "from": "2026-10-26", "to": "2026-11-01",
            "isCurrent": true, "previous": "2026-W43", "next": "2026-W45", "hasNext": false },
  "summary": { "orders": 12, "revenueCents": 290553, "grossCents": 295553, "refundedCents": 5000,
               "discountCents": 1200, "taxCents": 48425, "itemsSold": 38, "ordersWithReturns": 1,
               "averageOrderCents": 24212 },
  "people": { "newCustomers": 3, "leadsWon": 1 },
  "previous": { "week": "2026-W43", "from": "2026-10-19", "to": "2026-10-25",
                "summary": { "...": "..." }, "people": { "newCustomers": 1, "leadsWon": 0 } },
  "daily": [ { "date": "2026-10-26", "orders": 2, "revenueCents": 7739, "itemsSold": 2 } ],
  "topProducts": [ { "productId": "...", "name": "Noise-Cancelling Headphones", "sku": "HP-NC1", "quantitySold": 4, "revenueCents": 79996 } ],
  "byStaff": [ { "name": "Ella Employee", "orders": 5, "revenueCents": 120400 } ],
  "byCategory": [ { "category": "Audio", "quantitySold": 6, "revenueCents": 95000 } ],
  "needsReorder": 2
}
```

- **`week`** carries everything needed to walk back and forth: the keys either side, and **`hasNext: false`** while this is the current week — there is nothing after today to look at, so the arrow stops rather than offering a week of guaranteed zeros. `from`/`to` are the Monday and the Sunday.
- **`summary`** has exactly the same fields as `GET /reports` (above), including `averageOrderCents`, which is `0` rather than a division by zero in a week with no orders.
- **`people`** (Phase 25) is the week's other half: `newCustomers` counts the customer
  **records** written down during the week — a record is something a person sat down and typed,
  which is why it is the honest measure of "somebody new was taken on", unlike an order a
  stranger can place without anybody learning anything about them — and `leadsWon` counts the
  people whose **first** order fell in the week. That is Phase 23's rule (*a lead is won by
  ordering something, not by being told so*) read as a date, and nothing is stored for it, so a
  cancelled first order quietly un-wins them. Both are scoped by the record's **owner**, because
  these are numbers about looking after people. `previous.people` has the same two for the week
  before, so the page can compare them like the money.
- **`previous`** is the week before, **as numbers, not as a percentage** — the browser works out its own `+12%` from the two figures, so nothing has to be taken on trust.
- **`daily`** always has **7 entries**, Monday first, including the closed days: a chart with gaps lies about the shape of a week.
- **`topProducts`** is the best **5** (the Reports page gives 10 — this is a page somebody reads in a minute, not a spreadsheet). `byStaff` groups on the **name copied onto the order**, so it still reads correctly after an account is deleted. `byCategory` needs a `$lookup`, because order lines don't copy the category.
- **`needsReorder`** — how many active products are at or below their reorder level — is sent **only for the current week**, and is simply absent otherwise. It is a fact about the shelves *today*; printed on a report about a week that is over it would read as history, which it isn't.
- A week that doesn't exist is a **`400`**: `2026-W54` fails the format check (`"Use a week like 2026-W44"`), and `2027-W53` passes it but still isn't a real week — most years have 52, some have 53 — so it answers `"2027-W53 is not a real week"`.

### `GET /reports/weekly.csv`
Permission: **`export_data`**, like the other three downloads. Query: `week` and `person` (same as above).

Unlike them, this file isn't a list of records — it is **the report itself**: one row per day, `Date,Day,Orders,Items sold,Revenue`, seven rows, so there is nothing to cap. The filename is the week it is about plus the day it was taken: `week-2026-W44-2026-11-01.csv`.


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

---

## 15. The notification bell

The bell in the header answers one question: **what has happened since I last looked?**

### There is no `notifications` collection

Nothing is written when something notable happens. Every time the bell is opened, the server
*asks* the orders, the returns and the stock movements what has happened lately — the same way
the Customers page (section 10) works out a customer from the orders that mention them.

Why that way round? A stored notification is a **copy**, and a copy can disagree with the thing
it was copied from: cancel the order, and a stored "new order" message would still be sitting
there saying otherwise. Worked out on the spot, the bell can't be out of date. There is also no
fan-out to write (one row per event *per user* is 25 rows when 25 people work in the shop), no
clean-up job, and nothing to migrate.

The cost is that "read" can't be a flag on each notification, because there is nothing to put a
flag on. Instead each user carries **one bookmark** — `notificationsSeenAt` — and anything newer
than it counts as unread. That is all a bell needs.

### What it reports

Six kinds, over the **last 14 days**, at most 10 of each and 20 in total, newest first.

| `kind` | When | Fields besides `id`, `kind`, `at`, `unread` | Needs |
|---|---|---|---|
| `order_placed` | somebody **else** took an order | `orderId`, `orderNumber`, `customerName`, `totalCents`, `status`, `actorName` | `view_orders` |
| `order_returned` | somebody **else** booked a return | `orderId`, `orderNumber`, `customerName`, `itemCount`, `refundCents`, `reason`, `restocked`, `actorName` | `view_orders` |
| `low_stock` | a product is at or below its reorder level **now**, and dropped that far within the window | `productId`, `name`, `sku`, `stock`, `reorderLevel` | `view_products` |
| `customer_assigned` | somebody **else** handed you a customer or a lead (section 10) | `customerId`, `email`, `name`, `status`, `actorName` | `view_orders` (the page it links to) |
| `report_submitted` | somebody in your scope submitted a weekly report that **nobody has replied to yet** (section 17) | `reportId`, `week`, `actorName` | `review_reports` (the page it links to) |
| `report_reviewed` | somebody **else** read and replied to **your** weekly report | `reportId`, `week`, `comment`, `actorName` | — (it is your own report) |

Three rules worth knowing:

- **Your own actions are left out.** You were there when you took the order; being told about it
  is noise. (`low_stock` is about the shelf rather than about a person, so it has no such rule.)
- **`report_submitted` is a state too**, for the same reason: what is news is the week still
  waiting for a reply, so a report that has been reviewed simply stops being listed.
- **`low_stock` is a state, not an event.** Only products that are low *right now* appear. The
  stock movements are used only to find out *when* each one dropped that far — which is what lets
  it be sorted among the other items and counted as read or unread. A product that has been low
  for months has no recent drop and so isn't news; that's a job for the Products page.
- **Nothing is reported that you couldn't open.** Each kind is gated by the permission for the
  page it links to, so the bell can never offer a link to a page that answers 403.

### `GET /notifications`
Permission: none beyond being logged in (see the table above for the per-kind checks).

`200` → `{ "items": [...], "unread": 3, "seenAt": "2026-10-31T08:12:00.000Z" }`

`unread` counts the unread items *in the list*, so it is never more than 20. `seenAt` is `null`
for someone who has never opened the bell — in which case everything inside the window is unread.

The wording people read is **not** in the answer. The server sends the facts
(`{ kind: 'low_stock', name: 'Mini PC', stock: 2, reorderLevel: 5 }`) and
`client/src/utils/notifications.js` turns them into a sentence — the same split as the stock
reasons (section 7) and the activity log (section 11).

### `POST /notifications/seen`
Permission: none beyond being logged in. No body: the server uses **its own clock**, never a
time sent by the browser.

`200` → `{ "seenAt": "2026-11-01T14:03:11.000Z", "unread": 0 }`

Moves the bookmark to now, which is what clears the badge. The items themselves stay: reading
the news doesn't throw it away, it just stops being new. Nothing is written to the activity log —
looking at a bell changes nothing in the shop, and an entry every time someone glanced at it
would bury the entries that matter.

---

## 16. Chat

Staff messaging: one-to-one conversations and groups, live. It is the first part of the app
with a **second door** — a Socket.IO connection alongside the REST API — so the first thing
to be clear about is which door does what, and why neither of them decides anything on its
own.

### Two doors, one set of rules

| | REST (`/api/chat/...`) | Socket.IO (same port) |
|---|---|---|
| **For** | questions with an answer | things that must arrive *now* |
| | list my conversations, load older messages, start a chat, make a group, change its members, search | a new message, typing, presence, read receipts, membership changes |
| **Why** | a request with one answer is what HTTP is for, and far easier to debug | polling for messages is either slow or wasteful |

Both call **`services/chatService.js`**, which is the only place that decides who may do
what. The same function answers "may this person read this conversation?" whichever door the
question came through — written twice, the two would eventually disagree, and the difference
would be somebody reading messages over a socket that the REST API would have refused them.

### Who is allowed what

- **Chatting needs no permission.** Everybody with an account can message everybody else; a
  shop where some staff can't be reached has a broken phone.
- **`create_chat_groups`** (admin + manager) is the one new permission: starting a group.
  Employees and viewers take part in groups, they just don't create them.
- **Everything else is membership, not role.** You can read a conversation, write in it,
  search it and see who is in it because you are *in* it. A conversation you are not in
  answers **404, never 403** — "you may not see this" still confirms it exists, and for a
  direct conversation that is itself a leak (who talks to whom).
- **An admin is not a master key.** Admins cannot read conversations they are not in. The one
  moderation power is deleting a message **in a conversation they are a member of** — and
  deleting only: nobody may rewrite somebody else's words.
- **A group's owner** (whoever created it), plus any admin who is a member, may rename it,
  change its description and add or remove people. Anyone may remove *themselves*, which is
  how you leave — except the last owner, who must hand the group over first.

### Authentication, for the socket too

The Socket.IO server runs on the **same HTTP server and the same port** as the API. Because
it is the same origin, the browser sends the `access_token` cookie with the handshake by
itself, and the server checks it with the same `readAccessToken` the REST middleware uses and
loads the user from the database.

So: no second login mechanism, no token in JavaScript, no CORS to get wrong. A handshake
with no cookie, an expired one, a forged one, a deactivated account or an unfinished
temporary password is refused with `{ code: 'SESSION_EXPIRED' }`, and the client answers by
renewing its login (`GET /auth/me`, which refreshes the cookie on a 401 exactly as every
other request does) and reconnecting.

A socket can live for hours, so the user document on it is **re-read every 30 seconds** on
the next thing that socket does. A deactivation applies to REST immediately and to an open
socket within half a minute, at which point the socket is disconnected.

### Rooms are the server's business

Two kinds: `conv:<id>` for everybody in one conversation, and `user:<id>` for one person's
own tabs. **There is no "join" event** — the client cannot ask. On connect the server reads
which conversations the person is a member of and joins those rooms itself.

Being in a room is a *consequence* of access, never the proof of it: every message is
re-checked against the database before it is stored or broadcast.

When somebody is removed from a group, the server moves their sockets out of the room in the
same breath (`socketsLeave`). Waiting for them to reload the page would be a privacy bug.

### `GET /chat/conversations`
Mine, most recent activity first. Each one is shaped **for the person asking**: a direct
chat's `title` is the other person's name, and `unreadCount` is theirs.

`200` → `{ "items": [ { id, kind, title, members, lastMessage, lastMessageAt, unreadCount, lastReadAt, myRole, canManage } ] }`

A `members` entry is `{ user, name, role, joinedAt, lastReadAt, online }` — note what is
**not** there: each member's own `unreadCount` is stripped out, because how much of a
conversation a colleague has left unread is nobody else's business. `lastReadAt` does go out:
that is what a "Seen" tick is, and only to people in the conversation.

### `GET /chat/conversations/:id`
One conversation, shaped the same way. `404` if you are not in it.

### `POST /chat/conversations/direct` — `{ userId }`
Starts the one-to-one chat with somebody, or finds the existing one.

`201` when it was created, `200` when it already existed → `{ conversation, isNew }`.

**There can only ever be one.** The conversation stores a `directKey` — the two user ids,
sorted and joined — with a unique index on it. Sorting makes it the same key whichever way
round the pair is, and the index means two people pressing "Message" at the same instant end
up in one conversation rather than two. Errors: `403` for yourself or a deactivated account.

### `POST /chat/conversations/group` — `{ name, description?, memberIds[] }`
Permission: **`create_chat_groups`**. `201` → `{ conversation }`.

The member list is rebuilt from the database, not trusted: ids that aren't real, active
accounts simply aren't there. The creator becomes the `owner`.

### `PATCH /chat/conversations/:id` — `{ name?, description? }`
Owner, or an admin who is a member. A rename writes a note in the conversation.

### `POST /chat/conversations/:id/members` — `{ userIds[] }`
### `DELETE /chat/conversations/:id/members/:userId`
Adding needs the same permission as renaming. Removing does too — unless you are removing
yourself, which is leaving and always allowed, except for the last owner (`409`: hand it
over first). Both write a note in the conversation, both move the affected sockets in or out
of the room, and leaving answers `{ "left": true }`.

### `GET /chat/conversations/:id/messages?before=&limit=`
`200` → `{ items (oldest first), hasMore, nextBefore }`. Default 30, at most 100.

`before` is a **cursor** (a message id), not a page number: a conversation grows while you
read it, and page 2 of a numbered list shifts under you every time somebody types, so you
see the same message twice. One extra row is fetched to work out `hasMore` without a second
count query.

### `POST /chat/conversations/:id/messages` — `{ text, clientId?, replyTo? }`
The same thing `message:send` does over the socket, through the same service — the way out
when the live connection is down. Rate limited to 30 per 10 seconds **per user**.

`201` → `{ message, duplicate: false }`, or `200` with `duplicate: true` for a retry.

### `PATCH /chat/messages/:id` — `{ text }` · `DELETE /chat/messages/:id`
Editing: your own, text only, and the message keeps its **original `createdAt`** — it was
said when it was said, and moving it would reshuffle the conversation under everyone reading
it. `editedAt` is set so the client can show "edited".

Deleting is not really deleting: the text is emptied and `deletedAt` is set, so the
conversation keeps its shape and a reply to it still makes sense. Deleting twice is not an
error.

### `POST /chat/conversations/:id/read`
Marks the conversation read **up to now** and zeroes your unread count.

"Read" means somebody opened the conversation. It deliberately does **not** mean a message
reached a socket: a message delivered to a laptop locked in a bag has not been read by
anybody, and saying it has is a lie the sender then acts on.

### `GET /chat/users?search=`
Who you can talk to. `200` → `{ items: [ { id, name, role, online } ] }` — and nothing else.
No email, no phone. Every role can open this, so it must not become a staff directory.

### `GET /chat/search?search=&conversationId=`
Searches the messages you are allowed to see. At least two characters.

The scope is enforced **inside the database query**: the conversation ids come from
"conversations I am a member of", so no search string can reach a message in a conversation
the searcher isn't in. `conversationId` narrows it to one, and 404s if you aren't in it.

**Limitation, deliberately chosen:** this is a substring search (`containsText`, which
escapes anything regex-ish first), so "run" does not find "running" and there is no ranking
or highlighting. A MongoDB text index would bring stemming and scores; it is the next step
if the history ever outgrows this.

### Socket.IO events

Everything a browser sends is parsed by a zod schema before anything touches the database —
a socket event is an HTTP request with a different hat on.

**From the browser** (each takes an acknowledgement callback where marked):

| Event | Payload | Acknowledgement |
|---|---|---|
| `message:send` | `{ conversationId, text, clientId?, replyTo? }` | `{ ok: true, message, duplicate }` or `{ ok: false, message }` |
| `conversation:read` | `{ conversationId }` | `{ ok: true, at }` |
| `typing:start` / `typing:stop` | `{ conversationId }` | none — a typing indicator that arrives late is worthless |

**From the server:**

| Event | Sent to | Carries |
|---|---|---|
| `message:new` | the conversation's room | `{ conversationId, message }` |
| `message:updated` / `message:deleted` | the conversation's room | the message, or its id |
| `conversation:touched` | each member's own room | `{ conversationId, lastMessage, unreadDelta }` — moves it up the list and raises the badge |
| `conversation:created` | one person's room | `{ conversationId }` |
| `conversation:members-changed` / `conversation:updated` | the conversation's room | `{ conversationId }` (+ name/description for an update) |
| `conversation:removed` | the person removed | `{ conversationId }` |
| `conversation:read` | the conversation's room | `{ conversationId, userId, at }` |
| `typing` | the conversation's room, except the typist | `{ conversationId, userId, name, typing }` |
| `presence:sync` | one socket, on connect | `{ online: [userId] }` |
| `presence:changed` | the rooms of that person's conversations | `{ userId, online }` |
| `session:ended` | one socket | nothing — the login is no longer valid |

**Why "created" and "members-changed" carry only an id:** a conversation looks different to
each member (its title, their unread count, whether they may manage it), so there is no one
shape to send. Each client asks for its own view with `GET /chat/conversations/:id`. Sending
a conversation shaped from somebody else's point of view would also hand out their read
state.

### Sending the same message twice

The browser makes up a `clientId` before it sends and repeats it on a retry. A unique index
on `(sender.id, clientId)` — a **partial** index, so messages without one are unaffected —
means the second attempt cannot create a second message: the server finds the first and
hands it back with `duplicate: true`.

The acknowledgement is sent **after the database write**, never before. "Sent" on screen
means stored, not "a socket was open".

### Typing and presence

Typing stops three ways: the typist says so, they send the message, or the server's own
**6-second timeout** fires (they shut the laptop mid-word). The client throttles to one
event every 2.5 seconds rather than one per keystroke.

Presence is a Map of userId → the set of their open sockets, **in memory**. Two consequences
worth stating:

- Somebody with a laptop and a phone has two sockets, and closing one does **not** make them
  offline. "Offline" means the set emptied.
- It is this one server's answer. Running two copies of the API behind a load balancer would
  mean each knowing only its own half of the staff — that is the point at which the
  Socket.IO **Redis adapter** earns its keep. Render runs a single instance, so that day
  hasn't come, and adding Redis before it does would be a second thing to run for nothing.

### What is not here

**File attachments.** There is no object storage configured (no S3, no Cloudinary), and the
only ways to add them without it are storing binaries in MongoDB documents or dropping them
in a public folder — the second of which is a stranger downloading somebody's private
attachment by guessing a filename. It is a separate module for when storage exists, not a
corner to cut.

---

## 17. Weekly reports: the words (Phase 25)

Section 13's weekly report is what the server **works out** about a week: orders, money, items,
who was on the till, how many people we took on. This section is the other half — **what the
person says about it**, and what their manager says back.

The two halves are joined by nothing but the **week** and the **person**. No number is copied
here, which is the whole point: a return booked next Tuesday changes the week's figures (they
are recomputed every time), and it cannot make anybody's words disagree with them, because the
words never claimed a figure in the first place.

```json
{
  "id": "...",
  "week": "2026-W44",
  "author": { "id": "...", "name": "Ella Employee" },
  "highlights": "Sold three laptops; the window display worked.",
  "challenges": "The card machine was down on Thursday.",
  "nextWeek": "Chase the delayed delivery; call the two leads.",
  "review": { "by": { "id": "...", "name": "Max Manager" }, "comment": "Good week — thanks", "at": "..." },
  "status": "reviewed",
  "createdAt": "...",
  "updatedAt": "..."
}
```

- **One report per person per week.** A unique index on `(author.id, week)` says so, so two
  tabs submitting at once can't make two.
- `author` is a **copy of the name**, like `createdBy` on an order: "Ella wrote this up on the
  2nd of November" is history and must still read correctly after her account is gone. The
  reporting line it is *read* through is a current fact, and that lives on the user
  (`User.manager`, section 2).
- All three paragraphs are **optional** (max 2000 characters each). A quiet week may genuinely
  have nothing under "what got in the way", and a required field only teaches people to type
  "n/a".
- `review` is **absent** until somebody replies, and `status` (`submitted` | `reviewed`) is
  **worked out from it**, never stored — the same rule as a customer's `status` and a lead's
  `won` (section 10). Stored twice, the two could disagree, and then which one is true?

**Who sees whose** is the scope from `utils/scope.js`, exactly as in sections 8, 9 and 13: your
own, your team's, or the shop's. A report outside your scope is a **`404`**, word for word the
same as an id that never existed.

### `GET /weekly-reports`
Permission: `view_reports` (every role has it — writing up your week is part of the job).

Query: `week` (`2026-W44`), `person` (one person inside your scope, with the same rules and the
same `404` as section 13), `status` (`submitted` | `reviewed` — asked of the `review` field
itself, since `status` isn't stored), `page`, `limit`. Newest first.

`200` → `{ items, total, page, pages, limit, scope, person }`.

### `GET /weekly-reports/mine`
Permission: `view_reports`. Query: `week` (default: **the week we are in**).

`200` → `{ week, report }`, where `report` is `null` when you haven't written that week up.
`null` is the normal answer at the start of a week, not an error.

### `POST /weekly-reports`
Permission: `view_reports`. You always write your **own**: there is no `person` to send, so
nobody can file a report in somebody else's name.

```json
{ "week": "2026-W44", "highlights": "…", "challenges": "…", "nextWeek": "…" }
```

`201` → `{ report }`. Errors:
- `400` `errors.week`: `"Use a week like 2026-W44"`, `"2027-W53 is not a real week"`, or
  `"2026-W46 hasn't started yet"` — a week that hasn't happened is a row nobody would ever come
  back and correct.
- `409` `errors.week`: `"You have already submitted a report for 2026-W44"`.

### `PATCH /weekly-reports/:id`
Permission: `view_reports`, and it must be **your own** report (`403` otherwise — a manager may
read their team's words, but not rewrite them).

Send only what changes. `week` and `author` are refused outright (`400`, like a discount code's
name): a report belongs to its week, and to whoever signed in to write it.

`409` once it has been **reviewed**: a manager's comment would otherwise be answering words that
have since been rewritten. `404` out of scope.

### `POST /weekly-reports/:id/review`
Permission: **`review_reports`** (admins and managers). Body: `{ "comment": "Good week" }` —
optional, because "read it, nothing to add" is a real answer.

`200` → `{ report }`, now `status: "reviewed"`. Errors:
- `403` `"You can't review your own report"` — a rule about the act, not about the role: an
  admin writes a weekly report too.
- `409` `"Max Manager has already reviewed this report"` — one reply, so a second opinion can't
  quietly overwrite the first one's words.
- `404` for a report outside your scope, word for word the same as an unknown id.

There is **no delete**, and no "approve"/"reject". A weekly report is a conversation between two
people, not a form being processed — and a shop of this size does not need a workflow with
states in it. The notification bell (section 15) tells a manager that a week is waiting and the
writer that theirs has been read, both worked out from the fields above.
