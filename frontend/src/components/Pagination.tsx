import type { PaginationMeta } from '../api/types';

export function Pagination({
  meta,
  onPageChange,
  busy = false,
}: {
  meta: PaginationMeta;
  onPageChange: (page: number) => void;
  busy?: boolean;
}) {
  if (meta.total === 0) return null;
  const start = (meta.page - 1) * meta.limit + 1;
  const end = Math.min(meta.page * meta.limit, meta.total);
  return (
    <div className="pagination">
      <span className="pagination-info">
        Showing {start}–{end} of {meta.total}
      </span>
      <div className="pagination-actions">
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => onPageChange(meta.page - 1)}
          disabled={!meta.hasPreviousPage || busy}
        >
          Previous
        </button>
        <span className="pagination-page">
          Page {meta.page} of {Math.max(meta.totalPages, 1)}
        </span>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => onPageChange(meta.page + 1)}
          disabled={!meta.hasNextPage || busy}
        >
          Next
        </button>
      </div>
    </div>
  );
}
