// Reads the server's settings from environment variables ONCE, checks them,
// and exports them as one plain object. Other files import `env` from here
// instead of reading process.env themselves.
//
// Where do the variables come from?
//  - `npm run dev` starts Node with --env-file=.env, which loads server/.env
//  - the tests set their own values in test/setup.js
//  - in production, the hosting service provides them

const nodeEnv = process.env.NODE_ENV || 'development'

// Crash early with a clear message, instead of failing later in a confusing way
// (like every login breaking because the JWT secret is undefined).
const required = ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']
const missing = required.filter((name) => !process.env[name])
if (missing.length > 0) {
  // How you FIX this depends on where the server is running, so the hint does too. On your own
  // machine the values come from server/.env. A hosting service has no such file — there you type
  // them into its own settings page, and a .env file must never be committed to get them there,
  // because GitHub would then have your secrets in it.
  const hint =
    nodeEnv === 'production'
      ? "Set them in your hosting service's environment settings (on Render: the service's Environment page), then deploy again."
      : 'Copy server/.env.example to server/.env and fill it in.'
  throw new Error(`Missing environment variable(s): ${missing.join(', ')}. ${hint}`)
}

// Two different secrets, so a refresh token can never be used as an access token (or the reverse)
if (process.env.JWT_ACCESS_SECRET === process.env.JWT_REFRESH_SECRET) {
  throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.')
}

// A short secret can be guessed by trying billions of combinations — not allowed for real use
if (nodeEnv === 'production') {
  for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (process.env[name].length < 32) throw new Error(`${name} must be at least 32 characters in production.`)
  }
}

export const env = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  port: Number(process.env.PORT) || 5000,
  mongodbUri: process.env.MONGODB_URI,
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET,
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET,
}
