import './Pagination.css'

// Which page buttons to show. With many pages, showing all of them would be a wall of
// buttons, so we keep the first, the last, and the ones next to the current page:
//   current 5 of 26 → [1, '…', 4, 5, 6, '…', 26]
//   current 1 of 4  → [1, 2, 3, 4]   (a "…" hiding just one page would be silly, so we show it)
function getPageList(currentPage, totalPages) {
  // The pages we always want. Set removes duplicates, filter drops 0 and totalPages + 1.
  const shown = [...new Set([1, currentPage - 1, currentPage, currentPage + 1, totalPages])].filter(
    (page) => page >= 1 && page <= totalPages,
  )

  const list = []
  let previous = 0
  for (const page of shown) {
    if (page - previous === 2) list.push(previous + 1) // one page hidden → just show it
    else if (page - previous > 2) list.push('…') // several hidden → "…"
    list.push(page)
    previous = page
  }
  return list
}

// "Showing 1–8 of 208"  [‹ Prev] [1] [2] [3] … [26] [Next ›]
function Pagination({ currentPage, totalPages, totalItems, pageSize, onPageChange }) {
  const firstItem = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const lastItem = Math.min(currentPage * pageSize, totalItems)

  const pageList = getPageList(currentPage, totalPages)

  return (
    <div className="pagination">
      <p className="pagination-info">
        Showing {firstItem}–{lastItem} of {totalItems}
      </p>

      <div className="pagination-buttons">
        <button
          className="btn btn-small"
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
        >
          ‹ Prev
        </button>

        {pageList.map((page, index) =>
          page === '…' ? (
            // There can be two "…", so the index keeps their keys different
            <span key={`gap-${index}`} className="pagination-gap" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={page}
              className={page === currentPage ? 'btn btn-small btn-primary' : 'btn btn-small'}
              onClick={() => onPageChange(page)}
              aria-current={page === currentPage ? 'page' : undefined}
            >
              {page}
            </button>
          ),
        )}

        <button
          className="btn btn-small"
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
        >
          Next ›
        </button>
      </div>
    </div>
  )
}

export default Pagination
