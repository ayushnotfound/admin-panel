import { useEffect, useState } from 'react'
import Pagination from '../components/Pagination'
import SortHeader from '../components/SortHeader'
import ListPlaceholder from '../components/ListPlaceholder'
import ProductFormModal from '../components/ProductFormModal'
import { useAuth } from '../context/AuthContext'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { usePagedList } from '../hooks/usePagedList'
import { getProducts, getProductCategories } from '../api/products'
import { formatMoney } from '../utils/money'
import { nextSort } from '../utils/sorting'
import './Products.css'

const PAGE_SIZE = 10

// At or below this, the stock shows a "Low" warning (same limit as the Dashboard's "Running low")
const LOW_STOCK = 5

const columns = [
  { key: 'name', label: 'Product', sortable: true },
  { key: 'category', label: 'Category', sortable: true },
  { key: 'priceCents', label: 'Price', sortable: true, firstOrder: 'desc', numeric: true },
  { key: 'stock', label: 'In stock', sortable: true, numeric: true },
]

// Products page — everyone can see it; only people with 'manage_products' can add or edit
function Products() {
  const { can } = useAuth()
  const canManage = can('manage_products')

  // --- What's chosen on screen (the server does the work) ---
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  const [category, setCategory] = useState('')
  const [archived, setArchived] = useState('false') // 'false' = active, 'true' = archived, 'all'
  const [sort, setSort] = useState({ key: 'name', order: 'asc' })
  const [page, setPage] = useState(1)

  const { data, isLoading, error, reload } = usePagedList(getProducts, {
    search: debouncedSearch,
    category,
    archived,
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
              {canManage && <th>Actions</th>}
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
                <td className="num">
                  {product.stock === 0 ? (
                    <span className="badge badge-down">Out of stock</span>
                  ) : (
                    <>
                      {product.stock <= LOW_STOCK && <span className="badge badge-warning products-low">Low</span>}
                      {product.stock}
                    </>
                  )}
                </td>
                {canManage && (
                  <td>
                    <button className="btn btn-small" onClick={() => setModal({ product })}>
                      Edit
                    </button>
                  </td>
                )}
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
    </div>
  )
}

export default Products
