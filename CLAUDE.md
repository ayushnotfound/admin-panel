# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

A frontend-only Admin Panel built as a React learning/portfolio project: React 19 + Vite 8 + React Router 7, plain JavaScript (no TypeScript), plain CSS (no UI or chart libraries). Login and the Users page use the public practice API [DummyJSON](https://dummyjson.com) (base URL in `.env` as `VITE_API_URL`; restart `npm run dev` after changing it). Dashboard numbers are still hard-coded in `src/data/dashboardData.js`. `AUTH_IMPLEMENTATION_PLAN.md` records how auth was built and its known limits.

## Commands

- `npm run dev` — start the Vite dev server (HMR)
- `npm run build` — production build to `dist/`
- `npm run preview` — serve the production build
- `npm run lint` — run Oxlint (config in `.oxlintrc.json`: `react` + `oxc` plugins, `rules-of-hooks` is an error)

There is no test framework configured.

## Architecture

**Provider stack** (`src/main.jsx`): `BrowserRouter` → `ThemeProvider` → `AuthProvider` → `App`. Contexts use the React 19 style `<Context value={...}>` (not `.Provider`) and expose hooks (`useTheme`, `useAuth`) that throw if used outside their provider. The hook exports carry an `oxlint-disable-next-line react/only-export-components` comment.

**Routing and permissions** (`src/App.jsx`): routes are nested layout routes. An outer `<ProtectedRoute />` (no prop) requires login, wrapping `<Layout />` (sidebar + topbar + `<Outlet />`). Each page is then wrapped in its own `<ProtectedRoute permission="..." />`. Unauthenticated users go to `/login` with `state.from` set so they return afterwards; users without the permission go to `/unauthorized`.

**API layer** (`src/api/`): components never call `fetch` directly. `client.js` → `apiFetch()` adds `VITE_API_URL` and the `Bearer` token, throws `Error`s with a readable `message` and HTTP `status`, and cancels requests after 15s. On a `401` it renews the token via `/auth/refresh` once and retries; concurrent 401s share a single refresh. If renewal fails, it clears the tokens and calls the handler registered with `setSessionExpiredHandler` (AuthContext sets `user` to `null`, so `ProtectedRoute` redirects to `/login`). `auth.js` and `users.js` wrap the endpoints, and their adapters (`toAuthUser`, `toAppUser`) convert DummyJSON objects into the app's shape (`{ id, name, email, role, ... }`), so pages never see API field names.

**Auth is role-based** (`src/data/accounts.js` + `src/context/AuthContext.jsx`): login = `POST /auth/login` for tokens, then `GET /auth/me` for the role (the login response and the JWT carry no role). DummyJSON roles are translated in one place, `roleFromApi`/`roleToApi` (`moderator` ↔ `manager`, `user` ↔ `viewer`). `rolePermissions` maps each role to permission strings. Always gate UI with `can('permission')`, never by comparing role names. Only `accessToken`/`refreshToken` are stored in `localStorage`, never the user; on load, `AuthContext` starts with `isLoading` and calls `/auth/me`, and `ProtectedRoute`/`Login` show "Loading…" meanwhile. `testAccounts` are public DummyJSON demo logins (`emilys`, `oliviaw`, `averyp`) shown on the Login page.

**DummyJSON limits:** it checks no permissions (PATCH/DELETE work without a token), and edits/deletes are simulated, so they reset on reload. All role rules are UI-only for now; a real backend must re-check them.

Adding a new page usually means touching four places: the route in `App.jsx` (with a permission), `navItems` in `Sidebar.jsx` (same permission, plus an inline SVG icon in `icons`), `pageTitles` in `Layout.jsx` (topbar title), and `rolePermissions` if the permission is new.

**Theming**: all colors and sizes are CSS variables in `src/index.css` `:root`, overridden under `[data-theme='dark']`. Components must use `var(--...)` tokens rather than hard-coded colors. The theme is applied as `data-theme` on `<html>` — first by an inline script in `index.html` (prevents a flash on load), then kept in sync by `ThemeContext` (persisted to `localStorage` under `theme`).

**Charts** are hand-drawn SVG (`BarChart.jsx`, `LineChart.jsx`) sharing helpers in `components/chartUtils.js`: `getNiceTicks` for Y-axis steps, `formatCompact`/`formatFull` number formatters, and `useContainerWidth` (a `ResizeObserver` hook) so charts render at real pixel width.

**Users page** fetches all 208 users once (`GET /users?limit=0`) into state; search → sort → paginate is derived on each render (not stored in state). Edit/delete call the API and then update local state from the response. The "Safety rules" block in `Users.jsx` holds the per-row rules: managers can't edit admins or change roles, nobody can delete themselves or change their own role, and the last admin can't be removed. `EditUserModal` gets `canChangeRole`/`roleLockedReason` props, and its `onSave` is async (it throws to keep the pop-up open with an error).

**Styling convention**: each component/page has a co-located `.css` file imported directly (e.g. `Users.jsx` imports `./Users.css`).

## Code style

The code is written for a learner: comments are plentiful and explain *why* in plain language (often with small examples or analogies). Match that comment style when adding or changing code.
