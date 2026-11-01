import { formatMoney } from './money'
import { returnReasonLabels } from './orders'

// Turns one notification into words for people. The server sends DATA
// ({ kind: 'low_stock', name: 'Mini PC', stock: 2, reorderLevel: 5 }) and the wording lives
// here, in one place:
//
//   describeNotification(item) → { text, detail, link, icon }
//
// It is the same split as the stock reasons (utils/stock.js) and the activity log
// (utils/activity.js): the server owns the list of kinds, the client owns the sentences. That
// way fixing a wording is a one-line change in a file nobody can break the database with.

// "2 items" / "1 item" — a tiny thing, but "1 items" is what makes an app look unfinished
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

export function describeNotification(item) {
  switch (item.kind) {
    case 'order_placed':
      return {
        icon: '🧾',
        text: `New order ${item.orderNumber}`,
        detail: `${item.customerName} · ${formatMoney(item.totalCents)} · taken by ${item.actorName}`,
        // Opening an order needs its own pop-up on the Orders page, so the link goes to the
        // list with the order's number already in the search box — the Orders page reads
        // `?search=` out of the URL and filters by it.
        link: `/orders?search=${encodeURIComponent(item.orderNumber)}`,
      }

    case 'order_returned':
      return {
        icon: '↩️',
        text: `Return on ${item.orderNumber}`,
        detail: `${plural(item.itemCount, 'item')} back · ${formatMoney(item.refundCents)} refunded · ${
          returnReasonLabels[item.reason] ?? item.reason
        }${item.restocked ? ' · back on the shelf' : ''}`,
        link: `/orders?search=${encodeURIComponent(item.orderNumber)}`,
      }

    case 'low_stock':
      return {
        icon: item.stock === 0 ? '🚨' : '📦',
        text: item.stock === 0 ? `${item.name} is out of stock` : `${item.name} is running low`,
        // NOT plural(item.stock, 'left') — "left" is not the noun here, and that reads
        // "0 lefts". The count is of a thing the sentence never names.
        detail: `${item.sku} · ${item.stock === 0 ? 'none left' : `${item.stock} left`} · reorder level ${item.reorderLevel}`,
        link: `/products?search=${encodeURIComponent(item.sku)}`,
      }

    // A kind this version of the client has never heard of (a newer server, an older browser
    // tab left open). Say something true and harmless rather than crashing the whole header.
    default:
      return { icon: '•', text: 'Something happened', detail: '', link: '/dashboard' }
  }
}

// "3 minutes ago" moved to utils/dates.js in Phase 21: a bell is about recency, and so is the
// "last seen" column on a manager's dashboard, so the sentence belongs to neither of them.
