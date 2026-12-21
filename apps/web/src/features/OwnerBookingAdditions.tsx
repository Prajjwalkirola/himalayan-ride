import { useEffect, useState, type SubmitEvent } from 'react';
import type { BookingAddition } from './BookingAdditions';

type Row = BookingAddition & {
  booking_id: string;
  public_reference: string;
  booking_status: string;
  pickup: string;
  destination: string;
  mail_status: string;
};

export function OwnerBookingAdditions() {
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  async function load() {
    setLoading(true);
    try {
      const r = await fetch('/api/v1/admin/booking-additions', {
        cache: 'no-store',
      });
      if (!r.ok) {
        setRows([]);
        throw Error(
          r.status === 401
            ? 'Sign in again.'
            : 'Unable to load addition requests.',
        );
      }
      const data = await r.json();
      setRows(data.additions);
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : 'Unable to load addition requests.',
      );
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function review(e: SubmitEvent<HTMLFormElement>, row: Row) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch('/api/v1/admin/booking-additions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: row.booking_id,
          id: row.id,
          status: f.get('status'),
          response: f.get('response'),
        }),
      });
      if (!r.ok)
        throw Error(
          r.status === 401
            ? 'Sign in again.'
            : 'Unable to save response. Refresh and retry.',
        );
      setMessage('Response saved. The customer can view it in their booking.');
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Unable to save response.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="owner-workspace">
      <div className="owner-toolbar">
        <h2>Booking additions</h2>
        <button
          className="button button-outline"
          type="button"
          disabled={loading || busy}
          onClick={() => void load()}
        >
          Refresh requests
        </button>
      </div>
      <p>
        Review customer additions separately. Respond here, then agree and
        arrange any fare, schedule or reservation changes through the usual
        booking process.
      </p>
      {loading ? (
        <p role="status">Loading requests…</p>
      ) : rows.length === 0 ? (
        <p>No addition requests.</p>
      ) : (
        rows.map((row) => (
          <article key={row.booking_id + row.id} className="owner-card">
            <small>
              {row.public_reference} · {row.booking_status}
            </small>
            <h3>
              {row.pickup} → {row.destination}
            </h3>
            <p>
              <strong>Requested:</strong> {row.details}
            </p>
            <span className="owner-status">{row.status}</span>
            <small>Email notification: {row.mail_status}</small>
            {row.status === 'PENDING' ? (
              <form
                className="addition-form"
                onSubmit={(e) => void review(e, row)}
              >
                <label>
                  Reply to customer
                  <textarea
                    name="response"
                    rows={3}
                    required
                    minLength={3}
                    maxLength={500}
                  />
                </label>
                <label>
                  Review result
                  <select name="status">
                    <option value="REVIEWED">
                      Responded — arrangements to be agreed
                    </option>
                    <option value="DECLINED">Decline addition</option>
                  </select>
                </label>
                <button
                  type="submit"
                  className="button button-gold"
                  disabled={busy}
                >
                  Save response
                </button>
              </form>
            ) : (
              <p>
                <strong>Your response:</strong> {row.owner_response}
              </p>
            )}
          </article>
        ))
      )}
      <p role="status">{message}</p>
    </section>
  );
}
