import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type {
  AvailabilityResponse,
  Booking,
  SpecialEvent,
  Table,
} from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { Alert } from '../components/Alert';
import {
  ArrowRightIcon,
  CalendarIcon,
  ClockIcon,
  PinIcon,
  ShieldIcon,
  UsersIcon,
} from '../components/icons';
import { Modal } from '../components/Modal';
import { PayBookingModal } from '../components/PayBookingModal';
import {
  ESTIMATED_DEPOSIT_PER_SEAT_PAISA,
  defaultSearchWindow,
  formatDateTimeRangeNpt,
  formatNprShort,
  isoToNptInput,
  nptInputToIso,
} from '../utils/format';

const DURATION_OPTIONS = [
  { value: 60, label: '1 hour' },
  { value: 90, label: '1.5 hours' },
  { value: 120, label: '2 hours' },
  { value: 150, label: '2.5 hours' },
  { value: 180, label: '3 hours' },
  { value: 240, label: '4 hours' },
];

interface SearchState {
  start: string;
  duration: number;
  partySize: number;
  area: string;
}

function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function readInitialSearch(params: URLSearchParams): SearchState {
  const defaults = defaultSearchWindow();
  const startParam = params.get('start');
  const duration = DURATION_OPTIONS.some((o) => o.value === Number(params.get('duration')))
    ? Number(params.get('duration'))
    : 120;
  const partySize = clamp(Number(params.get('party') ?? 2), 1, 50);
  const area = params.get('area') ?? '';
  return {
    start: startParam && !Number.isNaN(new Date(`${startParam}:00+05:45`).getTime())
      ? startParam.slice(0, 16)
      : defaults.start,
    duration,
    partySize,
    area,
  };
}

export function HomePage() {
  const { user } = useAuth();
  const { language, t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const initial = useState(() => readInitialSearch(searchParams))[0];

  const [start, setStart] = useState(initial.start);
  const [duration, setDuration] = useState(initial.duration);
  const [partySize, setPartySize] = useState(String(initial.partySize));
  const [area, setArea] = useState(initial.area);

  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchedSummary, setSearchedSummary] = useState<{
    startsAt: string;
    endsAt: string;
    partySize: number;
    area: string;
  } | null>(null);

  const [selectedTable, setSelectedTable] = useState<Table | null>(null);
  const [notes, setNotes] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [events, setEvents] = useState<SpecialEvent[]>([]);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<Booking | null>(null);

  const runSearch = useCallback(
    async (state: SearchState, options?: { syncUrl?: boolean }) => {
      setSearchError(null);
      const guests = clamp(Math.round(state.partySize), 1, 50);
      if (!state.start) {
        setSearchError('Choose a date and time.');
        return;
      }
      const startsAtDate = new Date(`${state.start}:00+05:45`);
      if (Number.isNaN(startsAtDate.getTime())) {
        setSearchError('Choose a valid date and time.');
        return;
      }
      if (startsAtDate.getTime() <= Date.now()) {
        setSearchError('Choose a start time in the future.');
        return;
      }
      if (!DURATION_OPTIONS.some((o) => o.value === state.duration)) {
        setSearchError('Choose a valid duration.');
        return;
      }
      const startsAt = startsAtDate.toISOString();
      const endsAt = new Date(startsAtDate.getTime() + state.duration * 60_000).toISOString();
      const areaFilter = state.area.trim();
      setSearching(true);
      try {
        const response = await api.get<AvailabilityResponse>('/tables/availability', {
          query: {
            startsAt,
            endsAt,
            partySize: guests,
            area: areaFilter || undefined,
          },
        });
        setAvailability(response);
        setSearchedSummary({
          startsAt,
          endsAt,
          partySize: guests,
          area: areaFilter,
        });
        const nextParams: Record<string, string> = {
          start: state.start,
          duration: String(state.duration),
          party: String(guests),
        };
        if (areaFilter) nextParams.area = areaFilter;
        if (options?.syncUrl !== false) {
          setSearchParams(nextParams, { replace: true });
        }
      } catch (error) {
        setSearchError(errorMessage(error));
      } finally {
        setSearching(false);
      }
    },
    [setSearchParams],
  );

  // Run the initial search once, using either URL params or tomorrow evening.
  useEffect(() => {
    void runSearch(readInitialSearch(searchParams));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const date = start.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setEvents([]);
      return;
    }
    api
      .get<SpecialEvent[]>('/events', { query: { date } })
      .then(setEvents)
      .catch(() => setEvents([]));
  }, [start]);

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    void runSearch({
      start,
      duration,
      partySize: Number(partySize),
      area,
    });
  };

  const reloadCurrentSearch = useCallback(() => {
    if (!searchedSummary) return;
    void runSearch(
      {
        start: isoToNptInput(searchedSummary.startsAt),
        duration: Math.round(
          (new Date(searchedSummary.endsAt).getTime() -
            new Date(searchedSummary.startsAt).getTime()) /
            60_000,
        ),
        partySize: searchedSummary.partySize,
        area: searchedSummary.area,
      },
      { syncUrl: false },
    );
  }, [runSearch, searchedSummary]);

  const resetToDefault = () => {
    const defaults = defaultSearchWindow();
    setStart(defaults.start);
    setDuration(120);
    setPartySize('2');
    setArea('');
    void runSearch({ start: defaults.start, duration: 120, partySize: 2, area: '' });
  };

  const handleReserveClick = (table: Table) => {
    setBookingError(null);
    if (!user) {
      const next = `/?${new URLSearchParams({
        start,
        duration: String(duration),
        party: partySize,
        ...(area.trim() ? { area: area.trim() } : {}),
      }).toString()}`;
      navigate('/login', {
        state: { from: next, notice: 'Sign in to reserve a table.' },
      });
      return;
    }
    setSelectedTable(table);
    setNotes('');
    setPromoCode('');
  };

  const handleCreateBooking = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedTable) return;
    setBookingError(null);
    setBookingBusy(true);
    try {
      const startsAt = nptInputToIso(start);
      const endsAt = new Date(
        new Date(startsAt).getTime() + duration * 60_000,
      ).toISOString();
      const booking = await api.post<Booking>('/bookings', {
        tableId: selectedTable.id,
        startsAt,
        endsAt,
        partySize: clamp(Math.round(Number(partySize)), 1, 50),
        notes: notes.trim() ? notes.trim() : undefined,
        promoCode: promoCode.trim() || undefined,
        language,
      });
      setSelectedTable(null);
      setCreatedBooking(booking);
      reloadCurrentSearch();
    } catch (error) {
      setBookingError(errorMessage(error));
    } finally {
      setBookingBusy(false);
    }
  };

  const handlePayModalClose = () => {
    setCreatedBooking(null);
    reloadCurrentSearch();
    navigate('/bookings', {
      state: {
        notice:
          'Your table is reserved. Complete the deposit payment before the hold expires to confirm it.',
      },
    });
  };

  const tables = availability?.tables ?? [];
  const activeEvent = events[0] ?? null;
  const depositPerSeatPaisa =
    activeEvent?.depositPerSeatPaisa ?? ESTIMATED_DEPOSIT_PER_SEAT_PAISA;
  const estimatePaisa =
    clamp(Math.round(Number(partySize)), 1, 50) * depositPerSeatPaisa;

  return (
    <>
      <section className="hero">
        <div className="container hero-inner">
          <div className="hero-copy">
            <span className="eyebrow eyebrow--light">{t('Mr. Incognito · table reservations')}</span>
            <h1 className="hero-title">
              {t('A table for')} <em>{t('every occasion.')}</em>
            </h1>
            <p className="hero-lead">
              {t('Check live availability, reserve in a few taps, and confirm your table with a deposit via eSewa or Khalti. Your confirmation lands straight in your inbox.')}
            </p>
            <ul className="hero-points">
              <li>
                <CalendarIcon size={16} /> {t('Live availability')}
              </li>
              <li>
                <ShieldIcon size={16} /> {t('eSewa & Khalti deposits')}
              </li>
              <li>
                <ClockIcon size={16} /> {t('Instant email confirmation')}
              </li>
            </ul>
          </div>

          <form className="search-card" onSubmit={handleSearchSubmit} aria-label={t('Find a table')}>
            <div className="search-card-head">
              <div>
                <h2>{t('Find a table')}</h2>
                <p>{t('All times are in Nepal time (NPT, UTC+5:45).')}</p>
              </div>
              <span className="search-badge">
                <UsersIcon size={15} /> {t('{n} guests', { n: partySize || 0 })}
              </span>
            </div>
            <div className="search-grid">
              <label className="field field--wide">
                <span className="field-label">
                  <CalendarIcon size={15} /> {t('Date & time')}
                </span>
                <input
                  type="datetime-local"
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">
                  <ClockIcon size={15} /> {t('Duration')}
                </span>
                <select
                  value={duration}
                  onChange={(event) => setDuration(Number(event.target.value))}
                >
                  {DURATION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">
                  <UsersIcon size={15} /> {t('Guests')}
                </span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={partySize}
                  onChange={(event) => setPartySize(event.target.value)}
                  onBlur={() => setPartySize(String(clamp(Number(partySize), 1, 50)))}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">
                  <PinIcon size={15} /> {t('Area')} <span className="field-optional">{t('optional')}</span>
                </span>
                <input
                  type="text"
                  value={area}
                  maxLength={100}
                  placeholder={t('Window, Terrace…')}
                  onChange={(event) => setArea(event.target.value)}
                />
              </label>
              <button type="submit" className="btn btn--primary search-submit" disabled={searching}>
                {searching ? t('Searching…') : t('Find a table')}
                <ArrowRightIcon size={17} />
              </button>
            </div>
            {searchError && (
              <div className="search-error">
                <Alert variant="error">{searchError}</Alert>
              </div>
            )}
            <p className="search-footnote">
              {t('Hold your table for a short window while you pay the deposit.')}{' '}
              {t('Estimated deposit')}:{' '}
              <strong>{formatNprShort(estimatePaisa)}</strong>{' '}
              {Number(partySize) === 1
                ? t('for {n} guest', { n: partySize || 0 })
                : t('for {n} guests', { n: partySize || 0 })}{' '}
              ({formatNprShort(depositPerSeatPaisa)} {t('per seat; confirmed at checkout')}).
            </p>
          </form>
        </div>
      </section>

      {events.length > 0 && (
        <section className="section section--soft">
          <div className="container">
            <div className="section-head">
              <div>
                <span className="eyebrow">{t('Festival events')}</span>
                <h2 className="section-title">{t('Festival set menus and special deposits')}</h2>
              </div>
            </div>
            <div className="table-grid">
              {events.map((specialEvent) => (
                <article key={specialEvent.id} className="card stack">
                  <span className="eyebrow">
                    {specialEvent.startDate} – {specialEvent.endDate}
                  </span>
                  <h3>{specialEvent.name}</h3>
                  {specialEvent.description && (
                    <p className="muted">{specialEvent.description}</p>
                  )}
                  {specialEvent.depositPerSeatPaisa && (
                    <p>
                      {t('Estimated deposit')}:{' '}
                      <strong>{formatNprShort(specialEvent.depositPerSeatPaisa)}</strong>{' '}
                      {t('per seat; confirmed at checkout')}
                    </p>
                  )}
                  {specialEvent.menuItems.length > 0 && (
                    <ul className="event-menu-list">
                      {specialEvent.menuItems.map((row) => (
                        <li key={row.menuItem.id}>
                          {row.menuItem.name} · {formatNprShort(row.menuItem.pricePaisa)}
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="section">
        <div className="container">
          <div className="section-head">
            <div>
              <span className="eyebrow">{t('Availability')}</span>
              <h2 className="section-title">
                {searching && !availability
                  ? t('Checking tables…')
                  : tables.length > 0
                    ? t(tables.length === 1 ? '{n} table available' : '{n} tables available', {
                        n: tables.length,
                      })
                    : t('Available tables')}
              </h2>
              {searchedSummary && (
                <p className="section-sub">
                  {formatDateTimeRangeNpt(
                    searchedSummary.startsAt,
                    searchedSummary.endsAt,
                  )}{' '}
                  · {searchedSummary.partySize}{' '}
                  {searchedSummary.partySize === 1
                    ? t('for {n} guest', { n: 1 })
                    : t('for {n} guests', { n: searchedSummary.partySize })}
                  {searchedSummary.area ? ` · ${searchedSummary.area}` : ''}
                </p>
              )}
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={reloadCurrentSearch}
              disabled={searching}
            >
              {t('Refresh')}
            </button>
          </div>

          {!searchedSummary && searching && (
            <div className="table-grid" aria-hidden="true">
              {[0, 1, 2].map((item) => (
                <div key={item} className="table-card table-card--skeleton" />
              ))}
            </div>
          )}

          {searchedSummary && !searching && tables.length === 0 && (
            <div className="card empty-state">
              <span className="empty-emblem" aria-hidden="true">
                <CalendarIcon size={22} />
              </span>
              <h3>{t('No tables for this time slot')}</h3>
              <p className="muted">
                {t('Every table that fits this group is already reserved. Try a different time, shorten the duration, or widen the area.')}
              </p>
              <button type="button" className="btn btn--primary" onClick={resetToDefault}>
                {t('Try tomorrow evening')}
              </button>
            </div>
          )}

          {tables.length > 0 && (
            <div className={`table-grid${searching ? ' is-refreshing' : ''}`}>
              {tables.map((table) => (
                <article key={table.id} className="table-card">
                  <div className="table-card-top">
                    <div>
                      <span className="table-card-kicker">{t('Table')}</span>
                      <h3 className="table-card-name">{table.name}</h3>
                    </div>
                    <span className="capacity-pill">
                      <UsersIcon size={14} /> {t('Seats {n}', { n: table.capacity })}
                    </span>
                  </div>
                  <div className="table-card-meta">
                    {table.area ? (
                      <span className="meta-line">
                        <PinIcon size={15} /> {table.area}
                      </span>
                    ) : (
                      <span className="meta-line meta-line--muted">{t('Main dining room')}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn--primary btn--full"
                    onClick={() => handleReserveClick(table)}
                  >
                    {t('Reserve {name}', { name: table.name })}
                    <ArrowRightIcon size={16} />
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="section section--soft">
        <div className="container">
          <div className="section-head section-head--center">
            <div>
              <span className="eyebrow">{t('How it works')}</span>
              <h2 className="section-title">{t('From craving to confirmed in three steps')}</h2>
            </div>
          </div>
          <ol className="steps-grid">
            <li className="step-card">
              <span className="step-number">01</span>
              <h3>{t('Pick a time and table')}</h3>
              <p>{t('Search live availability for your party size. We only show tables that are free for your whole window.')}</p>
            </li>
            <li className="step-card">
              <span className="step-number">02</span>
              <h3>{t('Hold it with a deposit')}</h3>
              <p>{t('Reserve instantly and pay the per-seat deposit through eSewa or Khalti. Your table is held while you check out.')}</p>
            </li>
            <li className="step-card">
              <span className="step-number">03</span>
              <h3>{t('Get confirmed')}</h3>
              <p>{t('Once the gateway verifies your payment, the booking is confirmed and a confirmation email is on its way.')}</p>
            </li>
          </ol>
        </div>
      </section>

      {location.state && (location.state as { notice?: string }).notice && !createdBooking && !selectedTable && (
        <div className="container">
          <div className="floating-note">
            <Alert
              variant="info"
              onClose={() =>
                navigate(`${location.pathname}${location.search}`, {
                  replace: true,
                  state: null,
                })
              }
            >
              {(location.state as { notice?: string }).notice}
            </Alert>
          </div>
        </div>
      )}

      {selectedTable && (
        <Modal
          title={t('Reserve table {name}', { name: selectedTable.name })}
          subtitle={t('Review your details before we hold the table for you.')}
          onClose={() => {
            if (!bookingBusy) setSelectedTable(null);
          }}
          closeDisabled={bookingBusy}
          footer={
            <>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setSelectedTable(null)}
                disabled={bookingBusy}
              >
                {t('Back')}
              </button>
              <button
                type="submit"
                form="booking-form"
                className="btn btn--primary"
                disabled={bookingBusy}
              >
                {bookingBusy ? t('Holding table…') : t('Hold table & continue')}
              </button>
            </>
          }
        >
          <form id="booking-form" onSubmit={handleCreateBooking} className="stack">
            <div className="booking-summary">
              <div className="summary-row">
                <span className="summary-label">{t('Table')}</span>
                <strong>
                  {selectedTable.name}
                  {selectedTable.area ? ` · ${selectedTable.area}` : ''}
                  <span className="muted"> (seats {selectedTable.capacity})</span>
                </strong>
              </div>
              <div className="summary-row">
                <span className="summary-label">{t('When')}</span>
                <strong>
                  {formatDateTimeRangeNpt(
                    nptInputToIso(start),
                    new Date(
                      new Date(nptInputToIso(start)).getTime() + duration * 60_000,
                    ).toISOString(),
                  )}
                </strong>
              </div>
              <div className="summary-row">
                <span className="summary-label">{t('Guests')}</span>
                <strong>{clamp(Math.round(Number(partySize)), 1, 50)}</strong>
              </div>
              <div className="summary-row">
                <span className="summary-label">{t('Estimated deposit')}</span>
                <strong>{formatNprShort(estimatePaisa)}</strong>
              </div>
            </div>

            {bookingError && <Alert variant="error">{bookingError}</Alert>}

            <label className="field">
              <span className="field-label">
                {t('Promo code')} <span className="field-optional">{t('optional')}</span>
              </span>
              <input
                type="text"
                value={promoCode}
                onChange={(event) => setPromoCode(event.target.value.toUpperCase())}
                placeholder={t('Enter promo code')}
                maxLength={40}
              />
            </label>

            <label className="field">
              <span className="field-label">
                {t('Special requests')} <span className="field-optional">{t('optional')}</span>
              </span>
              <textarea
                rows={3}
                maxLength={500}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder={t('Birthday, window seat, allergies…')}
              />
              <span className="field-hint">{notes.length}/500</span>
            </label>

            <p className="modal-note">
              <ClockIcon size={15} />
              <span>
                {t('Reserving holds {name} for a limited time. You will choose eSewa or Khalti on the next step to pay the deposit {amount} and confirm the booking.', { name: selectedTable.name, amount: formatNprShort(estimatePaisa) })}
              </span>
            </p>
          </form>
        </Modal>
      )}

      {createdBooking && (
        <PayBookingModal
          booking={{
            id: createdBooking.id,
            table: {
              id: createdBooking.table.id,
              name: createdBooking.table.name,
            },
            startsAt: createdBooking.startsAt,
            endsAt: createdBooking.endsAt,
            partySize: createdBooking.partySize,
            status: createdBooking.status,
            depositAmountPaisa: createdBooking.depositAmountPaisa,
            paymentDueAt: createdBooking.paymentDueAt,
          }}
          onClose={handlePayModalClose}
          onPaymentStateChanged={reloadCurrentSearch}
        />
      )}
    </>
  );
}
