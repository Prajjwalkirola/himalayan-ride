import { PromotionManager } from './PromotionManager';
import { FleetCalendar } from './FleetCalendar';
import { OwnerBookingAdditions } from './OwnerBookingAdditions';
import { PortfolioManager } from './PortfolioManager';
import { AdminModules } from './BusinessModules';
import { useEffect, useState, type FormEvent } from 'react';
type Row = Record<string, unknown>;
type Overview = {
  reservations: Row[];
  vehicles: Row[];
  payments: Row[];
  notifications: Row[];
};
const empty = (): Overview => ({
  reservations: [],
  vehicles: [],
  payments: [],
  notifications: [],
});
const date = (v: unknown) =>
  v == null
    ? '—'
    : new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(Number(v) * 1000);
const money = (v: unknown) =>
  v == null
    ? '—'
    : new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
      }).format(Number(v));
const val = (v: unknown) => String(v ?? '—');
const paise = (f: FormData, k: string) => Math.round(Number(f.get(k)) * 100);
export function OwnerInbox() {
  const [username, setUsername] = useState(''),
    [password, setPassword] = useState(''),
    [rows, setRows] = useState<Row[]>([]),
    [overview, setOverview] = useState<Overview>(empty),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [signed, setSigned] = useState(false),
    [tab, setTab] = useState('Bookings'),
    [filter, setFilter] = useState('ALL'),
    [search, setSearch] = useState('');
  async function request(path: string, input?: Row) {
    const r = await fetch('/api/v1/admin/' + path, {
      cache: 'no-store',
      headers: { ...(input ? { 'Content-Type': 'application/json' } : {}) },
      ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}),
    });
    if (r.status === 401) {
      setSigned(false);
      setRows([]);
      setOverview(empty());
      throw new Error('Access denied. Sign in again.');
    }
    const data = await r.json();
    if (!r.ok)
      throw new Error(
        typeof data.error === 'string' ? data.error : 'Request failed.',
      );
    return data;
  }
  async function load() {
    const [b, o] = await Promise.all([
      request('bookings'),
      request('overview'),
    ]);
    setRows(b.bookings);
    setOverview(o);
    setSigned(true);
  }
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      await request('login', { username, password });
      setPassword('');
      await load();
      setMessage('Workspace loaded.');
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function action(input: Row) {
    setBusy(true);
    try {
      await request('actions', input);
      setMessage('Action saved.');
      try {
        await load();
      } catch {
        setMessage(
          'Action saved, but refresh failed. Reload before making another change.',
        );
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load().catch(() => {});
  }, []);
  const shown = rows.filter(
    (r) =>
      (filter === 'ALL' || r.status === filter) &&
      [r.public_reference, r.customer_name, r.pickup, r.destination].some((v) =>
        val(v).toLowerCase().includes(search.toLowerCase()),
      ),
  );
  const button = (label: string, fn: () => void) => (
    <button
      type="button"
      className="button button-outline"
      disabled={busy}
      onClick={fn}
    >
      {label}
    </button>
  );
  return (
    <section className="owner-workspace">
      {!signed ? (
        <form className="owner-card owner-login" onSubmit={login}>
          <h2>Owner sign-in</h2>
          <label>
            Username
            <input
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </label>
          <label>
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <button className="button button-gold" disabled={busy}>
            Sign in
          </button>
        </form>
      ) : (
        <>
          <div className="owner-toolbar">
            <strong>Owner workspace</strong>
            {button('Refresh', () => {
              setBusy(true);
              void load()
                .catch((e) => setMessage(String(e)))
                .finally(() => setBusy(false));
            })}
            {button('Sign out', () => {
              void request('logout', {})
                .then(() => {
                  setRows([]);
                  setOverview(empty());
                  setSigned(false);
                  setMessage('Signed out.');
                })
                .catch((e) => setMessage(String(e)));
            })}
          </div>
          <div className="owner-stats">
            {['PENDING', 'QUOTED', 'CONFIRMED', 'IN_PROGRESS'].map((s) => (
              <div className="owner-card" key={s}>
                <small>{s.replaceAll('_', ' ')}</small>
                <h2>{rows.filter((r) => r.status === s).length}</h2>
              </div>
            ))}
          </div>
          <small>
            Counts reflect the latest {rows.length} requests loaded.
          </small>
          <nav aria-label="Workspace modules">
            {[
              'Bookings',
              'Booking additions',
              'Promotions',
              'Calendar',
              'Vehicles',
              'Payments',
              'Notifications',
              'Packages',
              'Photography',
              'Portfolio',
              'Reviews',
              'Inquiries',
            ].map((t) => (
              <button
                key={t}
                className={
                  'button ' + (tab === t ? 'button-gold' : 'button-outline')
                }
                aria-pressed={tab === t}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </nav>
          {tab === 'Bookings' && (
            <>
              <div className="owner-grid owner-card">
                <label>
                  Search requests
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Reference, customer or route"
                  />
                </label>
                <label>
                  Status
                  <select
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    {[
                      'ALL',
                      'PENDING',
                      'QUOTED',
                      'CONFIRMED',
                      'IN_PROGRESS',
                      'COMPLETED',
                      'REJECTED',
                      'CANCELLED',
                    ].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
              </div>
              {shown.length === 0 && <p>No matching requests.</p>}
              {shown.map((r) => (
                <article className="owner-card" key={val(r.id)}>
                  <div className="owner-toolbar">
                    <div>
                      <small>{val(r.public_reference)}</small>
                      <h2>
                        {val(r.pickup)} → {val(r.destination)}
                      </h2>
                    </div>
                    <strong className="owner-status">{val(r.status)}</strong>
                  </div>
                  <div className="owner-grid">
                    {[
                      ['Customer', r.customer_name],
                      ['Phone', r.customer_phone],
                      ['Email', r.customer_email],
                      ['Passengers', r.passengers],
                      ['Pickup (IST)', date(r.requested_start)],
                      ['Original return (IST)', date(r.requested_end)],
                      ['Scheduled return (IST)', date(r.scheduled_end)],
                      ['Actual completion (IST)', date(r.actual_completion)],
                      [
                        'Assigned vehicle',
                        r.vehicle_name
                          ? val(r.vehicle_name) + ' · ' + val(r.vehicle_id)
                          : '—',
                      ],
                      ['Vehicle occupancy ends (IST)', date(r.available_after)],
                      ['Package', r.package_title],
                      ['Listed package fare', money(r.package_price_inr)],
                      [
                        'Package changes',
                        r.package_title
                          ? r.package_customized
                            ? 'Review requested changes'
                            : 'Standard package'
                          : '—',
                      ],
                      ['Original itinerary', r.package_itinerary],
                      ['Requirements', r.special_requirements],
                      ['Latest fare', money(r.latest_quote_inr)],
                      ['Requested advance', money(r.advance_inr)],
                      ['Quotation response', r.quote_status],
                    ].map(([k, v]) => (
                      <div key={val(k)}>
                        <small>{val(k)}</small>
                        <p>{val(v)}</p>
                      </div>
                    ))}
                  </div>
                  {['PENDING', 'QUOTED'].includes(val(r.status)) && (
                    <form
                      className="owner-grid owner-action"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        if (paise(f, 'advance') > paise(f, 'total')) {
                          setMessage('Advance cannot exceed fare.');
                          return;
                        }
                        void action({
                          action: 'quote',
                          id: r.id,
                          totalPaise: paise(f, 'total'),
                          advancePaise: paise(f, 'advance'),
                        });
                      }}
                    >
                      <label>
                        Total fare (INR)
                        <input
                          name="total"
                          type="number"
                          min="1"
                          step="0.01"
                          defaultValue={Number(r.latest_quote_inr) || undefined}
                          required
                        />
                      </label>
                      <label>
                        Requested advance (INR)
                        <input
                          name="advance"
                          type="number"
                          min="0"
                          step="0.01"
                          defaultValue={Number(r.advance_inr) || 0}
                          required
                        />
                      </label>
                      <button className="button button-gold" disabled={busy}>
                        Issue 24-hour quotation
                      </button>
                      <small>
                        Email queued when a customer email is available.
                      </small>
                    </form>
                  )}
                  {r.status === 'QUOTED' && (
                    <form
                      className="owner-grid owner-action"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void action({
                          action: 'confirm',
                          id: r.id,
                          accepted: f.has('accepted'),
                          vehicleId: f.get('vehicleId'),
                          repositionMinutes: Number(f.get('minutes')),
                        });
                      }}
                    >
                      <label>
                        Vehicle
                        <select name="vehicleId" required>
                          {overview.vehicles
                            .filter((v) => v.status === 'ACTIVE')
                            .map((v) => (
                              <option key={val(v.id)} value={val(v.id)}>
                                {val(v.display_name)} · {val(v.id)}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Additional repositioning minutes
                        <input
                          name="minutes"
                          type="number"
                          min="0"
                          step="1"
                          required
                        />
                      </label>
                      <label className="owner-check">
                        <input name="accepted" type="checkbox" required />{' '}
                        Customer accepted quotation (online or offline)
                      </label>
                      <button className="button button-gold" disabled={busy}>
                        Confirm reservation
                      </button>
                    </form>
                  )}
                  {['CONFIRMED', 'IN_PROGRESS'].includes(val(r.status)) &&
                    r.scheduled_end != null && (
                      <form
                        className="owner-grid owner-action"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const f = new FormData(e.currentTarget);
                          const newEnd =
                            Date.parse(String(f.get('newEnd')) + ':00+05:30') /
                            1000;
                          if (
                            !Number.isFinite(newEnd) ||
                            newEnd <=
                              Math.max(
                                Number(r.scheduled_end),
                                Date.now() / 1000,
                              )
                          ) {
                            setMessage(
                              'Select a revised return after both the scheduled return and the current time.',
                            );
                            return;
                          }
                          if (
                            window.confirm(
                              'Extend this vehicle reservation? The original dates, fare and payments will remain unchanged.',
                            )
                          )
                            void action({
                              action: 'extend',
                              id: r.id,
                              expectedEnd: Number(r.scheduled_end),
                              newEnd,
                            });
                        }}
                      >
                        <label>
                          New return date and time (IST)
                          <input name="newEnd" type="datetime-local" required />
                        </label>
                        <button
                          className="button button-outline"
                          disabled={busy}
                        >
                          Extend reservation
                        </button>
                        <small>
                          Additional duration is reserved only if no vehicle
                          conflict exists. Agree on any fare changes separately.
                        </small>
                      </form>
                    )}
                  {['QUOTED', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(
                    val(r.status),
                  ) && (
                    <form
                      className="owner-grid owner-action"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        if (window.confirm('Record money actually received?'))
                          void action({
                            action: 'payment',
                            id: r.id,
                            amountPaise: paise(f, 'amount'),
                            method: f.get('method'),
                          });
                      }}
                    >
                      <label>
                        Amount actually received (INR)
                        <input
                          name="amount"
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                        />
                      </label>
                      <label>
                        Method
                        <select name="method">
                          {['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'].map(
                            (m) => (
                              <option key={m}>{m}</option>
                            ),
                          )}
                        </select>
                      </label>
                      <button className="button button-outline" disabled={busy}>
                        Record receipt
                      </button>
                    </form>
                  )}
                  <div className="owner-toolbar">
                    {(r.status === 'PENDING' || r.status === 'QUOTED'
                      ? ['REJECTED', 'CANCELLED']
                      : r.status === 'CONFIRMED'
                        ? ['CANCELLED', 'IN_PROGRESS']
                        : r.status === 'IN_PROGRESS'
                          ? ['COMPLETED']
                          : []
                    ).map((to) => (
                      <button
                        key={to}
                        className="button button-outline"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              to === 'COMPLETED'
                                ? 'Record actual completion now and release the remaining vehicle slot after its turnaround and repositioning buffer?'
                                : `Change status to ${to}?`,
                            )
                          )
                            void action({ action: 'transition', id: r.id, to });
                        }}
                      >
                        {
                          (
                            {
                              REJECTED: 'Reject request',
                              CANCELLED: 'Cancel booking',
                              IN_PROGRESS: 'Start trip',
                              COMPLETED: 'Complete trip',
                            } as Record<string, string>
                          )[to]
                        }
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </>
          )}
          {tab === 'Promotions' && <PromotionManager />}
          {tab === 'Booking additions' && <OwnerBookingAdditions />}
          {tab === 'Calendar' && (
            <>
              <h2>Vehicle occupancy (IST)</h2>
              <form
                className="owner-card owner-grid"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const start =
                      Date.parse(String(f.get('start')) + '+05:30') / 1000,
                    end = Date.parse(String(f.get('end')) + '+05:30') / 1000;
                  if (!(end > start)) {
                    setMessage('End must follow start.');
                    return;
                  }
                  void action({
                    action: 'block',
                    category: f.get('category'),
                    vehicleId: f.get('vehicleId'),
                    start,
                    end,
                  });
                }}
              >
                <label>
                  Start (IST)
                  <input name="start" type="datetime-local" required />
                </label>
                <label>
                  End (IST)
                  <input name="end" type="datetime-local" required />
                </label>
                <label>
                  Vehicle
                  <select name="vehicleId" required>
                    {overview.vehicles
                      .filter((v) => v.status === 'ACTIVE')
                      .map((v) => (
                        <option key={val(v.id)} value={val(v.id)}>
                          {val(v.display_name)} · {val(v.id)}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Block type
                  <select name="category">
                    <option>MAINTENANCE</option>
                    <option>OWNER_BLOCK</option>
                  </select>
                </label>
                <button className="button button-gold" disabled={busy}>
                  Block vehicle
                </button>
              </form>
              <FleetCalendar refreshSignal={overview} />
            </>
          )}
          {[
            'Vehicles',
            'Packages',
            'Photography',
            'Reviews',
            'Inquiries',
          ].includes(tab) && <AdminModules key={tab} mode={tab} />}
          {tab === 'Portfolio' && <PortfolioManager />}
          {tab === 'Payments' && (
            <>
              <h2>Recent offline payment records</h2>
              <p>
                Record receipts from the booking card. Refund and reversal
                controls are not yet connected.
              </p>
              {overview.payments.map((r) => (
                <div className="owner-card" key={val(r.id)}>
                  <strong>
                    {money(Number(r.amount_paise) / 100)} · {val(r.kind)}
                  </strong>
                  <p>
                    {val(r.public_reference)} · {val(r.method)} ·{' '}
                    {date(r.recorded_at)}
                  </p>
                </div>
              ))}
              {!overview.payments.length && <p>No payment records.</p>}
            </>
          )}
          {tab === 'Notifications' && (
            <>
              <h2>Recent owner and customer email delivery</h2>
              {overview.notifications.map((r, i) => (
                <div className="owner-card" key={i}>
                  <strong>
                    {val(r.event_type)} · {val(r.status)}
                  </strong>
                  <p>
                    {val(r.public_reference)} · {val(r.attempt_count)} attempts
                    · {date(r.created_at)}
                  </p>
                  <small>{val(r.error_category)}</small>
                </div>
              ))}
              {!overview.notifications.length && (
                <p>No notification records.</p>
              )}
            </>
          )}
        </>
      )}
      <p className="owner-message" role="status">
        {message}
      </p>
    </section>
  );
}
