import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api/client';
import type { Branch, MenuItem, PromoCode, SpecialEvent } from '../api/types';
import { Alert } from '../components/Alert';
import { RefreshIcon } from '../components/icons';
import { Badge } from '../components/StatusBadge';
import { formatNpr } from '../utils/format';
import { nptInputToIso } from '../utils/format';

export function PromosEventsPage() {
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [events, setEvents] = useState<SpecialEvent[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [discountPercent, setDiscountPercent] = useState('10');
  const [maxUses, setMaxUses] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);

  const [eventName, setEventName] = useState('');
  const [eventDescription, setEventDescription] = useState('');
  const [eventStart, setEventStart] = useState('');
  const [eventEnd, setEventEnd] = useState('');
  const [eventBranchId, setEventBranchId] = useState('');
  const [eventDepositRupees, setEventDepositRupees] = useState('');
  const [selectedMenuIds, setSelectedMenuIds] = useState<string[]>([]);
  const [eventBusy, setEventBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [promoList, eventList, branchList] = await Promise.all([
        api.get<PromoCode[]>('/promo-codes'),
        api.get<SpecialEvent[]>('/events/admin/all'),
        api.get<Branch[]>('/branches'),
      ]);
      setPromos(promoList);
      setEvents(eventList);
      setBranches(branchList);
      setEventBranchId((current) => current || branchList[0]?.id || '');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMenu = useCallback(async (branchId: string) => {
    try {
      const response = await api.get<MenuItem[]>('/menu', {
        query: { includeInactive: true, branchId: branchId || undefined },
      });
      setMenuItems(response);
    } catch {
      setMenuItems([]);
    }
  }, []);

  useEffect(() => {
    void loadMenu(eventBranchId);
  }, [eventBranchId, loadMenu]);

  const createPromo = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setPromoBusy(true);
    try {
      await api.post<PromoCode>('/promo-codes', {
        code: code.trim(),
        description: description.trim() || undefined,
        discountPercent: Number(discountPercent),
        maxUses: maxUses ? Number(maxUses) : null,
        validUntil: validUntil ? nptInputToIso(validUntil) : null,
      });
      setNotice(`Promo code ${code.trim().toUpperCase()} created.`);
      setCode('');
      setDescription('');
      setMaxUses('');
      setValidUntil('');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPromoBusy(false);
    }
  };

  const togglePromo = async (promo: PromoCode) => {
    setError(null);
    try {
      await api.patch<PromoCode>(`/promo-codes/${promo.id}`, {
        isActive: !promo.isActive,
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const createEvent = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setEventBusy(true);
    try {
      await api.post<SpecialEvent>('/events', {
        branchId: eventBranchId || null,
        name: eventName.trim(),
        description: eventDescription.trim() || undefined,
        startDate: eventStart,
        endDate: eventEnd,
        depositPerSeatPaisa: eventDepositRupees
          ? Number(eventDepositRupees) * 100
          : null,
        menuItemIds: selectedMenuIds,
      });
      setNotice(`Event "${eventName.trim()}" created.`);
      setEventName('');
      setEventDescription('');
      setEventStart('');
      setEventEnd('');
      setEventDepositRupees('');
      setSelectedMenuIds([]);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setEventBusy(false);
    }
  };

  const toggleEvent = async (specialEvent: SpecialEvent) => {
    setError(null);
    try {
      await api.patch<SpecialEvent>(`/events/${specialEvent.id}`, {
        isActive: !specialEvent.isActive,
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const toggleMenuId = (id: string) => {
    setSelectedMenuIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  return (
    <section className="container page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Admin · Promotions</span>
          <h1 className="page-title">Promo codes &amp; special events</h1>
          <p className="page-sub">
            Create promo codes for deposits, festival set menus and higher deposits for Dashain, Tihar and New Year.
          </p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn--ghost" onClick={() => void load()} disabled={loading}>
            <RefreshIcon size={16} /> Refresh
          </button>
        </div>
      </div>

      {notice && (
        <Alert variant="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {error && <Alert variant="error">{error}</Alert>}

      <div className="promo-grid">
        <article className="card stack">
          <h2>Promo codes</h2>
          <form className="stack" onSubmit={createPromo}>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Code</span>
                <input
                  type="text"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="DASHAIN10"
                  minLength={2}
                  maxLength={40}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Discount %</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={discountPercent}
                  onChange={(event) => setDiscountPercent(event.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Max uses</span>
                <input
                  type="number"
                  min={1}
                  value={maxUses}
                  onChange={(event) => setMaxUses(event.target.value)}
                  placeholder="Unlimited"
                />
              </label>
              <label className="field">
                <span className="field-label">Valid until</span>
                <input
                  type="datetime-local"
                  value={validUntil}
                  onChange={(event) => setValidUntil(event.target.value)}
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Description</span>
              <input
                type="text"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={300}
              />
            </label>
            <button type="submit" className="btn btn--primary" disabled={promoBusy}>
              {promoBusy ? 'Creating…' : 'Create promo code'}
            </button>
          </form>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Discount</th>
                  <th>Uses</th>
                  <th>Status</th>
                  <th className="align-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {promos.map((promo) => (
                  <tr key={promo.id} className={!promo.isActive ? 'row-muted' : undefined}>
                    <td>
                      <span className="cell-strong">{promo.code}</span>
                      <span className="cell-sub">{promo.description ?? '—'}</span>
                    </td>
                    <td>{promo.discountPercent}%</td>
                    <td>
                      {promo.usedCount}
                      {promo.maxUses ? ` / ${promo.maxUses}` : ''}
                    </td>
                    <td>
                      <Badge tone={promo.isActive ? 'green' : 'gray'}>
                        {promo.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    <td className="align-right">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => void togglePromo(promo)}
                      >
                        {promo.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {promos.length === 0 && <div className="table-state muted">No promo codes yet.</div>}
          </div>
        </article>

        <article className="card stack">
          <h2>Special events</h2>
          <form className="stack" onSubmit={createEvent}>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Event name</span>
                <input
                  type="text"
                  value={eventName}
                  onChange={(event) => setEventName(event.target.value)}
                  placeholder="Dashain Festival Menu"
                  minLength={2}
                  maxLength={120}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Branch</span>
                <select
                  value={eventBranchId}
                  onChange={(event) => setEventBranchId(event.target.value)}
                >
                  <option value="">All branches</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Start date</span>
                <input
                  type="date"
                  value={eventStart}
                  onChange={(event) => setEventStart(event.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">End date</span>
                <input
                  type="date"
                  value={eventEnd}
                  onChange={(event) => setEventEnd(event.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Deposit per seat (NPR)</span>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={eventDepositRupees}
                  onChange={(event) => setEventDepositRupees(event.target.value)}
                  placeholder="Leave empty for normal deposit"
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Description</span>
              <input
                type="text"
                value={eventDescription}
                onChange={(event) => setEventDescription(event.target.value)}
                maxLength={500}
              />
            </label>
            <div className="field">
              <span className="field-label">Festival set menu</span>
              <div className="check-list">
                {menuItems.map((item) => (
                  <label key={item.id} className="check-row">
                    <input
                      type="checkbox"
                      checked={selectedMenuIds.includes(item.id)}
                      onChange={() => toggleMenuId(item.id)}
                    />
                    <span>
                      {item.name} · {formatNpr(item.pricePaisa)}
                    </span>
                  </label>
                ))}
                {menuItems.length === 0 && (
                  <span className="muted">No menu items for this branch yet.</span>
                )}
              </div>
            </div>
            <button type="submit" className="btn btn--primary" disabled={eventBusy}>
              {eventBusy ? 'Creating…' : 'Create event'}
            </button>
          </form>

          <div className="stack">
            {events.map((specialEvent) => (
              <div key={specialEvent.id} className="card event-row">
                <div>
                  <strong>{specialEvent.name}</strong>{' '}
                  <Badge tone={specialEvent.isActive ? 'green' : 'gray'}>
                    {specialEvent.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                  <div className="cell-sub">
                    {specialEvent.startDate} to {specialEvent.endDate} ·{' '}
                    {specialEvent.branch?.name ?? 'All branches'}
                    {specialEvent.depositPerSeatPaisa
                      ? ` · ${formatNpr(specialEvent.depositPerSeatPaisa)} per seat`
                      : ''}
                  </div>
                  {specialEvent.menuItems.length > 0 && (
                    <div className="cell-sub">
                      Set menu: {specialEvent.menuItems.map((row) => row.menuItem.name).join(', ')}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => void toggleEvent(specialEvent)}
                >
                  {specialEvent.isActive ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            ))}
            {events.length === 0 && <p className="muted">No special events yet.</p>}
          </div>
        </article>
      </div>
    </section>
  );
}
