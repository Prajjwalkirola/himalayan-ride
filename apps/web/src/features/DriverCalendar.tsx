import { useEffect, useState, type FormEvent } from 'react';
type Driver = { id: string; name: string; phone: string; active: number };
type Schedule = {
  driver_id: string;
  booking_id: string | null;
  start: number;
  end: number;
  service_end: number;
  booking_status: string;
  public_reference: string | null;
  vehicle_name: string | null;
  registration_number: string | null;
  block_id: string | null;
};
type Data = { drivers: Driver[]; schedule: Schedule[]; asOf: number };
const date = (n: number) =>
  new Date(n * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const inputDate = (v: FormDataEntryValue | null) =>
  Date.parse(String(v) + '+05:30') / 1000;
export function DriverCalendar() {
  const [data, setData] = useState<Data | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function load() {
    const r = await fetch('/api/v1/admin/drivers', { cache: 'no-store' });
    if (!r.ok) throw Error('Cannot load driver roster.');
    setData((await r.json()) as Data);
  }
  useEffect(() => {
    let ignore = false;
    const refresh = () =>
      void load().catch(() => {
        if (!ignore) setMessage('Unable to refresh drivers.');
      });
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      ignore = true;
      clearInterval(timer);
    };
  }, []);
  async function save(
    payload: Record<string, unknown>,
    form?: HTMLFormElement,
  ) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/admin/modules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!r.ok)
        throw Error(
          'Unable to save: check details, duplicate phone or scheduling conflict.',
        );
      await load();
      setMessage('Saved.');
      form?.reset();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  function driverForm(d?: Driver) {
    return (
      <form
        className="owner-card owner-grid"
        key={d?.id ?? 'new'}
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void save(
            {
              action: 'driver',
              id: d?.id,
              name: f.get('name'),
              phone: f.get('phone'),
              active: f.get('active') === 'on',
            },
            d ? undefined : e.currentTarget,
          );
        }}
      >
        <h3>{d ? 'Edit ' + d.name : 'Add driver'}</h3>
        <label>
          Driver name
          <input
            name="name"
            required
            minLength={2}
            maxLength={80}
            defaultValue={d?.name}
          />
        </label>
        <label>
          Authorized work mobile
          <input
            name="phone"
            type="tel"
            required
            defaultValue={d?.phone}
            placeholder="+91…"
          />
        </label>
        <label>
          <input
            name="active"
            type="checkbox"
            defaultChecked={d ? d.active === 1 : true}
          />{' '}
          Active
        </label>
        <button className="button button-gold" disabled={busy}>
          Save driver
        </button>
      </form>
    );
  }
  return (
    <section>
      <h2>Drivers</h2>
      <p>
        Manage drivers independently of vehicles. Preferred drivers can be
        chosen in Vehicles. Only available drivers can be assigned to a booking.
      </p>
      {message && <p role="status">{message}</p>}
      <button
        className="button button-outline"
        disabled={busy}
        onClick={() =>
          void load().catch(() => setMessage('Cannot refresh drivers.'))
        }
      >
        Refresh drivers
      </button>
      {driverForm()}
      {data && (
        <>
          <h2>Driver leave and blocks (IST)</h2>
          <form
            className="owner-card owner-grid"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void save(
                {
                  action: 'driver-block',
                  driverId: f.get('driverId'),
                  start: inputDate(f.get('start')),
                  end: inputDate(f.get('end')),
                },
                e.currentTarget,
              );
            }}
          >
            <label>
              Driver
              <select name="driverId" required>
                <option value="">Select driver</option>
                {data.drivers
                  .filter((d) => d.active)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Start (IST)
              <input name="start" type="datetime-local" required />
            </label>
            <label>
              End (IST)
              <input name="end" type="datetime-local" required />
            </label>
            <button disabled={busy} className="button button-gold">
              Block driver
            </button>
          </form>
          <h2>Driver availability</h2>
          {!data.drivers.length && <p>Add your first driver above.</p>}
          {data.drivers.map((d) => {
            const rows = data.schedule.filter((s) => s.driver_id === d.id);
            const current =
              rows.find((s) => s.booking_status === 'IN_PROGRESS') ??
              rows.find((s) => s.start <= data.asOf && s.end > data.asOf);
            const status = !d.active
              ? 'Inactive'
              : current?.booking_status === 'IN_PROGRESS'
                ? current.service_end <= data.asOf
                  ? 'On trip · overdue'
                  : 'On trip'
                : current?.booking_status === 'BLOCKED'
                  ? 'Blocked'
                  : current?.booking_status === 'COMPLETED'
                    ? 'Turnaround'
                    : current
                      ? 'Reserved'
                      : 'Available now';
            // Advance through adjoining intervals to calculate the first free instant.
            let next = data.asOf;
            for (const row of rows)
              if (row.start <= next && row.end > next) next = row.end;
            return (
              <article className="owner-card" key={d.id}>
                <h3>
                  {d.name} · {status}
                </h3>
                <p>{d.phone}</p>
                <p>
                  <strong>Next available:</strong>{' '}
                  {!d.active
                    ? 'Inactive'
                    : current?.booking_status === 'IN_PROGRESS' &&
                        current.service_end <= data.asOf
                      ? 'Unknown until completed or extended'
                      : date(next) + ' IST (projected)'}
                </p>
                {rows.length ? (
                  <ul>
                    {rows.map((s) => (
                      <li key={s.booking_id ?? s.block_id ?? String(s.start)}>
                        <strong>
                          {s.public_reference ?? 'Leave / block'} ·{' '}
                          {s.booking_status}
                        </strong>
                        <p>
                          {s.vehicle_name ?? ''} {s.registration_number ?? ''} ·{' '}
                          {date(s.start)} – {date(s.end)} IST (including buffer)
                        </p>
                        {s.block_id && (
                          <button
                            className="button button-outline"
                            disabled={busy}
                            onClick={() =>
                              void save({
                                action: 'driver-unblock',
                                id: s.block_id,
                              })
                            }
                          >
                            Release block
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No reserved trips or blocks.</p>
                )}
                {driverForm(d)}
              </article>
            );
          })}
        </>
      )}
    </section>
  );
}
