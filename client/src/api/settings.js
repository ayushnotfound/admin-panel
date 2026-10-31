import { apiFetch } from './client'

// Talks to our server's /settings endpoints (see server/API.md, section 12).
// These are the SHOP's details (name, address, invoice footer) — not a person's preferences.
// Reading them needs no permission: whoever may print an invoice needs the shop's name on it.

// → { storeName, storeAddress, storeEmail, storePhone, invoiceFooter }
export async function getSettings() {
  const data = await apiFetch('/settings')
  return data.settings
}

// Send only the fields that change (admins only) → the updated settings
export async function updateSettings(fields) {
  const data = await apiFetch('/settings', { method: 'PATCH', body: fields })
  return data.settings
}
