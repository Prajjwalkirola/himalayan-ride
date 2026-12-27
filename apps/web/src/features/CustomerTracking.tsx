import { BookingAdditions, type AdditionData } from './BookingAdditions';
import { PublicTurnstile } from './PublicTurnstile';
import { useEffect, useState } from 'react';
type Data = AdditionData & {
  booking: {
    public_reference: string;
    status: string;
    pickup: string;
    destination: string;
    requested_start: number;
    requested_end: number;
    scheduled_end?: number;
    actual_completion?: number | null;
    passengers: number;
    vehicle_name?: string | null;
    registration_number?: string | null;
    driver_name?: string | null;
    driver_phone?: string | null;
  };
  quote: null | {
    id: string;
    status: string;
    total_paise: number;
    advance_paise: number | null;
    expires_at: number;
  };
  payments: {
    kind: string;
    amount_paise: number;
    method: string;
    recorded_at: number;
  }[];
};
const money = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
    n / 100,
  );
const date = (n: number) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(n * 1000);
function downloadDocument(title: string, lines: string[]) {
  const clean = (s: string) =>
    s.replace(/[^\x20-\x7e]/g, ' ').replace(/[\\()]/g, '\\$&');
  const stream =
    'BT /F1 12 Tf 50 790 Td 18 TL ' +
    [title, ...lines]
      .map((s, i) => (i ? 'T* ' : '') + '(' + clean(s) + ') Tj')
      .join(' ') +
    ' ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
  });
  const start = pdf.length;
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF';
  const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = title.replace(/[^a-z0-9]+/gi, '-') + '.pdf';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function CustomerTracking() {
  const [data, setData] = useState<Data | null>(null),
    [message, setMessage] = useState('Loading booking…'),
    [busy, setBusy] = useState(false),
    [reviewBusy, setReviewBusy] = useState(false),
    [reviewSent, setReviewSent] = useState(false),
    [turnstileToken, setTurnstileToken] = useState(''),
    [verificationReset, setVerificationReset] = useState(0),
    [reviewMessage, setReviewMessage] = useState('');
  async function load(action?: string, quoteId?: string) {
    setBusy(true);
    try {
      const params = new URLSearchParams(location.hash.slice(1));
      const response = await fetch('/api/v1/bookings/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference: params.get('reference'),
          token: params.get('token'),
          action,
          quoteId,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 404) setData(null);
        throw new Error(
          typeof result.error === 'string'
            ? result.error
            : 'Tracking unavailable',
        );
      }
      setData(result.data);
      setMessage(action ? 'Response recorded. Await owner confirmation.' : '');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Tracking unavailable');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => clearInterval(timer);
  }, []);
  return (
    <section className="owner-workspace">
      <p role="status">{message}</p>
      {data && (
        <>
          <article className="owner-card">
            <small>{data.booking.public_reference}</small>
            <h2>
              {data.booking.pickup} → {data.booking.destination}
            </h2>
            <strong className="owner-status">
              {data.booking.status.replaceAll('_', ' ')}
            </strong>
            <p>
              {date(data.booking.requested_start)} –{' '}
              {date(data.booking.requested_end)} (original booking, IST)
            </p>
            {data.booking.scheduled_end != null &&
              data.booking.scheduled_end !== data.booking.requested_end && (
                <p>
                  Revised scheduled return: {date(data.booking.scheduled_end)}{' '}
                  (IST)
                </p>
              )}
            {data.booking.actual_completion != null && (
              <p>
                Actual completion: {date(data.booking.actual_completion)} (IST)
              </p>
            )}
            <p>{data.booking.passengers} passengers</p>
            {data.booking.vehicle_name &&
              ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(
                data.booking.status,
              ) && (
                <div className="owner-card driver-details-panel">
                  <h3>Your vehicle and driver</h3>
                  <p>
                    <strong>Vehicle:</strong> {data.booking.vehicle_name}
                  </p>
                  {data.booking.registration_number && (
                    <p>
                      <strong>Registration number:</strong>{' '}
                      {data.booking.registration_number}
                    </p>
                  )}
                  {data.booking.status !== 'COMPLETED' &&
                    (data.booking.driver_name && data.booking.driver_phone ? (
                      <>
                        <p>
                          <strong>Driver:</strong> {data.booking.driver_name}
                        </p>
                        <p>
                          <strong>Driver phone:</strong>{' '}
                          {data.booking.driver_phone}
                        </p>
                        {/^\+[1-9]\d{7,14}$/.test(
                          data.booking.driver_phone,
                        ) && (
                          <a
                            className="button button-outline"
                            href={'tel:' + data.booking.driver_phone}
                          >
                            Call your driver
                          </a>
                        )}
                      </>
                    ) : (
                      <small>
                        Driver contact will be shared when assigned by Laadli
                        Travels.
                      </small>
                    ))}
                </div>
              )}
            <button
              className="button button-outline"
              disabled={busy}
              onClick={() => void load()}
            >
              Refresh status
            </button>
          </article>
          {data.quote && (
            <article className="owner-card">
              <h2>Quotation</h2>
              <button
                className="button button-outline"
                onClick={() =>
                  downloadDocument('Laadli Travels quotation', [
                    data.booking.public_reference,
                    'Quotation: ' + data.quote!.id,
                    'Status: ' + data.quote!.status,
                    'Fare INR ' + data.quote!.total_paise / 100,
                    'Requested advance INR ' +
                      (data.quote!.advance_paise ?? 0) / 100,
                    'Valid until ' + date(data.quote!.expires_at),
                  ])
                }
              >
                Download quotation PDF
              </button>
              <p>
                {money(data.quote.total_paise)} · Advance{' '}
                {money(data.quote.advance_paise ?? 0)}
              </p>
              <p>
                {data.quote.status} · Valid until {date(data.quote.expires_at)}
              </p>
              {data.booking.status === 'QUOTED' &&
                data.quote.status === 'ISSUED' &&
                data.quote.expires_at > Date.now() / 1000 && (
                  <>
                    <button
                      className="button button-gold"
                      disabled={busy}
                      onClick={() => void load('accept', data.quote?.id)}
                    >
                      Accept quotation
                    </button>
                    <button
                      className="button button-outline"
                      disabled={busy}
                      onClick={() => void load('decline', data.quote?.id)}
                    >
                      Decline quotation
                    </button>
                  </>
                )}
              <p>
                Acceptance does not confirm your reservation. Wait for owner
                confirmation.
              </p>
            </article>
          )}
          <BookingAdditions
            data={data}
            onUpdate={(updated) =>
              setData((current) =>
                current
                  ? {
                      ...current,
                      additions: updated.additions,
                      canRequestAddition: updated.canRequestAddition,
                    }
                  : null,
              )
            }
          />
          <article className="owner-card">
            <h2>Offline payment history</h2>
            {data.payments.length ? (
              data.payments.map((p, i) => (
                <p key={i}>
                  {p.kind} · {money(p.amount_paise)} · {p.method} ·{' '}
                  {date(p.recorded_at)}{' '}
                  <button
                    onClick={() =>
                      downloadDocument('Laadli Travels payment record', [
                        data.booking.public_reference,
                        p.kind,
                        'INR ' + p.amount_paise / 100,
                        p.method,
                        date(p.recorded_at),
                      ])
                    }
                  >
                    Download PDF
                  </button>
                </p>
              ))
            ) : (
              <p>No payments recorded.</p>
            )}
          </article>
        </>
      )}
      {data?.booking.status === 'COMPLETED' && !reviewSent && (
        <form
          className="owner-card"
          onSubmit={async (e) => {
            e.preventDefault();
            if (reviewBusy || !turnstileToken || reviewSent) return;
            setReviewBusy(true);
            const f = new FormData(e.currentTarget),
              params = new URLSearchParams(location.hash.slice(1));
            try {
              const r = await fetch('/api/v1/public/modules', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'review',
                  turnstileToken,
                  reference: params.get('reference'),
                  token: params.get('token'),
                  rating: Number(f.get('rating')),
                  body: f.get('body'),
                }),
              });
              setReviewMessage(
                r.ok
                  ? 'Review submitted for moderation.'
                  : 'Review could not be submitted.',
              );
              if (r.ok) setReviewSent(true);
            } catch {
              setReviewMessage('Review unavailable');
            } finally {
              setReviewBusy(false);
              setTurnstileToken('');
              setVerificationReset((n) => n + 1);
            }
          }}
        >
          <h2>Review your completed trip</h2>
          <label>
            Rating
            <select name="rating">
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            Review
            <textarea name="body" required maxLength={1500} />
          </label>
          <PublicTurnstile
            action="review"
            onToken={setTurnstileToken}
            reset={verificationReset}
          />
          <button
            className="button button-gold"
            disabled={reviewBusy || !turnstileToken}
          >
            Submit review
          </button>
        </form>
      )}
      <p role="status">{reviewMessage}</p>
      <a href="/find-booking">Recover tracking link</a> ·{' '}
      <a href="/contact">Contact Laadli Travels</a>
    </section>
  );
}
