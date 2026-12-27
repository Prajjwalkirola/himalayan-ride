import { useEffect, useState } from 'react';
import './fleet-calendar.css';

type Slot = {
  id: string;
  category: string;
  booking_status: string | null;
  public_reference: string | null;
  occupied_start: number;
  scheduled_end: number;
  occupied_end: number;
  turnaround_minutes: number;
  reposition_minutes: number;
};
type Vehicle = {
  id: string;
  display_name: string;
  registration_number?: string | null;
  preferred_driver_name?: string | null;
  currentStatus: string;
  passenger_capacity: number | null;
  current_id: string | null;
  current_reference: string | null;
  current_category: string | null;
  current_scheduled_end: number | null;
  current_actual_completion: number | null;
  current_occupied_end: number | null;
  nextAvailable: number | null;
  last_reference: string | null;
  last_scheduled_end: number | null;
  last_actual_completion: number | null;
  upcomingCount: number;
  upcoming: Slot[];
};
type Calendar = { asOf: number; vehicles: Vehicle[] };
const date = (n: number | null) =>
  n == null
    ? '—'
    : new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(n * 1000);
const label = (s: string | null) => (s ?? '—').replaceAll('_', ' ');

export function FleetCalendar({ refreshSignal }: { refreshSignal: unknown }) {
  const [data, setData] = useState<Calendar | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [vehicle, setVehicle] = useState('');
  useEffect(() => {
    let live = true;
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      try {
        const r = await fetch('/api/v1/admin/fleet', {
          cache: 'no-store',
          signal,
        });
        if (!r.ok)
          throw new Error(
            r.status === 401
              ? 'Session expired. Sign in again.'
              : 'Could not load fleet availability.',
          );
        const result = (await r.json()) as Calendar;
        if (live && !signal.aborted) {
          setData(result);
          setError('');
        }
      } catch (e) {
        if (live && !signal.aborted) {
          setData(null);
          setError(e instanceof Error ? e.message : 'Fleet unavailable.');
        }
      }
    }
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 60000);
    return () => {
      live = false;
      controller?.abort();
      clearInterval(timer);
    };
  }, [refreshSignal, revision]);
  const shown =
    data?.vehicles.filter((v) => vehicle === '' || v.id === vehicle) ?? [];
  return (
    <section
      className="fleet-calendar"
      aria-label="Vehicle-wise booking calendar"
    >
      <div className="owner-toolbar">
        <div>
          <h2>Fleet availability</h2>
          {data && (
            <small>As of {date(data.asOf)} IST · refreshes every minute</small>
          )}
        </div>
        <button
          type="button"
          className="button button-outline"
          onClick={() => setRevision((r) => r + 1)}
        >
          Refresh fleet
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading fleet schedule…</p>}
      {data && (
        <>
          <label>
            Filter vehicle
            <select
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value)}
            >
              <option value="">All vehicles</option>
              {data.vehicles.map((v) => (
                <option value={v.id} key={v.id}>
                  {v.display_name} ·{' '}
                  {v.registration_number ?? 'Registration missing'}
                </option>
              ))}
            </select>
          </label>
          {!shown.length && (
            <p>No vehicles to display. Add a verified vehicle in Vehicles.</p>
          )}
          {shown.map((v) => (
            <article className="owner-card fleet-vehicle" key={v.id}>
              <div className="owner-toolbar">
                <div>
                  <h3>
                    {v.display_name} ·{' '}
                    {v.registration_number ?? 'Registration missing'}
                  </h3>
                  {v.preferred_driver_name && (
                    <small>Preferred driver: {v.preferred_driver_name}</small>
                  )}
                  <small>
                    Vehicle ID: {v.id} · {v.passenger_capacity ?? '—'}{' '}
                    passengers
                  </small>
                </div>
                <strong
                  className={
                    'fleet-state ' +
                    (v.currentStatus === 'OVERDUE'
                      ? 'fleet-overdue'
                      : v.currentStatus === 'AVAILABLE'
                        ? 'fleet-available'
                        : '')
                  }
                >
                  {label(v.currentStatus)}
                </strong>
              </div>
              <div className="fleet-summary">
                <div>
                  <small>Next available (projected)</small>
                  <strong>
                    {v.nextAvailable == null
                      ? 'Not available / not known'
                      : v.nextAvailable <= data.asOf
                        ? 'Available now'
                        : date(v.nextAvailable) + ' IST'}
                  </strong>
                </div>
                <div>
                  <small>Current booking or block</small>
                  <strong>
                    {v.current_reference ??
                      (v.current_id ? label(v.current_category) : 'None')}
                  </strong>
                </div>
                <div>
                  <small>Scheduled completion</small>
                  <strong>{date(v.current_scheduled_end)}</strong>
                </div>
                <div>
                  <small>Actual completion</small>
                  <strong>{date(v.current_actual_completion)}</strong>
                </div>
              </div>
              {v.currentStatus === 'OVERDUE' && (
                <p className="fleet-alert">
                  This trip has passed its scheduled completion. Extend or
                  complete it before accepting another reservation for this
                  vehicle.
                </p>
              )}
              {v.last_actual_completion != null && (
                <div className="fleet-last">
                  <strong>Last completed trip</strong>
                  <p>
                    {v.last_reference} · Scheduled: {date(v.last_scheduled_end)}{' '}
                    · Actual: {date(v.last_actual_completion)}
                  </p>
                </div>
              )}
              <h4>Upcoming bookings and blocks</h4>
              {!v.upcoming.length ? (
                <p>No upcoming reservations.</p>
              ) : (
                <ol className="fleet-slots">
                  {v.upcoming.map((r) => (
                    <li key={r.id}>
                      <div>
                        <strong>
                          {r.public_reference ?? label(r.category)}
                        </strong>
                        <small>{label(r.booking_status ?? r.category)}</small>
                      </div>
                      <div>
                        <small>Pickup / block start</small>
                        <span>{date(r.occupied_start)}</span>
                      </div>
                      <div>
                        <small>Scheduled end</small>
                        <span>{date(r.scheduled_end)}</span>
                      </div>
                      <div>
                        <small>Occupied until</small>
                        <span>{date(r.occupied_end)}</span>
                        <small>
                          {r.turnaround_minutes} min turnaround ·{' '}
                          {r.reposition_minutes} min reposition
                        </small>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              {v.upcomingCount > v.upcoming.length && (
                <small>
                  Showing next {v.upcoming.length} of {v.upcomingCount} upcoming
                  records. Next available includes the entire schedule.
                </small>
              )}
            </article>
          ))}
        </>
      )}
    </section>
  );
}
