# ⚡ AdminPanel — a full MERN store admin

A complete admin panel for a small store, built from scratch with **MongoDB, Express, React and Node.js** — no UI kits, no chart libraries, no dummy APIs. Staff log in with one of **four roles**, manage products and orders, and see a live dashboard calculated from real data.

| | |
|---|---|
| **Frontend** | React 19, React Router 7, Vite 8 — plain JavaScript and plain CSS (light/dark theme), hand-drawn SVG charts |
| **Backend** | Node.js, Express 5, Mongoose 9 (MongoDB), zod validation |
| **Security** | bcrypt passwords, JWT in httpOnly cookies, refresh tokens with revocation, login rate limit, helmet (CSP, HSTS), role-based permissions checked on the server, an audit log of every change |
| **Tests** | 219 automated API tests (Node's built-in test runner + supertest), including a role × endpoint permission matrix |

## Features

- **Dashboard** — revenue, orders, items sold and active users for this month (compared fairly with the same days of last month), 12-month charts, latest orders, products running low.
- **Orders** — search, filter by status, date and returns, create orders (prices come from the server, stock is reserved safely), move them through `pending → paid → shipped → delivered`, cancel (stock goes back), full history of who did what. Each order also carries the paperwork staff need afterwards: shipping address, payment method, carrier and tracking number, and an internal note.
- **Printable invoices** — every order has a `/orders/:id/invoice` page with the shop's own details on it, laid out for paper (print or save as PDF with the browser's own dialog, no library).
- **Returns & refunds** — a delivered order can have items come back, fully or in part, with a reason. The refund is worked out by the server from the prices *on that order*, damaged goods stay off the shelf while everything else is restocked with a reason, and an order can have several returns over time.
- **Reports & CSV export** — pick any two dates: net revenue, orders, items sold, average order, revenue per day, top products, and totals by category, staff member and payment method. Admins and managers can download the orders, products and customers as spreadsheet files.
- **Discount codes & tax** — percentage or fixed-amount codes with a minimum order, a date range and a maximum number of uses (which two tills can't exceed), plus a shop-wide tax rate. Every order shows `subtotal − discount + tax = total` and keeps its own copy of the code and the rate.
- **Customers** — everyone who has ordered, built from the orders themselves (one customer per email): number of orders, total spent, last order, and each customer's order list. The New order form suggests returning customers as you type.
- **Products** — catalogue with search, categories, sorting and a *Running low / Out of stock* filter; add, edit, archive. Each product has its own reorder level (3 laptops left is fine, 3 cables is not).
- **Stock with a reason** — stock is never just typed over: deliveries, damage, losses and shelf counts are recorded with a reason, orders and cancellations write their own lines, and each product has a stock history that adds up to its stock, like a bank statement. Safe against two people changing the same product at once.
- **Users** — server-side search/filter/sort/paging; add staff with a one-time temporary password, edit, deactivate, reset password, delete.
- **Activity log** (admins) — who did what and when, in plain sentences ("Max Manager edited product Wireless Mouse — price: $24.99 → $19.99"), filtered by area, person and date. Every change made through the API is recorded; passwords never are.
- **Shop settings** (admins) — the name, address and footer printed on invoices, and the tax rate.
- **Accounts** — first-login password change, My profile, "log out everywhere" on password change.
- **Roles & permissions** — one table on the server is the single source of truth; the React app only asks `can('permission')`.

| Permission | Admin | Manager | Employee | Viewer |
|---|:-:|:-:|:-:|:-:|
| View dashboard, reports, products, orders, customers | ✅ | ✅ | ✅ | ✅ |
| Create orders, move them forward, adjust stock | ✅ | ✅ | ✅ | |
| Cancel orders, manage products | ✅ | ✅ | | |
| Take returns & refund, discount codes, CSV downloads | ✅ | ✅ | | |
| View & manage users (managers: only employees and viewers) | ✅ | ✅ | | |
| Delete users, activity log, settings | ✅ | | | |

## Run it locally

**You need:** [Node.js](https://nodejs.org) 22.9 or newer, and [MongoDB](https://www.mongodb.com/try/download/community) running on your computer (or a free MongoDB Atlas database).

```bash
# 1. Install everything (client + server, one command)
npm install

# 2. Server settings: copy the template, then put two long random secrets in it
cp server/.env.example server/.env
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"   # run twice, paste into JWT_ACCESS_SECRET / JWT_REFRESH_SECRET

# 3. Fill the database with demo data (⚠️ wipes users, products and orders in that database)
npm run seed

# 4. Start the API (port 5000) and React (port 5173) together
npm run dev
```

Open **http://localhost:5173** and log in:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@demo.com` | `Admin@123` |
| Manager | `manager@demo.com` | `Manager@123` |
| Employee | `employee@demo.com` | `Employee@123` |
| Viewer (retired role — seeded deactivated, cannot log in) | `viewer@demo.com` | `Viewer@123` |
| New hire (must change password) | `newhire@demo.com` | `Welcome@123` |

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | API + React with live reload |
| `npm run seed` | Reset the dev database to the demo data |
| `npm test` | Run the 219 API tests (uses a separate `admin_panel_test` database) |
| `npm run lint` | Check the code of both parts with Oxlint |
| `npm run build` | Build React for production (into `client/dist`) |
| `npm start` | Start the server; with `NODE_ENV=production` it also serves the built React app |
| `npm run create-admin -w server -- "Name" email` | Create an admin on any database (for the first login on a real server) |

## Project structure

```
client/            React app (Vite)
  src/api/         the only code that talks to the server (apiFetch: cookies, auto-refresh, errors)
  src/pages/       one file per page — Dashboard, Reports, Orders, Customers, Products, Discounts,
                   Users, Activity, Settings, Profile, Login, Invoice (printable)
  src/components/  shared pieces — Modal, FormField, SortHeader, charts, pop-up forms
  src/hooks/       usePagedList (server-side lists), useDebouncedValue
server/            Express API
  API.md           the API contract — every endpoint, request, response and error
  src/routes/      URL → guards (login, permission, validation) → controller
  src/controllers/ what each endpoint does
  src/models/      Mongoose schemas: User, Product, Order, StockMovement, Discount,
                   Activity, Setting, Counter
  src/rules/       user-management rules (rank, self, last admin)
  src/utils/       shared helpers — pagination, CSV, stock movements, activity log, tokens
  src/config/      env checks, database, roles & permissions (single source of truth)
  test/            automated tests
FULLSTACK_PLAN.md  how the project was planned and built, phase by phase
DEPLOYMENT.md      how to put it online (MongoDB Atlas + Render)
```

## Deploying

See **[DEPLOYMENT.md](DEPLOYMENT.md)** — MongoDB Atlas (free) for the database and Render (free) for one web service that runs the API and serves the React app.
