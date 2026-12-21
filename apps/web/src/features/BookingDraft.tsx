import { useEffect, useState, useRef, type FormEvent } from 'react';
import {
  businessDate,
  tripDraftKey,
  tripDraftSchema,
  tripTypes,
} from '@himalayan/validation';

export function BookingDraft({
  destinations,
}: {
  destinations: Record<string, string>;
}) {
  const [draft, setDraft] = useState({
    pickup: '',
    destination: '',
    date: '',
    passengers: '',
  });
  const [selectedPackage, setSelectedPackage] = useState<{
    id: string;
    title: string;
    pickup: string;
    duration: string;
    price_paise: number | null;
    auto_quote: number;
  } | null>(null);
  const [packageState, setPackageState] = useState<
    'none' | 'loading' | 'ready' | 'missing'
  >('none');
  const [service, setService] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState('');
  const [trackingLink, setTrackingLink] = useState('');
  const attempt = useRef<{ key: string; body: string } | null>(null);
  const siteKey = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY;
  const widget = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!enabled || !siteKey || !widget.current) return;
    type Turnstile = {
      render: (el: HTMLElement, options: Record<string, string>) => string;
      remove: (id: string) => void;
    };
    const w = window as unknown as { turnstile?: Turnstile };
    let id: string | undefined;
    const render = () => {
      if (w.turnstile && widget.current && !id)
        id = w.turnstile.render(widget.current, {
          sitekey: siteKey,
          action: 'booking',
        });
    };
    const timer = window.setInterval(render, 250);
    render();
    return () => {
      window.clearInterval(timer);
      if (id) w.turnstile?.remove(id);
    };
  }, [enabled, siteKey]);
  useEffect(() => {
    fetch('/api/v1/bookings/readiness')
      .then((r) => r.json())
      .then((r: { enabled?: boolean }) => setEnabled(r.enabled === true))
      .catch(() => setEnabled(false));
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      busy ||
      !enabled ||
      reference ||
      packageState === 'loading' ||
      packageState === 'missing'
    )
      return;
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) ?? '').trim();
    const phone = get('phone');
    const booking = {
      customerName: get('name'),
      customerPhone: /^[6-9]\d{9}$/.test(phone) ? '+91' + phone : phone,
      customerEmail: get('email') || undefined,
      pickup: draft.pickup,
      destination: draft.destination,
      tripType: get('type'),
      requestedStart:
        Date.parse(draft.date + 'T' + get('start') + ':00+05:30') / 1000,
      requestedEnd:
        Date.parse(get('endDate') + 'T' + get('endTime') + ':00+05:30') / 1000,
      passengers: Number(draft.passengers),
      specialRequirements: get('notes').replace(/\s+/g, ' ') || undefined,
      privacyPolicyVersion: '2026-12-10',
    };
    const packageId = selectedPackage?.id;
    const fingerprint = JSON.stringify({ booking, packageId });
    if (
      !attempt.current ||
      JSON.parse(attempt.current.body).fingerprint !== fingerprint
    )
      attempt.current = {
        key: crypto.randomUUID(),
        body: JSON.stringify({
          fingerprint,
          booking: {
            ...booking,
            privacyAcknowledgedAt: Math.floor(Date.now() / 1000),
          },
        }),
      };
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/v1/bookings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': attempt.current.key,
        },
        body: JSON.stringify({
          booking: JSON.parse(attempt.current.body).booking,
          packageId,
          token: get('cf-turnstile-response'),
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.reference)
        throw new Error(
          typeof result.error === 'string'
            ? result.error
            : 'Request could not be completed.',
        );
      setReference(result.reference);
      if (result.trackingToken)
        setTrackingLink(
          '/booking/track#' +
            new URLSearchParams({
              reference: result.reference,
              token: result.trackingToken,
            }).toString(),
        );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Request failed.');
    } finally {
      setBusy(false);
      (
        window as unknown as { turnstile?: { reset: () => void } }
      ).turnstile?.reset();
    }
  }
  const [minimumDate, setMinimumDate] = useState<string>();

  useEffect(() => {
    setMinimumDate(businessDate());
    const params = new URLSearchParams(window.location.search);
    setDraft((current) => ({
      ...current,
      pickup: params.get('pickup') || current.pickup,
      destination: params.get('destination') || current.destination,
      date: params.get('date') || current.date,
      passengers: params.get('passengers') || current.passengers,
    }));
    const selectedId = params.get('packageId');
    const requestedService = params.get('service');
    if (
      !selectedId &&
      requestedService &&
      ['sightseeing', 'outstation', 'transfers', 'family'].includes(
        requestedService,
      )
    ) {
      setService(requestedService);
    }
    if (selectedId) {
      setPackageState('loading');
      fetch('/api/v1/catalog', { cache: 'no-store' })
        .then(async (r) => {
          if (!r.ok) throw new Error('Catalog unavailable');
          const data = (await r.json()) as {
            packages?: {
              id: string;
              title: string;
              pickup: string;
              duration: string;
              price_paise: number | null;
              auto_quote: number;
            }[];
          };
          const pack = data.packages?.find((p) => p.id === selectedId);
          if (!pack) throw new Error('Package unavailable');
          setSelectedPackage(pack);
          setDraft((current) => ({
            ...current,
            destination: pack.title,
            pickup: pack.pickup || current.pickup,
          }));
          setPackageState('ready');
        })
        .catch(() => setPackageState('missing'));
    }
    const route = params.get('route');
    if (route && Object.hasOwn(destinations, route)) {
      setDraft((current) => ({
        ...current,
        destination: destinations[route] ?? '',
      }));
    }

    try {
      const saved = sessionStorage.getItem(tripDraftKey);
      sessionStorage.removeItem(tripDraftKey);
      if (saved) {
        const result = tripDraftSchema.safeParse(JSON.parse(saved));
        if (result.success) setDraft(result.data);
      }
    } catch {
      // An unavailable store or invalid draft leaves the editable fields intact.
    }
  }, [destinations]);

  const edit = (field: keyof typeof draft, value: string) =>
    setDraft((current) => ({ ...current, [field]: value }));

  return (
    <form className="booking-form" method="post" onSubmit={submit}>
      {packageState === 'loading' && (
        <p role="status">Loading selected package…</p>
      )}
      {packageState === 'missing' && (
        <p role="alert">
          This package is unavailable.{' '}
          <a href="/packages">Choose another package</a>.
        </p>
      )}
      {selectedPackage && (
        <section className="owner-card">
          <h2>{selectedPackage.title}</h2>
          <p>
            {selectedPackage.duration} ·{' '}
            {selectedPackage.price_paise === null
              ? 'Custom quotation'
              : new Intl.NumberFormat('en-IN', {
                  style: 'currency',
                  currency: 'INR',
                }).format(selectedPackage.price_paise / 100) + ' listed fare'}
          </p>
          <p>
            To request extra services or destinations after submitting this
            booking, use Find My Booking. Changes require owner review.
          </p>
          <a
            href={
              '/package-details?' +
              new URLSearchParams({ id: selectedPackage.id })
            }
          >
            Review package details
          </a>
        </section>
      )}
      <fieldset>
        <legend>
          {service === 'family'
            ? 'Family & group travel'
            : service === 'outstation'
              ? 'Outstation trip'
              : service === 'transfers'
                ? 'Airport or railway transfer'
                : service === 'sightseeing'
                  ? 'Local sightseeing'
                  : 'Trip details'}
        </legend>
        <div className="field-grid">
          <label>
            Pickup location
            <input
              value={draft.pickup}
              onChange={(event) => edit('pickup', event.target.value)}
              maxLength={120}
              autoComplete="off"
            />
          </label>
          <label>
            Destination
            <input
              value={draft.destination}
              onChange={(event) => edit('destination', event.target.value)}
              maxLength={120}
              autoComplete="off"
            />
          </label>
          <label>
            Trip type
            <select
              key={selectedPackage?.id || service || 'ride'}
              name="type"
              required
              defaultValue={
                selectedPackage
                  ? 'CUSTOM_TOUR'
                  : service === 'sightseeing'
                    ? 'LOCAL_SIGHTSEEING'
                    : service === 'transfers'
                      ? ''
                      : 'ONE_WAY'
              }
            >
              {service === 'transfers' && (
                <option value="" disabled>
                  Choose airport or railway
                </option>
              )}
              {tripTypes
                .filter(([value]) =>
                  service === 'transfers'
                    ? value === 'airport' || value === 'railway'
                    : service === 'outstation'
                      ? value === 'one-way' || value === 'round-trip'
                      : true,
                )
                .map(([value, label]) => (
                  <option
                    key={value}
                    value={
                      {
                        'one-way': 'ONE_WAY',
                        'round-trip': 'ROUND_TRIP',
                        sightseeing: 'LOCAL_SIGHTSEEING',
                        airport: 'AIRPORT_TRANSFER',
                        railway: 'RAILWAY_TRANSFER',
                        custom: 'CUSTOM_TOUR',
                      }[value]
                    }
                  >
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Passengers
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={99}
              step={1}
              value={draft.passengers}
              onChange={(event) => edit('passengers', event.target.value)}
            />
          </label>
          <label>
            Pickup date
            <input
              type="date"
              min={minimumDate}
              value={draft.date}
              onChange={(event) => edit('date', event.target.value)}
            />
          </label>
          <label>
            Pickup time
            <input type="time" name="start" required />
          </label>
          <label>
            Estimated trip end date
            <input
              type="date"
              name="endDate"
              min={draft.date || minimumDate}
              required
            />
          </label>
          <label>
            Estimated trip end time
            <input type="time" name="endTime" required />
          </label>
        </div>
        <p className="text-sm text-muted">
          Trip times use Indian Standard Time.
        </p>
      </fieldset>
      <fieldset
        disabled={
          !enabled ||
          !siteKey ||
          busy ||
          !!reference ||
          packageState === 'loading' ||
          packageState === 'missing'
        }
      >
        <legend>Contact details</legend>
        <div className="field-grid">
          <label>
            Full name
            <input name="name" autoComplete="name" required maxLength={120} />
          </label>
          <label>
            Mobile number
            <input name="phone" type="tel" autoComplete="tel" required />
          </label>
          <label>
            Email (optional)
            <input name="email" type="email" autoComplete="email" />
          </label>
          {!selectedPackage && (
            <label>
              Special requirements (optional)
              <textarea name="notes" rows={2} maxLength={500} />
            </label>
          )}
        </div>
        <label className="checkbox-row">
          <input type="checkbox" required /> I acknowledge the privacy policy.
        </label>
      </fieldset>
      {siteKey && <div ref={widget} />}
      {trackingLink && (
        <p>
          <a className="button button-outline" href={trackingLink}>
            Track your booking (save this private link)
          </a>
        </p>
      )}
      <p role="status">
        {reference
          ? `Request received: ${reference}. Await owner confirmation.`
          : message || (!enabled ? 'Online booking is not enabled.' : '')}
      </p>
      <button
        type="submit"
        className="button button-gold"
        disabled={
          !enabled ||
          !siteKey ||
          busy ||
          !!reference ||
          packageState === 'loading' ||
          packageState === 'missing'
        }
      >
        Request a booking
      </button>
    </form>
  );
}
