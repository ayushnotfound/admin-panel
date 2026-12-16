# Putting the Admin Panel online

The app goes online as **one web service**: Express runs the API *and* hands out the built React app, so the website and the API share one address (cookies just work, no CORS). The data lives in a free cloud MongoDB.

```
Browser ──https──▶ Render (Node.js: Express API + React files) ──▶ MongoDB Atlas (database)
```

You'll need free accounts on **GitHub**, **MongoDB Atlas** and **Render**. Nothing below costs money on the free plans.

> ⏱️ Free Render services "sleep" after 15 minutes without visitors; the first visit after that takes ~30–60 seconds to wake up. Fine for a portfolio.

---

## 1. Put the code on GitHub

Render deploys straight from a GitHub repository.

1. Create an **empty** repository on github.com (no README — the project has one).
2. In the project folder, connect and push it (GitHub shows these commands after step 1):
   ```bash
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
3. Check on GitHub that **`server/.env` is NOT there** (it's in `.gitignore`). If it ever gets pushed, treat the secrets as leaked: make new ones.

## 2. Create the database (MongoDB Atlas)

1. Sign up at [mongodb.com/atlas](https://www.mongodb.com/atlas) and create a **free cluster** (M0). Pick **the same region as the Render service** — `render.yaml` says `singapore`, so choose AWS / Asia-Pacific (Singapore) here. A cluster on another continent adds ~200ms to every query.
2. **Database Access** → *Add new database user* → username + a long generated password → role "Read and write to any database". Save the password somewhere safe.
3. **Network Access** → *Add IP address* → **Allow access from anywhere (`0.0.0.0/0`)**. Render's free plan has no fixed IP address, so this is needed; the database is still protected by the username and password.
4. **Connect** → *Drivers* → copy the connection string. It looks like
   `mongodb+srv://<user>:<password>@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority`
5. Put your password in, and **add a database name before the `?`**:
   `mongodb+srv://admin:S3cret@cluster0.abcde.mongodb.net/admin_panel?retryWrites=true&w=majority`

   (If the password has symbols like `@` or `/`, they must be URL-encoded — easiest is to generate one with only letters and digits.)

## 3. Create the web service (Render)

The file **`render.yaml`** in the project already describes everything (build and start commands, health check, settings).

1. Sign up at [render.com](https://render.com) with your GitHub account.
2. **New → Blueprint** → choose your repository. Render reads `render.yaml`.
3. It asks for the one value it can't know: **`MONGODB_URI`** → paste the connection string from step 2.5.
4. Click **Apply**. Render now:
   - installs everything and builds React (`npm ci --include=dev && npm run build`)
   - makes up two long random secrets for `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`
   - starts the server with `NODE_ENV=production` and checks `/api/health`
5. When it says **Live**, open the `https://<name>.onrender.com` address. You should see the login page.

> **Which Node.js does it build with?** The file **`.node-version`** pins one exact version
> (`24.22.1`, Render’s own default — a version its builder is known to stock). Render looks
> at `NODE_VERSION`, then `.node-version`, then `.nvmrc`, then
> `engines.node` — so this file wins over the `">=22.9"` in `package.json`, which stays as the
> honest *minimum* the code needs (it is what npm checks on your own PC). Pinning matters
> because `>=22.9` means "newest Node there is": a rebuild months from now could quietly
> land on a new major version and fail a build that worked, with nothing changed in the code.
> One exact version means a rebuild of the same commit produces the same thing. Render
> advises against a bare major like `26` for that same reason — it drifts too. To move up,
> edit this file deliberately, after `npm run build` and `npm test` pass on that version locally.

## 4. Create the first account

Accounts are only created by admins — so someone has to be the first one. Pick **one** option:

**A. A real admin (for real use).** Run this on your own PC, pointed at the Atlas database. It creates one admin and deletes nothing:

```powershell
# PowerShell (Windows)
$env:MONGODB_URI = "mongodb+srv://admin:S3cret@cluster0.abcde.mongodb.net/admin_panel?retryWrites=true&w=majority"
npm run create-admin -w server -- "Your Name" you@example.com
Remove-Item Env:MONGODB_URI
```

```bash
# macOS / Linux
MONGODB_URI="mongodb+srv://..." npm run create-admin -w server -- "Your Name" you@example.com
```

It prints a **temporary password**; log in with it and choose your own.

**B. A public demo (for a portfolio).** Fill Atlas with the demo data from your PC — ⚠️ this **wipes** that database:

```powershell
$env:MONGODB_URI = "mongodb+srv://...atlas.../admin_panel?retryWrites=true&w=majority"
npm run seed
Remove-Item Env:MONGODB_URI
```

## 5. Check it works

- `https://<name>.onrender.com/api/health` → `{"status":"ok","database":"connected"}`
- Log in, refresh the page on `/orders` (it should stay there), log out.
- In the browser's DevTools → Application → Cookies: `access_token` and `refresh_token` are **HttpOnly** and **Secure**.

## Updating the live site

Push to the `main` branch — Render rebuilds and redeploys automatically:

```bash
git push
```

## What's different in production

| | Development (`npm run dev`) | Production (Render) |
|---|---|---|
| React | Vite dev server on :5173, proxies `/api` to :5000 | built files served by Express |
| Chat (Socket.IO) | Vite also proxies `/socket.io` (with `ws: true`) to :5000 | already the same origin — nothing to proxy |
| Cookies | `HttpOnly`, `SameSite=Strict` | also `Secure` (HTTPS only) |
| Settings | `server/.env` | Render's *Environment* page |
| `npm run seed` | allowed | refused (it would wipe real data) |
| Proxy | none | `trust proxy` = 1, so the rate limit sees real visitor IPs |

## The chat and running more than one copy

The chat's live connection shares the web service's own port, so there is nothing extra to
deploy, no second URL, and no WebSocket settings to fill in. Render's free plan runs **one**
instance, which is what the current design assumes:

- **Who is online** is kept in that one process's memory (`server/src/realtime/presence.js`).
  It is deliberately not in the database — it is a fact about this minute, and writing it
  down would leave everybody mysteriously "online" for ever after a restart.
- **A live message** is sent to the sockets connected to that same process.

If the service is ever scaled to two or more instances, both of those break quietly: each
copy would only know about its own half of the staff, and a message sent to somebody
connected to the other copy would never arrive. That is the point — and *only* that point —
at which to add the **Socket.IO Redis adapter** (`@socket.io/redis-adapter` plus a Redis
instance), which lets the copies pass events to each other. Adding it before then is a
second thing to run, pay for and monitor for no benefit.

Note also that Render's free plan **sleeps** a service that has had no traffic for a while.
A sleeping service has no sockets, so the chat is live again a few seconds after the next
visit wakes it.

## Trying the production build on your own PC

```powershell
npm run build
$env:NODE_ENV = "production"; $env:PORT = "5050"; npm start
# open http://localhost:5050 — then stop with Ctrl+C and close the terminal (or remove the two variables)
```
