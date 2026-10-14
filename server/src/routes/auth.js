import { Router } from 'express'
import { z } from 'zod'
import { login, refresh, logout, getMe, updateMe, changePassword } from '../controllers/authController.js'
import { requireAuth, requireAuthAllowTemporaryPassword } from '../middleware/requireAuth.js'
import { validate } from '../middleware/validate.js'
import { loginLimiter } from '../middleware/rateLimits.js'
import { emailField, nameField, phoneField, newPasswordField, existingPasswordField } from '../validation/fields.js'

// What each endpoint accepts. Any other field is dropped by zod before the controller sees it,
// so e.g. sending { "role": "admin" } to PATCH /me simply does nothing.
const loginSchema = z.object({
  email: emailField,
  password: existingPasswordField,
})

const updateMeSchema = z.object({
  name: nameField.optional(),
  phone: phoneField.optional(),
})

const changePasswordSchema = z.object({
  currentPassword: existingPasswordField,
  newPassword: newPasswordField,
})

// Each route lists its "guards" in order, then the controller that does the work.
// All URLs here start with /api/auth (see app.js).
const router = Router()

router.post('/login', loginLimiter, validate({ body: loginSchema }), login)
router.post('/refresh', refresh)
router.post('/logout', logout)
router.get('/me', getMe)
router.patch('/me', requireAuth, validate({ body: updateMeSchema }), updateMe)
router.post('/change-password', requireAuthAllowTemporaryPassword, validate({ body: changePasswordSchema }), changePassword)

export default router
