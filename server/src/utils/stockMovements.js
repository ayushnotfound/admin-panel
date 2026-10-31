import StockMovement from '../models/StockMovement.js'

// Writing stock movements (models/StockMovement.js, API.md section 7).
//
// Called AFTER the stock has really changed, with one entry per product that moved:
//   await recordStockMovements(req.user, [
//     { product: product._id, reason: 'received', change: 12, stockAfter: 54, note: 'Delivery from TechSupply' },
//   ])
// (`order: { id, orderNumber }` is added for 'sold' and 'cancelled'.)
//
// "Best effort", exactly like the activity log: the stock has already changed, and without
// transactions the two can't be one single step. So if writing fails, the error is logged on the
// server and the change still counts. This function NEVER throws — callers need no try/catch.
export async function recordStockMovements(actor, movements) {
  if (movements.length === 0) return
  try {
    const by = { id: actor._id, name: actor.name }
    await StockMovement.insertMany(movements.map((movement) => ({ ...movement, by })))
  } catch (error) {
    console.error(`⚠️ Couldn't write ${movements.length} stock movement(s):`, error)
  }
}

// The `changes` of a "product.stock_adjusted" activity entry, built from the movement:
//   stockAdjustedChanges({ reason: 'received', change: 12, stockAfter: 54, note: '' })
//   → [{ field: 'stock', from: 42, to: 54 }, { field: 'reason', from: null, to: 'received' }]
// Shared by the controller and the seed, so both write exactly the same shape.
export function stockAdjustedChanges({ reason, change, stockAfter, note }) {
  return [
    { field: 'stock', from: stockAfter - change, to: stockAfter },
    { field: 'reason', from: null, to: reason },
    ...(note ? [{ field: 'note', from: null, to: note }] : []),
  ]
}
