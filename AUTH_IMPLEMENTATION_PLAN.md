# Authentication Implementation Plan (DummyJSON)

Goal: replace the current **fake, hard-coded login** with login through a **dummy API**, [DummyJSON](https://dummyjson.com/docs/auth), for three roles: **admin**, **manager** and **viewer**.

> **Analogy:** today the app checks passwords against a list taped inside the app itself (`accounts.js`). With DummyJSON, the app instead phones a practice "ID office" on the internet, which checks the password and hands back a pass (a token). It's still a practice office (anyone can look up its guest list), but the app now works the same way it will with a real backend. Later, you just change the phone number.

---

## 1. Where we are today

| Piece | File | What it does now |
|---|---|---|
| Accounts | `src/data/accounts.js` | 3 hard-coded accounts (`admin/admin123`, ...) |
| Permissions | `src/data/accounts.js` → `rolePermissions` | Maps each role to what it may do ✅ **kept as is** |
| Login / logout | `src/context/AuthContext.jsx` | Checks the password in the browser and saves the whole user in `localStorage` |
| Route guard | `src/components/ProtectedRoute.jsx` | Redirects to `/login` or `/unauthorized` ✅ **kept, plus a loading state** |
| UI checks | `Sidebar.jsx`, `Users.jsx` | Hides links/buttons with `can('...')` ✅ **unchanged** |
| User list | `src/data/users.js` | 27 fake users in a file |

---

## 2. What DummyJSON gives us (tested)

| Endpoint | What it does | Notes |
|---|---|---|
| `POST /auth/login` | Body `{ username, password, expiresInMins }` → `{ id, username, email, firstName, lastName, image, accessToken, refreshToken }` | **No `role` in this response.** Wrong password → `400 { message: "Invalid credentials" }` |
| `GET /auth/me` | Header `Authorization: Bearer <accessToken>` → full user, **including `role`** | Bad or expired token → `401 { message: "Invalid/Expired Token!" }` |
| `POST /auth/refresh` | Body `{ refreshToken, expiresInMins }` → new `accessToken` + `refreshToken` | Used when the access token expires (default 60 min) |
| `GET /users?limit=0&select=...` | All 208 users → `{ users, total, skip, limit }` | `limit=0` means "give me everything" |
| `PATCH /users/:id` | Returns the updated user | ⚠️ **Simulated**: nothing is saved |
| `DELETE /users/:id` | Returns the user with `isDeleted: true` | ⚠️ **Simulated**: nothing is saved |

### Role mapping

DummyJSON uses different role names, so we translate them in **one place**:

| DummyJSON `role` | Our role | Test account (username / password) |
|---|---|---|
| `admin` | **admin** | `emilys` / `emilyspass` |
| `moderator` | **manager** | `oliviaw` / `oliviawpass` |
| `user` | **viewer** | `averyp` / `averyppass` |

Any of DummyJSON's 208 users can log in (5 admins, 10 moderators, 193 users). The password for each is shown in `GET /users`.

---

## 3. Roles and permissions (unchanged)

| Permission | Admin | Manager | Viewer | Used by |
|---|:-:|:-:|:-:|---|
| `view_reports` | ✅ | ✅ | ✅ | Dashboard page |
| `view_users` | ✅ | ✅ | ✅ | Users page (read-only table) |
| `edit_users` | ✅ | ✅ | ❌ | Edit button |
| `delete_users` | ✅ | ❌ | ❌ | Delete button |
| `manage_settings` | ✅ | ❌ | ❌ | Settings page |
| `manage_roles` *(new)* | ✅ | ❌ | ❌ | Role field in the Edit pop-up |

### Extra rules (checked in the frontend for now)

1. A **manager** can edit name and email, but **cannot change roles** and **cannot edit an admin**. Without this rule a manager could promote themselves.
2. **Nobody can delete themselves.**
3. The **last remaining admin** in the list cannot be deleted or demoted.

---

## 4. ⚠️ Honest limits of a dummy API

Know these before starting so nothing surprises you:

- **No real security.** DummyJSON doesn't check roles: anyone can call `DELETE /users/1` without logging in. Our permission checks only happen in React, so they are for **user experience only**. Real protection comes later with a real backend (section 10).
- **Changes don't stick.** Edits and deletes update our React state, but they come back after a page refresh because DummyJSON never saves them.
- **Passwords are public.** That's expected for a practice API. Never reuse this setup with real data.

Why use it anyway? Your React code learns the **real shape** of auth: async login, tokens, loading states, `401` handling and API errors. That code stays almost the same when you switch to a real backend.

---

## 5. How login will work (the flow)

```
1. User types username + password on /login
2. React ──POST /auth/login──▶ DummyJSON  → returns accessToken + refreshToken
3. React saves both tokens in localStorage
4. React ──GET /auth/me (Bearer accessToken)──▶ DummyJSON → returns the user WITH role
5. React maps the role (moderator → manager, user → viewer) and puts the user in AuthContext
6. Sidebar, routes and buttons use can('...') exactly as today
```

**On page refresh:** React state is empty, so `AuthContext` starts with `isLoading = true`:
- a token is in `localStorage` → call `GET /auth/me` → success → show the app
- `401` → try `POST /auth/refresh` **once** → success → retry `/auth/me`; failure → log out → `/login`
- no token → go straight to `/login`

**Logout:** remove both tokens from `localStorage` and set `user` to `null`. DummyJSON has no logout endpoint, so there's nothing to call.

**What we store:** only the **tokens**, never the user object. The role always comes fresh from `/auth/me`, so editing `localStorage` in DevTools can't make someone an admin.

> In a real app the tokens would go in an `httpOnly` cookie set by your own server. `localStorage` is fine for a practice API.

---

## 6. New files

```
src/api/
  client.js   ← apiFetch(): adds the base URL + "Authorization: Bearer" header,
                parses JSON, throws a readable error, retries once after refresh on 401
  auth.js     ← loginRequest(), getMe(), refreshTokens()
  users.js    ← getUsers(), updateUser(), deleteUser() + toAppUser() adapter
.env          ← VITE_API_URL=https://dummyjson.com
```

- **`VITE_API_URL`**: every request uses `import.meta.env.VITE_API_URL`. Switching to a real backend later means changing **one line**.
- **`toAppUser()` adapter**: converts a DummyJSON user into the shape our UI expects, so the pages don't care where the data comes from:

  ```js
  // DummyJSON user  →  our user
  { id, firstName, lastName, email, role: 'moderator', phone, company }
  →  { id, name: 'Olivia Wilson', email, role: 'manager', phone, company: company.name }
  ```

---

## 7. Changes to existing files

| File | Change |
|---|---|
| `src/data/accounts.js` | Replace `testAccounts` with the 3 DummyJSON accounts (section 2). Add `roleFromApi = { admin: 'admin', moderator: 'manager', user: 'viewer' }` and the reverse map for saving role changes. Add `manage_roles` to admin. **Keep `rolePermissions`** |
| `src/context/AuthContext.jsx` | Remove the password check. `login()` becomes **async** (login → save tokens → `getMe()`). Add `isLoading` and the start-up `/auth/me` check. `logout()` clears the tokens. `can()` stays the same |
| `src/components/ProtectedRoute.jsx` | While `isLoading`, show "Loading…" instead of redirecting. Without this, refreshing the page would bounce logged-in users to `/login` for a split second |
| `src/pages/Login.jsx` | `await login(...)`, a "Signing in…" disabled button, and API errors shown as the existing friendly message. The test-accounts box now lists the DummyJSON accounts |
| `src/components/Topbar.jsx` | Probably no change, as long as `user.name` is built as `firstName + ' ' + lastName` in AuthContext. *Optional:* show `user.image` as the avatar |
| `src/pages/Users.jsx` | Load users with `getUsers()` in a `useEffect` (plus loading and error states). **Keep** the existing search → sort → paginate code; it works the same on the fetched list. Edit/delete call the API, then update local state. Apply the rules from section 3 |
| `src/pages/Users.jsx` columns | DummyJSON users have no `status` or `joined`. **Recommended:** replace those columns with **Phone** and **Company** |
| `src/components/EditUserModal.jsx` | Show the Role field only if `can('manage_roles')`. Remove the Status field (the API has none) |
| `src/data/users.js` | **Delete** (the data now comes from the API) |
| `src/data/dashboardData.js` | Stop importing `users.js`. Set "Total users" to `208` for now, or fetch `total` from `GET /users?limit=1` later |

Unchanged: `App.jsx` routes, `Sidebar.jsx`, `Unauthorized.jsx`, `Settings.jsx`. They only use `useAuth()` / `can()`, which is the payoff of the permission-based design.

---

## 8. Step-by-step order

Each phase ends with something you can run and check.

- [x] **Phase 1: Try the API by hand.** In the browser console, `fetch` `/auth/login` with `emilys/emilyspass`, then `/auth/me` with the token. Look at the responses. No code changes yet. *(Done 2026-09-30. Findings below.)*

  **Phase 1 findings:**
  - **CORS works from Vite.** DummyJSON replies with `access-control-allow-origin: http://localhost:5173`, so the React dev server can call it directly with no proxy needed.
  - **The token has no role.** Decoded, it only contains `id, username, email, firstName, lastName, gender, image, iat, exp`. This confirms we must call `/auth/me` to get the role.
  - **`/auth/me` returns sensitive fake fields** (`password`, `ssn`, `bank`, `crypto`, ...). The adapter must **pick only** `id, name, email, role, image` and never keep the rest in state.
  - **`company` is an object.** The adapter uses `company.name` for the Company column.
  - **All errors have the same shape, `{ message }`**, so `client.js` can simply do `throw new Error(data.message)`:
    - wrong password → `400 Invalid credentials`
    - no token → `401 Access Token is required`
    - bad or expired token → `401 Invalid/Expired Token!`
    - unknown user → `404 User with id '9999' not found`
  - **Refresh works.** It returns a new `accessToken` + `refreshToken`.
  - **`/users?limit=0` returns all 208 users** (5 admin, 10 moderator, 193 user).
  - **PATCH is really simulated.** It replied with `firstName: 'Changed'`, but fetching again showed `'Avery'`.
- [x] **Phase 2: API layer.** Add `.env`, `src/api/client.js` and `src/api/auth.js`. Add `roleFromApi` to `accounts.js`. *(Done 2026-09-30. Token helpers live in `client.js`, and `roleToApi` + `manage_roles` were also added. `testAccounts` is untouched so the old login still works until Phase 3.)*
- [x] **Phase 3: AuthContext + Login.** Async login, token storage, `isLoading`, logout. Log in as each of the 3 test accounts and check that the sidebar changes. *(Done 2026-09-30. The `ProtectedRoute` loading state was added here, since a refresh needs it. `testAccounts` now lists the DummyJSON accounts. All 17 browser checks passed: every role, wrong password, refresh, logout, redirect back after login, fake `user`/token in localStorage.)*
- [x] **Phase 4: Refresh and expiry.** Handle refresh in `ProtectedRoute` and `client.js`. Test by logging in with `expiresInMins: 1` and waiting 2 minutes: the app should refresh the token by itself. *(Done 2026-09-30. The refresh lives inside `client.js`, so `refreshTokens()` was removed from `auth.js`. Requests that fail at the same moment share one refresh. If renewing fails, `setSessionExpiredHandler` tells `AuthContext` to log out; `ProtectedRoute` needed no change. All 13 expiry checks passed, including a real 1-minute token, and the 17 Phase 3 checks still pass. DummyJSON: a bad refresh token → `403 Invalid refresh token`; refresh tokens can be reused.)*
- [x] **Phase 5: Users page from the API.** `src/api/users.js`, the `toAppUser()` adapter, loading/error states, new columns. Remove `users.js` and fix `dashboardData.js`. *(Done 2026-09-30. Also: search now includes company. The error state has a "Try again" button. `Pagination` now shows `1 … 4 5 6 … 26` instead of 26 buttons. The Edit pop-up's Status field was removed and its role options use lowercase values; `manage_roles` gating is still Phase 6. Edits and deletes are still local only. All 17 browser checks passed, including API down → retry and phone width.)*
- [x] **Phase 6: Edit/delete + rules.** Call `PATCH`/`DELETE`, update local state, and enforce the section 3 rules in the UI. *(Done 2026-09-30. `updateUser()`/`deleteUser()` are in `src/api/users.js`. The rules live together in `Users.jsx` under "Safety rules". A blocked Delete is disabled with a tooltip explaining why, and your own row shows a "You" badge. Extra rule: you can't change your own role. The pop-up shows "Saving…" and API errors, and a failed delete shows a message above the table. All 20 browser checks passed, and the Phase 3 and 5 tests still pass. Findings: DummyJSON accepts PATCH/DELETE even **without a token**, which confirms section 4. The last-admin rule can't actually be reached in the UI, because the logged-in admin is always the last one left and deleting yourself is already blocked; it stays as a safety net for a real backend.)*
- [x] **Phase 7: Clean-up.** Run `npm run lint` and update `CLAUDE.md` (API layer, role mapping, DummyJSON limits). *(Done 2026-09-30. Also added a **15-second request time limit** in `client.js` (`AbortSignal.timeout`) → "The server is taking too long to answer. Please try again." Found during Phase 6 testing, when a slow DummyJSON left "Signing in…" spinning with no limit. Clean-up: the Settings permission table now lists `manage_roles`, a stale "Alice Admin" comment was fixed, and `getRefreshToken` is no longer exported. Final result: lint 0 warnings/0 errors, build passes, 73/73 browser checks pass.)*

**All phases complete. ✅**

---

## 9. Test checklist (do it manually for each role)

| Scenario | Admin (`emilys`) | Manager (`oliviaw`) | Viewer (`averyp`) |
|---|---|---|---|
| Log in with the right password | ✅ in | ✅ in | ✅ in |
| Wrong password | ❌ friendly error | ❌ friendly error | ❌ friendly error |
| Button while signing in | disabled, "Signing in…" | same | same |
| Refresh the page while logged in | brief "Loading…", stays in | same | same |
| Sidebar shows | Dashboard, Users, Settings | Dashboard, Users | Dashboard, Users |
| Open `/settings` directly | ✅ page | ➜ `/unauthorized` | ➜ `/unauthorized` |
| Users table loads from the API | ✅ 208 users | ✅ | ✅ read-only badge |
| Edit a viewer's name | ✅ | ✅ | no button |
| Role field in the Edit pop-up | ✅ visible | hidden | n/a |
| Edit an admin's row | ✅ | no button | no button |
| Delete a user | ✅ (comes back after refresh, as expected) | no button | no button |
| Delete yourself / the last admin | ❌ blocked with a message | n/a | n/a |
| Change `localStorage` in DevTools to fake a role | ❌ no effect (role comes from `/auth/me`) | ❌ | ❌ |
| Delete the token in DevTools, then refresh | ➜ `/login` | ➜ `/login` | ➜ `/login` |
| Turn off Wi-Fi and try to log in | ❌ "Can't reach the server" message | same | same |
| Log out, then press the browser Back button | ➜ `/login` | ➜ `/login` | ➜ `/login` |

---

## 10. Later: moving from DummyJSON to a real backend

Because of the API layer and the adapter, the switch stays small:

| Stays the same | Changes |
|---|---|
| `rolePermissions`, `can()`, `ProtectedRoute`, `Sidebar`, all pages | `VITE_API_URL` points to your own server |
| Search/sort/paginate logic | `roleFromApi` becomes unnecessary if your server uses admin/manager/viewer directly |
| Loading/error states | Tokens move from `localStorage` to an `httpOnly` cookie set by the server |
| | **The server checks every permission and rule** (the real security) |
| | Edits and deletes are actually saved |

---

## 11. Decisions (confirmed 2026-09-30)

1. ✅ **Users table columns:** replace Status/Joined with **Phone/Company**.
2. ✅ **Load all 208 users at once** (`limit=0`) and keep today's search/sort/paginate code.
3. ✅ **Always show the test-accounts box** on the login page (they're public DummyJSON accounts).
