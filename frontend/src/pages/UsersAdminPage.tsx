import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import type { Page, Role, User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/Alert';
import { RefreshIcon } from '../components/icons';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { Badge } from '../components/StatusBadge';
import {
  ROLE_LABELS,
  formatDateNpt,
  initials,
} from '../utils/format';

type ActiveFilter = '' | 'active' | 'inactive';
type RoleFilter = '' | Role;

const PAGE_SIZE = 10;
const ROLES: Role[] = ['CUSTOMER', 'STAFF', 'ADMIN'];

export function UsersAdminPage() {
  const { user: currentUser } = useAuth();

  const [users, setUsers] = useState<Page<User> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('');
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('');
  const [page, setPage] = useState(1);

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<User | null>(null);
  const [deactivateBusy, setDeactivateBusy] = useState(false);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);

  const loadUsers = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setError(null);
      try {
        const response = await api.get<Page<User>>('/users', {
          query: {
            page: targetPage,
            limit: PAGE_SIZE,
            search: searchQuery || undefined,
            role: roleFilter || undefined,
            isActive:
              activeFilter === '' ? undefined : activeFilter === 'active',
          },
        });
        setUsers(response);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [searchQuery, roleFilter, activeFilter],
  );

  useEffect(() => {
    void loadUsers(page);
  }, [loadUsers, page]);

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    setSearchQuery(searchInput.trim());
    setPage(1);
  };

  const clearFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setRoleFilter('');
    setActiveFilter('');
    setPage(1);
  };

  const replaceUserInList = (updated: User) => {
    setUsers((previous) =>
      previous
        ? {
            ...previous,
            data: previous.data.map((item) =>
              item.id === updated.id ? updated : item,
            ),
          }
        : previous,
    );
  };

  const handleRoleChange = async (target: User, role: Role) => {
    if (role === target.role) return;
    setBusyUserId(target.id);
    setActionError(null);
    try {
      const updated = await api.patch<User>(`/users/${target.id}`, { role });
      replaceUserInList(updated);
      setNotice(`${updated.name} is now ${ROLE_LABELS[updated.role]}.`);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyUserId(null);
    }
  };

  const handleReactivate = async (target: User) => {
    setBusyUserId(target.id);
    setActionError(null);
    try {
      const updated = await api.patch<User>(`/users/${target.id}`, {
        isActive: true,
      });
      replaceUserInList(updated);
      setNotice(`${updated.name}'s account is active again.`);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivateBusy(true);
    setDeactivateError(null);
    try {
      await api.delete<void>(`/users/${deactivateTarget.id}`);
      setNotice(`${deactivateTarget.name}'s account was deactivated.`);
      setDeactivateTarget(null);
      await loadUsers(page);
    } catch (err) {
      setDeactivateError(errorMessage(err));
    } finally {
      setDeactivateBusy(false);
    }
  };

  const rows = users?.data ?? [];
  const hasFilters = Boolean(searchQuery || roleFilter || activeFilter);

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Admin · People</span>
          <h1 className="page-title">Users</h1>
          <p className="page-sub">
            Manage roles and account access. Deactivating a user revokes their refresh
            tokens immediately while keeping their booking history intact.
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void loadUsers(page)}
            disabled={loading}
          >
            <RefreshIcon size={16} /> Refresh
          </button>
        </div>
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {actionError && (
        <Alert variant="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      {error && (
        <Alert variant="error" title="Could not load users">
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
              placeholder="Name or email…"
            />
          </label>
          <button type="submit" className="btn btn--ghost btn--sm">
            Search
          </button>
        </form>
        <label className="field field--inline">
          <span className="field-label">Role</span>
          <select
            value={roleFilter}
            onChange={(event) => {
              setRoleFilter(event.target.value as RoleFilter);
              setPage(1);
            }}
          >
            <option value="">All roles</option>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        </label>
        <label className="field field--inline">
          <span className="field-label">Status</span>
          <select
            value={activeFilter}
            onChange={(event) => {
              setActiveFilter(event.target.value as ActiveFilter);
              setPage(1);
            }}
          >
            <option value="">All accounts</option>
            <option value="active">Active</option>
            <option value="inactive">Deactivated</option>
          </select>
        </label>
        {hasFilters && (
          <button
            type="button"
            className="btn btn--ghost btn--sm toolbar-reset"
            onClick={clearFilters}
          >
            Clear filters
          </button>
        )}
        <span className="toolbar-count">
          {users?.meta.total ?? 0} {(users?.meta.total ?? 0) === 1 ? 'user' : 'users'}
        </span>
      </div>

      <div className="table-wrap card">
        <table className="data-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Phone</th>
              <th>Role</th>
              <th>Status</th>
              <th>Joined</th>
              <th className="align-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isSelf = row.id === currentUser?.id;
              const busy = busyUserId === row.id;
              return (
                <tr key={row.id} className={!row.isActive ? 'row-muted' : undefined}>
                  <td>
                    <div className="user-cell">
                      <span className="avatar" aria-hidden="true">
                        {initials(row.name) || '?'}
                      </span>
                      <span>
                        <span className="cell-strong">
                          {row.name}
                          {isSelf && <span className="you-tag">you</span>}
                        </span>
                        <span className="cell-sub">{row.email}</span>
                      </span>
                    </div>
                  </td>
                  <td>{row.phone ?? <span className="muted">—</span>}</td>
                  <td>
                    <div className="role-cell">
                      <select
                        className="select-sm"
                        value={row.role}
                        disabled={isSelf || busy}
                        title={
                          isSelf ? 'You cannot change your own role' : undefined
                        }
                        aria-label={`Role for ${row.name}`}
                        onChange={(event) =>
                          void handleRoleChange(row, event.target.value as Role)
                        }
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {ROLE_LABELS[role]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>
                  <td>
                    <Badge tone={row.isActive ? 'green' : 'gray'}>
                      {row.isActive ? 'Active' : 'Deactivated'}
                    </Badge>
                  </td>
                  <td className="nowrap">{formatDateNpt(row.createdAt)}</td>
                  <td className="align-right">
                    <div className="row-actions">
                      {row.isActive ? (
                        <button
                          type="button"
                          className="btn btn--danger-ghost btn--sm"
                          disabled={isSelf || busy}
                          title={
                            isSelf
                              ? 'You cannot deactivate your own account'
                              : undefined
                          }
                          onClick={() => {
                            setDeactivateError(null);
                            setDeactivateTarget(row);
                          }}
                        >
                          Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={busy}
                          onClick={() => void handleReactivate(row)}
                        >
                          {busy ? 'Activating…' : 'Activate'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {loading && !users && <div className="table-state muted">Loading users…</div>}
        {users && rows.length === 0 && !loading && (
          <div className="table-state">
            <strong>No users found</strong>
            <span className="muted">
              {hasFilters
                ? 'Try a different search, role or status filter.'
                : 'No accounts have been created yet.'}
            </span>
          </div>
        )}
      </div>

      {users && (
        <Pagination
          meta={users.meta}
          onPageChange={(next) => setPage(next)}
          busy={loading}
        />
      )}

      {deactivateTarget && (
        <Modal
          title={`Deactivate ${deactivateTarget.name}?`}
          subtitle={deactivateTarget.email}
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
                Keep active
              </button>
              <button
                type="button"
                className="btn btn--danger"
                onClick={() => void handleDeactivate()}
                disabled={deactivateBusy}
              >
                {deactivateBusy ? 'Deactivating…' : 'Deactivate account'}
              </button>
            </>
          }
        >
          <p className="modal-lead">
            The user will be signed out of all sessions and can no longer log in. Their
            existing bookings and history are preserved, and you can activate the account
            again later.
          </p>
          {deactivateError && <Alert variant="error">{deactivateError}</Alert>}
        </Modal>
      )}
    </section>
  );
}
