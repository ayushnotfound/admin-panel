import { rateLimit } from 'express-rate-limit'

// Slows down password guessing: after 10 FAILED logins from the same IP address
// within 15 minutes, further attempts are refused (429) until the time is up.
// Successful logins don't count, so normal users never notice it.
// (The counts live in the server's memory, so they reset when the server restarts.)
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8', // tells clients how many tries are left (RateLimit header)
  legacyHeaders: false,
  message: { message: 'Too many login attempts. Please wait 15 minutes and try again.' },
})
