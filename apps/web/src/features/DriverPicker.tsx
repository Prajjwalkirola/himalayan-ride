import { useEffect, useState } from 'react';

type Driver = { id: string; name: string; phone: string; status: string };
export function DriverPicker({
  bookingId,
  vehicleId,
  minutes,
  preferred,
  value,
  onChange,
  disabled,
  refreshSignal,
}: {
  bookingId: string;
  vehicleId: string;
  minutes: number;
  preferred?: string | null | undefined;
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
  refreshSignal?: unknown;
}) {
  const [data, setData] = useState<{ key: string; drivers: Driver[] } | null>(
    null,
  );
  const [error, setError] = useState('');
  const key = bookingId + ':' + vehicleId + ':' + minutes;
  useEffect(() => {
    if (!vehicleId) return;
    let stop = false;
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      try {
        const q = new URLSearchParams({
          bookingId,
          vehicleId,
          repositionMinutes: String(minutes),
        });
        const response = await fetch(
          '/api/v1/admin/assignment-availability?' + q,
          { cache: 'no-store', signal },
        );
        if (!response.ok) throw Error('Cannot check driver availability.');
        const result = (await response.json()) as { drivers: Driver[] };
        if (!Array.isArray(result.drivers))
          throw Error('Invalid driver response.');
        if (!stop && !signal.aborted) {
          setData({ key, drivers: result.drivers });
          setError('');
        }
      } catch {
        if (!stop && !signal.aborted) {
          setData(null);
          setError('Driver availability unavailable. Refresh the booking.');
        }
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 20000);
    return () => {
      stop = true;
      controller?.abort();
      clearInterval(timer);
    };
  }, [bookingId, vehicleId, minutes, key, refreshSignal]);
  const current = data?.key === key ? data.drivers : null;
  useEffect(() => {
    if (!current || !vehicleId) {
      if (value) onChange('');
      return;
    }
    if (
      value &&
      current.some((d) => d.id === value && d.status === 'AVAILABLE')
    )
      return;
    const next =
      preferred &&
      current.some((d) => d.id === preferred && d.status === 'AVAILABLE')
        ? preferred
        : '';
    if (next !== value) onChange(next);
  }, [current, preferred, value, onChange, vehicleId]);
  return (
    <div className="assignment-availability">
      <label>
        Assign driver
        <select
          required
          value={
            current?.some((d) => d.id === value && d.status === 'AVAILABLE')
              ? value
              : ''
          }
          disabled={
            disabled ||
            !current ||
            !current.some((d) => d.status === 'AVAILABLE')
          }
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Select an available driver</option>
          {current?.map((d) => (
            <option key={d.id} value={d.id} disabled={d.status !== 'AVAILABLE'}>
              {d.status === 'AVAILABLE' ? '✓' : '🔒'} {d.name} · {d.phone}
              {d.id === preferred ? ' · Preferred' : ''} —{' '}
              {d.status === 'AVAILABLE'
                ? 'Available'
                : d.status === 'INACTIVE'
                  ? 'Inactive'
                  : 'Reserved or blocked'}
            </option>
          ))}
        </select>
      </label>
      {!vehicleId ? (
        <small>Select a vehicle first.</small>
      ) : error ? (
        <p>{error}</p>
      ) : !current ? (
        <small>Checking driver availability…</small>
      ) : (
        <>
          <ul className="assignment-vehicles">
            {current.map((d) => (
              <li
                key={d.id}
                className={
                  d.status === 'AVAILABLE'
                    ? 'assignment-available'
                    : 'assignment-locked'
                }
              >
                <span>
                  {d.name}
                  {d.id === preferred ? ' · Preferred' : ''}
                </span>
                <strong>
                  {d.status === 'AVAILABLE'
                    ? '✓ Available'
                    : d.status === 'INACTIVE'
                      ? '🔒 Inactive'
                      : '🔒 Reserved or blocked'}
                </strong>
              </li>
            ))}
          </ul>
          {!current.some((d) => d.status === 'AVAILABLE') && (
            <p>
              No available driver for the trip. Add an active driver or resolve
              the conflict in Drivers.
            </p>
          )}
        </>
      )}
    </div>
  );
}

export function ReplaceDriver({
  bookingId,
  vehicleId,
  driverId,
  busy,
  onSave,
}: {
  bookingId: string;
  vehicleId: string;
  driverId: string;
  busy: boolean;
  onSave: (id: string) => void;
}) {
  const [selected, setSelected] = useState('');
  return (
    <form
      className="owner-grid owner-action"
      onSubmit={(e) => {
        e.preventDefault();
        if (selected && !busy) onSave(selected);
      }}
    >
      <DriverPicker
        bookingId={bookingId}
        vehicleId={vehicleId}
        minutes={0}
        preferred={driverId}
        value={selected}
        onChange={setSelected}
        disabled={busy}
      />
      <button className="button button-outline" disabled={busy || !selected}>
        {driverId
          ? 'Update assigned driver'
          : 'Assign driver to existing booking'}
      </button>
      <small>
        Save to send the current driver’s work contact and vehicle registration
        to this customer.
      </small>
    </form>
  );
}
