import { rateLimit, ipKeyGenerator } from 'express-rate-limit'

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

// Posting a chat message over REST (the fallback for when the live socket is down) gets the
// same kind of ceiling the socket has — see realtime/index.js. Generous enough that nobody
// typing fast will ever meet it; low enough that a runaway script can't fill the database.
//
// Keyed per logged-in USER, not per IP: a shop behind one router is one IP address, and one
// person's stuck "send" key must not lock out their colleagues.
export const chatMessageLimiter = rateLimit({
  windowMs: 10 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // `ipKeyGenerator` rather than req.ip for the fallback: an IPv6 address has to be
  // reduced to its /56 block, or every one of a visitor's addresses would get its own
  // allowance. (In practice this route is behind requireAuth, so the user id is always
  // there — the library checks the fallback at start-up and refuses a naive one.)
  keyGenerator: (req) => (req.user ? String(req.user._id) : ipKeyGenerator(req.ip)),
  message: { message: "That's a lot of messages at once — give it a second" },
})
