import { apiFetch } from './client'

// Every number on the Dashboard, calculated by the server from the real orders (API.md, section 9):
//   { stats: { users, itemsSold, revenueCents, orders }, monthly: [...12 months], lowStock, lowStockLimit, recentOrders }
export function getDashboard() {
  return apiFetch('/dashboard')
}
