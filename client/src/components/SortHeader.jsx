// One column header of a list table. A sortable column is a button (so it works with the
// keyboard too), with an arrow showing the current direction: ▲ A→Z, ▼ Z→A, ↕ not sorted.
//   column: { key, label, sortable?, firstOrder?, numeric? }
//   sort:   { key, order }  — what the list is sorted by right now
//   onSort(column)          — clicked
function SortHeader({ column, sort, onSort }) {
  const isSorted = column.key === sort.key

  return (
    <th
      className={column.numeric ? 'num' : undefined}
      aria-sort={isSorted ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      {column.sortable ? (
        <button className="sort-btn" onClick={() => onSort(column)}>
          {column.label}
          <span className="sort-icon" aria-hidden="true">
            {isSorted ? (sort.order === 'asc' ? '▲' : '▼') : '↕'}
          </span>
        </button>
      ) : (
        column.label
      )}
    </th>
  )
}

export default SortHeader
