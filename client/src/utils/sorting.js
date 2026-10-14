// What happens when a column header is clicked:
//  - the column the list is already sorted by → flip the direction
//  - another column → sort by it, starting with that column's `firstOrder`
//    (A→Z for names, but newest-first for dates and highest-first for prices feels natural)
export function nextSort(current, column) {
  if (current.key === column.key) {
    return { key: column.key, order: current.order === 'asc' ? 'desc' : 'asc' }
  }
  return { key: column.key, order: column.firstOrder ?? 'asc' }
}
