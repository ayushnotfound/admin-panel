import { randomInt, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { env } from '../config/env.js'

// bcrypt turns a password into a "hash": a scrambled string that can't be turned back.
// To check a login we hash the typed password the same way and compare the results.
// Like a fingerprint: you can match it against a person, but you can't rebuild the person from it.

// How much work each hash takes. 12 "rounds" ≈ a quarter of a second — slow on purpose,
// so someone who steals the database can only test a few guesses per second.
// The tests use 4 rounds so they stay fast.
const ROUNDS = env.isTest ? 4 : 12

export const hashPassword = (password) => bcrypt.hash(password, ROUNDS)

export const checkPassword = (password, hash) => bcrypt.compare(password, hash)

// The hash of a random password nobody knows.
// When someone logs in with an email that doesn't exist, we still compare against this,
// so the answer takes just as long as for a real account. Otherwise an attacker could
// measure the response time to find out which emails have accounts.
export const DUMMY_HASH = bcrypt.hashSync(randomUUID(), ROUNDS)

// Letters and digits that can't be mixed up when read out or typed by hand
// (no 0/O, no 1/l/I)
const SAFE_CHARACTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

// A random temporary password for a new account or a reset, e.g. "Kq7m-Pz2x-Xw9r".
// randomInt comes from node:crypto, which is safe for secrets (Math.random is NOT —
// its numbers can be predicted). 12 characters from 55 choices ≈ 69 bits of randomness.
export function generateTemporaryPassword() {
  const randomGroup = () => Array.from({ length: 4 }, () => SAFE_CHARACTERS[randomInt(SAFE_CHARACTERS.length)]).join('')

  let password
  do {
    password = [randomGroup(), randomGroup(), randomGroup()].join('-')
    // Must pass our own password rule (at least one letter and one number) — rarely needs a 2nd try
  } while (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password))
  return password
}
