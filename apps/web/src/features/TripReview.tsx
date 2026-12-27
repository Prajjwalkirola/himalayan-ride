import { useEffect, useRef, useState } from 'react';
import { Star, X } from 'lucide-react';
import { PublicTurnstile } from './PublicTurnstile';
import './review-gallery.css';
export type ReviewStatus = 'NOT_SUBMITTED' | 'SUBMITTED' | 'PUBLISHED';
export function TripReview({ status }: { status: ReviewStatus }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false),
    [sent, setSent] = useState(false),
    [busy, setBusy] = useState(false),
    [rating, setRating] = useState(0),
    [body, setBody] = useState(''),
    [consent, setConsent] = useState(false),
    [token, setToken] = useState(''),
    [reset, setReset] = useState(0),
    [message, setMessage] = useState('');
  useEffect(() => {
    const d = dialog.current;
    if (open && d && !d.open) d.showModal();
    else if (!open && d?.open) d.close();
  }, [open]);
  const submitted = sent || status === 'SUBMITTED' || status === 'PUBLISHED';
  return (
    <article className="owner-card">
      <h2>Review your completed trip</h2>
      {submitted ? (
        <p role="status">
          {status === 'PUBLISHED'
            ? 'Thank you! Your review has been published.'
            : 'Thank you! Your review has been submitted for moderation.'}
        </p>
      ) : (
        <>
          <p>Share your experience with other travellers.</p>
          <button
            type="button"
            className="button button-gold"
            onClick={() => {
              setToken('');
              setOpen(true);
            }}
          >
            Rate your trip
          </button>
        </>
      )}
      <dialog
        ref={dialog}
        className="trip-review-dialog"
        aria-labelledby="trip-review-title"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) setOpen(false);
        }}
        onClose={() => setOpen(false)}
      >
        <header>
          <h2 id="trip-review-title">How was your journey?</h2>
          <button
            type="button"
            aria-label="Close feedback form"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            <X />
          </button>
        </header>
        {open && (
          <form
            className="trip-review-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || !token || !consent || !rating || submitted) return;
              setBusy(true);
              setMessage('');
              const params = new URLSearchParams(location.hash.slice(1));
              try {
                const r = await fetch('/api/v1/public/modules', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'review',
                    turnstileToken: token,
                    reference: params.get('reference'),
                    token: params.get('token'),
                    rating,
                    body,
                    publishConsent: consent,
                  }),
                });
                if (!r.ok)
                  throw Error(
                    'Review could not be submitted. Please retry or refresh your booking status.',
                  );
                setSent(true);
                setOpen(false);
              } catch {
                setMessage(
                  'Review could not be submitted. Please retry or refresh your booking status.',
                );
              } finally {
                setBusy(false);
                setToken('');
                setReset((n) => n + 1);
              }
            }}
          >
            <fieldset className="trip-review-stars">
              <legend>Rating</legend>
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n}>
                  <input
                    type="radio"
                    name="rating"
                    value={n}
                    checked={rating === n}
                    required
                    aria-label={n + ' out of 5 stars'}
                    onChange={() => setRating(n)}
                  />
                  <Star
                    aria-hidden="true"
                    className={n <= rating ? 'selected' : ''}
                  />
                </label>
              ))}
            </fieldset>
            <label>
              Your review
              <textarea
                required
                minLength={3}
                maxLength={1500}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Tell us about your journey…"
              />
            </label>
            <label className="trip-review-consent">
              <input
                type="checkbox"
                required
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                I agree that my rating and review may be published after
                moderation. Please do not include private contact or booking
                details.
              </span>
            </label>
            <PublicTurnstile action="review" onToken={setToken} reset={reset} />
            <button
              type="submit"
              className="button button-gold"
              disabled={busy || !token || !consent || !rating}
            >
              {busy ? 'Submitting…' : 'Submit review'}
            </button>
            {message && <p role="alert">{message}</p>}
          </form>
        )}
      </dialog>
    </article>
  );
}
