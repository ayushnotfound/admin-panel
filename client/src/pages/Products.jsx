import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Pagination from '../components/Pagination'
import SortHeader from '../components/SortHeader'
import ListPlaceholder from '../components/ListPlaceholder'
import ExportButton from '../components/ExportButton'
import ProductFormModal from '../components/ProductFormModal'
import StockModal from '../components/StockModal'
import { useAuth } from '../context/AuthContext'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePagedList } from '../hooks/usePagedList'
import { getProducts, getProductCategories } from '../api/products'
import { downloadProductsCsv } from '../api/reports'
import { formatMoney } from '../utils/money'
import { nextSort } from '../utils/sorting'
import { isRunningLow } from '../utils/stock'
import './Products.css'

const PAGE_SIZE = 10

const columns = [
  { key: 'name', label: 'Product', sortable: true },
  { key: 'category', label: 'Category', sortable: true },
  { key: 'priceCents', label: 'Price', sortable: true, firstOrder: 'desc', numeric: true },
  { key: 'stock', label: 'In stock', sortable: true, numeric: true },
]

// Products page — everyone can see it and each product's stock history;
// only people with 'manage_products' can add or edit (stock changes have their own permission)
function Products() {
  const { can } = useAuth()
  const canManage = can('manage_products')

  // --- What's chosen on screen (the server does the work) ---
  // ----- A search that can arrive in the URL -----
  // The notification bell links here as `?search=WM-100` (a product's SKU) when something is
  // running low, so the page opens with that already in the box. The box itself still owns the value (typing doesn't rewrite the URL);
  // the URL is only ever a STARTING point (see the block below the page state).
  const [searchParams] = useSearchParams()
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [category, setCategory] = useState('')
  const [archived, setArchived] = useState('false') // 'false' = active, 'true' = archived, 'all'
  const [stock, setStock] = useState('') // '' = any, 'low' = running low, 'out' = out of stock
  const [sort, setSort] = useState({ key: 'name', order: 'asc' })
  const [page, setPage] = useState(1)
  // The URL is read again if it changes while this page is already open — following a second
  // bell link to /products?search=… must move the box, not be ignored because the page happens
  // to be mounted already.
  //
  // This is done DURING RENDER rather than in an effect, which is React's own advice for
  // "adjust some state when something outside changes". The trick is the remembered copy
  // below: the moment the URL differs from the one we last acted on, we copy the new value
  // into the box and start again at page 1. React notices the state changed mid-render,
  // throws this render away and immediately renders again with the new values — so nothing
  // half-finished is ever painted, and there is no extra round trip to the server.
  //
  // In an effect it would work too, but the page would first render with the OLD search,
  // then re-render with the new one — a visible flicker of the wrong list.
  const urlSearch = searchParams.get('search')
  const [appliedUrlSearch, setAppliedUrlSearch] = useState(urlSearch)

  if (urlSearch !== appliedUrlSearch) {
    setAppliedUrlSearch(urlSearch)
    // Only when the link actually carries a search. Navigating to a plain /products leaves
    // whatever someone had typed alone.
    if (urlSearch !== null) {
      setSearch(urlSearch)
      setPage(1)
    }
  }

  const { data, isLoading, error, reload } = usePagedList(getProducts, {
    search: debouncedSearch,
    category,
    archived,
    stock,
    sort: sort.key,
    order: sort.order,
    page,
    limit: PAGE_SIZE,
  })

  // The category list for the filter; loaded again after a save (a new category may exist)
  const [categories, setCategories] = useState([])
  const [categoriesVersion, setCategoriesVersion] = useState(0)
  useEffect(() => {
    let ignore = false
    getProductCategories()
      .then((list) => {
        if (!ignore) setCategories(list)
      })
      .catch(() => {}) // not essential — the filter just stays empty
    return () => {
      ignore = true
    }
  }, [categoriesVersion])

  const [modal, setModal] = useState(null) // null = closed, { product: null } = add, { product } = edit
  const [stockProduct, setStockProduct] = useState(null) // whose Stock pop-up is open

  const changeFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  const handleSort = (column) => {
    setSort((current) => nextSort(current, column))
    setPage(1)
  }

  const handleSaved = () => {
    reload()
    setCategoriesVersion((version) => version + 1)
  }

  if (!data) {
    return <ListPlaceholder loadingText="Loading products…" error={error} onRetry={reload} what="products" />
  }

  return (
    <div className="card">
      <div className="list-toolbar">
        <div>
          <h2 className="list-title">Products</h2>
          <p className="list-count">
            {data.total} {data.total === 1 ? 'product' : 'products'}
            {isLoading && ' · loading…'}
            {!canManage && ' · 👁 read-only'}
          </p>
        </div>

        <div className="list-filters">
          <input
            className="input list-search"
            type="search"
            placeholder="Search name or SKU…"
            value={search}
            onChange={changeFilter(setSearch)}
            aria-label="Search products"
          />
          <select className="input list-select" value={category} onChange={changeFilter(setCategory)} aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select className="input list-select" value={archived} onChange={changeFilter(setArchived)} aria-label="Show active or archived">
            <option value="false">Active</option>
            <option value="true">Archived</option>
            <option value="all">All</option>
          </select>
          <select className="input list-select" value={stock} onChange={changeFilter(setStock)} aria-label="Filter by stock">
            <option value="">Any stock</option>
            <option value="low">Running low</option>
            <option value="out">Out of stock</option>
          </select>
          <ExportButton download={downloadProductsCsv} params={{ search, category, archived }} />
          {canManage && (
            <button className="btn btn-primary" onClick={() => setModal({ product: null })}>
              + Add product
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-error list-alert" role="alert">
          <span>Couldn't refresh the list: {error}</span>
          <button className="btn btn-small" onClick={reload}>
            Try again
          </button>
        </div>
      )}

      <div className={isLoading ? 'table-wrapper list-busy' : 'table-wrapper'} aria-busy={isLoading}>
        <table className="table">
          <thead>
            <tr>
              {columns.map((col) => (
                <SortHeader key={col.key} column={col} sort={sort} onSort={handleSort} />
              ))}
              <th>Actions</th>
            </tr>
          </thead>

          <tbody>
            {data.items.map((product) => (
              <tr key={product.id} className={product.isActive ? undefined : 'row-muted'}>
                <td>
                  <span className="cell-strong">{product.name}</span>
                  {!product.isActive && <span className="badge badge-neutral products-archived">Archived</span>}
                  <span className="cell-sub">{product.sku}</span>
                </td>
                <td>{product.category}</td>
                <td className="num">{formatMoney(product.priceCents)}</td>
                {/* "Low" = at or below this product's own reorder level */}
                <td className="num" title={`Reorder level: ${product.reorderLevel}`}>
                  {product.stock === 0 ? (
                    <span className="badge badge-down">Out of stock</span>
                  ) : (
                    <>
                      {isRunningLow(product) && <span className="badge badge-warning products-low">Low</span>}
                      {product.stock}
                    </>
                  )}
                </td>
                <td>
                  <div className="row-actions">
                    <button className="btn btn-small" onClick={() => setStockProduct(product)}>
                      Stock
                    </button>
                    {canManage && (
                      <button className="btn btn-small" onClick={() => setModal({ product })}>
                        Edit
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}

            {data.items.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="list-empty">
                  No products match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        currentPage={data.page}
        totalPages={data.pages}
        totalItems={data.total}
        pageSize={data.limit}
        onPageChange={setPage}
      />

      {modal && (
        <ProductFormModal
          key={modal.product?.id ?? 'new'}
          product={modal.product}
          categories={categories}
          onSaved={handleSaved}
          onClose={() => setModal(null)}
        />
      )}

      {stockProduct && (
        <StockModal key={stockProduct.id} product={stockProduct} onChanged={reload} onClose={() => setStockProduct(null)} />
      )}
    </div>
  )
}

export default Products
