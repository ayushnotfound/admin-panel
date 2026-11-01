// One postal address, in the five parts a form asks for.
//
// It has its own file because TWO things in the app now carry the same five parts: an order's
// shipping address (where that parcel went) and a customer record's address (where this person
// usually wants things sent). The server does exactly the same with the shape itself —
// server/src/models/address.js — so neither side has it written down twice.

// An empty address for a new form: all five parts, so React inputs always have a value
export const emptyAddress = { line1: '', line2: '', city: '', postcode: '', country: '' }

// Was anything filled in at all? A sale at the counter has no address, and neither has a lead
// we have only spoken to on the phone.
export const hasAddress = (address) => Object.values(address ?? {}).some(Boolean)

// The parts that were filled in, as lines for the screen:
//   { line1: '12 Main St', city: 'Bristol', postcode: 'BS1 4ST' } -> ['12 Main St', 'Bristol BS1 4ST']
// City and postcode share a line, the way an envelope is written.
export function addressLines(address) {
  if (!address) return []
  const cityLine = [address.city, address.postcode].filter(Boolean).join(' ')
  return [address.line1, address.line2, cityLine, address.country].filter(Boolean)
}
