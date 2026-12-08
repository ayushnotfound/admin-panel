import { existsSync } from 'node:fs'
import path from 'node:path'
import express from 'express'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { env } from './config/env.js'
import { isDBConnected } from './config/db.js'
import { notFound, errorHandler } from './middleware/errorHandler.js'
import authRoutes from './routes/auth.js'
import rolesRoutes from './routes/roles.js'
import usersRoutes from './routes/users.js'
import teamRoutes from './routes/team.js'
import productsRoutes from './routes/products.js'
import ordersRoutes from './routes/orders.js'
import customersRoutes from './routes/customers.js'
import dashboardRoutes from './routes/dashboard.js'
import activityRoutes from './routes/activity.js'
import notificationsRoutes from './routes/notifications.js'
import chatRoutes from './routes/chat.js'
import settingsRoutes from './routes/settings.js'
import reportsRoutes from './routes/reports.js'
import weeklyReportsRoutes from './routes/weeklyReports.js'
import discountsRoutes from './routes/discounts.js'

// Builds the Express app — but does NOT start listening (server.js does that).
// Keeping the two apart lets the tests use the app without opening a real port.
const app = express()

// In production the app runs behind the hosting service's "front door" (a proxy that handles
// HTTPS). This tells Express to trust that ONE proxy for the visitor's real IP address —
// otherwise every visitor would look like the proxy, and the login rate limit would block everyone at once.
if (env.isProduction) app.set('trust proxy', 1)

// ----- Middleware: runs on every request, top to bottom, before the routes -----

// Adds security headers in one line: "only run scripts from our own files" (CSP),
// "don't show this page inside other sites' frames", "always use HTTPS" (HSTS), and more.
// We switch off one CSP rule, "upgrade-insecure-requests": the host already forces HTTPS,
// and the rule would break trying the production build on http://localhost.
app.use(helmet({ contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': null } } }))

// Reads a JSON body into req.body. 100 kB is plenty for our forms;
// anything bigger is refused (413), so nobody can flood the server with a huge upload.
app.use(express.json({ limit: '100kb' }))

// Reads the Cookie header into req.cookies — that's where the login tokens travel
app.use(cookieParser())

// ----- API routes -----

// "Are you alive?" — handy for checking the setup, and the hosting service's health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', database: isDBConnected() ? 'connected' : 'disconnected' })
})

// Each group of URLs lives in its own file under routes/
app.use('/api/auth', authRoutes)
app.use('/api/roles', rolesRoutes)
app.use('/api/users', usersRoutes)
app.use('/api/team', teamRoutes)
app.use('/api/products', productsRoutes)
app.use('/api/orders', ordersRoutes)
app.use('/api/customers', customersRoutes)
app.use('/api/dashboard', dashboardRoutes)
app.use('/api/activity', activityRoutes)
app.use('/api/notifications', notificationsRoutes)
app.use('/api/chat', chatRoutes)
app.use('/api/settings', settingsRoutes)
app.use('/api/reports', reportsRoutes)
// The WORDS of a weekly report (Phase 25). The numbers are under /api/reports above.
app.use('/api/weekly-reports', weeklyReportsRoutes)
app.use('/api/discounts', discountsRoutes)

// ----- The React app (production only) -----
// In development, Vite serves React on port 5173. In production there's no Vite: `npm run build`
// turns React into plain files in client/dist, and THIS server hands them out. One server, one
// address — so the login cookies just work and we need no CORS.
if (env.isProduction) {
  const clientDist = path.resolve(import.meta.dirname, '../../client/dist')
  const indexHtml = path.join(clientDist, 'index.html')
  if (!existsSync(indexHtml)) console.warn('⚠️ client/dist not found — run `npm run build` first.')

  // Files in /assets have a fingerprint in their name (index-CQ2IRoKD.js) that changes whenever
  // their content does, so browsers may keep them for a year without ever asking again.
  app.use('/assets', express.static(path.join(clientDist, 'assets'), { immutable: true, maxAge: '1y' }))
  app.use(express.static(clientDist))

  // Any other page address (/orders, /users/…) gets index.html, and React Router shows the right
  // page. Without this, refreshing the browser on /orders would answer "Not found".
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next()
    res.sendFile(indexHtml)
  })
}

// ----- Errors: these two must stay LAST -----
app.use(notFound)
app.use(errorHandler)

export default app
