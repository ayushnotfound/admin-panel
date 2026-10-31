// Turning rows into a CSV file (API.md, section 13).
//
// CSV ("comma-separated values") is the plainest spreadsheet format there is: one line per row,
// commas between the cells. Excel, Numbers and Google Sheets all open it.
//
// The whole difficulty is cells that contain a comma, a quote or a line break. The rule
// (from RFC 4180) is: wrap the cell in double quotes, and double up any quote inside it.
//   Smith, John        → "Smith, John"
//   He said "hi"       → "He said ""hi"""

// A date, as a spreadsheet likes it: "2026-10-31 14:05" (UTC, so it never shifts)
export function csvDateTime(date) {
  return date ? new Date(date).toISOString().slice(0, 16).replace('T', ' ') : ''
}

// Cents → a plain number for the spreadsheet: 2499 → "24.99" (no "$", so it can be summed)
export const csvMoney = (cents) => ((cents ?? 0) / 100).toFixed(2)

function csvCell(value) {
  if (value === null || value === undefined) return ''
  const text = String(value)
  // A cell starting with = + - @ would be run as a FORMULA by Excel ("CSV injection").
  // Putting a single quote in front makes it plain text again.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

// rows + columns → the finished file as one piece of text.
//   toCsv(orders, [{ header: 'Order', value: (o) => o.orderNumber }, ...])
//
// The \uFEFF in front (a "byte order mark") tells Excel on Windows that
// the file is UTF-8. Without it, Excel reads it in its own old encoding and shows "Ã©" instead
// of "é". Every other program ignores it.
const BOM = '\uFEFF'

export function toCsv(rows, columns) {
  const header = columns.map((column) => csvCell(column.header)).join(',')
  const lines = rows.map((row) => columns.map((column) => csvCell(column.value(row))).join(','))
  // CRLF line ends, because that's what the spec says and what Excel expects
  return `${BOM}${[header, ...lines].join('\r\n')}\r\n`
}

// Send it as a download instead of showing it in the browser.
// `Content-Disposition: attachment` is what makes the browser offer "Save as…", and the
// filename it suggests gets today's date: "orders-2026-10-31.csv".
export function sendCsv(res, basename, csv) {
  const filename = `${basename}-${new Date().toISOString().slice(0, 10)}.csv`
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.send(csv)
}
