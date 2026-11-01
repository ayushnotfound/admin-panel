import { Router } from 'express'
import { z } from 'zod'
import { listUsers, createUser, updateUser, resetUserPassword, deleteUser } from '../controllers/usersController.js'
import { requireAuth } from '../middleware/requireAuth.js'
import { requirePermission } from '../middleware/requirePermission.js'
import { validate } from '../middleware/validate.js'
import { ROLES } from '../config/roles.js'
import { emailField, nameField, phoneField, objectIdField } from '../validation/fields.js'
import { paginationFields } from '../utils/pagination.js'

const roleField = z.enum(ROLES, 'Choose a valid role')

const listUsersSchema = z.object({
  search: z.string().trim().max(100).optional(),
  role: roleField.optional(),
  status: z.enum(['active', 'inactive']).optional(),
  // Whose team to show. Narrows what you are already allowed to see — it can't widen it:
  // the scope filter is applied first, in the controller (Phase 19).
  manager: objectIdField.optional(),
  sort: z.enum(['name', 'email', 'role', 'createdAt', 'lastLoginAt']).default('name'),
  ...paginationFields,
})

// No password here: the server makes up a temporary one (see usersController.createUser)
const createUserSchema = z.object({
  name: nameField,
  email: emailField,
  role: roleField,
  phone: phoneField.default(''),
  // Which team an employee joins. Optional HERE because whether it is required depends on who
  // is asking — an admin must choose one, a manager has only their own team to add to — and
  // that is a rule, not a shape (see managerForNewUser in rules/userRules.js).
  managerId: objectIdField.optional(),
})

// Everything optional — send only what changes
const updateUserSchema = z.object({
  name: nameField.optional(),
  email: emailField.optional(),
  phone: phoneField.optional(),
  role: roleField.optional(),
  isActive: z.boolean('Must be true or false').optional(),
  // Moving somebody to another team (admins only — the rule is in userRules.js), or naming a
  // manager for somebody being demoted to employee in the same request.
  managerId: objectIdField.optional(),
})

// All URLs here start with /api/users (see app.js).
// router.use(requireAuth) = "every route below needs a login" — written once instead of five times.
const router = Router()
router.use(requireAuth)

router.get('/', requirePermission('view_users'), validate({ query: listUsersSchema }), listUsers)
router.post('/', requirePermission('manage_users'), validate({ body: createUserSchema }), createUser)
router.patch('/:id', requirePermission('manage_users'), validate({ body: updateUserSchema }), updateUser)
router.post('/:id/reset-password', requirePermission('manage_users'), resetUserPassword)
router.delete('/:id', requirePermission('delete_users'), deleteUser)

export default router
