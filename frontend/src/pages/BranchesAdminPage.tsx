import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import type { Branch } from '../api/types';
import { Alert } from '../components/Alert';
import { PlusIcon, RefreshIcon } from '../components/icons';
import { Modal } from '../components/Modal';
import { Badge } from '../components/StatusBadge';

export function BranchesAdminPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get<Branch[]>('/branches');
      setBranches(response);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleBranch = async (branch: Branch) => {
    setError(null);
    try {
      await api.patch<Branch>(`/branches/${branch.id}`, { isActive: !branch.isActive });
      setNotice(`${branch.name} is now ${branch.isActive ? 'inactive' : 'active'}.`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Admin · Locations</span>
          <h1 className="page-title">Branches</h1>
          <p className="page-sub">
            Each branch has its own tables, opening hours, holidays, menu and waitlist.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn--ghost" onClick={() => void load()} disabled={loading}>
            <RefreshIcon size={16} /> Refresh
          </button>
          <button type="button" className="btn btn--primary" onClick={() => setModalOpen(true)}>
            <PlusIcon size={17} /> Add branch
          </button>
        </div>
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && <Alert variant="error">{error}</Alert>}

      <div className="table-wrap card">
        <table className="data-table">
          <thead>
            <tr>
              <th>Branch</th>
              <th>Address</th>
              <th>Phone</th>
              <th>Status</th>
              <th className="align-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {branches.map((branch) => (
              <tr key={branch.id} className={!branch.isActive ? 'row-muted' : undefined}>
                <td>
                  <span className="cell-strong">{branch.name}</span>
                  <span className="cell-sub">
                    <code>{branch.id.slice(0, 8)}</code>
                  </span>
                </td>
                <td>{branch.address ?? <span className="muted">—</span>}</td>
                <td>{branch.phone ?? <span className="muted">—</span>}</td>
                <td>
                  <Badge tone={branch.isActive ? 'green' : 'gray'}>
                    {branch.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </td>
                <td className="align-right">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => void toggleBranch(branch)}
                  >
                    {branch.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading && branches.length === 0 && <div className="table-state muted">Loading branches…</div>}
        {!loading && branches.length === 0 && (
          <div className="table-state">
            <strong>No branches yet</strong>
            <span className="muted">Add your first branch.</span>
          </div>
        )}
      </div>

      {modalOpen && (
        <BranchFormModal
          onClose={() => setModalOpen(false)}
          onSaved={(message) => {
            setModalOpen(false);
            setNotice(message);
            void load();
          }}
        />
      )}
    </section>
  );
}

function BranchFormModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (name.trim().length < 2) {
      setError('Branch name must be at least 2 characters long.');
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = { name: name.trim() };
      if (address.trim()) payload.address = address.trim();
      if (phone.trim()) payload.phone = phone.trim();
      await api.post<Branch>('/branches', payload);
      onSaved(`Branch ${name.trim()} added.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Add a branch"
      subtitle="New branches start with the default 11:00–22:00 NPT hours for all seven days."
      onClose={() => {
        if (!busy) onClose();
      }}
      closeDisabled={busy}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="branch-form" className="btn btn--primary" disabled={busy}>
            {busy ? 'Saving…' : 'Add branch'}
          </button>
        </>
      }
    >
      <form id="branch-form" onSubmit={handleSubmit} className="stack">
        {error && <Alert variant="error">{error}</Alert>}
        <label className="field">
          <span className="field-label">Name</span>
          <input
            type="text"
            value={name}
            minLength={2}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            placeholder="Lakeside Branch"
            required
          />
        </label>
        <label className="field">
          <span className="field-label">
            Address <span className="field-optional">optional</span>
          </span>
          <input
            type="text"
            value={address}
            maxLength={200}
            onChange={(event) => setAddress(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">
            Phone <span className="field-optional">optional</span>
          </span>
          <input
            type="tel"
            value={phone}
            maxLength={20}
            onChange={(event) => setPhone(event.target.value)}
          />
        </label>
      </form>
    </Modal>
  );
}
