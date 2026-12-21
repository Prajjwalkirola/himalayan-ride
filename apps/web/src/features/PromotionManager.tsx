import { services, destinations, business } from '../config/business';
import { useEffect, useState } from 'react';
import type { Promotion } from '@himalayan/validation';
type Data = {
  revision: number;
  slides: Promotion[];
  targets: Record<string, string>;
  images: Record<string, string>;
  packages?: Record<
    string,
    { title: string; description: string; price: string }
  >;
  covers: Record<string, string>;
};
const url = '/api/v1/admin/promotions';
const blank: Promotion = {
  title: '',
  description: '',
  image: '',
  href: '',
  cta: 'Explore',
  active: false,
};
function shorten(text: string, limit: number) {
  const value = text.trim();
  return value.length <= limit
    ? value
    : value.slice(0, limit - 1).replace(/\s+\S*$/, '') + '…';
}
function fromSource(data: Data, href: string, active: boolean): Promotion {
  if (!href) return { ...blank, active };
  const pack = data.packages?.[href];
  const route = destinations.find((d) => href === '/routes/' + d.slug);
  const service = services.find(
    (s) => href === '/' + s.slug || href === '/booking?service=' + s.slug,
  );
  const photos: Record<string, string> = {
    photography: 'photography/pre-wedding',
    'travel-films': 'photography/videography',
    sightseeing: 'nainital-wide',
    outstation: 'kausani-wide',
    family: 'bhimtal-wide',
  };
  const image =
    data.covers[href] ||
    (route
      ? '/images/' + route.slug + '-wide.webp'
      : '/images/' +
        (photos[service?.slug || ''] ||
          (href === '/packages' ? 'mukteshwar-wide' : 'ride-lakeside')) +
        '.webp');
  const title =
    pack?.title ||
    route?.name ||
    service?.title ||
    data.targets[href]?.replace(/^Package · /, '') ||
    'Laadli Travels';
  const details: Record<string, string> = {
    '/vehicle':
      'Travel comfortably in a ' +
      business.vehicle +
      ' from Bhimtal and Nainital.',
    '/packages':
      'Explore Uttarakhand with our sightseeing tours and mountain escapes.',
    '/contact':
      'Talk to Laadli Travels about your dates, pickup point and travel plans.',
    '/booking': 'Choose your pickup, destination and dates to request a ride.',
  };
  const cta = route
    ? 'Explore route'
    : href.startsWith('/package-details')
      ? 'View package'
      : href === '/packages'
        ? 'View packages'
        : href === '/vehicle'
          ? 'View vehicle'
          : href === '/contact'
            ? 'Contact us'
            : href.startsWith('/booking')
              ? 'Plan your ride'
              : href === '/travel-films'
                ? 'Explore films'
                : 'Explore photography';
  return {
    href,
    active,
    image,
    title: shorten(title, 80),
    description: shorten(
      pack?.description ||
        route?.description ||
        service?.description ||
        details[href] ||
        'See the itinerary and plan your trip with Laadli Travels.',
      160,
    ),
    cta,
  };
}
export function PromotionManager() {
  const [data, setData] = useState<Data>(),
    [busy, setBusy] = useState(false),
    [msg, message] = useState(''),
    [draft, edit] = useState(blank),
    [index, select] = useState(-1);
  function reset() {
    select(-1);
    edit(blank);
  }
  async function load() {
    setBusy(true);
    message('');
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw Error();
      setData(await r.json());
      reset();
    } catch {
      message(
        'Unable to load promotions. Check your session and database migration.',
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function save(slides: Promotion[]) {
    if (!data || busy) return;
    setBusy(true);
    message('');
    try {
      const body = JSON.stringify({ slides, revision: data.revision });
      if (new Blob([body]).size > 16384) {
        message('Shorten the banner text to fit the update.');
        return;
      }
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (!r.ok) {
        message(
          r.status === 409
            ? 'A newer version exists. Reload promotions before editing.'
            : r.status === 401
              ? 'Sign in again to save.'
              : 'Check the selected photo, destination and text.',
        );
        return;
      }
      setData({ ...data, slides, revision: data.revision + 1 });
      reset();
      message('Saved. Active banners appear on the next homepage load.');
    } catch {
      message('Connection interrupted. Reload to check your changes.');
    } finally {
      setBusy(false);
    }
  }
  function move(i: number, offset: number) {
    if (!data) return;
    const list = [...data.slides];
    list.splice(i + offset, 0, ...list.splice(i, 1));
    void save(list);
  }
  const options = (items: Record<string, string>) =>
    Object.entries(items).map(([value, name]) => (
      <option key={value} value={value}>
        {name}
      </option>
    ));
  const dirty = index !== -1 || draft !== blank;
  return (
    <section className="owner-card">
      <div className="owner-toolbar">
        <h2>Homepage promotions</h2>
        <button
          className="button button-outline"
          disabled={busy}
          onClick={() => {
            if (!dirty || confirm('Discard your draft?')) void load();
          }}
        >
          Reload promotions
        </button>
      </div>
      <p>
        The Innova opens the slideshow. Choose a service, route or package to
        preview its slide. To use a new photo, publish it in Portfolio first.
      </p>
      <p role="status">{msg}</p>
      {data && (
        <>
          <form
            className="owner-card"
            onSubmit={(e) => {
              e.preventDefault();
              const next = [...data.slides];
              next[index < 0 ? next.length : index] = draft;
              void save(next);
            }}
          >
            <h3>{index < 0 ? 'New banner' : 'Edit banner'}</h3>
            <div className="owner-grid">
              <label>
                Destination
                <select
                  required
                  value={draft.href}
                  onChange={(e) => {
                    const href = e.target.value;
                    edit(fromSource(data, href, draft.active));
                  }}
                >
                  <option value="">Select a service, route or package</option>
                  {options(data.targets)}
                </select>
              </label>
              <label>
                <span>
                  <input
                    type="checkbox"
                    checked={draft.active}
                    onChange={(e) =>
                      edit({ ...draft, active: e.target.checked })
                    }
                  />{' '}
                  Active on homepage
                </span>
              </label>
            </div>
            {draft.href && (
              <>
                <div
                  style={{
                    position: 'relative',
                    background: '#0b2235',
                    color: 'white',
                    borderRadius: 12,
                    overflow: 'hidden',
                    isolation: 'isolate',
                  }}
                >
                  {data.images[draft.image] && (
                    <img
                      src={draft.image}
                      alt=""
                      style={{
                        position: 'absolute',
                        inset: 0,
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        zIndex: -1,
                      }}
                    />
                  )}
                  <div
                    style={{
                      padding: '1.6rem',
                      background:
                        'linear-gradient(90deg,#071d30f5,#071d30bd 55%,#071d3030)',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    <strong style={{ fontSize: '1.6rem' }}>
                      {draft.title}
                    </strong>
                    <p
                      style={{
                        maxWidth: '36ch',
                        color: 'white',
                        marginBlock: 12,
                      }}
                    >
                      {draft.description}
                    </p>
                    <b style={{ color: '#ffdf98' }}>
                      {data.packages?.[draft.href]?.price} {draft.cta} →
                    </b>
                  </div>
                </div>
                <details key={draft.href}>
                  <summary style={{ cursor: 'pointer' }}>
                    Customize photo or text (optional)
                  </summary>
                  <div className="owner-grid">
                    {' '}
                    <label>
                      Banner photo
                      <select
                        required
                        value={draft.image}
                        onChange={(e) =>
                          edit({ ...draft, image: e.target.value })
                        }
                      >
                        <option value="">Choose an image</option>
                        {options(data.images)}
                      </select>
                    </label>
                    {(['title', 'description', 'cta'] as const).map(
                      (key, i) => (
                        <label key={key}>
                          {['Title', 'Short description', 'Button text'][i]}
                          <input
                            required
                            maxLength={[80, 160, 22][i]}
                            value={draft[key]}
                            onChange={(e) =>
                              edit({ ...draft, [key]: e.target.value })
                            }
                          />
                        </label>
                      ),
                    )}
                  </div>
                  <button
                    type="button"
                    className="button button-outline"
                    onClick={() =>
                      edit(fromSource(data, draft.href, draft.active))
                    }
                  >
                    Restore defaults
                  </button>
                </details>
              </>
            )}
            <div className="owner-toolbar">
              <button
                className="button button-gold"
                disabled={
                  busy ||
                  !draft.title.trim() ||
                  !draft.description.trim() ||
                  !draft.cta.trim() ||
                  !data.images[draft.image] ||
                  !data.targets[draft.href] ||
                  (index < 0 && data.slides.length >= 10)
                }
              >
                {index < 0 ? 'Add banner' : 'Save changes'}
              </button>
              {dirty && (
                <button
                  type="button"
                  disabled={busy}
                  className="button button-outline"
                  onClick={reset}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
          {data.slides.map((s, i) => {
            const available = !!(data.images[s.image] && data.targets[s.href]);
            return (
              <article className="owner-card" key={i}>
                <div className="owner-toolbar">
                  <strong>
                    {i + 1}. {s.title}
                  </strong>
                  <span>
                    {!available
                      ? 'Hidden · update link or photo'
                      : s.active
                        ? 'Active'
                        : 'Inactive'}
                  </span>
                </div>
                <p>
                  {s.description} · {data.targets[s.href]}
                </p>
                <div className="owner-toolbar">
                  <button
                    disabled={busy || dirty}
                    className="button button-outline"
                    onClick={() => {
                      select(i);
                      edit(s);
                      message('');
                      document
                        .querySelector('.owner-card form.owner-card')
                        ?.scrollIntoView({ block: 'center' });
                    }}
                  >
                    Edit
                  </button>
                  <button
                    disabled={busy || dirty || (!available && !s.active)}
                    className="button button-outline"
                    onClick={() =>
                      void save(
                        data.slides.map((t) =>
                          t === s ? { ...s, active: !s.active } : t,
                        ),
                      )
                    }
                  >
                    {s.active ? 'Deactivate' : 'Activate'}
                  </button>
                  <button
                    disabled={busy || dirty || !i}
                    className="button button-outline"
                    onClick={() => move(i, -1)}
                  >
                    Move up
                  </button>
                  <button
                    disabled={busy || dirty || i === data.slides.length - 1}
                    className="button button-outline"
                    onClick={() => move(i, 1)}
                  >
                    Move down
                  </button>
                  <button
                    disabled={busy || dirty}
                    className="button button-outline"
                    onClick={() => {
                      if (confirm('Delete this banner?'))
                        void save(data.slides.filter((t) => t !== s));
                    }}
                  >
                    Delete
                  </button>
                </div>
              </article>
            );
          })}
        </>
      )}
    </section>
  );
}
