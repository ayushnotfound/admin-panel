# Full-stack plan: Admin Panel → MERN (React + Express + MongoDB)

> Approved 2026-10-14. Built **one phase at a time**; tick a phase when it's done and add its notes under it.

## Context

Today the app is frontend-only. Login and the Users page talk to **DummyJSON**, a public practice API. It saves nothing, checks no permissions, and anyone can call `DELETE /users/1`. Dashboard numbers are hard-coded in `src/data/dashboardData.js`. The goal is a **real, working product**:

- our own **Node.js + Express** API with data stored in **MongoDB**
- **4 roles**: Admin, Manager, Employee, Viewer, with every rule checked **on the server**
- a real business domain, a **store** (products + orders), so the Employee role has real work and the dashboard numbers are calculated from real orders

**No dummy API at all.** We write every endpoint ourselves in Express, and all data lives in our own MongoDB. DummyJSON is removed completely in Phase 0, along with the DummyJSON test accounts, the `roleFromApi` mapping and the `VITE_API_URL=https://dummyjson.com` line. Nothing is mocked or faked.

**Decisions confirmed with you:**
1. **Keep the current React UI.** Move it into `client/` and connect it to the new backend: same theme, layout, charts, Pagination and table styles.
2. **Domain:** a store with products and orders.
3. **Accounts are created by Admins (and Managers)** with a temporary password. There is no public sign-up.
4. **One phase at a time.** After each phase I explain what changed and how to test it, then wait for your OK.

**Environment checked:** Node v26.7, npm 11.19, MongoDB 9.0 running as a Windows service on port 27017, and git is installed. (Before Phase 0 the project wasn't a git repo.) Note that `localhost` → `::1` failed while `127.0.0.1` works, so the connection string must use `127.0.0.1`.

---

## Roles & permissions (the core design)

The **server is the single source of truth.** `/api/auth/me` returns the user's `permissions` list, and the React `can('…')` simply checks that list. Because the React app no longer keeps its own copy, `src/data/accounts.js` (with `roleFromApi`/`roleToApi`) gets deleted.

| Permission | Unlocks | Admin | Manager | Employee | Viewer |
|---|---|:-:|:-:|:-:|:-:|
| `view_reports` | Dashboard | ✅ | ✅ | ✅ | ✅ |
| `view_products` | Products page | ✅ | ✅ | ✅ | ✅ |
| `manage_products` | Add/edit/archive products, price & stock | ✅ | ✅ | | |
| `view_orders` | Orders page | ✅ | ✅ | ✅ | ✅ |
| `create_orders` | New order | ✅ | ✅ | ✅ | |
| `update_orders` | Move status forward (pending → paid → shipped → delivered) | ✅ | ✅ | ✅ | |
| `cancel_orders` | Cancel an order (puts the stock back) | ✅ | ✅ | | |
| `view_users` | Users page | ✅ | ✅ | | |
| `manage_users` | Add / edit / deactivate / reset password | ✅ | ✅ | | |
| `delete_users` | Permanent delete | ✅ | | | |
| `manage_settings` | Settings page | ✅ | | | |

⚠️ **Change from today:** Viewers can see the Users list now. In the new design only Admins and Managers can, because the staff list holds personal data.

**User safety rules.** These move from `Users.jsx` to the server, in `server/src/rules/userRules.js`:
- **Rank:** viewer 1 < employee 2 < manager 3 < admin 4. You can only manage users ranked **below** you and only hand out roles below yours. Admins are the exception and can manage everyone. So a manager can create or edit only employees and viewers.
- Nobody can change their own role, deactivate themselves or delete themselves. Your own details are edited on the Profile page.
- The **last active admin** can't be demoted, deactivated or deleted.
- **Deactivate** is the normal way to remove someone, because order history keeps pointing at them. **Delete** is admin-only and permanent.
- `/auth/me` also returns `assignableRoles`. The UI uses it to show or hide Edit buttons and role options, while the server still re-checks everything.

---

## Architecture

```
Main Project/
  package.json          ← npm workspaces ["client","server"]; `npm run dev` starts both (concurrently)
  client/               ← today's React app, moved as-is (src, public, index.html, vite.config.js, .oxlintrc.json, .env)
  server/
    package.json        ← "type": "module"; scripts: dev (node --watch --env-file=.env), start, seed, test
    .env.example        ← PORT=5000, MONGODB_URI=mongodb://127.0.0.1:27017/admin_panel, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, NODE_ENV
    API.md              ← the API contract (written before the code)
    src/
      server.js         ← connect to MongoDB, then listen
      app.js            ← builds the Express app (exported so tests can use it without a port)
      config/env.js, db.js, roles.js   ← roles.js = ranks + rolePermissions + readable permission names
      models/           User.js, Product.js, Order.js, Counter.js
      middleware/       requireAuth.js, requirePermission.js, validate.js (zod), errorHandler.js, rateLimits.js
      routes/           auth, users, products, orders, dashboard, roles  (each route names its permission)
      controllers/      the handler logic, one file per route file
      rules/userRules.js
      utils/            HttpError.js, tokens.js (sign/verify + cookie options)
      seed/seed.js      ← demo data (refuses to run when NODE_ENV=production)
    test/               ← node:test + supertest against a separate `admin_panel_test` database
```

**Server packages:** `express` (v5 passes async errors to the error handler automatically), `mongoose`, `bcryptjs`, `jsonwebtoken`, `cookie-parser`, `zod`, `helmet`, `express-rate-limit`. For tests: `supertest`. Node 26 has `--watch`, `--env-file` and `node --test` built in, so we don't need nodemon, dotenv or jest. We also don't need **CORS**: in development the Vite proxy sends `/api` to `127.0.0.1:5000`, and in production Express serves the built React app, so the browser always talks to one origin.

### Auth (real-life version)
- `POST /api/auth/login` takes `{ email, password }` and checks the password with bcrypt. The response sets **two httpOnly cookies**, so JavaScript can never read the tokens:
  - `access_token`: a JWT `{ sub }` that lasts 15 min, with `sameSite: 'strict'` and `secure` in production
  - `refresh_token`: a JWT `{ sub, ver }` that lasts 7 days and is only sent to `/api/auth`
- **`requireAuth`** checks the access token and then **loads the user from MongoDB on every request**. As a result, role changes and deactivation take effect immediately.
- **`refresh`** issues a new access token only if `ver === user.tokenVersion` and the user is still active. Logout, password change and admin password reset all increase `tokenVersion`, which kills every old refresh token. Logout therefore signs you out on all devices.
- **Rate limit:** 10 login attempts per 15 min per IP.
- **NoSQL-injection guard:** `mongoose.set('sanitizeFilter', true)` plus zod validation.
- **`mustChangePassword`** is set when an admin creates an account or resets a password. The server then allows only `/auth/me`, `/auth/change-password` and `/auth/logout`, and React redirects the user to `/change-password`.
- `GET /api/auth/me` returns `{ user: null }` (200) when there is no session at all, so first-time visitors don't see errors. If a refresh cookie exists, it returns 401 instead so the refresh can kick in.
- **Errors** always look like `{ message, errors? }`. This is the shape `client.js` already reads. Status codes: 400 validation, 401, 403, 404, 409 (duplicate email/SKU, not enough stock, last admin), 429.

### Data models
- **User:** `name, email (unique, lowercase), passwordHash (select:false), role, phone, isActive, mustChangePassword, tokenVersion, lastLoginAt`, timestamps. `toJSON` hides the hash and turns `_id` into `id`.
- **Product:** `name, sku (unique), category, priceCents (integer), stock, isActive (archived = false)`, timestamps. Prices are stored in **cents** because floating-point numbers can't store 0.10 exactly. Products are **archived, not deleted**, since old orders refer to them.
- **Order:** `orderNumber ("ORD-01001", from the Counter collection via $inc), customer {name,email,phone}, items [{ product, name, priceCents, quantity }], totalCents, status, createdBy {id,name}, history [{status, by, at}]`, timestamps, with indexes on `createdAt` and `status`. Item name and price are **copied into the order** at purchase time, so later price changes don't rewrite old orders.
- **Stock:** to create an order, the server looks prices up itself and never trusts prices sent by the browser. It then reduces each item's stock with a conditional `updateOne({ stock: {$gte: qty} }, {$inc: {stock: -qty}})`. If one item fails, the earlier reductions are undone and the server returns 409. Transactions aren't an option because local standalone MongoDB doesn't support them. Cancelling an order puts the stock back.
- **Status transitions** are allowed only along these paths: pending→paid→shipped→delivered, and pending/paid→cancelled.

### API endpoints (full shapes go in `server/API.md`)
| Endpoint | Permission |
|---|---|
| `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `PATCH /auth/me` (own name/phone), `POST /auth/change-password` | logged in (login is public) |
| `GET /users?search&role&status&sort&page&limit` | view_users |
| `POST /users`, `PATCH /users/:id`, `POST /users/:id/reset-password` | manage_users + rank rules |
| `DELETE /users/:id` | delete_users + rules |
| `GET /products?search&category&archived&page&limit`, `GET /products/:id` | view_products |
| `POST /products`, `PATCH /products/:id` | manage_products |
| `GET /orders?search&status&from&to&page&limit`, `GET /orders/:id` | view_orders |
| `POST /orders` | create_orders |
| `PATCH /orders/:id/status` | update_orders (cancel also needs cancel_orders) |
| `GET /dashboard` | view_reports. One MongoDB **aggregation** returns this month vs last month stats and a 12-month series (items sold, revenue), excluding cancelled orders |
| `GET /roles` | manage_settings. Returns the permission matrix for the Settings page |

Lists are **paginated on the server** and return `{ items, total, page, pages }`, so they keep working with thousands of orders.

### Frontend changes (in `client/`)
**Reuse as-is:** `Pagination.jsx`, `StatCard.jsx`, `BarChart`/`LineChart`/`chartUtils.js`, `ProtectedRoute.jsx`, `Layout`/`Sidebar` structure, the `<dialog>` pattern from `EditUserModal.jsx`, the CSS tokens in `index.css`, and the `.card/.table/.btn/.badge` classes.

- `vite.config.js`: add `server.proxy: { '/api': 'http://127.0.0.1:5000' }`. `.env`: `VITE_API_URL=/api`.
- `api/client.js`: keep the timeout, the shared refresh and the session-expired alarm. Add `credentials: 'include'` and remove the localStorage token code. The server now handles tokens.
- `api/auth.js`, `api/users.js`: drop the DummyJSON adapters and role mapping. **Add** `api/products.js`, `api/orders.js`, `api/dashboard.js`, `api/roles.js`.
- `context/AuthContext.jsx`: keeps `user`, `permissions` and `assignableRoles`. `can()` reads `permissions`, and `isLoading` always starts `true`.
- `pages/Login.jsx`: email instead of username. The demo-accounts box appears only when `import.meta.env.DEV` is true.
- `pages/Users.jsx`: server-side search, sort and pagination with a debounced search box. Adds an **Add user** button, a Status column, Deactivate/Reactivate and Reset password. `EditUserModal` becomes `UserFormModal`, used for both create and edit.
- **New pages:** `Products.jsx` (+ `ProductFormModal`), `Orders.jsx` (+ `NewOrderModal` and an order-details pop-up with the status buttons), `Profile.jsx` (own details + change password, also used as the forced `/change-password`).
- `Dashboard.jsx` fetches `/api/dashboard`. `Settings.jsx` gets its roles table from `/api/roles`.
- **New helpers:** `hooks/useDebouncedValue.js`; `hooks/usePagedList.js` (shared loading/error/page logic for Users, Products and Orders); `utils/money.js` (`formatMoney(cents)`, `toCents("19.99")`).
- **Deleted:** `data/accounts.js`, `data/dashboardData.js`.
- Every new page touches the usual 4 places: route + permission in `App.jsx`, `navItems` + icon in `Sidebar.jsx`, `pageTitles` in `Layout.jsx`, and the permission in `server/src/config/roles.js`.

**Starter accounts.** `npm run seed` is our own script. It writes real records into **our** MongoDB with hashed passwords, and they're used to log in for the first time (`mustChangePassword: false`): `admin@demo.com / Admin@123`, `manager@demo.com / Manager@123`, `employee@demo.com / Employee@123`, `viewer@demo.com / Viewer@123`. The seed also creates about 20 extra staff, about 25 products and about 600 orders spread over the last 12 months, so the charts look real.

---

## Phases (each ends with something you can run and check; I stop after each one)

- [x] **Phase 0. Safety net + new folders + remove DummyJSON.** Run `git init` and commit the current state, so every later step can be undone. Move the React app into `client/`, create the root `package.json` with workspaces + `concurrently`, and reinstall. **Cut DummyJSON out:** point `VITE_API_URL` to `/api`, remove the DummyJSON test accounts and the role mapping, and drop the DummyJSON notes from `CLAUDE.md`. Delete `AUTH_IMPLEMENTATION_PLAN.md`, since it only describes the DummyJSON version and the first git commit keeps a copy. Copy this plan into the repo as `FULLSTACK_PLAN.md` with checkboxes. *Check: the app builds and the login page opens. Signing in won't work yet, because our own API doesn't exist until Phases 2–4. If OneDrive locks files during the move, pause OneDrive sync for a moment.*

  **Phase 0 notes (done 2026-10-14):**
  - **Git:** the first commit `5949bc8` is a snapshot of the DummyJSON version. A `.gitattributes` keeps LF line endings, so Windows doesn't show fake "changes". Files were moved with `git mv`, so their history follows them into `client/`.
  - **Workspaces:** the root `package.json` lists only `client` for now. `server` and `concurrently` are added in Phase 2, when there is a server to start. All packages are installed once, in the root `node_modules`. The reinstall moved React 19.2.8 → 19.3.0 and oxlint 1.81 → 1.86, both within the allowed version ranges.
  - **`.env` files are now git-ignored**, with a committed `client/.env.example` to copy. `client.js` falls back to `/api` when `.env` is missing.
  - **Done earlier than planned:** the Vite proxy (`/api` → `http://127.0.0.1:5000`) was planned for Phase 4 but was added now, because it belongs with `VITE_API_URL=/api`.
  - **DummyJSON removed:** its test accounts, the `roleFromApi`/`roleToApi` mapping, the `firstName`/`lastName` adapters, the `expiresInMins`/`SESSION_MINUTES` option and the Company column (our users won't have a company). Login now asks for **Email**. The test-accounts box is gone until Phase 4, when it lists our own starter accounts (dev only). `can()` no longer crashes on a role missing from the temporary table.
  - **Results:** lint shows 0 problems (26 files, 104 rules) and the build passes. `/login` loads with the Email field. `POST /api/auth/login` answers `502` from the proxy, which is correct because nothing listens on port 5000 yet. Signing in currently shows "Request failed (502)", which is expected until Phase 4.
  - **Found:** Vite listens on `localhost` (IPv6 on this PC), so open `http://localhost:5173` in the browser. `127.0.0.1:5173` doesn't answer.
> Phases 1–4 were built in one go at your request (2026-10-14). The Phase 1 contract review happens afterwards instead of before.

- [x] **Phase 1. API contract.** Write `server/API.md`: every endpoint, request/response example, permission and error. We review it together before any server code is written.

  **Phase 1 notes:** `server/API.md` covers every endpoint for all phases, with future ones marked *(Phase N)*. These decisions were made while writing it:
  - The server **generates** temporary passwords and shows them once. People creating accounts don't type them.
  - `GET /products/categories` was added for the filter drop-down.
  - A wrong *current* password is a `400`, not a `401`, because React treats 401 as "session expired".
  - Logout needs no login.
  - `GET /auth/me` returns `{ user: null }` when there are no cookies at all.
- [x] **Phase 2. Server skeleton.** Add `app.js`/`server.js`, env checking (crash early if a secret is missing), the MongoDB connection, `GET /api/health`, helmet, the 404 handler and the error handler. *Check: open `http://127.0.0.1:5000/api/health`, and the terminal shows "MongoDB connected".*

  **Phase 2 notes:**
  - **Versions:** Express 5.3, Mongoose 9.11, zod 4.6, bcryptjs 3, jsonwebtoken 9, helmet 8, express-rate-limit 8.7, supertest 7. The workspaces now include `server`, and `npm run dev` starts both servers with `concurrently`.
  - **Secrets:** `server/.env` was created with two random 96-character JWT secrets. It is git-ignored, and `server/.env.example` is the template.
  - **The error handler** turns bad JSON into 400, a duplicate unique value into 409, an invalid id into 400, and anything unexpected into 500, with details logged on the server only.
  - **Found:** with the project inside OneDrive, `node --watch` restarted the server **106 times** because OneDrive "touched" files in `node_modules` while syncing them. It now runs with `--watch-path=./src`, so only our code triggers restarts. A changed `.env` therefore needs a manual restart.
  - **Different from the plan:** `mongoose.set('sanitizeFilter', true)` was left out. It would also block our own `$gte`/`$inc` queries in Phase 7 unless every one of them were wrapped in `mongoose.trusted()`. Two other protections cover NoSQL injection: zod only lets plain strings and numbers reach queries, and Express 5's default query parser never builds objects from URLs. A test proves `{ "email": { "$ne": "" } }` → 400.
- [x] **Phase 3. Users + auth on the server.** Add the User model, bcrypt, cookies/JWT, the login/refresh/logout/me/change-password endpoints, `requireAuth`, `requirePermission`, the rate limit, and the seed with the 4 demo accounts. Set up the first tests. *Check: `npm test` passes, and curl login → me works.*

  **Phase 3 notes:**
  - **Seed:** creates **5** starter accounts, one per role plus `newhire@demo.com` / `Welcome@123`, who must choose a password at first login (to show that flow).
  - **Done earlier than planned:** `GET /api/roles` (planned for Phase 9), because the Settings page needs it once `accounts.js` is gone.
  - **Tests:** 41 automated tests in `test/auth.test.js`, `test/roles.test.js` and `test/rateLimit.test.js`. They run against `admin_panel_test` and refuse any database whose name lacks "test". Bcrypt uses 4 rounds in tests (12 for real), and the rate-limit test has its own file so its counter starts from 0.
  - **Extra protections:** the same `401` for an unknown email and a wrong password, with bcrypt run against a dummy hash so response times don't reveal which emails exist. New passwords are capped at 72 bytes, because bcrypt ignores anything beyond that. Only the `HS256` algorithm is accepted for tokens.
  - **zod gotcha:** `z.email().trim()` validates *before* trimming. The order that works is `.trim().toLowerCase().pipe(z.email())`.
- [x] **Phase 4. Connect React auth.** Add the Vite proxy, cookie-based `client.js`, the new AuthContext, email login, the Profile page and the forced change-password screen. Delete `accounts.js`. *Check: log in as each of the 4 roles, the sidebar changes per role, refresh keeps you logged in, and logout works.*

  **Phase 4 notes:**
  - **`client.js`** no longer stores tokens, because the browser sends the httpOnly cookies itself. It keeps the 15 s timeout, the shared refresh, the retry and the session-expired alarm. Errors now carry `error.errors` (per field) and `error.code`. A 502–504 with no message becomes "The server isn't answering right now".
  - **Different from the plan:** it uses `credentials: 'same-origin'` instead of `'include'`. Everything is one origin, so that's enough and it's stricter.
  - **`AuthContext`** gets `permissions` + `assignableRoles` from the server, and `can()` reads them. It adds `updateProfile` and `changePassword`, and `logout` now waits for the server.
  - **New files:** `FormField`, `ChangePasswordForm`, `Profile` (sidebar "My profile", and the topbar name/avatar link to it), and the full-screen `ChangePassword` page used for temporary passwords. Shared form/alert styles are in `index.css`.
  - **Login:** asks for an email. The starter-accounts box appears only in development, and the production bundle was checked for **0** demo passwords. Settings reads `/api/roles`, and `accounts.js` is deleted.
  - **Still to come:** the **Users page** shows "Route not found" until Phase 5 builds `/api/users`. The Dashboard numbers stay hard-coded until Phase 8.
  - **Checked:** with curl through the Vite proxy, for all 4 roles, the new-hire flow, an expired access cookie → refresh → back in, and logout. I couldn't click through in a real browser (no browser tool in this session), so the browser checklist is for you.
- [x] **Phase 5. Users management.** Add the users API with the rank/self/last-admin rules, plus the Users page with server-side paging, Add, Edit, Deactivate, Reset password and Delete. Add a **permission-matrix test** that sends every role to every endpoint and checks for the expected 200 or 403. *Check: a manager can add an employee but can't touch an admin, and changes survive a page reload and a server restart.*

  **Phase 5 notes (done 2026-10-14):**
  - **Server:**
    - `routes/users.js` and `controllers/usersController.js` hold the 5 endpoints.
    - `rules/userRules.js` holds the rules, which moved out of `Users.jsx`. The rank rule is one check: "can you give out this person's role?" (`assignableRolesFor`). React uses the same `assignableRoles` list, so the buttons and the server always agree.
    - New shared helpers for Products and Orders: `utils/pagination.js` (`paginate`, `paginationFields`, `containsText`, which escapes regex symbols) and `utils/findByIdOr404.js`.
    - Sorting ignores capitals (collation) and uses `_id` as a tie-breaker, so pages never overlap.
  - **Temporary passwords:** generated with `crypto.randomInt` in an easy-to-read form (`Kq7m-Pz2x-Xw9r`, no 0/O/1/l/I). Resetting one, or deactivating someone, also increases `tokenVersion`, which ends their sessions everywhere.
  - **Seed:** 25 users. 20 extra staff were added (including 2 inactive) with realistic join dates and last-login dates. They share one unknown password, and an admin can reset any of them.
  - **Tests:** 89 in total (+48). `test/users.test.js` covers listing, search, filters, sorting, create, edit, the rank/self rules, deactivation ending a session, reset and delete. `test/permissions.test.js` is the **permission matrix** (4 roles × 6 endpoints), and Phases 6–8 add rows to it. The last-admin rule is tested directly: through the API it can't be reached, because the acting admin is always a second active admin. It stays as a safety net.
  - **Client:**
    - `Users.jsx` is rewritten: the server searches, filters (role, status), sorts and pages. The search waits 300 ms after typing stops (`useDebouncedValue`).
    - `hooks/usePagedList.js` keeps the old page visible but faded while the next one loads, and is reusable for Products and Orders.
    - Each row offers Edit (if you outrank the person) and Delete (admin only). Deactivated rows are greyed out.
    - `UserFormModal` (which replaced `EditUserModal`) adds and edits users, has an Active checkbox, and offers Reset password. The temporary password is shown once in `TemporaryPassword`, with a Copy button.
    - The new shared `components/Modal.jsx` is reusable for Products and Orders.
    - `AuthContext.reloadSession()` updates the top bar when an admin renames themselves.
  - **Different from the plan:** Deactivate, Reset password and Delete aren't separate row buttons. Deactivate and Reset live in the Edit pop-up, which keeps rows tidy, and Delete stays in the row.
  - **Checked:** lint and build are clean, and all 89 tests pass. Through the running app (Vite proxy): paging, search, filters and sorting work. A manager can add an employee but is refused when trying to add an admin, edit an admin or delete anyone. The temporary test user was removed. I couldn't click through in a real browser.
> Phases 6–10 were built in one go at your request (2026-10-14).

- [x] **Phase 6. Products.** Add the model, API, seed products, and the Products page with the form pop-up. *Check: employees and viewers see the list read-only, and a manager can add a product and change its price.*

  **Phase 6 notes:**
    - **Server:** `models/Product.js` (price in integer cents, unique uppercase SKU, `isActive` = archive) plus `routes/products.js` and `controllers/productsController.js`. The new `GET /products/categories` feeds the filter. `models/toJSON.js` is a shared "`_id` → `id`" helper, and User uses it too.
  - **Client:**
    - `Products.jsx` offers search (name/SKU), a category filter, Active/Archived/All, and sorting. It shows "Low" and "Out of stock" badges and a read-only note for employees and viewers.
    - `ProductFormModal`: the price is typed as text ("24.99") and converted with `utils/money.js`. The category box suggests existing categories (`<datalist>`). Archiving is done by unticking "Available for new orders".
  - **Shared code:** to avoid three copies, the list-page pieces moved out of `Users`: `SortHeader`, `ListPlaceholder`, `utils/sorting.js` (`nextSort`) and the "List pages" CSS in `index.css`. Users was refactored onto them.
- [x] **Phase 7. Orders.** Add the Counter + Order models, stock logic, status transitions, seed orders, and the Orders page with filters, New order and details/status. *Check: an order reduces stock, cancelling puts it back, ordering more than the stock gives a clear error, an employee can't cancel, and a viewer has no buttons.*

  **Phase 7 notes:**
  - **Order numbers:** `ORD-01001…` from an atomic `$inc` counter.
  - **Snapshots:** each item copies `name`/`sku`/`priceCents` at purchase time, and `createdBy`/`history` keep names.
  - **Next steps from the server:** each order's JSON includes `nextStatuses`, so React shows only the possible steps and the life cycle is defined in one place (`NEXT_STATUSES`).
  - **Stock:** taken with conditional atomic updates and given back if a later line fails.
  - **Double clicks:** a status change only applies if the status is still what was read, so two simultaneous "Cancel" clicks can't return stock twice. Cancelling needs `cancel_orders` on top of `update_orders`.
  - **Client:** `Orders.jsx` (search, status, date range, sorting) with `OrderDetailsModal` (items, totals, history timeline, status buttons) and `NewOrderModal` (product picker showing price and stock, quantities, live total; the server re-prices everything). A new order opens straight in the details pop-up.
  - **Seed:** a fixed random seed generates 543 orders over 12 months (growing ~26 → ~64 a month), with realistic statuses and history.
- [x] **Phase 8. Real dashboard.** Add the aggregation endpoint and switch the Dashboard to it. Delete `dashboardData.js`. *Check: create an order, and this month's numbers on the Dashboard change.*

  **Phase 8 notes:**
  - **One query:** a single `$facet` aggregation returns the 12-month series and last month's figures.
  - **Different from the plan:** the stats compare this month so far with the **same days of last month**, not with all of last month, which made every half-finished month look like a drop. `change` is `null` when there's nothing to compare, and `StatCard` shows "New".
  - **Added to the plan:** "Latest orders" and "Running low" cards.
  - **Removed:** `dashboardData.js` is deleted.
  - **Found:** the starter accounts were seeded with today's date and counted as "new users this month" (+41%), so the seed now backdates them.
- [x] **Phase 9. Settings + clean-up.** Add `/api/roles` and make Settings use it. Run `npm run lint` and the full test suite, update `CLAUDE.md` and write a `README.md` with setup steps. Optionally add a local Postman collection under `postman/` for calling **our own** API by hand. It stays as local files, nothing is published, and it doesn't mock or replace anything.

  **Phase 9 notes:**
  - **Settings:** `/api/roles` and the Settings table were already done in Phase 4.
  - **Docs:** `README.md` (replacing the Vite template) covers features, the permission table, setup, logins, commands and the folder structure. `server/API.md` now covers products, orders and the dashboard exactly as built. `CLAUDE.md` is rewritten.
  - **Tests and checks:** 159 tests (+70: products, orders, dashboard, and the permission matrix now 4 roles × 17 endpoints). Lint and build are clean.
  - **Skipped:** the optional Postman collection. The automated tests already exercise every endpoint, and it would add another tool.
- [x] **Phase 10 (optional). Production + deploy.** Express serves `client/dist`, cookies use `secure`, and the app is deployed on MongoDB Atlas + one Render web service. I'll ask before creating any online accounts or pushing anything.

  **Phase 10 notes:**
  - **Production server:** in production, Express serves `client/dist` (with year-long caching for the fingerprinted `/assets`) and sends `index.html` for page URLs. It sets `trust proxy` = 1, and cookies get `Secure`. Root `npm start`, `"engines": { "node": ">=22.9" }`.
  - **Found:** helmet's CSP blocks inline scripts, so the dark-mode script moved from `index.html` to `client/public/theme-init.js`. `upgrade-insecure-requests` is switched off so the production build also works on `http://localhost`.
  - **New files:**
    - `render.yaml` (one Render web service; the build uses `--include=dev` because Vite is a dev dependency; random JWT secrets are generated; `MONGODB_URI` is asked for).
    - `npm run create-admin -w server` (the first admin on a real database).
    - `VITE_SHOW_STARTER_ACCOUNTS` (an optional public demo).
    - `DEPLOYMENT.md` (step by step: GitHub → Atlas → Render → first admin → checks).
  - **Checked locally in production mode (port 5050):** React is served, a refresh on `/orders` works, assets are cached, the CSP/HSTS headers are present, the API returns JSON 404s, the login cookies are `HttpOnly; Secure; SameSite=Strict`, and the bundle has 0 demo passwords.
  - **Not done (needs you):** actually going online. That needs your GitHub, MongoDB Atlas and Render accounts, and the code pushed, which needs commits. Follow `DEPLOYMENT.md`, or ask me to help step by step.

---

## Part 2: new features (Phases 11–12)

> Approved 2026-10-15. Same rules as before: one phase at a time, and I stop after each one. Phases 0–10 are saved in commit `536a7a8`, so every new phase can be undone.

Each phase works the same way: first `server/API.md` (the contract), then the server and its tests, then React. At the end, `CLAUDE.md`, `README.md` and the notes here are updated, and lint, build and all tests must pass.

- [x] **Phase 11. Customers.** A **Customers** page lists everyone who has ordered: name, email, phone, number of orders, total spent and last order, with search, sorting and paging. Clicking a customer opens a pop-up with their orders, and clicking one of those opens the usual order pop-up. The **New order** form suggests returning customers as you type and fills in their details.
  - **No new collection.** Orders already keep a copy of the customer, like a receipt. The Customers page is a *report* on those copies: one MongoDB aggregation that groups orders by email (`$group`). Order and stock logic stay exactly as they are, and no existing data needs converting.
    - A customer = an email address. Orders without an email (walk-in sales, ~15% of the seed) aren't on the page; it shows how many there are.
    - Name and phone come from the customer's **latest** order, so a corrected spelling shows up the next time they order.
    - "Spent" leaves out cancelled orders, like the dashboard. "Orders" counts all of them.
    - Trade-off: a customer can't be edited on their own. If you ever want that (notes, addresses), we'd add a real `Customer` collection then.
  - **Permission:** the page shows nothing the Orders page doesn't already show to the same people, so it uses `view_orders` (all four roles) instead of a new permission.
  - **Server:** `GET /customers?search&sort&order&page&limit` (sort by name, orders, spent or last order; newest last order first by default), answering `{ items, total, page, pages, limit }` like the other lists (via `$facet`). `GET /orders` gets an exact `customerEmail` filter for the pop-up. An index on `customer.email`.
  - **Seed:** customers come from a fixed group of ~70 people, so many of them order more than once (today almost every order has a new name). This changes the generated numbers a little.
  - **Tests:** grouping by email, no-email orders left out, cancelled orders not counted in "spent", search, sorting, paging, the new orders filter, and a row in the permission matrix.
  - **Client:** `Customers.jsx` (the usual list-page pattern), `CustomerDetailsModal`, `api/customers.js`, suggestions in `NewOrderModal`, and the usual places (route, sidebar link + icon, page title).
  - *Check: a customer with 3 orders shows 3 orders and the right total. Cancelling one lowers "spent" but not "orders". Picking a suggestion in New order fills in the customer.*

  **Phase 11 notes (done 2026-10-15):**
  - **Server:** `GET /customers` is one aggregation (`$match` → `$sort` → `$group` by email → search → `$facet` for one page + the total). The response also carries `ordersWithoutEmail`, and the page shows it, so the walk-in orders don't make the numbers look wrong. The new `listResponse()` in `utils/pagination.js` gives aggregation-built lists the same `{ items, total, page, pages, limit }` shape.
  - **Phone:** taken from the newest order **that has one**, not simply the newest order, so one order placed without a phone doesn't hide the number.
  - **Added to the plan:** `GET /customers?email=` (exact match). The customer pop-up uses it to refresh its totals after you cancel one of their orders from inside it.
  - **Pop-up on a pop-up:** the order pop-up opens *beside* the customer pop-up in the code (a fragment), not inside it, so its clicks and its close event can't also reach the customer pop-up. The browser still shows it on top, and Esc closes only the top one.
  - **Seed:** 120 customers (the plan said ~70: with 70, everyone had ~8 orders and nobody looked new). 15 regulars get ~30% of the orders. The seed now makes **555 orders from 99 customers with an email**: regulars have 13–18 orders, most people 2–6, and 102 are walk-in orders.
  - **Tests:** 173 in total (+14): `test/customers.test.js` (grouping, newest name and phone, walk-ins, cancelled orders, search, exact email, sorting with ties, paging, the empty list, bad input, login needed), the `customerEmail` filter in `orders.test.js`, and the `GET /customers` row in the permission matrix.
  - **Checked:** lint, build and all tests pass. I also ran the real server on a **scratch database** (yours wasn't touched): the busiest customer's totals match their order list to the cent, and a new order for them followed by cancelling it moved "spent" up and back down while "orders" stayed one higher. The scratch database is deleted. I couldn't click through in a real browser, so the screens are for you to try.
  - **Your dev database still has the old seed**, where almost every customer has 1 order. Run `npm run seed` to get the regulars (it wipes and recreates the demo data).

- [x] **Phase 12. Activity log.** An admin-only **Activity** page: a timeline of who did what and when, in plain sentences like "Max Manager changed the price of Wireless Mouse from $24.99 to $19.99" or "Ella Employee moved ORD-01234 from paid to shipped". Filter by area (users, products, orders, account), date range and a name search; paged by the server.

  | Area | What gets recorded |
  |---|---|
  | Users | created; edited (each changed field: name, email, phone, role, active); password reset; deleted |
  | Products | created; edited (each changed field, incl. price, stock and archived) |
  | Orders | created; status changed (from → to) |
  | Account | signed in; changed own password; edited own profile |

  - **New collection `Activity`:** `{ area, action, actor: { id, name }, target: { type, id, label }, changes: [{ field, from, to }], createdAt }`. Names are copied, like on orders, so entries stay readable after a user is deleted.
  - **Only what changed is stored**, never passwords, hashes or temporary passwords ("reset the password of Vic Viewer", not the new password).
  - **Best effort:** the entry is written *after* the real change succeeded. If writing it fails, the server logs the error but the user's action still counts (without transactions the two can't be one step anyway). Failed requests (403, 409, …) write nothing.
  - **New permission `view_activity`, admin only.** The log also shows what admins did, so managers don't get it.
  - **Sentences are built in React** from `action` + `changes` (`utils/activity.js`). The server stores data, not English text, and money fields are shown with `formatMoney`.
  - **Server:** `models/Activity.js` (indexes for newest-first and per area), `utils/activity.js` (`logActivity`, `changedFields`), calls in the users, products, orders and auth controllers, and `GET /activity?area&search&from&to&page&limit`. The seed creates entries from the generated order history and product/user creation, so the page isn't empty.
  - **Tests:** each action writes exactly one correct entry, failed requests write none, no secret ever appears in an entry, and a matrix row (admin only).
  - **Client:** `Activity.jsx`, `api/activity.js`, the sentence builder, and the four places, including the new permission in `roles.js`.
  - *Check: as the manager, change a product's price; as the admin, see that entry on Activity. As the manager, `/activity` goes to Unauthorized.*

  **Phase 12 notes (done 2026-10-15):**
  - **Server:** `models/Activity.js` with `ACTION_AREAS`, the one list of every kind of entry and its area, so an entry can't land in the wrong area. `utils/activity.js` has `logActivity` (never throws), `changedFields` (compares a fixed list of fields, so secrets can't slip in) and `startingValues` (for "created" entries, `from: null`). The users, products, orders and auth controllers call it after each successful change, and `GET /activity` (`view_activity`, admins only) lists the entries newest first.
  - **Different from the plan:** `target` is `{ id, label }`, without a `type`. The action already says what kind of thing it is (`product.updated`), and a field called `type` clashes with a special word in Mongoose schemas.
  - **Not logged on purpose:** stock that moves because of an order (the order entry already explains it), and failed sign-ins (the rate limit handles those).
  - **Shared code:** the From/To date filter moved into `dateRangeFilter()` (`utils/pagination.js`) and `dateField` (`validation/fields.js`), now used by Orders and Activity. On the client, the date inputs' style moved from `Orders.css` to `.list-date` in `index.css`, and `Orders.css` was deleted because nothing was left in it.
  - **Client:** `Activity.jsx` (area, search, From/To, Clear and a **Refresh** button; no sorting, because a log reads newest first) and `utils/activity.js`, which turns entries into sentences such as "deactivated Tom Viewer", "archived Wireless Mouse", "moved ORD-01234 from paid to shipped" or "edited product Wireless Mouse · price: $24.99 → $19.99". An unknown kind of entry still shows its raw name instead of nothing.
  - **Seed:** 2,193 entries rebuilt from the generated data: every order's creation and status steps, Ava Admin adding the 20 extra staff and the 27 products (products are now dated ~360 days ago, before the first orders), and each person's last sign-in. None are dated in the future.
  - **Tests:** 191 in total (+18): `test/activity.test.js` (every kind of entry, only the changed fields, nothing on 403/409, no password/temporary password/hash anywhere in the log, the change still counts when the log write fails — faked with `mock.method` — plus listing, filters, shape, 400s and admins only) and the `GET /activity` row in the permission matrix.
  - **Checked:** lint, build and all tests pass. On a scratch database (yours wasn't touched): the manager changed the Wireless Mouse price and got 403 on `/activity`; the admin then saw "Max Manager · product.updated · Wireless Mouse · priceCents 2499 → 1999" at the top, next to both sign-ins. Every sentence was checked with sample entries. The scratch database is deleted. I couldn't click through in a real browser.

---

## Verification

- **Automated (server):** `npm test -w server` uses Node's built-in test runner + supertest against the `admin_panel_test` database. It covers login, wrong password, refresh, logout killing the refresh token, `mustChangePassword` blocking, the **role × endpoint permission matrix**, the user rank rules, the last-admin rule, order stock reduce/restore and the status transitions.
- **API by hand:** without a cookie, `curl http://127.0.0.1:5000/api/users` → 401. Logged in as the viewer, `POST /api/products` → 403. This proves the rules are now really enforced, which DummyJSON never did.
- **Browser checklist per role:**

| Scenario | Admin | Manager | Employee | Viewer |
|---|---|---|---|---|
| Sidebar | Dashboard, Orders, Products, Users, Settings | Dashboard, Orders, Products, Users | Dashboard, Orders, Products | Dashboard, Orders, Products |
| Add / edit product | ✅ | ✅ | read-only | read-only |
| Create order / move status | ✅ | ✅ | ✅ | read-only |
| Cancel order | ✅ | ✅ | ❌ | ❌ |
| Add user | any role | employee/viewer only | ➜ /unauthorized | ➜ /unauthorized |
| Edit an admin | ✅ (not own role) | ❌ no button, API 403 | n/a | n/a |
| Delete user | ✅ (not self, not last admin) | ❌ | n/a | n/a |
| Change own password on Profile | ✅ | ✅ | ✅ | ✅ |
| Edit data, then reload + restart the server | data is still there | same | same | same |
| Fake a role in DevTools / localStorage | no effect | same | same | same |

- After every phase, `npm run lint` and `npm run build -w client` both pass.
