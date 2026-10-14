// A coloured label for an order's status. The text says it too,
// so the meaning never depends on colour alone.
const badgeStyle = {
  pending: 'badge-warning', // waiting for payment
  paid: 'badge-info',
  shipped: 'badge-info',
  delivered: 'badge-up', // done ✓
  cancelled: 'badge-down',
}

function OrderStatusBadge({ status }) {
  return <span className={`badge capitalize ${badgeStyle[status] ?? 'badge-neutral'}`}>{status}</span>
}

export default OrderStatusBadge
