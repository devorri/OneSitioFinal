import { useMemo, useState } from 'react'

const DEFAULT_PAGE_SIZE = 10

// eslint-disable-next-line react-refresh/only-export-components
export function usePagination<T>(items: readonly T[], pageSize = DEFAULT_PAGE_SIZE) {
  const [rawPage, setRawPage] = useState(1)
  const total = items.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(Math.max(1, rawPage), totalPages)

  const slice = useMemo(() => {
    const startIdx = (page - 1) * pageSize
    return items.slice(startIdx, startIdx + pageSize)
  }, [items, page, pageSize])

  return {
    page,
    setPage: setRawPage,
    total,
    totalPages,
    pageSize,
    slice,
  }
}

/** Builds compact page number sequence with ellipsis, e.g. [1, '…', 4, 5, 6, '…', 12]. */
function buildPages(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const pages: (number | '…')[] = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(total - 1, current + 1)
  if (start > 2) pages.push('…')
  for (let p = start; p <= end; p++) pages.push(p)
  if (end < total - 1) pages.push('…')
  pages.push(total)
  return pages
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize = DEFAULT_PAGE_SIZE,
  onChange,
}: {
  page: number
  totalPages: number
  total: number
  pageSize?: number
  onChange: (page: number) => void
}) {
  if (total === 0) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  const nums = buildPages(page, totalPages)

  return (
    <div className="os-pager no-print" role="navigation" aria-label="Table pagination">
      <span className="os-pager-info">
        Showing <strong>{from}–{to}</strong> of <strong>{total}</strong>
      </span>
      <div className="os-pager-btns">
        <button
          type="button"
          className="os-page-btn"
          onClick={() => onChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          <i className="bi bi-chevron-left"></i>
          <span className="d-none d-sm-inline">Prev</span>
        </button>

        {nums.map((n, idx) =>
          n === '…' ? (
            <span key={`e-${idx}`} className="os-page-ellipsis" aria-hidden="true">…</span>
          ) : (
            <button
              key={n}
              type="button"
              className={`os-page-btn os-page-num ${n === page ? 'active' : ''}`}
              onClick={() => onChange(n)}
              aria-current={n === page ? 'page' : undefined}
            >
              {n}
            </button>
          ),
        )}

        <button
          type="button"
          className="os-page-btn"
          onClick={() => onChange(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          aria-label="Next page"
        >
          <span className="d-none d-sm-inline">Next</span>
          <i className="bi bi-chevron-right"></i>
        </button>
      </div>
    </div>
  )
}
