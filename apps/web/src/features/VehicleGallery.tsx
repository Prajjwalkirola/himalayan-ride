import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CarFront,
  UsersRound,
  ChevronLeft,
  ChevronRight,
  Snowflake,
  Briefcase,
} from 'lucide-react';
import './review-gallery.css';

type Vehicle = {
  id: string;
  display_name: string;
  passenger_capacity: number;
  description?: string | null;
  air_conditioning?: 'AVAILABLE' | 'NOT_AVAILABLE' | null;
  luggage_space?: string | null;
};
type Photo = {
  id: string;
  vehicle_id: string;
  title: string;
  alt_text: string;
  width: number;
  height: number;
  imageUrl: string;
};
type Gallery = { vehicles: Vehicle[]; photos: Photo[] };
const illustration = '/images/ride-vehicle.webp';

function VehiclePhotoCarousel({
  vehicle,
  photos,
}: {
  vehicle: Vehicle;
  photos: Photo[];
}) {
  const [selection, setSelection] = useState<string | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const count = photos.length;
  const active = Math.max(
    0,
    photos.findIndex((p) => p.id === selection),
  );
  const selected = photos[active];
  function move(step: number) {
    if (count > 1) setSelection(photos[(active + step + count) % count]!.id);
  }
  return (
    <section className="fleet-coverflow" aria-label={vehicle.display_name}>
      <header className="fleet-vehicle-header">
        <div className="fleet-vehicle-copy">
          <h2>{vehicle.display_name}</h2>
        </div>
        <a className="button button-gold" href="/booking">
          Request a booking <ArrowRight size={18} aria-hidden="true" />
        </a>
      </header>
      {selected ? (
        <div
          className={'fleet-stage' + (count === 1 ? ' fleet-stage-single' : '')}
          role="region"
          aria-label={vehicle.display_name + ' photo carousel'}
          onKeyDown={(e) => {
            if (
              count > 1 &&
              (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            ) {
              e.preventDefault();
              move(e.key === 'ArrowLeft' ? -1 : 1);
            }
          }}
          onTouchStart={(e) => {
            const t = e.touches[0];
            touch.current = t ? { x: t.clientX, y: t.clientY } : null;
          }}
          onTouchCancel={() => {
            touch.current = null;
          }}
          onTouchEnd={(e) => {
            const start = touch.current,
              t = e.changedTouches[0];
            touch.current = null;
            if (!start || !t) return;
            const dx = t.clientX - start.x,
              dy = t.clientY - start.y;
            if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3)
              move(dx < 0 ? 1 : -1);
          }}
        >
          {photos.map((p, i) => {
            let pos = (i - active + count) % count;
            if (pos > Math.floor(count / 2)) pos -= count;
            if (Math.abs(pos) > 2) return null;
            return (
              <figure
                key={p.id}
                className={
                  'fleet-slide fleet-slide-' +
                  (pos < 0 ? 'neg' + Math.abs(pos) : pos)
                }
                aria-hidden={pos !== 0}
              >
                <div className="fleet-slide-image">
                  <img
                    src={p.imageUrl}
                    alt={p.alt_text || vehicle.display_name}
                    width={p.width}
                    height={p.height}
                    loading="lazy"
                    draggable={false}
                  />
                </div>
                <figcaption className="fleet-slide-label">
                  <strong>{p.title || vehicle.display_name}</strong>
                </figcaption>
              </figure>
            );
          })}
          {count > 1 && (
            <>
              <button
                type="button"
                className="fleet-nav fleet-prev"
                onClick={() => move(-1)}
                aria-label="Previous photo"
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <button
                type="button"
                className="fleet-nav fleet-next"
                onClick={() => move(1)}
                aria-label="Next photo"
              >
                <ChevronRight aria-hidden="true" />
              </button>
              <div className="fleet-dots" aria-label="Choose a photo">
                {photos.map((p, i) => (
                  <button
                    type="button"
                    key={p.id}
                    aria-label={
                      'Show photo ' + (i + 1) + (p.title ? ' — ' + p.title : '')
                    }
                    aria-current={i === active ? 'true' : undefined}
                    onClick={() => setSelection(p.id)}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="fleet-no-photo fleet-vehicle-empty">
          <CarFront size={40} aria-hidden="true" />
          <span>Photos coming soon</span>
        </div>
      )}
      {count > 0 && (
        <p className="fleet-photo-position" aria-live="polite">
          {active + 1} / {count}
          {selected?.title && (
            <span className="sr-only">{' · ' + selected.title}</span>
          )}
        </p>
      )}
      <section
        className="fleet-specification-panel"
        aria-label="Vehicle specifications"
      >
        <h3>Vehicle specifications</h3>
        <dl className="fleet-vehicle-specifications">
          <div>
            <dt>
              <UsersRound size={20} aria-hidden="true" /> Passenger capacity
            </dt>
            <dd>{vehicle.passenger_capacity} passengers</dd>
          </div>
          <div>
            <dt>
              <Snowflake size={20} aria-hidden="true" /> Air conditioning
            </dt>
            <dd>
              {vehicle.air_conditioning === 'AVAILABLE'
                ? 'Available'
                : vehicle.air_conditioning === 'NOT_AVAILABLE'
                  ? 'Not available'
                  : 'Confirm with owner'}
            </dd>
          </div>
          <div>
            <dt>
              <Briefcase size={20} aria-hidden="true" /> Luggage space
            </dt>
            <dd>{vehicle.luggage_space?.trim() || 'Confirm with owner'}</dd>
          </div>
          <div>
            <dt>
              <CarFront size={20} aria-hidden="true" /> Service type
            </dt>
            <dd>Driver-operated</dd>
          </div>
        </dl>
        {vehicle.description && (
          <p className="fleet-vehicle-description">{vehicle.description}</p>
        )}
      </section>
    </section>
  );
}

export function VehicleGallery({
  preview = false,
}: { preview?: boolean } = {}) {
  const [data, setData] = useState<Gallery | null>(null),
    [error, setError] = useState(false);
  useEffect(() => {
    let stop = false;
    let controller: AbortController | undefined;
    async function load() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      try {
        const r = await fetch('/api/v1/vehicle-gallery', {
          cache: 'no-store',
          credentials: 'omit',
          signal,
        });
        if (!r.ok) throw Error('Gallery unavailable');
        const result = (await r.json()) as Gallery;
        if (!Array.isArray(result.vehicles) || !Array.isArray(result.photos))
          throw Error('Invalid gallery');
        const ids = new Set(result.vehicles.map((v) => v.id));
        const photos = result.photos.filter(
          (p) =>
            ids.has(p.vehicle_id) &&
            /^[a-f0-9-]{36}$/.test(p.id) &&
            p.imageUrl === '/api/v1/portfolio/image/' + p.id,
        );
        if (!stop && !signal.aborted) {
          setData({ vehicles: result.vehicles, photos });
          setError(false);
        }
      } catch {
        if (!stop && !signal.aborted) {
          setData(null);
          setError(true);
        }
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30000);
    return () => {
      stop = true;
      controller?.abort();
      clearInterval(timer);
    };
  }, []);
  const vehicles = data?.vehicles ?? [],
    photos = data?.photos ?? [];
  if (!preview && vehicles.length)
    return (
      <div className="fleet-collection" aria-label="Our vehicle collection">
        {vehicles.map((v) => (
          <VehiclePhotoCarousel
            key={v.id}
            vehicle={v}
            photos={photos.filter((p) => p.vehicle_id === v.id)}
          />
        ))}
      </div>
    );

  // Select only a real published vehicle with a real uploaded cover.
  const first =
    vehicles.find((v) => photos.some((p) => p.vehicle_id === v.id)) ??
    vehicles[0];
  const cover = first
    ? photos.find((p) => p.vehicle_id === first.id)
    : undefined;
  return (
    <>
      {preview && first ? (
        <div className="fleet-photo-grid fleet-preview">
          <article className="fleet-photo-card">
            <div className="fleet-photo-media">
              {cover ? (
                <figure className="fleet-photo-cover">
                  <img
                    src={cover.imageUrl}
                    alt={cover.alt_text || first.display_name}
                    width={cover.width}
                    height={cover.height}
                    loading="lazy"
                    draggable={false}
                  />
                </figure>
              ) : (
                <div className="fleet-no-photo">
                  <CarFront size={40} aria-hidden="true" />
                  <span>Photos coming soon</span>
                </div>
              )}
            </div>
            <div className="fleet-photo-info">
              <h3>{first.display_name}</h3>
              <ul className="fleet-specs">
                <li>
                  <UsersRound size={18} aria-hidden="true" />
                  {first.passenger_capacity} passengers
                </li>
                <li>
                  <CarFront size={18} aria-hidden="true" />
                  Driver-operated
                </li>
              </ul>
              <a className="button button-gold" href="/vehicle">
                Explore our vehicles <ArrowRight size={18} aria-hidden="true" />
              </a>
            </div>
          </article>
        </div>
      ) : (
        <div className="fleet-gallery-fallback">
          <figure>
            <img
              src={illustration}
              alt="Illustrative Toyota Innova Crysta beside a lake"
              width={1116}
              height={566}
              loading="lazy"
            />
            <figcaption>Vehicle illustration</figcaption>
          </figure>
          <div>
            <h3>Driver-operated journeys</h3>
            <p>
              {error
                ? 'Fleet photos are temporarily unavailable.'
                : data
                  ? 'Actual vehicle photos will appear as they are published.'
                  : 'Loading our fleet…'}
            </p>
            <a
              className="button button-gold"
              href={preview ? '/vehicle' : '/booking'}
            >
              {preview ? 'Our vehicles' : 'Plan a ride'}
            </a>
          </div>
        </div>
      )}
    </>
  );
}
