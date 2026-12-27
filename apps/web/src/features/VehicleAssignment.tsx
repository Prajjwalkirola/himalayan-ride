import { useEffect, useState } from 'react';
import { maxIntervalMinutes } from '@himalayan/validation/reservation';
import './vehicle-assignment.css';
import { DriverPicker } from './DriverPicker';

type Vehicle = {
  id: string;
  name: string;
  status: string;
  registrationNumber?: string | null;
  preferredDriverId?: string | null;
};
const available = (vehicle: Vehicle) =>
  vehicle.status === 'AVAILABLE_FOR_REQUEST';
const labels: Record<string, string> = {
  AVAILABLE_FOR_REQUEST: 'Available',
  UNAVAILABLE: 'Occupied or blocked',
  MAINTENANCE: 'Maintenance',
  INACTIVE: 'Not active',
  CAPACITY_UNCONFIRMED: 'Capacity not verified',
  CAPACITY_EXCEEDED: 'Insufficient seats',
  REGISTRATION_REQUIRED: 'Registration number missing',
  CONFIGURATION_REQUIRED: 'Configuration required',
  INVALID_TIME_RANGE: 'Invalid or past trip dates',
  INVALID_PASSENGERS: 'Invalid passenger count',
  REPOSITIONING_REQUIRED: 'Repositioning required',
};
export function VehicleAssignment({
  bookingId,
  quoteAccepted,
  quoteExpiresAt,
  busy,
  refreshSignal,
  onConfirm,
}: {
  bookingId: string;
  quoteAccepted: boolean;
  quoteExpiresAt: number;
  busy: boolean;
  refreshSignal: unknown;
  onConfirm: (
    vehicleId: string,
    repositionMinutes: number,
    offlineAcceptance: boolean,
    driverId: string,
  ) => Promise<void>;
}) {
  const [minutes, setMinutes] = useState('');
  const [selected, setSelected] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [driverId, setDriverId] = useState('');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    vehicles: Vehicle[];
    error: string;
  } | null>(null);
  const valid = /^\d+$/.test(minutes) && Number(minutes) <= maxIntervalMinutes;
  const key = `${bookingId}:${minutes}:${revision}`;
  const current = result?.key === key ? result : null;
  const fleet = current?.vehicles ?? [];
  const selectedAvailable = fleet.some(
    (v) => v.id === selected && available(v),
  );
  useEffect(() => {
    if (!valid) return;
    let stopped = false;
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      try {
        const query = new URLSearchParams({
          bookingId,
          repositionMinutes: minutes,
        });
        const response = await fetch(
          '/api/v1/admin/assignment-availability?' + query,
          { cache: 'no-store', signal },
        );
        if (!response.ok)
          throw Error(
            response.status === 401
              ? 'Session expired. Sign in again.'
              : 'Could not check availability. Refresh and try again.',
          );
        const data = (await response.json()) as { vehicles: Vehicle[] };
        if (!Array.isArray(data.vehicles))
          throw Error('Invalid availability response.');
        if (!stopped && !signal.aborted) {
          setResult({ key, vehicles: data.vehicles, error: '' });
          setSelected((old) =>
            data.vehicles.some((v) => v.id === old && available(v)) ? old : '',
          );
        }
      } catch (error) {
        if (!stopped && !signal.aborted) {
          setResult({
            key,
            vehicles: [],
            error:
              error instanceof Error
                ? error.message
                : 'Availability unavailable.',
          });
          setSelected('');
        }
      }
    }
    const initial = window.setTimeout(() => void load(), 250);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => {
      stopped = true;
      controller?.abort();
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [bookingId, minutes, valid, key, refreshSignal]);
  return (
    <form
      className="owner-grid owner-action"
      onSubmit={(event) => {
        event.preventDefault();
        if (
          busy ||
          !selectedAvailable ||
          !(quoteAccepted || accepted) ||
          !valid ||
          !driverId ||
          quoteExpiresAt <= Date.now() / 1000
        )
          return;
        void onConfirm(
          selected,
          Number(minutes),
          !quoteAccepted && accepted,
          driverId,
        ).finally(() => setRevision((n) => n + 1));
      }}
    >
      <label>
        Additional repositioning minutes
        <input
          type="number"
          min="0"
          max={maxIntervalMinutes}
          step="1"
          required
          value={minutes}
          onChange={(e) => {
            setMinutes(e.target.value);
            setSelected('');
            setDriverId('');
            setResult(null);
          }}
          disabled={busy}
        />
      </label>
      <label>
        Assign vehicle
        <select
          name="vehicleId"
          required
          value={selectedAvailable ? selected : ''}
          disabled={busy || !current || !fleet.some(available)}
          onChange={(e) => {
            setDriverId('');
            setSelected(e.target.value);
          }}
        >
          <option value="">Select an available vehicle</option>
          {fleet.map((v) => (
            <option key={v.id} value={v.id} disabled={!available(v)}>
              {available(v) ? '✓' : '🔒'} {v.name} ·{' '}
              {v.registrationNumber ?? 'Registration missing'} —{' '}
              {labels[v.status] ?? 'Unavailable'}
            </option>
          ))}
        </select>
      </label>
      <div className="assignment-availability" aria-live="polite">
        {!valid ? (
          <small>
            Enter repositioning minutes (0 if none) to check the full booking
            interval.
          </small>
        ) : !current ? (
          <small>Checking vehicle availability…</small>
        ) : current.error ? (
          <p>{current.error}</p>
        ) : (
          <>
            <ul className="assignment-vehicles">
              {fleet.map((v) => (
                <li
                  key={v.id}
                  className={
                    available(v) ? 'assignment-available' : 'assignment-locked'
                  }
                >
                  <span>
                    {v.name}{' '}
                    <small>
                      · {v.registrationNumber ?? 'Registration missing'}
                    </small>
                  </span>
                  <strong>
                    {available(v) ? '✓' : '🔒'}{' '}
                    {labels[v.status] ?? 'Unavailable'}
                  </strong>
                </li>
              ))}
            </ul>
            {!fleet.some(available) && (
              <p>
                No vehicle is available for this trip. Change the trip
                arrangements or resolve the conflicting reservation before
                confirming.
              </p>
            )}
          </>
        )}
        {valid && (
          <button
            type="button"
            className="button button-outline"
            disabled={busy}
            onClick={() => setRevision((n) => n + 1)}
          >
            Refresh availability
          </button>
        )}
      </div>
      <DriverPicker
        bookingId={bookingId}
        vehicleId={selectedAvailable ? selected : ''}
        minutes={Number(minutes)}
        preferred={fleet.find((v) => v.id === selected)?.preferredDriverId}
        value={driverId}
        onChange={setDriverId}
        disabled={busy}
        refreshSignal={revision}
      />
      {quoteAccepted ? (
        <p className="quote-response-accepted assignment-acceptance">
          ✓ Quotation acceptance recorded
        </p>
      ) : (
        <label className="owner-check">
          <input
            type="checkbox"
            required
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
            disabled={busy}
          />{' '}
          Customer accepted offline (phone or WhatsApp)
        </label>
      )}
      <button
        className="button button-gold"
        disabled={
          busy ||
          !valid ||
          !selectedAvailable ||
          !(quoteAccepted || accepted) ||
          !driverId ||
          quoteExpiresAt <= Date.now() / 1000
        }
      >
        Confirm reservation
      </button>
    </form>
  );
}
