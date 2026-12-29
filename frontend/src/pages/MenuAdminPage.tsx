import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import type { Branch, MenuItem } from '../api/types';
import { Alert } from '../components/Alert';
import { PencilIcon, PlusIcon, RefreshIcon } from '../components/icons';
import { Modal } from '../components/Modal';
import { Badge } from '../components/StatusBadge';
import { formatNprShort } from '../utils/format';

type MenuFormMode = { mode: 'create' } | { mode: 'edit'; item: MenuItem };

function MenuItemFormModal({
  mode,
  branchId,
  onClose,
  onSaved,
}: {
  mode: MenuFormMode;
  branchId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const editing = mode.mode === 'edit' ? mode.item : null;
  const [name, setName] = useState(editing?.name ?? '');
  const [category, setCategory] = useState(editing?.category ?? 'Main');
  const [price, setPrice] = useState(
    editing ? String(editing.pricePaisa / 100) : '',
  );
  const [description, setDescription] = useState(editing?.description ?? '');
  const [isAvailable, setIsAvailable] = useState(editing?.isAvailable ?? true);
  const [isActive, setIsActive] = useState(editing?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const rupees = Number(price);
    if (name.trim().length < 2) {
      setError('Name must be at least 2 characters long.');
      return;
    }
    if (!Number.isFinite(rupees) || rupees < 0) {
      setError('Price must be a valid amount in NPR.');
      return;
    }
    const pricePaisa = Math.round(rupees * 100);
    setBusy(true);
    try {
      if (editing) {
        await api.patch<MenuItem>(`/menu/${editing.id}`, {
          name: name.trim(),
          category: category.trim() || 'Main',
          pricePaisa,
          description: description.trim() || null,
          isAvailable,
          isActive,
        });
        onSaved(`Menu item ${name.trim()} updated.`);
      } else {
        await api.post<MenuItem>('/menu', {
          branchId,
          name: name.trim(),
          category: category.trim() || 'Main',
          pricePaisa,
          description: description.trim() || undefined,
        });
        onSaved(`Menu item ${name.trim()} added.`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={editing ? `Edit ${editing.name}` : 'Add a menu item'}
      subtitle="Prices are shown in NPR; the API stores paisa."
      onClose={() => {
        if (!busy) onClose();
      }}
      closeDisabled={busy}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="menu-item-form" className="btn btn--primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add item'}
          </button>
        </>
      }
    >
      <form id="menu-item-form" onSubmit={handleSubmit} className="stack">
        {error && <Alert variant="error">{error}</Alert>}
        <div className="form-grid">
          <label className="field">
            <span className="field-label">Name</span>
            <input
              type="text"
              value={name}
              minLength={2}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </label>
          <label className="field">
            <span className="field-label">Category</span>
            <input
              type="text"
              value={category}
              maxLength={60}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="Starters, Mains, Drinks…"
            />
          </label>
        </div>
        <label className="field">
          <span className="field-label">Price (NPR)</span>
          <input
            type="number"
            min={0}
            step="0.01"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="350"
            required
          />
        </label>
        <label className="field">
          <span className="field-label">
            Description <span className="field-optional">optional</span>
          </span>
          <textarea
            rows={2}
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {editing && (
          <>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={(event) => setIsAvailable(event.target.checked)}
              />
              <span>
                <strong>Available today</strong>
                <small>Guests cannot pre-order items marked out of stock.</small>
              </span>
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(event) => setIsActive(event.target.checked)}
              />
              <span>
                <strong>On the menu</strong>
                <small>Inactive items are hidden from guests.</small>
              </span>
            </label>
          </>
        )}
      </form>
    </Modal>
  );
}

export function MenuAdminPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formModal, setFormModal] = useState<MenuFormMode | null>(null);

  useEffect(() => {
    api
      .get<Branch[]>('/branches')
      .then((response) => {
        setBranches(response);
        if (response.length > 0) setBranchId((current) => current || response[0].id);
      })
      .catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<MenuItem[]>('/menu', {
        query: { branchId, includeInactive: true },
      });
      setItems(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleItem = async (item: MenuItem, isActive: boolean) => {
    setError(null);
    try {
      await api.patch<MenuItem>(`/menu/${item.id}`, { isActive });
      setNotice(`${item.name} is now ${isActive ? 'on' : 'off'} the menu.`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Admin · Menu</span>
          <h1 className="page-title">Menu</h1>
          <p className="page-sub">
            Manage dishes and prices per branch. Guests can pre-order these items with a booking.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn--ghost" onClick={() => void load()} disabled={loading}>
            <RefreshIcon size={16} /> Refresh
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setFormModal({ mode: 'create' })}
            disabled={!branchId}
          >
            <PlusIcon size={17} /> Add item
          </button>
        </div>
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && <Alert variant="error">{error}</Alert>}

      <div className="toolbar card">
        <label className="field field--inline">
          <span className="field-label">Branch</span>
          <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>
        <span className="toolbar-count">
          {items.length} {items.length === 1 ? 'item' : 'items'}
        </span>
      </div>

      <div className="table-wrap card">
        <table className="data-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Category</th>
              <th>Price</th>
              <th>Status</th>
              <th className="align-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className={!item.isActive ? 'row-muted' : undefined}>
                <td>
                  <span className="cell-strong">{item.name}</span>
                  {item.description && <span className="cell-sub">{item.description}</span>}
                </td>
                <td>{item.category}</td>
                <td>{formatNprShort(item.pricePaisa)}</td>
                <td>
                  <Badge tone={!item.isActive ? 'gray' : item.isAvailable ? 'green' : 'amber'}>
                    {!item.isActive ? 'Off menu' : item.isAvailable ? 'Available' : 'Out of stock'}
                  </Badge>
                </td>
                <td className="align-right">
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setFormModal({ mode: 'edit', item })}
                    >
                      <PencilIcon size={14} /> Edit
                    </button>
                    {item.isActive ? (
                      <button
                        type="button"
                        className="btn btn--danger-ghost btn--sm"
                        onClick={() => void toggleItem(item, false)}
                      >
                        Retire
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => void toggleItem(item, true)}
                      >
                        Restore
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && items.length === 0 && <div className="table-state muted">Loading menu…</div>}
        {!loading && items.length === 0 && (
          <div className="table-state">
            <strong>No menu items yet</strong>
            <span className="muted">Add dishes so guests can pre-order with their booking.</span>
          </div>
        )}
      </div>

      {formModal && (
        <MenuItemFormModal
          mode={formModal}
          branchId={branchId}
          onClose={() => setFormModal(null)}
          onSaved={(message) => {
            setFormModal(null);
            setNotice(message);
            void load();
          }}
        />
      )}
    </section>
  );
}
