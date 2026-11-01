// Small helpers about the people using the app.

// "Ava Admin" → "AA", "madonna" → "M". At most two letters, because that is all
// that fits in a round avatar badge without shrinking the text to nothing.
//
// This lives here rather than in a component because two places need the very
// same answer — the avatar in the header and the one in the sidebar footer —
// and two copies of a rule are two chances for them to drift apart.
export function initialsFrom(name) {
  return String(name ?? '')
    .trim()
    .split(/\s+/) // split on ANY run of spaces, so "Ava  Admin" still gives "AA"
    .map((word) => word[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase()
}
