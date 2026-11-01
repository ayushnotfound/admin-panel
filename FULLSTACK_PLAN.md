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

## Part 3: real-life store features (Phases 13–17)

> Started 2026-10-21, after comparing the app with real store admins (Shopify, Medusa, Saleor, Zoho Inventory, the react-admin and Refine demos). Phases 11–12 are saved in commit `f2704fe`. Same rules as Part 2: contract first, then server + tests, then React.
>
> **All five phases are done (2026-10-31).** Phases 14–17 were built in one go, at your request, each one finished and checked before the next began.

| Phase | Feature | Why real stores have it |
|---|---|---|
| **13** ✅ | **Stock changes with a reason** + stock history + a reorder level per product | Stock is a number anyone could overwrite; nobody could say *why* it changed |
| **14** ✅ | Better orders: notes, shipping address, payment method, tracking number, printable invoice | What staff need after the order is placed |
| **15** ✅ | Returns and refunds | "Delivered" used to be final |
| **16** ✅ | CSV export + a Reports page | For accountants and Excel; top products, sales by category |
| **17** ✅ | Discount codes and tax | Every real checkout has them |

Kept for later, one at a time: suppliers & purchase orders, product images (needs Cloudinary/S3), emails (needs an email service), two-factor login, product variants.

### Part 4 (started 2026-11-01)

- [x] **Phase 18. The viewer role is gone.** Three roles now: `employee (1) < manager (2) < admin (3)`.
  - The accounts that had it were **deactivated, not deleted** — their names are on orders, stock movements and activity entries, and deleting the user would leave all of that pointing at nobody. `LEGACY_ROLES` keeps `viewer` in the User schema's enum (so those documents stay readable and an admin can still tidy them up) while `ROLES` — what zod, the dropdowns and `assignableRolesFor` use — no longer offers it. Refused four ways: 400 on input, `[]` permissions, 403 at login, 401 at the next request for a token from before the upgrade.
  - `npm run migrate -w server -- remove-viewers` deactivates them and bumps `tokenVersion` (revoking refresh tokens, exactly as an admin deactivating somebody by hand does). Idempotent: it only matches accounts that are still active.
  - **Three test assertions were removed, not weakened:** a viewer being refused `POST /orders`, `PATCH /orders/:id/status` and `/discounts/check`. Employee is now the lowest role and it HAS `create_orders`, so no role is left to refuse; the behaviour that replaced them (an old viewer can't get a session at all) is covered in `legacyViewers.test.js`.

- [x] **Phase 19. Teams: admin → managers → employees.** Everybody has somebody to report to.
  - `User.manager` is a **reference**, not a copied name — deliberately the opposite of what orders do. An order is a receipt and must read correctly for ever; a reporting line is a *current* fact, and a copy of it goes stale the day the manager is renamed.
  - Every invariant lives in `rules/userRules.js`, so the three callers can't each get a corner of it wrong: an admin must name a team and a manager silently gets their own (naming somebody else's is a 403, not a quiet correction); a promotion clears the manager and a demotion to employee demands one in the same request; a manager must be active and can't be their own; **a manager with a team can't be deactivated, demoted or deleted** (409 `"Move their 4 employees first."` — the number is the point).
  - `ensureCanManage` now stops a manager at **their own team**, which covers renaming, deactivating, resetting a password and deleting in one place, because all four come through that function.
  - The Users list is scoped with a **database filter** (`staffFilterFor`), not by filtering rows afterwards — so no search term and no page size reaches past it. `GET /team` answers from the login alone, so there is no id to tamper with.
  - Moves are logged as `user.manager_changed` with the two **names** rather than folded into `user.updated` as a pair of object ids.
  - Client: `/my-team` (no permission — everybody has somebody to see), a Manager column and team filter on Users, a Manager dropdown that appears only for somebody with teams to choose from, the Profile card and a line on the Dashboard. Both gates come from what `GET /team` returns, so the browser still never compares a role name.
  - Seed: 3 managers of 7/6/6, round-robin in a fixed order so `Ella Employee` always reports to `Max Manager`. Existing databases: `npm run migrate -w server -- assign-managers`, which prints every guess it makes.

- [x] **Phase 20. Customer records and leads.** (`API.md` section 10.) The Customers page could only ever show somebody who had already bought something. Now a customer also has a **record**, and somebody we have only spoken to has one too.
  - **A customer has two halves, and they stay apart.** The **orders half** (how many, how much, when) is still added up from the orders on every request — one customer per email address, nothing stored. The new **record half** (`models/Customer.js`) is what a person types in: company, address, how we met them, notes. Either half can be missing, and most rows have both.
  - **A lead is not a field.** `status` is `orderCount > 0 ? 'customer' : 'lead'`, worked out per request — exactly like the notification bell and the Customers page itself. A stored status would be a second copy of something the orders already know, and the day somebody's first order arrives it would be wrong until a human fixed it. As it is, a lead becomes a customer the moment the order exists, with nothing to update (there's an end-to-end check for precisely that).
  - **The email is the identity, so it can never be changed** — `400`, the same way a discount code can't be renamed. Every order carries a *copy* of the email, and that copy is the only thing joining an order to a record; changing it here wouldn't move the orders, it would quietly cut the record loose from them. A unique index makes a second record for one email impossible rather than unlikely (`409`).
  - **One aggregation does the join.** `$unionWith` tips the `customers` collection onto the same table as the grouped orders, both keyed by the email; the two kinds of row deliberately share **no field but `_id`**, so `$mergeObjects` can fold them together without either one overwriting the other. That is also how a lead gets onto the page at all: a row with no matching group. `name`, `status` and `createdAt` are worked out *before* the search and the sort, because a sort can only name a field, not calculate one.
  - **Deleting a record is not deleting a customer.** The orders are untouched, so somebody who has bought something stays on the page, derived from their orders again, exactly as before this phase. A lead has no orders, so their row does disappear — there was nothing else to them. The pop-up's confirmation says which of the two is about to happen.
  - **New permission `manage_customers`**, for admins, managers **and employees** — the same reasoning as `adjust_stock`: the person at the counter is the one who hears "my new number is…", and who writes down somebody who hasn't bought anything yet. *Seeing* customers still needs no permission of its own (`view_orders`, as before).
  - **Shared address shape.** An order's `shippingAddress` and a record's `address` are the same five parts, so the schema moved into `models/address.js` (with `formatAddress`) and the client's helpers into `utils/address.js`. Written twice, the two would have drifted apart the first time one of them grew a field.
  - New activity area **`customers`** (`customer.created` / `updated` / `deleted`), with the address logged as ONE readable line, like an order's. Placing an order writes **no** record and no customer entry: the order already carries its own copy of the customer.
  - Client: a status filter (Everyone / Customers / Leads) and an **Added** column on the Customers page, `CustomerFormModal` (no email field when editing — it explains why instead), and a "What we know" panel at the top of the customer pop-up with Edit / Add record / Delete. Adding a record searches for its email afterwards, because a brand-new lead has no last order and would otherwise be sorted onto the last page, which looks exactly like nothing happened.
  - Seed: records for the 15 regulars plus every third other shopper (**not** everybody — a record is something a colleague sat down and wrote), dated a day or two after that person's first order and signed by whoever served them, plus **8 leads** with notes like "wants 6 laptops — waiting on her budget". ~44 records and 44 more activity entries.
  - **Tests: 446 (+36.)** `customers.test.js` now covers both halves meeting (record wins for the name and phone, and falls back to the receipt when a field is empty), a lead's zeros rather than missing fields, the status filter, the default sort putting leads last, sorting by when the record was added, the 409 on a duplicate email, the 400 on changing one, the whole-address replacement, "nothing changed → nothing logged", and deleting a record while the orders stay. Plus three matrix rows and the two new entries in `roles.test.js`.
  - **Checked:** lint, build and all 446 tests pass. Then on a **scratch database** through the real API (yours untouched, and deleted afterwards): 97 customers = 89 who have ordered + 8 leads, Ella added a record and was refused a second one for the same email and refused the email change, her lead turned into a customer by placing one order with nothing else to update, deleting the record left the customer and their order in place with the name falling back to the receipt, and Ava saw all of it in the new `customers` area while Ella still got a 403 on the log. The screens themselves are for you to click through.

- [x] **Phase 21. Role-scoped dashboards.** (`API.md` section 9.) Everybody used to open the same page: an employee was greeted by the shop's revenue and an *Active users* count, neither of which is any of their business in the morning. Now there are **three dashboards behind the one endpoint**.
  - **The server decides, and says so.** `GET /dashboard` answers with a `scope` — `own` (an employee: the orders they took), `team` (a manager: theirs and their employees'), `shop` (an admin: everything). There is **no parameter**, so there is nothing to tamper with; the answer is worked out entirely from who is asking, exactly like `GET /team`.
  - **`utils/scope.js` is the one place that split lives**, and `staffFilterFor` (the Users list) now asks it too. Same rule, two shapes: a filter on **users** for the list, a filter on **orders** for the dashboard. The breadcrumb in `rules/userRules.js` had been promising this file since Phase 19.
  - **How little actually differs is the point:** it is the same aggregation every time, plus one `$match` on `createdBy.id`. The charts, the comparison with the same days of last month, the net revenue — none of it knows anything about roles.
  - **An order belongs to a team through who took it, looked up NOW** — not copied onto the order when it was placed. The same argument Phase 19 makes about `User.manager`: a reporting line is a *current* fact. Move Ella to another team and her past orders move with her, because the question a manager asks is "how is my team doing", not "who used to report to me in March". There's a test that moves somebody and watches the number follow.
  - **The fourth stat card is whichever one the server sent** — `users` for the shop, `teamSize` (employees **plus themselves**) for a manager, nothing for an employee, who gets a row of three. A card that isn't sent simply isn't rendered, so the browser never has to know which role gets what.
  - **`lowStock` is deliberately NOT scoped.** An empty shelf is the shop's problem, and the person who unpacks the delivery is usually the employee. The e2e check asserts all three roles see exactly the same SKUs.
  - **The manager's team table** (`team`, sent only for `scope: 'team'`): one row per person this month — orders, items, sales, last seen — **busiest first**, and built from the *team* rather than from the orders, so a quiet month lists you with zeros instead of dropping you off your manager's dashboard. The manager's own row is on it (`isYou`), which is what makes the rows **add up** to the totals above them. A deactivated employee stays listed: the work they did still counts. `lastLoginAt` is fine here (a manager already sees that column on Users for exactly these people) but still absent from `GET /team`, where the asker may be an employee.
  - **The Reports page stays shop-wide for everybody**, on purpose. Scoping the dashboard is about *relevance*, not about hiding the shop's numbers — that decision was made in Phase 16 (everyone may read them on screen; only `export_data` lets a file of them leave the building), and the e2e check confirms an employee still sees the shop's 30-day revenue on Reports.
  - **No new permission**, and none changed. `view_reports` still opens the page; what differs is only *whose* numbers it then shows.
  - Client: `Dashboard.jsx` reads `data.scope` and builds the cards from the `stats` keys that arrived. All the wording sits in **one `scopeWords` object** ("Items you sold" / "Items your team sold" / "Items sold"), the same server-owns-the-data, client-owns-the-words split as the stock reasons. Reading a scope the *server* chose is not the browser comparing a role name, which this app still never does. `timeAgo` moved out of `utils/notifications.js` into **`utils/dates.js`**, because the bell and the team table want the same sentence.
  - **Tests: 454 (+8.)** The old shop-wide sums now run as an **admin** (they were passing as an employee, which would no longer mean the same thing), plus a new block for the three dashboards: an employee sees only their own orders and no management cards, a manager sees their own work plus their team's and nobody else's, the team table's rows add up and list a quiet colleague, a deactivated employee stays on it, an admin gets the shop and no table, an order follows somebody to their new team, and "running low" is identical for an employee with no orders at all.
  - **Checked:** lint, build and all 454 tests pass. Then on a **scratch database** through the real API (yours untouched, and deleted afterwards): Ella got `own` with three cards and five recent orders *all taken by her* and her own 12-month chart ($3,944 over the year, which the shop's dwarfs); Max got `team` with a team-size card of 8 and a table whose rows summed to exactly the team total; Ava got `shop` with the active-users card and no table; all three saw the same two low SKUs; and Ella's Reports page still showed the shop's $18,563 over 30 days. Note it was the **1st of the month** when I ran it, so the "this month so far" cards are nearly empty by design — the 12-month charts are where the history is.

- [x] **Phase 22. The weekly report.** (`API.md` section 13.) The last one in this run. The Reports page could already do "the last 7 days"; this answers the question a shop actually asks on a Monday morning — *how did last week go, and was it better than the week before?*
  - **A real calendar week, Monday to Sunday.** "The last 7 days" on a Wednesday is half of one week and half of another: the two halves can't be compared with anything, and the same Saturday gets counted in seven different answers. `utils/weeks.js` does ISO 8601 properly, which is more than a line of arithmetic because of two rules: a week starts on **Monday**, and a week belongs to the year of its **Thursday** — so 1 January 2027 is in `2026-W53`. Weeks are keyed as `2026-W44` and the page walks back and forth with `previous` / `next`.
  - **Nothing is stored**, which was the fork I asked about. The week is worked out from the orders every time, like the Customers page and the bell. The quiet advantage: a return booked late lands in the week of the **order** it belongs to, so a week's figure corrects itself, instead of a saved snapshot and the orders disagreeing for ever. The cost — somebody can't ask "what did we report last Monday?" — is a price worth paying for numbers that are never stale.
  - **One definition of a period's totals.** `summaryGroup` and `shapeSummary` were lifted out of `getReports`, so the weekly report and the Reports page add the shop up the *same* way. The e2e check asks both for the same two dates and compares **every** field — if they ever drift apart, that test says so.
  - **Both weeks in one request.** The `$match` covers the fortnight ending with the chosen week and each facet narrows to its own week. (The Reports page asks its endpoint twice instead, because there the period is whatever the user types; a calendar week always has exactly one week before it.) The comparison comes back as **numbers, not a percentage** — the browser does its own arithmetic, so nothing has to be taken on trust.
  - **`needsReorder` only comes with the current week.** What is low on the shelf is a fact about *today*; printed on a report about a week that is over it would read as history, which it isn't. The field is simply absent otherwise, the same "a key that isn't sent isn't shown" trick as Phase 21's stat cards.
  - **`hasNext: false` on the current week**, so the forward arrow stops at today rather than offering a week of guaranteed zeros.
  - **Shop-wide for everybody**, like the rest of Reports — the dashboard is the scoped one. The file needs `export_data`, like the other three downloads, and unlike them it isn't a list of records: it is the report itself, one row per day.
  - **Printable.** `@media print` takes the app's frame off the paper (the rail, the header strip, the buttons), so "Print / save as PDF" is the browser's own dialog and needs no library — the invoice's trick, except this page stays *inside* the Layout, because flipping through weeks needs the navigation. Reaching for `.sidebar` and `.header` from a page's stylesheet is a liberty; the alternative was a route with no way to navigate it.
  - **The week in words** is assembled on the client — "$2,905 across 12 orders — up 12% on the week before. Best seller: … Busiest: … 2 products need reordering." Each sentence only appears when there is something to say, so an empty week reads as an empty week rather than as a row of zeros. Same split as everywhere else: the server sends facts, the browser writes the sentences.
  - Also: `percentChange` moved into **`utils/stats.js`** (Reports had its own copy, the weekly page would have been a third), and every sidebar `NavLink` gained **`end`** — without it, standing on `/reports/weekly` lit up *Reports* as well, because NavLink treats a path as a prefix.
  - **Tests: 478 (+24.)** A new `weekly.test.js`: the week arithmetic on its own (Monday to Sunday from any day of the week, the Thursday rule across a year end, a key turning back into its Monday both ways, a **53rd week of a 52-week year refused**, six Mondays in a row across New Year with no gap or repeat), then the endpoint (one week added up with its neighbours left out, all seven days including quiet ones, best sellers / staff / categories, a return counted against the week of the order, an empty week answering zeros rather than gaps, `needsReorder` only on the current week, five kinds of bad week refused) and the CSV (eight lines, the money as a plain number, an employee refused the file). Plus two matrix rows.
  - **Checked:** lint, build and all 478 tests pass. Then on a **scratch database** through the real API (yours untouched, and deleted afterwards): the current week came back as `2026-W44` (26 Oct – 1 Nov) with `hasNext: false` and 2 products needing reordering; the seven days added up to the week to the cent, and so did the items; week 43 opened with `hasNext: true`, no `needsReorder`, and totals that matched what week 44 reported as its `previous`; **the weekly summary matched `GET /reports` for the same two dates on every field**; flipping back five weeks gave $2,905 · $3,179 · $7,840 · $4,022 · $7,151; Max's CSV was 8 lines that summed to exactly $3,179; Ella got a 403 on the file; and three malformed weeks were refused. The print layout is for you to try (Weekly report → Print).

- [x] **The notification bell** (`API.md` section 15). The header now answers "what has happened since I last looked?"
  - **No `notifications` collection.** Every item is worked out on the spot from the orders, returns and stock movements that already exist — the same approach as the Customers page, which has no collection either. A stored notification is a *copy*, and a copy can disagree with the thing it was copied from (cancel the order and a stored "new order" message would still be sitting there); it also means no fan-out to write, one row per event *per person*, for twenty-five staff.
  - Three kinds over the **last 14 days**, newest first, 20 at most: **order_placed** and **order_returned** (both `view_orders`, and both skip *your own* actions — you were there) and **low_stock** (`view_products`: products at or below their reorder level **now**, which dropped that far inside the window; the stock movements say *when*, so the item can be sorted and counted as read).
  - **Read state is one bookmark**, not a flag per item: `User.notificationsSeenAt`, moved by `POST /notifications/seen`, and anything newer than it is unread. Opening the panel clears the badge but **keeps the "new" markers** on what you are about to read.
  - The bell has **no permission of its own** — each kind is gated by the permission for the page it links to, so it can never offer a link that answers 403. Rows for both endpoints are in `permissions.test.js`.
  - The wording lives only in `client/src/utils/notifications.js` (the server sends facts), like the stock reasons and the activity log. The panel polls once a minute, **stops while the tab is in the background**, and keeps a failed request quiet — a bell is a side dish, not something that should throw an error over the page you are working on.
  - Each item links to the list page with its order number or SKU already in the search box, which is why **Orders and Products now read `?search=` from the URL** (adjusted during render, React's own pattern for this, so there is no flicker of the wrong list first).

- [x] **Staff chat** (`API.md` section 16). One-to-one and group messaging, live, inside the panel — the first feature with a **second door** (Socket.IO) next to the REST API.
  - **The architecture decision that matters:** neither door decides anything. `controllers/chatController.js` (REST) and `realtime/index.js` (sockets) both call `services/chatService.js`, which is the only place that answers "may this person do this?". The same check written twice is a check that eventually disagrees with itself, and the difference is somebody reading messages over a socket that REST would have refused.
  - **Authentication reuses what exists.** Socket.IO is attached to the same HTTP server, so it shares the port and the origin; the browser therefore sends the existing httpOnly `access_token` cookie with the handshake, which is verified with the same `readAccessToken` as every request. No second login mechanism, no token in JavaScript, no CORS. The handshake also refuses a deactivated account or an unfinished temporary password, and the user document on a socket is re-read every 30 seconds so a deactivation catches up with a connection that has been open for hours.
  - **Rooms are server-controlled.** `conv:<id>` and `user:<id>`, and there is deliberately **no "join" event** — the client cannot ask. Membership is re-read from the database before every message anyway, so being in a room is a consequence of access and never the proof of it. Removing somebody from a group calls `socketsLeave`, so their open socket stops receiving it *immediately* rather than when they next reload.
  - **Permissions:** chatting needs none (a shop where some staff can't be messaged has a broken phone); `create_chat_groups` (admin + manager) is the one new one. Everything else is membership, and a conversation you are not in answers **404, never 403** — 403 confirms it exists, which for a direct chat leaks who talks to whom. An admin is not a master key: the only moderation power is deleting (never rewriting) a message in a conversation they are a member of.
  - **Models:** `Conversation` with members *embedded* (each carrying `unreadCount` as a running total, so a 20-chat list is one query instead of 20 counts) and a unique `directKey` (the two ids, sorted) that makes a duplicate direct chat impossible rather than unlikely; `Message` with a **partial** unique index on `(sender.id, clientId)` so a retry after a dropped connection cannot double a message. Deleting empties the text and sets `deletedAt` — the conversation keeps its shape.
  - **Two real bugs found while testing it:** `onConnection` was `async` and awaited the database before registering its listeners, so a browser emitting the instant it connected had its first message dropped with no acknowledgement (listeners now come first, before any `await`); and the shaped conversation handed every member's `unreadCount` to everybody else, which is nobody's business but their own (member entries are now rebuilt field by field, keeping `lastReadAt` — that is what a "Seen" tick is — and dropping the counts).
  - **No attachments**, on purpose: there is no object storage configured, and the alternatives are binaries inside MongoDB documents or a public folder a stranger can guess their way into. A module for when storage exists, not a corner to cut.
  - Tested with `chat.test.js` (REST and access), `chatSocket.test.js` (a real server, real socket clients, including "a removed member stops receiving the group" and "two tabs are one person"), rows in `permissions.test.js`, and a throwaway end-to-end script against the running dev server with the real demo logins.

- [x] **Phase 13. Stock changes with a reason.** Every change to a product's stock is now a **stock movement** with a reason, like a bank statement: the movements of a product always add up to its stock.
  - **New collection `StockMovement`:** `{ product, reason, change (+12 / −2 / 0), stockAfter, note, order: { id, orderNumber }?, by: { id, name }, createdAt }`. Reasons a person picks: **received** (a delivery: adds), **damaged** and **lost** (remove), **count** (someone counted the shelf: the stock *becomes* that number). Reasons the server writes itself: **initial** (a new product's starting stock), **sold** (an order took it), **cancelled** (a cancelled order put it back).
  - **Stock can't be typed into the product form any more** (except the starting stock of a new product): `PATCH /products/:id` refuses `stock` with a 400 that points to *Adjust stock*. Otherwise changes without a reason would sneak back in.
  - **New permission `adjust_stock`** for admins, managers **and employees**: in a real shop the people unpacking deliveries and counting shelves are employees. Editing prices and archiving stays with `manage_products`.
  - **Reorder level per product** (default 5) instead of one fixed "≤ 5" for everything: 3 laptops left is fine, 3 cables left is not. "Low" badges, the Dashboard's *Running low* and a new *Running low / Out of stock* filter on Products all use it.
  - **Safe against double clicks and races**, like orders: "remove 2" only succeeds if at least 2 are left, in one MongoDB step; "count" uses the value *before* the update to work out the difference.
  - **Server:** `models/StockMovement.js` (`ADJUST_REASONS`, the one list of reasons), `utils/stockMovements.js` (`recordStockMovements`, best effort like the activity log), `POST /products/:id/adjust-stock` and `GET /products/:id/stock-history`, movements written by product creation and by orders (create + cancel), and a new activity entry `product.stock_adjusted`. The seed builds a full, consistent history for every product.
  - **Tests:** each reason, the 409 when removing more than there is, validation, the history adding up to the stock, orders writing `sold`/`cancelled`, nothing written on failure, best effort, the reorder level (filter, dashboard), the activity entry, and matrix rows.
  - **Client:** a *Stock* pop-up per product (history + an *Adjust stock* button), the adjust form with a live "10 → 22" preview, the reorder level in the product form, the new filter, and the Dashboard card.
  - *Check: as the employee, receive 12 Wireless Mice and see "+12 · Delivery received · Ella Employee" at the top of its history; try to remove more than there are (409); as the viewer, there's no Adjust button; as the admin, see the entry on Activity.*

  **Phase 13 notes (done 2026-10-21):**
  - **Server:** `models/StockMovement.js` has `ADJUST_REASONS`, the one list of the four reasons a person can pick and what each does (add / remove / set). `utils/stockMovements.js` has `recordStockMovements` (best effort, never throws, like `logActivity`) and `stockAdjustedChanges` (the activity entry's changes, shared with the seed so both write the same shape). Products get `reorderLevel` (default 5) and one shared `runningLowFilter` in `models/Product.js`, an `$expr` that compares two fields of the same product. `?stock=low` and the Dashboard both use it. Orders now take stock with `findOneAndUpdate` instead of `updateOne`, because the answer tells us the stock left over: the movement's `stockAfter`.
  - **Refusing `stock` on PATCH:** zod silently drops unknown fields, so just removing `stock` from the schema would have answered 200 and ignored it. It is listed as `z.never(message).optional()` instead: it may be left out, and sending it gives the 400 with the message.
  - **Products saved before this phase** have no `reorderLevel` in the database. Mongoose fills in the default when it reads them, and the filter uses `$ifNull` to do the same inside MongoDB (there's a test for this). Their stock history starts empty, though.
  - **Different from the plan:** `GET /dashboard` no longer sends `lowStockLimit`, because there's no single limit any more. The *Running low* card shows each product's own reorder level instead.
  - **Seed:** rewritten to **replay the year in date order**. Before, the stock numbers were simply made up and had nothing to do with the orders, so no history could ever add up. Now every product starts with a full shelf, orders only take what's on the shelf, a product that runs low gets a delivery 4–12 days later (from a supplier per category), cancellations put stock back, and a few breakages, losses and shelf counts happen along the way. `data.js` now gives each product a starting stock and a reorder level instead of a final stock, plus `suppliers` and `lateDeliveries` (Mini PC's supplier is late, so it ends out of stock). Today's run: 551 orders, 1,112 stock movements, 2,248 activity entries (every delivery, breakage and count is in the log too), and 3 products running low.
  - **Tests:** 219 in total (+28). `test/stock.test.js` covers each reason, a count recording 0 and negative differences, the 409 that writes nothing, two people writing off the last one at the same moment (one 200 and one 409, never −1), archived products, validation, 404/401, `initial`/`sold`/`cancelled`, a failed order writing no movements, the history (paged, newest first, adding up to the stock) and "best effort" with a faked failing `insertMany`. Also added: the reorder level, the `?stock=` filter, old products without a level and PATCH `stock` → 400 in `products.test.js`, the per-product Dashboard list, the `product.stock_adjusted` entry, the roles table, and two matrix rows. The matrix's PATCH row now sends a price, since `stock` is a 400.
  - **Client:** a **Stock** button on every product row, for every role. It opens `StockModal` (stock, reorder level, history), and *Adjust stock* (only with `adjust_stock`) opens `AdjustStockModal` on top, as a sibling. The product form asks for the *Starting stock* only when adding, and shows an existing product's stock as text with a pointer to *Adjust stock*. Also new: `utils/stock.js`, the stock filter, the "Low" badge by each product's own level, the Dashboard card, and Activity sentences such as "received 12 × Wireless Mouse", "wrote off 2 × Wireless Mouse as damaged" and "counted Wireless Mouse: 52 on the shelf".
  - **Removing more than there is:** the form's preview turns orange, but it still lets you send. The number on screen can be out of date, so the server has the final word, and its 409 message is shown.
  - **Checked:** lint, build and all tests pass. On a **scratch database** (yours wasn't touched): every product's movements add up to its stock, no `stockAfter` is ever below 0, and units sold and cancelled match the orders exactly (1,543 / 124). Then through the real API: Ella received 12 Wireless Mice and "+12 · received · Ella Employee · Delivery from TechSupply" was at the top of its history, removing 9,999 gave 409 "Only 44 left of Wireless Mouse", Vic got 403, the admin's PATCH with `stock` gave 400, and the admin's Activity showed the entry. The scratch database is deleted. I couldn't click through in a real browser, so the screens are for you to try.
  - **Your dev database still has the old seed:** no stock history, and the stock numbers don't match the orders. Run `npm run seed` (it wipes and recreates the demo data).

- [x] **Phase 14. Better orders: the paperwork.** An order was only a receipt (items + total). Now it also carries what the staff need *after* it was placed, and it can be printed.
  - **New fields on the order:** `shippingAddress` (five parts, all optional — a sale at the counter has none), `paymentMethod` (`cash` / `card` / `bank_transfer` / `online`, default `cash`), `trackingNumber` + `carrier` (empty until the parcel is really sent), and `notes` (for colleagues; never on the invoice). Orders saved before this phase answer with the defaults.
  - **`PATCH /orders/:id`** (`update_orders`) changes the paperwork and *only* the paperwork: items, total and status are never touched (the status has its own endpoint, and a receipt isn't rewritten). `shippingAddress` replaces the whole address, so all five parts are sent together. A **cancelled** order may only have its note changed (409 otherwise) — because "customer changed their mind" is exactly what a colleague wants to read.
  - **Shop settings (new, needed by the invoice):** `models/Setting.js` is the first model with only ONE document, like the sign above the door: a fixed id, created on first read with `upsert` so two requests can't make two of them. `GET /settings` needs no permission (whoever may print an invoice needs the shop's name on it), `PATCH /settings` needs `manage_settings`. New activity entry `settings.updated`, in a new area `settings`.
  - **Printable invoice:** a page of its own at `/orders/:id/invoice` (`view_orders`), rendered *outside* the Layout frame so no sidebar or top bar ends up on the paper. `Invoice.css` has an `@media print` block that hides the buttons and forces black on white — printing the dark theme would waste a lot of ink. "Print / save as PDF" is the browser's own dialog, so saving a PDF works without any library.
  - **Client:** `OrderEditModal` (opened from the order pop-up as a *sibling*, like `AdjustStockModal`), the order pop-up now shows Customer / Shipping / Payment side by side plus the note, `NewOrderModal` grew a "Deliver this order" tick-box with the address, payment method and note, and the Settings page grew a **Shop details** form (`StoreDetailsForm`). Shared helpers in `utils/orders.js` (`paymentMethodLabels`, `addressLines`, `hasAddress`, `emptyAddress`).
  - **Seed:** customers now have an address; a customer with an email has it delivered (and pays by card / online / transfer), a walk-in collects it at the counter and usually pays cash. A parcel only gets a tracking number once the order is `shipped` or `delivered`, and the number's letters match its carrier ("Royal Parcel" → `RP…`). About one order in eight has a note. The shop's own details are seeded too.
  - **Tests:** 247 in total (+28). New `test/settings.test.js` (the one document and its defaults, five requests at once still making only one, trimming and lower-casing, nothing logged when nothing changed, field checks, admin-only). New cases in `test/orders.test.js` for the details at creation, the defaults, adding a tracking number later, the address logged as ONE readable line, a left-out address part being cleared, nothing logged when nothing changed, the cancelled-order rule (409 for tracking, 200 for a note), field checks, a sneaked-in `totalCents` being ignored, and 404. Plus three matrix rows (`PATCH /orders/:id`, `GET /settings`, `PATCH /settings`).
  - **Checked:** lint, build and all tests pass. On a scratch database, through the real API: Ella added an address, carrier, tracking number and note to ORD-01584 (its total unchanged), the activity entry listed exactly those four changes with the address as one line, `paymentMethod` was left out of the entry because it already had that value, a bad payment method gave a field error, a cancelled order refused a tracking number (409) but took a note (200), and Ella could read the shop details but got 403 trying to change them, while Ava's change was logged in the new `settings` area. The scratch database is deleted. I couldn't click through in a real browser, so the invoice's print layout is for you to try (Orders → View → Invoice → Print).

- [x] **Phase 15. Returns and refunds.** "Delivered" used to be the end of the story. Now items can come back and money can go back, without ever rewriting the receipt.
  - **How it's modelled:** a return is **added** to the order, never subtracted from it. `order.returns` is a list that only grows (two items back today, one more next week), each entry holding its items, `reason`, `note`, `restocked`, `refundCents`, who took it and when. Each order line also keeps its own `returnedQuantity`, and the order keeps running totals `refundedCents` / `returnedCount` so lists and the Dashboard never have to add up every return. `returnState` (`none` / `partial` / `full`) is worked out by the server in `toJSON`, so the browser never compares numbers to decide what badge to show.
  - **Only delivered orders** can have a return (409 otherwise): before that nothing is in the customer's hands, and a mistake is still fixed by cancelling. A return never changes the status — a delivered order stays delivered, it just has money and items back on it.
  - **The refund is the server's sum**, from the prices stored *on the order*. The browser never sends an amount, so doubling a product's price today can't pay an old customer more (there's a test for exactly that).
  - **`restock` is a real choice**, not guessed from the reason: the person at the counter can see whether the item is still sellable. Damaged goods don't go back on the shelf; everything else writes a new **`returned`** stock movement with the order's number, so a product's history still adds up to its stock.
  - **New permission `manage_returns`** (admins and managers): paying money back sits at the same level as cancelling. Employees can take the order and move it along, but not refund it.
  - **Safe against double clicks:** the update only applies if the order still has exactly as many returns as we just read (`returns: { $size: n }`) — the same idea as the status change's `status: currentStatus` guard. Two people clicking together get one `201` and one `409`, never two refunds.
  - **Different from the plan:** the Dashboard's revenue and items sold are now **net** — refunds and returned items are subtracted. A refund counts against the month of the **order**, not the month it was paid back, so each month keeps showing what the shop really earned from the orders it took.
  - **Client:** `ReturnModal` (opened from the order pop-up as a sibling; tick the lines, a reason that sets a sensible `restock` default, and a live refund preview), the order pop-up now shows Refunded / Kept under the total and a **Returns** list, the Orders page has a "With a return" filter plus a badge and the refunded amount per row, and the invoice prints the returns and the amount really paid. New helpers in `utils/orders.js` (`returnReasonLabels`, `returnStateLabels`, `returnableQuantity`, `netPaidCents`).
  - **Seed:** about one delivered order in 14 comes back, 1–14 days after it arrived — usually one line, one or two items. Returns are scheduled like deliveries, so the stock they put back lands in date order with everything else, and each one writes its own `order.returned` activity entry. Today's run: 47 returns.
  - **Tests:** 266 in total (+19). New `test/returns.test.js`: a partial return (totals, the return entry, the order line, the stock movement), damaged goods not going back on the shelf, a full return, two returns adding up, refusing more than was bought and anything already returned (writing nothing), a product that isn't on the order, non-delivered orders, the old price being used after a price change, two people clicking at once (201 + 409, one refund), field checks, the activity entry plus "best effort" with a faked failing log write, 403 for an employee, 404, and the `?returned=true` filter. Plus the net-revenue Dashboard test, the `manage_returns` row in the roles table, and a matrix row. The matrix learned `expectWhenAllowed`, because a return on a fresh pending order is a 409 even for those who are allowed — the point there is that the door was open, not that the action made sense.
  - **Checked:** lint, build and all tests pass. On a scratch database every product's movements still add up to its stock, no `stockAfter` is below 0, and no order is refunded more than its total or returned more than it bought. Through the real API: Ella got 403, Max returned 1 LED Desk Lamp (refund $29.99, state `partial`, status still `delivered`), the stock went 32 → 33 with "returned · +1 · ORD-01575 · Changed their mind · Max Manager" at the top of its history, asking for 9 more gave "Only 2 of LED Desk Lamp can still be returned", and Ava saw the `order.returned` entry with the running totals. The scratch database is deleted. I couldn't click through in a real browser.

- [x] **Phase 16. CSV export and a Reports page.** The Dashboard answers "how are we doing this month?". Reports answer "what happened between these two dates?" — and hand the rows to a spreadsheet.
  - **`GET /reports?from=&to=`** (`view_reports`, the same as the Dashboard) is ONE aggregation with a `$facet` of six questions: the totals, a row per day for the chart, the top 10 products, money per category, per staff member and per payment method. The range defaults to the last 30 days and is capped at 366 (a longer chart is unreadable, and a lot of rows to build).
  - **Every number is net**, exactly like the Dashboard. The trick that makes it exact per product: each order line already keeps `returnedQuantity` (Phase 15), so `sold = quantity − returnedQuantity` and `revenue = priceCents × sold`. The same subtraction works for one product, one category or the whole shop. Cancelled orders never count at all.
  - **`byCategory` needs a `$lookup`:** an order line copies the name, SKU and price but not the category (a receipt doesn't need it), so the category is fetched from the product. A product that somehow no longer exists lands under "Unknown". `byStaff` groups on the **name copied onto the order**, so it still reads correctly after someone's account is deleted.
  - **`daily` has a row for every day in the range**, quiet ones included with zeros: a chart with gaps lies about the shape.
  - **Three CSV downloads** (`/reports/orders.csv`, `/products.csv`, `/customers.csv`) behind a **new permission `export_data`** (admins and managers). Everyone can *see* these numbers on screen; a CSV is a file with hundreds of people's details that leaves the building, so taking one needs more. Each one takes the same filters as its list page, so what you see is what you get.
  - **`utils/csv.js` — the three things that matter for a file a person opens in Excel:** a cell with a comma, quote or line break is wrapped and its quotes doubled (RFC 4180); a cell starting with `=`, `+`, `-` or `@` gets a `'` in front so Excel shows it as text instead of **running it as a formula** ("CSV injection" — that's why a phone number comes out as `'+44 …`); and the file starts with a byte order mark, or Excel on Windows shows `Ã©` instead of `é`. Money is a plain number (`24.99`, no `$`) so a spreadsheet can add it up, and dates are `2026-10-31 14:05` in UTC.
  - **Client:** a new **Reports** page (quick ranges + From/To, four stat cards, Sold / Refunded / Kept, a revenue-per-day line chart, top products as a bar chart plus a table, and tables by category, staff and payment method) reusing `usePagedList` so outdated answers are ignored and the old numbers stay on screen while new ones load. `apiDownload()` in `api/client.js` fetches the file, holds it as a blob and clicks an invisible link — so a failed download shows a message instead of replacing the page with raw JSON, and it renews an expired login once, like `apiFetch`. A shared `ExportButton` sits on the Orders, Products and Customers pages and simply renders nothing without `export_data`.
  - **Tests:** 295 in total (+29). New `test/reports.test.js`: the net totals (returns and cancelled orders), the 30-day default, from/to with every day filled in, the top products and categories, returns coming off a product *and* its category, grouping by staff name and payment method, zeros instead of an error for an empty period, and the two range errors. For the CSVs: the headers, the `Content-Type` / `Content-Disposition` / byte order mark, quoting a cell with a comma and quotes, defusing a formula, the products file's stock value and `archived=all`, customers grouped by email with refunds taken off and walk-ins left out, and an employee who may read the reports but not download them. Plus four matrix rows and the `export_data` row in the roles table.
  - **Checked:** lint, build and all tests pass. On a scratch database, through the real API: the 30-day report had 66 orders, gross $21,080.85 − $577.44 refunded = $20,503.41 net (the subtraction checks out), 30 daily rows, sensible top products and category shares; a backwards range and a 6-year range each gave their field error; all three files downloaded with the right name and headers (585 / 26 / 94 lines), the byte order mark was there, and a phone number starting with `+` came out defused as `'+44 …`; and the viewer could read `/reports` (200) but not `/reports/orders.csv` (403). The scratch database is deleted. I couldn't click through in a real browser.

- [x] **Phase 17. Discount codes and tax.** The last of the "real checkout" pieces: an order's price is no longer just the lines added up.
  - **An order now holds four numbers that always fit together:** `subtotal − discount + tax = total`. Tax is charged on what the customer really pays, so **after** the discount: a $100 order with a 10% code and 20% VAT costs $100 − $10 + $18 = $108. One function (`moneyFor` in `ordersController.js`) does that sum, and the New order form mirrors it so the screen can't disagree with the server.
  - **New collection `Discount`:** `{ code, description, type, value, minSubtotalCents, startsAt, endsAt, maxUses, usedCount, isActive }`. Codes are stored in **capitals** ("save10" = "SAVE10") and never deleted, because old orders name them.
  - **`value` means two things, both whole numbers:** basis points for `percent` (1000 = 10%) and cents for `fixed` (500 = $5.00). Basis points for the same reason money is in cents — `8.5` can't be stored exactly, `850` always can. `discountAmountCents()` in the model is the one place that turns a code into an amount, and it also caps a $5 code on a $3 order at $3: free, never −$2.
  - **Tax lives in the settings** (`taxRateBasisPoints` + `taxLabel`), so the shop sets it once on the Settings page. `0` means "no tax", and then no tax line is printed anywhere.
  - **Copies, like the prices.** An order keeps its own `discount: { code, type, value, description }` and `taxRateBasisPoints`, so switching a code off or changing the shop's rate next year never changes what an old order says it cost.
  - **Claiming a use is race-proof:** `usedCount` goes up by one in a single MongoDB step that only succeeds while the code hasn't run out (`$expr`: `maxUses` is 0, or `usedCount` is still below it). A "first 50 customers" code can never be used 51 times — there's a test with two orders sent at the same moment. It happens *after* the stock is safely taken, so a refused code puts the stock back and leaves nothing half-done.
  - **`POST /discounts/check`** (`create_orders`) answers "would this code work on an order of this much, and what would it take off?" without claiming anything, so the till sees the price before saving. It shares `discountProblem()` with the order, so the preview and the real thing can never give different reasons.
  - **New permission `manage_discounts`** (admins and managers) for the new `/discounts` page. Trying a code is open to anyone who may take an order.
  - **A code can't be renamed** (`400` with a message pointing at "switch it off and make a new one"): old orders name it, and a code that quietly became a different one would make them lie. `usedCount` can't be set by hand either.
  - **Refunds follow the money, not the shelf price.** A return gives back the share the customer really paid: with a 10% code and 8.5% tax on a $200 order (paid $195.30), one of two items back refunds $97.65. Because each line is rounded on its own, the return that brings the **whole** order back gives back exactly what is still unrefunded — everything in, everything out, to the cent. (That rule came straight out of a failing test: three returns of a $10.72 order added up to $10.71 and left a cent behind.)
  - **Reports** gained `discountCents` and `taxCents` next to the revenue, and the orders CSV gained Subtotal / Discount code / Discount / Tax columns — tax isn't the shop's money to keep, so an accountant needs it apart. Revenue itself still means "what went through the till" (tax included, discounts off, refunds subtracted), the same as the Dashboard.
  - **Client:** a new **Discounts** page (list with "Usable / Expired / Used up / Switched off" worked out per row, plus `DiscountFormModal`, which asks for a percentage as "10" and an amount as "5.00" and converts at the edge like prices do), a discount-code box with Apply/Remove and a live Subtotal / Discount / Tax / Total breakdown in the New order form, the breakdown repeated in the order pop-up and on the invoice (using the shop's own word for tax), tax fields on the Settings page, and `formatRate` / `toBasisPoints` / `basisPointsToInput` in `utils/money.js` next to the cents helpers.
  - **Seed:** 6 codes, including one that's switched off and one limited to 50 uses, and 20% VAT. About one order in six is placed with a code that actually fits it (minimum order and maximum uses respected while the year is replayed), which came out as 115 of 585 orders.
  - **Tests:** 335 in total (+40). New `test/discounts.test.js`: percentage and fixed codes, a fixed code capped at the order's worth, tax charged after the discount, tax rounding, counting uses and refusing a used-up code (checking the order wasn't created and the stock went back), two tills racing for the last use, all four "can't use it" reasons, an unknown code as a field error, the code in the activity log, refunds paying back the share really paid, the "whole order back pays back the total exactly" rule, the list and its filters, creating/editing/switching off a code with its log entries, refusing a rename and a duplicate, the field checks (including "no more than 100%" while 12000 cents stays fine), the check endpoint claiming nothing, and the tax rate's own validation. Plus four matrix rows and the `manage_discounts` row in the roles table.
  - **Checked:** lint, build and all tests pass, and the seeded data is consistent: every order's `subtotal − discount + tax` equals its total, no order is refunded more than it cost, no code is used past its maximum, and every product's stock movements still add up to its stock. Through the real API: checking BIGSPEND on an $899 order said −$134.85 without claiming it; the order then came out as 89900 − 13485 + 15283 (20%) = 91698 with the code copied onto it; an unknown code gave a field error, a switched-off one and one below its $200 minimum each gave their own 409 **and the stock was put back**; returning the whole order refunded exactly $916.98; and the employee got 403 on `/discounts` but 200 on `/discounts/check`. The scratch database is deleted. I couldn't click through in a real browser, so the Discounts page, the code box in New order and the invoice's tax line are for you to try.

---

## Verification

- **Automated (server):** `npm test` uses Node's built-in test runner + supertest against the `admin_panel_test` database — **335 tests** after Phase 17. It covers login, wrong password, refresh, logout killing the refresh token, `mustChangePassword` blocking, the **role × endpoint permission matrix**, the user rank rules, the last-admin rule, order stock reduce/restore and the status transitions, stock movements with every reason, order paperwork, returns and refunds, the reports and their CSV files, and discount codes with tax.
- **API by hand:** without a cookie, `curl http://127.0.0.1:5000/api/users` → 401. Logged in as the viewer, `POST /api/products` → 403. This proves the rules are now really enforced, which DummyJSON never did.
- **Browser checklist per role:**

| Scenario | Admin | Manager | Employee | Viewer |
|---|---|---|---|---|
| Sidebar | everything | all but Activity & Settings | Dashboard, Reports, Orders, Customers, Products | Dashboard, Reports, Orders, Customers, Products |
| Add / edit product | ✅ | ✅ | read-only | read-only |
| Create order / move status | ✅ | ✅ | ✅ | read-only |
| Cancel order | ✅ | ✅ | ❌ | ❌ |
| Edit an order's address / tracking / note | ✅ | ✅ | ✅ | ❌ |
| Print an invoice | ✅ | ✅ | ✅ | ✅ |
| Take a return & refund | ✅ | ✅ | ❌ | ❌ |
| Reports page | ✅ | ✅ | ✅ | ✅ |
| Download a CSV | ✅ | ✅ | ❌ (no button) | ❌ (no button) |
| Discounts page | ✅ | ✅ | ➜ /unauthorized | ➜ /unauthorized |
| Use a discount code on a new order | ✅ | ✅ | ✅ | n/a |
| Add user | any role | employee/viewer only | ➜ /unauthorized | ➜ /unauthorized |
| Edit an admin | ✅ (not own role) | ❌ no button, API 403 | n/a | n/a |
| Delete user | ✅ (not self, not last admin) | ❌ | n/a | n/a |
| Change own password on Profile | ✅ | ✅ | ✅ | ✅ |
| Edit data, then reload + restart the server | data is still there | same | same | same |
| Fake a role in DevTools / localStorage | no effect | same | same | same |

- **Money checks worth repeating on a scratch database after any change to orders:** every order's `subtotal − discount + tax` equals its `total`; no order is refunded more than it cost; no discount code is used past its `maxUses`; and every product's stock movements still add up to its `stock`, with no `stockAfter` below 0.
- After every phase, `npm run lint` and `npm run build` both pass.
