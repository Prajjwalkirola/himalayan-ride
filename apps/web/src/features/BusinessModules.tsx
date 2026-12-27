import { PublicTurnstile } from './PublicTurnstile';
import { useEffect, useState, type FormEvent } from 'react';
type Row = {
  id?: string;
  booking_id?: string;
  public_reference?: string;
  submitted_at?: number | null;
  display_name?: string;
  registration_number?: string;
  preferred_driver_id?: string;
  active?: number;
  manufacturer?: string;
  model?: string;
  status?: string;
  title?: string;
  description?: string;
  duration?: string;
  category?: string;
  season_label?: string;
  image_paths?: string;
  itinerary?: string;
  inclusions?: string;
  exclusions?: string;
  before_you_go?: string;
  pickup?: string;
  service?: string;
  name?: string;
  email?: string;
  phone?: string;
  venue?: string;
  notes?: string;
  body?: string;
  passenger_capacity?: number;
  turnaround_minutes?: number;
  hours?: number;
  advance_paise?: number;
  auto_quote?: number;
  published?: number;
  start?: number;
  end?: number;
  rating?: number;
  visible_from?: number | null;
  visible_until?: number | null;
  price_paise?: number | null;
};

type AdminData = {
  vehicles?: Row[];
  drivers?: Row[];
  packages?: Row[];
  photos?: Row[];
  reviews?: Row[];
  inquiries?: Row[];
};

type RequestPayload = Record<string, unknown>;
const fields = (e: FormEvent<HTMLFormElement>) =>
  Object.fromEntries(new FormData(e.currentTarget));
const stamp = (v: unknown) => Date.parse(String(v) + '+05:30') / 1000;
const date = (v?: number) =>
  typeof v === 'number' && Number.isFinite(v)
    ? new Date(v * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
    : 'Not available';
async function post(path: string, x: RequestPayload) {
  const r = await fetch('/api/v1/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(x),
  });
  const j = await r.json();
  if (!r.ok) throw Error(j.error || 'Request failed');
  return j;
}
export function PublicModules({
  mode,
  film = false,
}: {
  mode: string;
  film?: boolean;
}) {
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [turnstileToken, setTurnstileToken] = useState(''),
    [verificationReset, setVerificationReset] = useState(0),
    [photoService, setPhotoService] = useState(
      film ? 'Travel film' : 'Travel photography',
    );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !turnstileToken) return;
    const f = fields(e);
    setBusy(true);
    try {
      await post('public/modules', {
        ...f,
        service: f.service === 'Custom service' ? f.customService : f.service,
        action: mode,
        turnstileToken,
        start: stamp(f.start),
        end: stamp(f.end),
      });
      setMessage(
        mode === 'recover'
          ? 'If details match, a tracking link will be emailed.'
          : 'Request received. Await owner response.',
      );
    } catch (err) {
      setMessage(String(err));
    } finally {
      setBusy(false);
      setTurnstileToken('');
      setVerificationReset((n) => n + 1);
    }
  }
  return (
    <section className="owner-workspace">
      <form className="owner-card owner-grid" onSubmit={submit}>
        {mode === 'recover' ? (
          <label>
            Booking reference
            <input name="reference" required />
          </label>
        ) : (
          <label>
            Name
            <input name="name" required maxLength={200} />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" required />
        </label>
        {mode === 'photo' && (
          <>
            <label>
              Phone
              <input name="phone" required />
            </label>
            <label>
              Service
              <select
                name="service"
                value={photoService}
                onChange={(e) => setPhotoService(e.target.value)}
              >
                {(film
                  ? [
                      'Travel film',
                      'Cinematic reel',
                      'Scenic video',
                      'Couple travel film',
                    ]
                  : [
                      'Travel photography',
                      'Couple photography',
                      'Family photography',
                      'Wedding',
                      'Pre-wedding',
                      'Event',
                      'Videography',
                      'Custom service',
                    ]
                ).map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            {photoService === 'Custom service' && (
              <label>
                Custom photography title
                <input name="customService" required maxLength={80} />
              </label>
            )}
            <label>
              {film ? 'Filming location or route' : 'Venue'}
              <input name="venue" required />
            </label>
            <label>
              Start (IST)
              <input type="datetime-local" name="start" required />
            </label>
            <label>
              End (IST)
              <input type="datetime-local" name="end" required />
            </label>
            <label>
              {film
                ? 'Scenes, stops and preferred video length'
                : 'Detailed description'}
              <textarea name="notes" rows={4} maxLength={1000} />
            </label>
          </>
        )}
        {mode === 'contact' && (
          <label>
            Message
            <textarea name="body" required maxLength={2000} />
          </label>
        )}
        <label className="owner-check">
          <input type="checkbox" required />
          <span>
            I agree to the <a href="/privacy">privacy policy</a>.
          </span>
        </label>
        <PublicTurnstile
          action={mode}
          onToken={setTurnstileToken}
          reset={verificationReset}
        />
        <button
          className="button button-gold"
          disabled={busy || !turnstileToken}
        >
          {film ? 'Request a travel film' : 'Send request'}
        </button>
      </form>
      <p role="status">{message}</p>
    </section>
  );
}
type ImageOption = { id: string; title: string; imageUrl: string };
function PackagePhotos({ initial }: { initial: string }) {
  const [paths, setPaths] = useState(initial),
    [options, setOptions] = useState<ImageOption[]>([]),
    [choice, setChoice] = useState('');
  useEffect(() => {
    fetch('/api/v1/portfolio', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) return;
        const data = (await r.json()) as { photos?: ImageOption[] };
        setOptions(
          (data.photos || []).filter(
            (p) => p.imageUrl === '/api/v1/portfolio/image/' + p.id,
          ),
        );
      })
      .catch(() => {});
  }, []);
  const selected = paths
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <>
      <label>
        Cover and gallery photos (first is cover)
        <textarea
          name="imagePaths"
          rows={3}
          value={paths}
          onChange={(e) => setPaths(e.target.value)}
          maxLength={800}
        />
      </label>
      <label>
        Choose published photograph
        <select value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">Select photo</option>
          {options.map((o) => (
            <option value={o.imageUrl} key={o.id}>
              {o.title || o.id}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="button button-outline"
        disabled={!choice || selected.includes(choice) || selected.length >= 6}
        onClick={() => {
          setPaths([...selected, choice].join('\n'));
          setChoice('');
        }}
      >
        Add photo to package
      </button>
      <small>
        Upload and publish photographs in Portfolio first, then select them
        here. Existing local /images/ paths are also supported. Maximum six
        images.
      </small>
    </>
  );
}
export function AdminModules({ mode }: { mode: string }) {
  const [data, setData] = useState<AdminData>({}),
    [msg, setMsg] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    try {
      const r = await fetch('/api/v1/admin/modules', { cache: 'no-store' });
      if (!r.ok)
        throw Error(
          r.status === 401
            ? 'Sign in again.'
            : `Unable to load modules (HTTP ${r.status}).`,
        );
      setData(await r.json());
    } catch (e) {
      setError(String(e));
      throw e;
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load().catch((e) => setMsg(String(e)));
  }, []);
  async function save(x: RequestPayload) {
    if (busy) return;
    setBusy(true);
    try {
      await post('admin/modules', x);
      await load();
      setMsg('Saved');
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
    }
  }
  const identity = (r: Row) => (
    <>
      <label>
        Vehicle registration number
        <input
          name="registrationNumber"
          required
          minLength={5}
          maxLength={22}
          defaultValue={r.registration_number}
          placeholder="e.g. UK04AB1234"
        />
      </label>
      <label>
        Preferred driver
        <select
          name="preferredDriverId"
          defaultValue={r.preferred_driver_id ?? ''}
        >
          <option value="">Select later</option>
          {(data.drivers ?? []).map((d) => (
            <option disabled={d.active !== 1} key={d.id} value={d.id}>
              {d.name} · {d.phone}
              {d.active !== 1 ? ' (Inactive)' : ''}
            </option>
          ))}
        </select>
      </label>
    </>
  );
  const vehicle = (r: Row) => (
    <form
      className="owner-card owner-grid"
      key={r.id || 'new'}
      onSubmit={(e) => {
        e.preventDefault();
        const f = fields(e);
        void save({
          ...f,
          id: r.id,
          action: 'vehicle',
          capacity: Number(f.capacity),
          turnaround: Number(f.turnaround),
          active: f.active === 'on',
        });
      }}
    >
      <h3>{r.id ? 'Edit vehicle' : 'Add vehicle'}</h3>
      {!r.id && identity(r)}
      <label>
        Display name
        <input name="title" defaultValue={r.display_name} required />
      </label>
      <label>
        Manufacturer
        <input name="manufacturer" defaultValue={r.manufacturer} required />
      </label>
      <label>
        Model
        <input name="model" defaultValue={r.model} required />
      </label>
      <label>
        Verified passenger seats excluding driver
        <input
          name="capacity"
          type="number"
          min="1"
          max="99"
          defaultValue={r.passenger_capacity}
          required
        />
      </label>
      <label>
        Turnaround minutes
        <input
          name="turnaround"
          type="number"
          min="0"
          defaultValue={r.turnaround_minutes ?? 60}
          required
        />
      </label>
      <label>
        <input
          name="active"
          type="checkbox"
          defaultChecked={r.status === 'ACTIVE'}
        />{' '}
        Active
      </label>
      <button disabled={busy} className="button button-gold">
        Save vehicle
      </button>
    </form>
  );
  const pkg = (r: Row) => (
    <form
      className="owner-card owner-grid"
      key={r.id || 'new'}
      onSubmit={(e) => {
        e.preventDefault();
        const f = fields(e);
        void save({
          ...f,
          id: r.id,
          action: 'package',
          price: f.price === '' ? null : Math.round(Number(f.price) * 100),
          published: f.published === 'on',
          hours: Number(f.hours),
          advance: Math.round(Number(f.advance) * 100),
          auto: f.auto === 'on',
          visibleFrom: f.visibleFrom ? stamp(f.visibleFrom) : null,
          visibleUntil: f.visibleUntil ? stamp(f.visibleUntil) : null,
        });
      }}
    >
      <h3>{r.id ? 'Edit package' : 'Add package'}</h3>
      <label>
        Title
        <input name="title" defaultValue={r.title} required />
      </label>
      <label>
        Description
        <textarea name="description" defaultValue={r.description} required />
      </label>
      <label>
        Duration
        <input name="duration" defaultValue={r.duration} required />
      </label>
      <label>
        Category
        <select name="category" defaultValue={r.category || 'POPULAR'}>
          <option value="POPULAR">Popular</option>
          <option value="SPECIAL">Special</option>
          <option value="SEASONAL">Seasonal / event</option>
        </select>
      </label>
      <label>
        Season or event name
        <input
          name="seasonLabel"
          defaultValue={r.season_label}
          maxLength={100}
        />
      </label>
      <PackagePhotos initial={r.image_paths || ''} />
      <label>
        Journey plan (one stop or day per line)
        <textarea
          name="itinerary"
          rows={5}
          defaultValue={r.itinerary}
          maxLength={2000}
        />
      </label>
      <label>
        Included services
        <textarea
          name="inclusions"
          defaultValue={r.inclusions}
          maxLength={1000}
        />
      </label>
      <label>
        Excluded services
        <textarea
          name="exclusions"
          defaultValue={r.exclusions}
          maxLength={1000}
        />
      </label>
      <label>
        Before you go
        <textarea
          name="beforeYouGo"
          defaultValue={r.before_you_go}
          maxLength={1000}
        />
      </label>
      <label>
        Publish from (IST, optional)
        <input
          type="datetime-local"
          name="visibleFrom"
          defaultValue={
            r.visible_from == null
              ? ''
              : new Date((r.visible_from + 19800) * 1000)
                  .toISOString()
                  .slice(0, 16)
          }
        />
      </label>
      <label>
        Hide after (IST, optional)
        <input
          type="datetime-local"
          name="visibleUntil"
          defaultValue={
            r.visible_until == null
              ? ''
              : new Date((r.visible_until + 19800) * 1000)
                  .toISOString()
                  .slice(0, 16)
          }
        />
      </label>
      <label>
        Fare INR (optional)
        <input
          name="price"
          type="number"
          min="0"
          step="0.01"
          defaultValue={r.price_paise == null ? '' : r.price_paise / 100}
        />
      </label>
      <label>
        Fixed pickup location
        <input name="pickup" defaultValue={r.pickup} />
      </label>
      <label>
        Exact duration (hours)
        <input
          name="hours"
          type="number"
          min="0"
          max="720"
          defaultValue={r.hours || 0}
        />
      </label>
      <label>
        Advance INR
        <input
          name="advance"
          type="number"
          min="0"
          step="0.01"
          defaultValue={(r.advance_paise || 0) / 100}
        />
      </label>
      <label>
        <input
          name="auto"
          type="checkbox"
          defaultChecked={r.auto_quote === 1}
        />{' '}
        Automatic fixed quotation
      </label>
      <label>
        <input
          name="published"
          type="checkbox"
          defaultChecked={r.published === 1}
        />{' '}
        Published
      </label>
      <button disabled={busy} className="button button-gold">
        Save package
      </button>
    </form>
  );
  return (
    <section>
      <h2>{mode}</h2>
      {loading ? (
        <p role="status">Loading {mode.toLowerCase()}…</p>
      ) : error ? (
        <div className="owner-card" role="alert">
          <p>{error}</p>
          <button
            className="button button-outline"
            onClick={() => void load().catch(() => {})}
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {mode === 'Reviews' && !data.reviews?.length && (
            <div className="owner-card">
              <h3>No customer reviews yet</h3>
              <p>
                Verified reviews will appear here after customers submit
                feedback for completed trips.
              </p>
            </div>
          )}
          {mode === 'Inquiries' && !data.inquiries?.length && (
            <div className="owner-card">
              <h3>No contact inquiries yet</h3>
              <p>
                Requests submitted through the public inquiry form will appear
                here.
              </p>
              <a href="/inquiry" target="_blank" rel="noreferrer">
                Open inquiry form
              </a>
            </div>
          )}
          {mode === 'Photography' && !data.photos?.length && (
            <p>No photography requests or blocked slots yet.</p>
          )}
          {mode === 'Vehicles' && (
            <>
              {vehicle({})}
              {(data.vehicles || []).map((r) => (
                <section key={r.id}>
                  <form
                    className="owner-card owner-grid"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void save({
                        ...fields(e),
                        action: 'vehicle-identity',
                        id: r.id,
                      });
                    }}
                  >
                    <h3>
                      {r.display_name} ·{' '}
                      {r.registration_number ?? 'Registration required'}
                    </h3>
                    {identity(r)}
                    <button className="button button-gold" disabled={busy}>
                      Save registration and preferred driver
                    </button>
                  </form>
                  {vehicle(r)}
                </section>
              ))}
            </>
          )}
          {mode === 'Packages' && (
            <>
              {pkg({})}
              {(data.packages || []).map(pkg)}
            </>
          )}
          {mode === 'Photography' && (
            <>
              <form
                className="owner-card owner-grid"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = fields(e);
                  void save({
                    action: 'photo-block',
                    start: stamp(f.start),
                    end: stamp(f.end),
                  });
                }}
              >
                <label>
                  Block start IST
                  <input name="start" type="datetime-local" required />
                </label>
                <label>
                  Block end IST
                  <input name="end" type="datetime-local" required />
                </label>
                <button disabled={busy}>Block photography slot</button>
              </form>
              {(data.photos || []).map((r: Row) => (
                <article className="owner-card" key={r.id}>
                  <h3>
                    {r.service} · {r.status}
                  </h3>
                  <p>
                    {r.name} · {r.email} · {r.phone}
                  </p>
                  <p>
                    {r.venue} · {date(r.start)} – {date(r.end)}
                  </p>
                  <p>
                    <strong>Description:</strong>{' '}
                    {r.notes || 'No description provided.'}
                  </p>
                  {(r.status === 'PENDING'
                    ? ['CONFIRMED', 'CANCELLED']
                    : r.status === 'CONFIRMED'
                      ? ['COMPLETED', 'CANCELLED']
                      : r.status === 'BLOCKED'
                        ? ['CANCELLED']
                        : []
                  ).map((status) => (
                    <button
                      className="button button-outline"
                      key={status}
                      disabled={busy}
                      onClick={() =>
                        void save({ action: 'photo-status', id: r.id, status })
                      }
                    >
                      {status}
                    </button>
                  ))}
                </article>
              ))}
            </>
          )}
          {mode === 'Reviews' &&
            (data.reviews || []).map((r: Row) => (
              <article className="owner-card" key={r.booking_id}>
                <p>
                  <strong>
                    {r.rating}/5 ·{' '}
                    {r.published ? 'Published' : 'Awaiting approval'}
                  </strong>
                </p>
                <p>
                  {r.public_reference}{' '}
                  {r.submitted_at ? ' · ' + date(r.submitted_at) : ''}
                </p>
                <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {r.body}
                </p>
                {!r.published && (
                  <p>Check for personal information before publishing.</p>
                )}
                <button
                  disabled={busy}
                  onClick={() =>
                    void save({
                      action: 'review-publish',
                      id: r.booking_id,
                      published: !r.published,
                    })
                  }
                >
                  {r.published ? 'Hide' : 'Publish'}
                </button>
              </article>
            ))}
          {mode === 'Inquiries' &&
            (data.inquiries || []).map((r: Row) => (
              <article className="owner-card" key={r.id}>
                <h3>{r.name}</h3>
                <p>{r.email}</p>
                <p>{r.body}</p>
              </article>
            ))}
        </>
      )}
      <p role="status">{msg}</p>
    </section>
  );
}
