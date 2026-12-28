import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import type { Page, Table } from '../api/types';
import { Alert } from '../components/Alert';
import {
  PencilIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
} from '../components/icons';
import { Modal } from '../components/Modal';
import { Badge } from '../components/StatusBadge';

type ActiveFilter = '' | 'active' | 'inactive';

type TableFormMode =
  | { mode: 'create' }
  | { mode: 'edit'; table: Table };

function TableFormModal({
  mode,
  onClose,
  onSaved,
}: {
  mode: TableFormMode;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const editing = mode.mode === 'edit' ? mode.table : null;
  const [name, setName] = useState(editing?.name ?? '');
  const [capacity, setCapacity] = useState(String(editing?.capacity ?? 4));
  const [area, setArea] = useState(editing?.area ?? '');
  const [isActive, setIsActive] = useState(editing?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const guests = Number(capacity);
    if (name.trim().length < 2) {
      setError('Table name must be at least 2 characters long.');
      return;
    }
    if (!Number.isInteger(guests) || guests < 1 || guests > 50) {
      setError('Capacity must be a whole number between 1 and 50.');
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        await api.patch<Table>(`/tables/${editing.id}`, {
          name: name.trim(),
          capacity: guests,
          area: area.trim() ? area.trim() : null,
          isActive,
        });
        onSaved(`Table ${name.trim()} updated.`);
      } else {
        const payload: Record<string, unknown> = {
          name: name.trim(),
          capacity: guests,
        };
        if (area.trim()) payload.area = area.trim();
        await api.post<Table>('/tables', payload);
        onSaved(`Table ${name.trim()} added.`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={editing ? `Edit table ${editing.name}` : 'Add a new table'}
      subtitle={
        editing
          ? 'Update capacity, area, name or whether the table is in service.'
          : 'New tables are available for booking immediately.'
      }
      onClose={() => {
        if (!busy) onClose();
      }}
      closeDisabled={busy}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            form="table-form"
            className="btn btn--primary"
            disabled={busy}
          >
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add table'}
          </button>
        </>
      }
    >
      <form id="table-form" onSubmit={handleSubmit} className="stack">
        {error && <Alert variant="error">{error}</Alert>}
        <div className="form-grid">
          <label className="field">
            <span className="field-label">Name</span>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="T8"
              minLength={2}
              maxLength={50}
              required
            />
            <span className="field-hint">Unique, case-insensitive</span>
          </label>
          <label className="field">
            <span className="field-label">Capacity</span>
            <input
              type="number"
              min={1}
              max={50}
              value={capacity}
              onChange={(event) => setCapacity(event.target.value)}
              required
            />
            <span className="field-hint">Seats, 1–50</span>
          </label>
        </div>
        <label className="field">
          <span className="field-label">
            Area <span className="field-optional">optional</span>
          </span>
          <input
            type="text"
            value={area}
            maxLength={100}
            onChange={(event) => setArea(event.target.value)}
            placeholder="Window, Terrace, Indoor…"
          />
          <span className="field-hint">Leave blank for no specific area.</span>
        </label>
        {editing && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
            />
            <span>
              <strong>In service</strong>
              <small>Inactive tables are hidden from availability and new bookings.</small>
            </span>
          </label>
        )}
      </form>
    </Modal>
  );
}

export function TablesAdminPage() {
  const [tables, setTables] = useState<Page<Table> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('');

  const [formModal, setFormModal] = useState<TableFormMode | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Table | null>(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const loadTables = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<Page<Table>>('/tables', {
        query: {
          limit: 100,
          search: searchQuery || undefined,
          isActive:
            activeFilter === '' ? undefined : activeFilter === 'active',
        },
      });
      setTables(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [searchQuery, activeFilter]);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSearchQuery(searchInput.trim());
  };

  const handleDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivateBusy(true);
    setDeactivateError(null);
    try {
      await api.delete<void>(`/tables/${deactivateTarget.id}`);
      setNotice(`Table ${deactivateTarget.name} is now out of service.`);
      setDeactivateTarget(null);
      await loadTables();
    } catch (err) {
      setDeactivateError(errorMessage(err));
    } finally {
      setDeactivateBusy(false);
    }
  };

  const handleRestore = async (table: Table) => {
    setRowBusyId(table.id);
    setError(null);
    try {
      await api.patch<Table>(`/tables/${table.id}`, { isActive: true });
      setNotice(`Table ${table.name} is back in service.`);
      await loadTables();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRowBusyId(null);
    }
  };

  const rows = tables?.data ?? [];
  const hasFilters = Boolean(searchQuery || activeFilter);

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Admin · Floor plan</span>
          <h1 className="page-title">Tables</h1>
          <p className="page-sub">
            Add tables, adjust seating capacity, and take tables out of service without
            deleting booking history.
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void loadTables()}
            disabled={loading}
          >
            <RefreshIcon size={16} /> Refresh
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setFormModal({ mode: 'create' })}
          >
            <PlusIcon size={17} /> Add table
          </button>
        </div>
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && (
        <Alert variant="error" title="Something went wrong" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      <div className="toolbar card">
        <form className="toolbar-search" onSubmit={handleSearchSubmit}>
          <label className="field field--inline field--grow">
            <span className="field-label">Search</span>
            <input
              type="search"
              value={searchInput}
              maxLength={100}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Name or area…"
            />
          </label>
          <button type="submit" className="btn btn--ghost btn--sm">
            Search
          </button>
        </form>
        <label className="field field--inline">
          <span className="field-label">Service</span>
          <select
            value={activeFilter}
            onChange={(event) => setActiveFilter(event.target.value as ActiveFilter)}
          >
            <option value="">All tables</option>
            <option value="active">In service</option>
            <option value="inactive">Out of service</option>
          </select>
        </label>
        {hasFilters && (
          <button
            type="button"
            className="btn btn--ghost btn--sm toolbar-reset"
            onClick={() => {
              setSearchInput('');
              setSearchQuery('');
              setActiveFilter('');
            }}
          >
            Clear filters
          </button>
        )}
        <span className="toolbar-count">
          {tables?.meta.total ?? 0} {(tables?.meta.total ?? 0) === 1 ? 'table' : 'tables'}
        </span>
      </div>

      <div className="table-wrap card">
        <table className="data-table">
          <thead>
            <tr>
              <th>Table</th>
              <th>Capacity</th>
              <th>Area</th>
              <th>Status</th>
              <th className="align-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((table) => (
              <tr key={table.id} className={!table.isActive ? 'row-muted' : undefined}>
                <td>
                  <span className="cell-strong">{table.name}</span>
                  <span className="cell-sub">
                    <code>{table.id.slice(0, 8)}</code>
                  </span>
                </td>
                <td>
                  {table.capacity} {table.capacity === 1 ? 'seat' : 'seats'}
                </td>
                <td>{table.area ?? <span className="muted">—</span>}</td>
                <td>
                  <Badge tone={table.isActive ? 'green' : 'gray'}>
                    {table.isActive ? 'In service' : 'Out of service'}
                  </Badge>
                </td>
                <td className="align-right">
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setFormModal({ mode: 'edit', table })}
                    >
                      <PencilIcon size={14} /> Edit
                    </button>
                    {table.isActive ? (
                      <button
                        type="button"
                        className="btn btn--danger-ghost btn--sm"
                        onClick={() => {
                          setDeactivateError(null);
                          setDeactivateTarget(table);
                        }}
                      >
                        <TrashIcon size={14} /> Deactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => void handleRestore(table)}
                        disabled={rowBusyId === table.id}
                      >
                        {rowBusyId === table.id ? 'Restoring…' : 'Restore'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {loading && !tables && (
          <div className="table-state muted">Loading tables…</div>
        )}
        {tables && rows.length === 0 && !loading && (
          <div className="table-state">
            <strong>No tables found</strong>
            <span className="muted">
              {hasFilters
                ? 'Try clearing the search or service filter.'
                : 'Add your first table to start accepting reservations.'}
            </span>
          </div>
        )}
      </div>

      {formModal && (
        <TableFormModal
          mode={formModal}
          onClose={() => setFormModal(null)}
          onSaved={(message) => {
            setFormModal(null);
            setNotice(message);
            void loadTables();
          }}
        />
      )}

      {deactivateTarget && (
        <Modal
          title={`Take table ${deactivateTarget.name} out of service?`}
          onClose={() => {
            if (!deactivateBusy) setDeactivateTarget(null);
          }}
          closeDisabled={deactivateBusy}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setDeactivateTarget(null)}
                disabled={deactivateBusy}
              >
                Keep in service
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => void handleDeactivate()}
                disabled={deactivateBusy}
              >
                {deactivateBusy ? 'Deactivating…' : 'Deactivate table'}
              </button>
            </>
          }
        >
          <p className="modal-lead">
            The table will disappear from availability and can&apos;t receive new
            bookings. Existing booking history is kept, and you can restore the table
            later. Tables with upcoming active bookings can&apos;t be deactivated.
          </p>
          {deactivateError && <Alert variant="error">{deactivateError}</Alert>}
        </Modal>
      )}
    </section>
  );
}
