import { useRef, useState, type SubmitEvent } from 'react';

export type BookingAddition = {
  id: string;
  details: string;
  status: 'PENDING' | 'REVIEWED' | 'DECLINED';
  created_at: number;
  owner_response: string | null;
  reviewed_at: number | null;
};

export type AdditionData = {
  additions: BookingAddition[];
  canRequestAddition: boolean;
};

const stateLabel = {
  PENDING: 'Awaiting owner review',
  REVIEWED: 'Owner responded',
  DECLINED: 'Declined',
};

export function BookingAdditions({
  data,
  onUpdate,
}: {
  data: AdditionData;
  onUpdate: (data: AdditionData) => void;
}) {
  const [details, setDetails] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ id: string; details: string } | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = details.trim();
    if (busy || !data.canRequestAddition || text.length < 3) return;
    if (attempt.current?.details !== text)
      attempt.current = { id: crypto.randomUUID(), details: text };
    const params = new URLSearchParams(location.hash.slice(1));
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch('/api/v1/bookings/track', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference: params.get('reference'),
          token: params.get('token'),
          action: 'request-addition',
          requestId: attempt.current.id,
          details: text,
        }),
      });
      const result = await r.json();
      if (!r.ok)
        throw Error(
          typeof result.error === 'string'
            ? result.error
            : 'Unable to send your request.',
        );
      onUpdate(result.data);
      setDetails('');
      attempt.current = null;
      setMessage(
        'Addition requested. Check this booking for the owner’s response.',
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Unable to send your request.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="owner-card" aria-labelledby="booking-additions-heading">
      <h2 id="booking-additions-heading">Add to your booking</h2>
      <p>
        Request extra stops, sightseeing, photography or other services for this
        booking. Your existing fare, dates and vehicle remain unchanged until
        arrangements are confirmed separately.
      </p>
      {data.canRequestAddition ? (
        <form className="addition-form" onSubmit={submit}>
          <label>
            What would you like to add?
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={4}
              value={details}
              placeholder="e.g. Add a visit to Kainchi Dham after Nainital"
              onChange={(e) => setDetails(e.target.value)}
              disabled={busy}
            />
          </label>
          <button
            className="button button-gold"
            disabled={busy || details.trim().length < 3}
            type="submit"
          >
            {busy ? 'Sending…' : 'Request addition'}
          </button>
        </form>
      ) : (
        <p>
          New additions cannot be requested for this booking now. Contact Laadli
          Travels if you need help.
        </p>
      )}
      <p role="status">{message}</p>
      {data.additions.length > 0 && (
        <div className="addition-history">
          <h3>Your addition requests</h3>
          {data.additions.map((a) => (
            <article key={a.id} className="addition-record">
              <strong>{stateLabel[a.status]}</strong>
              <p>{a.details}</p>
              {a.owner_response && (
                <p>
                  <strong>Owner response:</strong> {a.owner_response}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
