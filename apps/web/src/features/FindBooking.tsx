import { useState, type SubmitEvent } from 'react';
import { PublicTurnstile } from './PublicTurnstile';

export function FindBooking() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const [reset, setReset] = useState(0);

  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !token) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/v1/public/modules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'recover',
          reference: String(f.get('reference') ?? '')
            .trim()
            .toUpperCase(),
          email: String(f.get('email') ?? '').trim(),
          turnstileToken: token,
        }),
      });
      if (!response.ok)
        throw Error(
          'Unable to send the link. Check your details and try again.',
        );
      setMessage(
        'If your details match an eligible booking, a private tracking link will be emailed to you.',
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Unable to send the link.',
      );
    } finally {
      setBusy(false);
      setToken('');
      setReset((n) => n + 1);
    }
  }

  return (
    <section className="owner-workspace">
      <p>
        Enter your booking reference and the email address used when booking.
        Open the private link you receive to view the booking, payment history
        and request additions to your trip.
      </p>
      <form
        className="owner-card owner-grid find-booking-form"
        onSubmit={submit}
      >
        <label>
          Booking reference
          <input
            name="reference"
            required
            maxLength={27}
            placeholder="HR-..."
            autoComplete="off"
          />
        </label>
        <label>
          Email
          <input
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="email"
          />
        </label>
        <label className="owner-check">
          <input type="checkbox" required />
          <span>
            I agree to the <a href="/privacy">privacy policy</a>.
          </span>
        </label>
        <PublicTurnstile action="recover" onToken={setToken} reset={reset} />
        <button
          className="button button-gold"
          type="submit"
          disabled={busy || !token}
        >
          {busy ? 'Sending link…' : 'Send tracking link'}
        </button>
        {message && <p role="status">{message}</p>}
      </form>
      <p>
        Already have your private tracking link? Open it directly. If you booked
        without an email address, <a href="/contact">contact Laadli Travels</a>.
      </p>
    </section>
  );
}
