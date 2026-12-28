import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../api/client';
import type {
  AvailabilityResponse,
  Booking,
  Table,
} from '../api/types';
import { useAuth } from '../auth/AuthContext';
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
  const estimatePaisa =
    clamp(Math.round(Number(partySize)), 1, 50) * ESTIMATED_DEPOSIT_PER_SEAT_PAISA;

  return (
    <>
      <section className="hero">
        <div className="container hero-inner">
          <div className="hero-copy">
            <span className="eyebrow eyebrow--light">Aangan · table reservations</span>
            <h1 className="hero-title">
              A table for <em>every occasion.</em>
            </h1>
            <p className="hero-lead">
              Check live availability, reserve in a few taps, and confirm your table with a
              deposit via eSewa or Khalti. Your confirmation lands straight in your inbox.
            </p>
            <ul className="hero-points">
              <li>
                <CalendarIcon size={16} /> Live availability
              </li>
              <li>
                <ShieldIcon size={16} /> eSewa &amp; Khalti deposits
              </li>
              <li>
                <ClockIcon size={16} /> Instant email confirmation
              </li>
            </ul>
          </div>

          <form className="search-card" onSubmit={handleSearchSubmit} aria-label="Find a table">
            <div className="search-card-head">
              <div>
                <h2>Find a table</h2>
                <p>All times are in Nepal time (NPT, UTC+5:45).</p>
              </div>
              <span className="search-badge">
                <UsersIcon size={15} /> {partySize || 0} guests
              </span>
            </div>
            <div className="search-grid">
              <label className="field field--wide">
                <span className="field-label">
                  <CalendarIcon size={15} /> Date &amp; time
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
                  <ClockIcon size={15} /> Duration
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
                  <UsersIcon size={15} /> Guests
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
                  <PinIcon size={15} /> Area <span className="field-optional">optional</span>
                </span>
                <input
                  type="text"
                  value={area}
                  maxLength={100}
                  placeholder="Window, Terrace…"
                  onChange={(event) => setArea(event.target.value)}
                />
              </label>
              <button type="submit" className="btn btn--primary search-submit" disabled={searching}>
                {searching ? 'Searching…' : 'Find a table'}
                <ArrowRightIcon size={17} />
              </button>
            </div>
            {searchError && (
              <div className="search-error">
                <Alert variant="error">{searchError}</Alert>
              </div>
            )}
            <p className="search-footnote">
              Hold your table for a short window while you pay the deposit. Deposit:{' '}
              <strong>{formatNprShort(estimatePaisa)}</strong> for {partySize || 0}{' '}
              {Number(partySize) === 1 ? 'guest' : 'guests'} (estimated at{' '}
              {formatNprShort(ESTIMATED_DEPOSIT_PER_SEAT_PAISA)} per seat; confirmed at
              checkout).
            </p>
          </form>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="section-head">
            <div>
              <span className="eyebrow">Availability</span>
              <h2 className="section-title">
                {searching && !availability
                  ? 'Checking tables…'
                  : tables.length > 0
                    ? `${tables.length} ${tables.length === 1 ? 'table' : 'tables'} available`
                    : 'Available tables'}
              </h2>
              {searchedSummary && (
                <p className="section-sub">
                  {formatDateTimeRangeNpt(
                    searchedSummary.startsAt,
                    searchedSummary.endsAt,
                  )}{' '}
                  · {searchedSummary.partySize}{' '}
                  {searchedSummary.partySize === 1 ? 'guest' : 'guests'}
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
              Refresh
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
              <h3>No tables for this time slot</h3>
              <p className="muted">
                Every table that fits {searchedSummary.partySize}{' '}
                {searchedSummary.partySize === 1 ? 'guest' : 'guests'}
                {searchedSummary.area ? ` in ${searchedSummary.area}` : ''} is already
                reserved. Try a different time, shorten the duration, or widen the area.
              </p>
              <button type="button" className="btn btn--primary" onClick={resetToDefault}>
                Try tomorrow evening
              </button>
            </div>
          )}

          {tables.length > 0 && (
            <div className={`table-grid${searching ? ' is-refreshing' : ''}`}>
              {tables.map((table) => (
                <article key={table.id} className="table-card">
                  <div className="table-card-top">
                    <div>
                      <span className="table-card-kicker">Table</span>
                      <h3 className="table-card-name">{table.name}</h3>
                    </div>
                    <span className="capacity-pill">
                      <UsersIcon size={14} /> Seats {table.capacity}
                    </span>
                  </div>
                  <div className="table-card-meta">
                    {table.area ? (
                      <span className="meta-line">
                        <PinIcon size={15} /> {table.area}
                      </span>
                    ) : (
                      <span className="meta-line meta-line--muted">Main dining room</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn--primary btn--full"
                    onClick={() => handleReserveClick(table)}
                  >
                    Reserve {table.name}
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
              <span className="eyebrow">How it works</span>
              <h2 className="section-title">From craving to confirmed in three steps</h2>
            </div>
          </div>
          <ol className="steps-grid">
            <li className="step-card">
              <span className="step-number">01</span>
              <h3>Pick a time and table</h3>
              <p>
                Search live availability for your party size. We only show tables that are
                free for your whole window.
              </p>
            </li>
            <li className="step-card">
              <span className="step-number">02</span>
              <h3>Hold it with a deposit</h3>
              <p>
                Reserve instantly and pay the per-seat deposit through eSewa or Khalti.
                Your table is held while you check out.
              </p>
            </li>
            <li className="step-card">
              <span className="step-number">03</span>
              <h3>Get confirmed</h3>
              <p>
                Once the gateway verifies your payment, the booking is confirmed and a
                confirmation email is on its way.
              </p>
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
          title={`Reserve table ${selectedTable.name}`}
          subtitle="Review your details before we hold the table for you."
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
                Back
              </button>
              <button
                type="submit"
                form="booking-form"
                className="btn btn--primary"
                disabled={bookingBusy}
              >
                {bookingBusy ? 'Holding table…' : 'Hold table & continue'}
              </button>
            </>
          }
        >
          <form id="booking-form" onSubmit={handleCreateBooking} className="stack">
            <div className="booking-summary">
              <div className="summary-row">
                <span className="summary-label">Table</span>
                <strong>
                  {selectedTable.name}
                  {selectedTable.area ? ` · ${selectedTable.area}` : ''}
                  <span className="muted"> (seats {selectedTable.capacity})</span>
                </strong>
              </div>
              <div className="summary-row">
                <span className="summary-label">When</span>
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
                <span className="summary-label">Guests</span>
                <strong>{clamp(Math.round(Number(partySize)), 1, 50)}</strong>
              </div>
              <div className="summary-row">
                <span className="summary-label">Estimated deposit</span>
                <strong>{formatNprShort(estimatePaisa)}</strong>
              </div>
            </div>

            {bookingError && <Alert variant="error">{bookingError}</Alert>}

            <label className="field">
              <span className="field-label">
                Special requests <span className="field-optional">optional</span>
              </span>
              <textarea
                rows={3}
                maxLength={500}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Birthday, window seat, allergies…"
              />
              <span className="field-hint">{notes.length}/500</span>
            </label>

            <p className="modal-note">
              <ClockIcon size={15} />
              <span>
                Reserving holds {selectedTable.name} for a limited time. You&apos;ll choose
                eSewa or Khalti on the next step to pay the deposit
                {formatNprShort(estimatePaisa)} and confirm the booking.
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
