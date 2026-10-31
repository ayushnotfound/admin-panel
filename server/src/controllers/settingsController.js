import { getSettings } from '../models/Setting.js'
import { logActivity, changedFields } from '../utils/activity.js'

// The Settings endpoints (API.md, section 12): the shop's own details, as printed on invoices.

// The fields an edit can change — and so the ones the activity log compares
const EDITABLE_FIELDS = ['storeName', 'storeAddress', 'storeEmail', 'storePhone', 'invoiceFooter', 'taxRateBasisPoints', 'taxLabel']

// GET /api/settings — any signed-in user. Not secret: the invoice page needs it, and
// everyone who may see an order may print its invoice.
export async function getStoreSettings(req, res) {
  res.json({ settings: await getSettings() })
}

// PATCH /api/settings — manage_settings (admins). Send only what changes.
export async function updateStoreSettings(req, res) {
  const settings = await getSettings()
  const before = settings.toObject() // a plain copy of the values, taken before we change anything

  Object.assign(settings, req.valid.body)
  await settings.save()

  // Log only what really changed. Saving the same values again writes no entry.
  const changes = changedFields(before, settings, EDITABLE_FIELDS)
  if (changes.length > 0) {
    await logActivity(req.user, 'settings.updated', { id: settings._id, label: 'Store details' }, changes)
  }

  res.json({ settings })
}
