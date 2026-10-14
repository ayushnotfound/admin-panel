// Runs before every test file (see "test" in server/package.json: --import ./test/setup.js).
// Tests use their OWN database, so they can wipe it freely without touching your dev data,
// and their own throw-away secrets, so they never need server/.env.
process.env.NODE_ENV = 'test'
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/admin_panel_test'
process.env.JWT_ACCESS_SECRET = 'test-access-secret-only-for-automated-tests'
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-only-for-automated-tests'
