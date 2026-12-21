
import { useEffect, useState } from 'react';

type Album = {
  id: string;
  title: string;
  description: string;
  category: string;
  sort_order: number;
};

type Photo = {
  id: string;
  album_id: string;
  title: string;
  alt_text: string;
  width: number;
  height: number;
  featured: number;
  imageUrl: string;
};

type Portfolio = {
  albums: Album[];
  photos: Photo[];
};

const demoPhotos = [
  {
    slug: 'wedding',
    title: 'Wedding photography',
    description: 'Ceremonies, candid moments and family portraits.',
    alt: 'Bride and groom beneath a floral wedding canopy'
  },
  {
    slug: 'pre-wedding',
    title: 'Pre-wedding shoots',
    description: 'Couple portraits inspired by the hills and lakes.',
    alt: 'Couple posing in a mountain pine forest'
  },
  {
    slug: 'event',
    title: 'Event photography',
    description: 'Celebrations, gatherings and special occasions.',
    alt: 'Guests dancing at a festive celebration'
  },
  {
    slug: 'videography',
    title: 'Cinematic videography',
    description: 'Moving stories of your most meaningful moments.',
    alt: 'Videographer filming a wedding ceremony'
  }
];

function PhotoCard({ photo }: { photo: Photo }) {
  return (
    <article className="photo-card live-photo-card">
      <a
        href={photo.imageUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`View ${photo.title || photo.alt_text}`}
      >
        <img
          src={photo.imageUrl}
          alt={photo.alt_text}
          width={photo.width}
          height={photo.height}
          loading="lazy"
          decoding="async"
        />
      </a>

      {photo.title && (
        <div>
          <h3>{photo.title}</h3>
        </div>
      )}
    </article>
  );
}

export function PublicPortfolio({
  full = false
}: {
  full?: boolean;
}) {
  const [portfolio, setPortfolio] =
    useState<Portfolio | null>(null);

  const [selectedAlbum, setSelectedAlbum] =
    useState('ALL');

  const [unavailable, setUnavailable] =
    useState(false);

  useEffect(() => {
    let active = true;
    let controller: AbortController | undefined;

    async function refresh() {
      controller?.abort();

      const current = new AbortController();
      controller = current;

      try {
        const endpoint = full
          ? '/api/v1/portfolio'
          : '/api/v1/portfolio?featured=1';

        const response = await fetch(endpoint, {
          cache: 'no-store',
          credentials: 'omit',
          signal: current.signal
        });

        if (!response.ok) {
          throw new Error('Portfolio unavailable');
        }

        const result = await response.json() as Portfolio;

        if (
          !Array.isArray(result.albums) ||
          !Array.isArray(result.photos)
        ) {
          throw new Error('Invalid portfolio response');
        }

        const albumIds = new Set(
          result.albums.map(album => album.id)
        );

        const photos = result.photos.filter(photo =>
          albumIds.has(photo.album_id) &&
          photo.imageUrl ===
            `/api/v1/portfolio/image/${photo.id}` &&
          /^[a-f0-9-]{36}$/.test(photo.id) &&
          (full || photo.featured === 1)
        );

        if (active && !current.signal.aborted) {
          setPortfolio({
            albums: result.albums,
            photos
          });

          setUnavailable(false);
        }
      } catch {
        if (active && !current.signal.aborted) {
          // Do not retain potentially unpublished photographs.
          setPortfolio(null);
          setUnavailable(true);
        }
      }
    }

    function onVisibility() {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    }

    void refresh();

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    }, 30000);

    document.addEventListener(
      'visibilitychange',
      onVisibility
    );

    window.addEventListener('focus', onVisibility);

    return () => {
      active = false;
      controller?.abort();

      window.clearInterval(timer);

      document.removeEventListener(
        'visibilitychange',
        onVisibility
      );

      window.removeEventListener('focus', onVisibility);
    };
  }, [full]);

  const photos = portfolio?.photos ?? [];

  const albums = (portfolio?.albums ?? []).filter(album =>
    photos.some(photo => photo.album_id === album.id)
  );

  useEffect(() => {
    if (
      selectedAlbum !== 'ALL' &&
      !albums.some(album => album.id === selectedAlbum)
    ) {
      setSelectedAlbum('ALL');
    }
  }, [portfolio, selectedAlbum]);

  const visibleAlbums = albums.filter(album =>
    selectedAlbum === 'ALL' ||
    selectedAlbum === album.id
  );

  if (!photos.length) {
    return (
      <>
        <div className="photo-grid">
          {demoPhotos.map(photo => (
            <article
              className="photo-card"
              key={photo.slug}
            >
              <a href={
                full
                  ? `/images/photography/${photo.slug}.webp`
                  : '/photography'
              }>
                <img
                  src={`/images/photography/${photo.slug}.webp`}
                  alt={photo.alt}
                  width={762}
                  height={506}
                  loading="lazy"
                  decoding="async"
                />
              </a>

              <div>
                <h3>{photo.title}</h3>
                <p>{photo.description}</p>
              </div>
            </article>
          ))}
        </div>

        <p className="photo-disclaimer">
          AI-generated illustrative images, not
          photographs of previous client assignments.
        </p>

        {unavailable && (
          <p className="photo-disclaimer" role="status">
            Live portfolio temporarily unavailable.
          </p>
        )}
      </>
    );
  }

  if (!full) {
    return (
      <div className="photo-grid">
        {photos.map(photo => (
          <PhotoCard key={photo.id} photo={photo} />
        ))}
      </div>
    );
  }

  return (
    <div className="live-portfolio">

      <nav
        className="portfolio-filters"
        aria-label="Photography albums"
      >
        <button
          type="button"
          aria-pressed={selectedAlbum === 'ALL'}
          onClick={() => setSelectedAlbum('ALL')}
        >
          All photographs
        </button>

        {albums.map(album => (
          <button
            key={album.id}
            type="button"
            aria-pressed={selectedAlbum === album.id}
            onClick={() => setSelectedAlbum(album.id)}
          >
            {album.title}
          </button>
        ))}
      </nav>

      {visibleAlbums.map(album => (
        <section
          key={album.id}
          className="portfolio-album"
        >
          <header>
            {album.category !== 'OTHER' && <p className="eyebrow">
              {album.category.replaceAll('_', ' ')}
            </p>}

            <h3>{album.title}</h3>

            {album.description && (
              <p>{album.description}</p>
            )}
          </header>

          <div className="photo-grid">
            {photos
              .filter(photo => photo.album_id === album.id)
              .map(photo => (
                <PhotoCard
                  key={photo.id}
                  photo={photo}
                />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
