import { useState } from 'react'
import Modal from './Modal'
import Pagination from './Pagination'
import AdjustStockModal from './AdjustStockModal'
import { useAuth } from '../context/AuthContext'
import { usePagedList } from '../hooks/usePagedList'
import { getStockHistory } from '../api/products'
import { isRunningLow, stockReasonLabels, formatChange } from '../utils/stock'
import './StockModal.css'

const PAGE_SIZE = 8

const formatDateTime = (iso) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

// One product's stock: how many there are now, and every change that led there, newest first —
// like a bank statement, where each line says what came in or went out and the balance after it.
// "Adjust stock" opens the form ON TOP of this pop-up; closing it brings you back here.
// Props: product (a row from the Products list), onChanged(product) — its stock changed, onClose()
function StockModal({ product: initialProduct, onChanged, onClose }) {
  const { can } = useAuth()
  // Starts as the row we were given; replaced by the server's answer after an adjustment
  const [product, setProduct] = useState(initialProduct)
  const [page, setPage] = useState(1)
  const [isAdjusting, setIsAdjusting] = useState(false)

  // The same hook as the list pages: this product's movements, one page at a time
  const { data, isLoading, error, reload } = usePagedList(getStockHistory, { productId: product.id, page, limit: PAGE_SIZE })

  // The stock changed: show the new number, put the new movement on top, and tell the page behind us
  const handleAdjusted = (updated) => {
    setProduct(updated)
    setPage(1)
    reload()
    onChanged(updated)
  }

  return (
    // Two pop-ups side by side, not one inside the other (see CustomerDetailsModal for why)
    <>
      <Modal title={`Stock · ${product.name}`} onClose={onClose} wide>
        <div className="stock-summary">
          <dl className="stock-stats">
            <div>
              <dt>In stock</dt>
              <dd>{product.stock}</dd>
            </div>
            <div>
              <dt>Reorder level</dt>
              <dd title="At or below this, the product is running low">{product.reorderLevel}</dd>
            </div>
          </dl>
          <div className="stock-summary-end">
            {product.stock === 0 ? (
              <span className="badge badge-down">Out of stock</span>
            ) : (
              isRunningLow(product) && <span className="badge badge-warning">Running low</span>
            )}
            {can('adjust_stock') && (
              <button className="btn btn-primary" onClick={() => setIsAdjusting(true)}>
                Adjust stock
              </button>
            )}
          </div>
        </div>

        <section>
          <h3 className="stock-heading">History</h3>

          {!data && !error && <p className="field-hint">Loading the history…</p>}
          {error && (
            <div className="alert alert-error list-alert" role="alert">
              <span>Couldn't load the history: {error}</span>
              <button className="btn btn-small" onClick={reload}>
                Try again
              </button>
            </div>
          )}

          {data && data.total === 0 && <p className="field-hint">No stock changes yet.</p>}

          {data && data.total > 0 && (
            <>
              <div className={isLoading ? 'table-wrapper list-busy' : 'table-wrapper'} aria-busy={isLoading}>
                <table className="table stock-history">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>What</th>
                      <th className="num">Change</th>
                      <th className="num" title="The stock right after this change">Stock</th>
                      <th>By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((movement) => (
                      <tr key={movement.id}>
                        <td>{formatDateTime(movement.createdAt)}</td>
                        <td>
                          <span className="cell-strong">
                            {stockReasonLabels[movement.reason] ?? movement.reason}
                            {movement.order && ` · ${movement.order.orderNumber}`}
                          </span>
                          {movement.note && <span className="cell-sub stock-note">{movement.note}</span>}
                        </td>
                        <td className={`num ${movement.change > 0 ? 'stock-in' : movement.change < 0 ? 'stock-out' : ''}`}>
                          {formatChange(movement.change)}
                        </td>
                        <td className="num">{movement.stockAfter}</td>
                        <td>{movement.by.name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {data.pages > 1 && (
                <Pagination
                  currentPage={data.page}
                  totalPages={data.pages}
                  totalItems={data.total}
                  pageSize={data.limit}
                  onPageChange={setPage}
                />
              )}
            </>
          )}
        </section>

        <div className="form-actions">
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </Modal>

      {isAdjusting && <AdjustStockModal product={product} onSaved={handleAdjusted} onClose={() => setIsAdjusting(false)} />}
    </>
  )
}

export default StockModal
