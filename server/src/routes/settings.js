import { Router } from 'express'
import { z } from 'zod'
import { getStoreSettings, updateStoreSettings } from '../controllers/settingsController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'

// Everything optional — send only what changes. An empty text is allowed: that's how you
// clear a line of the address. (Emails are trimmed and lower-cased before being checked,
// and '' skips the check, because an address-less shop is fine.)
const updateSettingsSchema = z.object({
  storeName: z
    .string('Store name must be text')
    .trim()
    .min(2, 'Store name must be at least 2 characters')
    .max(80, 'Store name can be at most 80 characters')
    .optional(),
  storeAddress: z.string('Address must be text').trim().max(200, 'Address can be at most 200 characters').optional(),
  storeEmail: z
    .literal('')
    .or(z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')))
    .optional(),
  storePhone: z.string('Phone must be text').trim().max(30, 'Phone can be at most 30 characters').optional(),
  invoiceFooter: z.string('Footer must be text').trim().max(200, 'Footer can be at most 200 characters').optional(),
  // The tax rate in basis points (850 = 8.5%), so no fractions are ever stored
  taxRateBasisPoints: z
    .number('Tax rate must be a number')
    .int('Tax rate must be a whole number of basis points (850 = 8.5%)')
    .min(0, "Tax rate can't be negative")
    .max(10000, "Tax rate can't be more than 100%")
    .optional(),
  taxLabel: z
    .string('Tax label must be text')
    .trim()
    .min(1, 'Tax label is required')
    .max(30, 'Tax label can be at most 30 characters')
    .optional(),
})

// All URLs here start with /api/settings (see app.js)
const router = Router()
router.use(requireAuth)

// Reading needs no special permission: anyone who may print an invoice needs the shop's name on it
router.get('/', getStoreSettings)
router.patch('/', requirePermission('manage_settings'), validate({ body: updateSettingsSchema }), updateStoreSettings)

export default router
