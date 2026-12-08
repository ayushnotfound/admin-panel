import { formatMoney } from './money'
import { returnReasonLabels } from './orders'
import { customerStatusLabels } from './customers'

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

    // "Max assigned you a lead: Priya Shah" (Phase 23). The only kind that is about YOU rather
    // than about the shop: somebody has handed you a piece of work.
    case 'customer_assigned': {
      const what = (customerStatusLabels[item.status] ?? item.status).toLowerCase()
      return {
        icon: '🤝',
        text: `${item.actorName} assigned you a ${what}: ${item.name}`,
        detail: item.email,
        // A customer has no id in the URL — their email is their identity — so the link
        // searches for them, the same trick the order links use.
        link: `/customers?search=${encodeURIComponent(item.email)}`,
      }
    }

    // "Ella Employee's week is waiting for you" (Phase 25). A manager's half of the weekly
    // report: somebody has written their week up and nobody has replied yet.
    case 'report_submitted':
      return {
        icon: '📝',
        text: `${item.actorName} submitted their week`,
        detail: `${item.week} · waiting for a reply`,
        // The reports live on the weekly report page, under the week they are about — so the
        // link carries the week rather than the report's id.
        link: `/reports/weekly?week=${encodeURIComponent(item.week)}`,
      }

    // ...and the other half: your own week has been read. This is the one that makes writing
    // the thing feel like talking to somebody.
    case 'report_reviewed':
      return {
        icon: '✅',
        text: `${item.actorName} read your week`,
        detail: item.comment ? `${item.week} · “${item.comment}”` : item.week,
        link: `/reports/weekly?week=${encodeURIComponent(item.week)}`,
      }

    // A kind this version of the client has never heard of (a newer server, an older browser
    // tab left open). Say something true and harmless rather than crashing the whole header.
    default:
      return { icon: '•', text: 'Something happened', detail: '', link: '/dashboard' }
  }
}

// "3 minutes ago" moved to utils/dates.js in Phase 21: a bell is about recency, and so is the
// "last seen" column on a manager's dashboard, so the sentence belongs to neither of them.
