import { useEffect, useState, useRef } from 'react';

type Album = {
  id: string;
  vehicle_id?: string | null;
  vehicle_ac?: 'AVAILABLE' | 'NOT_AVAILABLE' | null;
  vehicle_luggage?: string | null;
  title: string;
  description: string;
  category: string;
  published: number;
  sort_order: number;
};

function VehicleSpecificationInputs({ album }: { album?: Album }) {
  return (
    <>
      <label>
        Air conditioning
        <select name="vehicleAc" defaultValue={album?.vehicle_ac ?? ''}>
          <option value="">Not specified</option>
          <option value="AVAILABLE">Available</option>
          <option value="NOT_AVAILABLE">Not available</option>
        </select>
      </label>
      <label>
        Luggage space
        <input
          name="vehicleLuggage"
          defaultValue={album?.vehicle_luggage ?? ''}
          maxLength={120}
          placeholder="e.g. 2 large suitcases and 1 small bag"
        />
      </label>
    </>
  );
}

type Photo = {
  id: string;
  album_id: string;
  title: string;
  alt_text: string;
  published: number;
  featured: number;
  status: string;
  size_bytes: number;
  sort_order: number;
};

type Vehicle = {
  id: string;
  display_name: string;
  registration_number: string | null;
  status: string;
  capacity_status: string;
};

type Overview = {
  configured: boolean;
  albums: Album[];
  photos: Photo[];
  vehicles?: Vehicle[];
  storage: {
    used_bytes: number;
    limit_bytes: number;
    remaining_bytes: number;
  };
};

const API = '/api/v1/admin/portfolio';

const categories = ['WEDDING', 'PRE_WEDDING', 'EVENT', 'VIDEOGRAPHY', 'OTHER'];

async function request(path = '', body?: FormData | Record<string, unknown>) {
  const response = await fetch(API + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(body
      ? {
          method: 'POST',
          headers:
            body instanceof FormData
              ? {}
              : { 'Content-Type': 'application/json' },
          body: body instanceof FormData ? body : JSON.stringify(body),
        }
      : {}),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      typeof data.error === 'string' ? data.error : 'Portfolio request failed.',
    );
  }

  return data;
}

async function compressImage(file: File): Promise<Blob> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Unsupported image format.');
  }

  if (file.size > 25 * 1024 * 1024) {
    throw new Error('Original image exceeds 25 MB.');
  }

  const bitmap = await createImageBitmap(file);

  try {
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));

    const canvas = document.createElement('canvas');

    canvas.width = Math.max(1, Math.round(bitmap.width * scale));

    canvas.height = Math.max(1, Math.round(bitmap.height * scale));

    const ctx = canvas.getContext('2d');

    if (!ctx) {
      throw new Error('Image compression unavailable.');
    }

    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.9, 0.8, 0.7, 0.6, 0.45, 0.3]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', quality),
      );

      if (blob && blob.type === 'image/webp' && blob.size <= 1048576) {
        return blob;
      }
    }

    throw new Error('Could not compress image below 1 MB.');
  } finally {
    bitmap.close();
  }
}

function CategoryOptions() {
  return (
    <>
      {categories.map((category) => (
        <option key={category} value={category}>
          {category.replaceAll('_', ' ')}
        </option>
      ))}
    </>
  );
}

export function PortfolioManager({
  vehiclePhotos = false,
}: { vehiclePhotos?: boolean } = {}) {
  const [data, setData] = useState<Overview | null>(null);
  const [albumId, setAlbumId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [previewVersion, setPreviewVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('ALL');
  const [albumFilter, setAlbumFilter] = useState('ALL');
  const [jobs, setJobs] = useState<{ name: string; state: string }[]>([]);
  const [progress, setProgress] = useState('');
  const [dragging, setDragging] = useState(false);

  function selectFiles(selected: File[]) {
    if (busy || !selected.length) return;
    if (selected.length > 10) {
      setMessage('Maximum 10 images per batch. Previous selection retained.');
      return;
    }
    const invalid = selected.find(
      (file) =>
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        file.size > 25 * 1024 * 1024 ||
        file.size === 0,
    );
    if (invalid) {
      setMessage(
        `${invalid.name}: select a non-empty JPEG, PNG or WebP up to 25 MB.`,
      );
      return;
    }
    setFiles(selected);
    setJobs([]);
    setMessage('');
  }

  async function load() {
    const result: Overview = await request();

    const albums = result.albums.filter(
      (a) => Boolean(a.vehicle_id) === vehiclePhotos,
    );
    const albumIds = new Set(albums.map((a) => a.id));
    setData({
      ...result,
      albums,
      photos: result.photos.filter((p) => albumIds.has(p.album_id)),
    });

    setAlbumId((previous) =>
      albums.some((a) => a.id === previous) ? previous : (albums[0]?.id ?? ''),
    );
  }

  useEffect(() => {
    void load().catch((error) => setMessage(String(error)));
  }, []);

  async function action(input: Record<string, unknown>) {
    setBusy(true);
    setMessage('');

    try {
      await request('', input);
      setMessage('Changes saved.');

      try {
        await load();
      } catch {
        setMessage('Saved, but refresh failed. Reload.');
      }
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function replacePhoto(id: string, file: File) {
    if (
      busy ||
      !window.confirm(
        'Replace this photograph? Saved metadata and visibility will be preserved.',
      )
    )
      return;
    setBusy(true);
    setMessage('Compressing replacement photograph...');
    try {
      const blob = await compressImage(file);
      const form = new FormData();
      form.append('photoId', id);
      form.append('file', blob, 'photo.webp');
      setMessage('Uploading replacement...');
      await request('/replace', form);
      setMessage('Photograph replaced. Old asset retained for cleanup.');
      await load();
      setPreviewVersion((v) => v + 1);
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    if (!albumId || !files.length || busy) return;

    if (files.length > 10) {
      setMessage('Select a maximum of 10 photographs.');
      return;
    }

    setBusy(true);
    setMessage('');

    setJobs(files.map((file) => ({ name: file.name, state: 'Waiting' })));
    const job = (index: number, state: string) =>
      setJobs((old) =>
        old.map((item, i) => (i === index ? { ...item, state } : item)),
      );
    let completed = 0;
    const failed: File[] = [];
    const errors: string[] = [];

    try {
      for (const [index, file] of files.entries()) {
        setProgress(`Processing ${index + 1} of ${files.length}`);

        try {
          job(index, 'Compressing');
          const blob = await compressImage(file);
          const form = new FormData();

          form.append('albumId', albumId);
          form.append('title', file.name.replace(/\.[^.]+$/, '').slice(0, 120));
          form.append('altText', '');
          form.append('file', blob, 'photo.webp');

          job(index, 'Uploading');
          await request('/upload', form);
          job(index, 'Uploaded');
          completed++;
        } catch (error) {
          job(index, 'Failed');
          failed.push(file);
          errors.push(`${file.name}: ${String(error)}`);
        }
      }

      setFiles(failed);
      if (fileInput.current) fileInput.current.value = '';

      setMessage(
        `${completed} uploaded, ${failed.length} failed. ` + errors.join(' | '),
      );

      await load();
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
      setProgress('');
    }
  }

  const albums = data?.albums ?? [];
  const photos = data?.photos ?? [];
  const isPublic = (p: Photo) =>
    p.status === 'READY' &&
    Boolean(p.published) &&
    albums.some(
      (a) =>
        a.id === p.album_id &&
        a.published &&
        (!a.vehicle_id ||
          data?.vehicles?.some(
            (v) =>
              v.id === a.vehicle_id &&
              v.status === 'ACTIVE' &&
              v.capacity_status === 'VERIFIED',
          )),
    );
  const visible = photos.filter(
    (p) =>
      (albumFilter === 'ALL' || p.album_id === albumFilter) &&
      (p.title + ' ' + p.alt_text)
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (filter === 'ALL' ||
        (filter === 'PUBLIC' && isPublic(p)) ||
        (filter === 'PRIVATE' && p.status === 'READY' && !isPublic(p)) ||
        (filter === 'FAILED' && p.status !== 'READY')),
  );
  const used = data?.storage.used_bytes ?? 0;
  const limit = data?.storage.limit_bytes ?? 2000000000;

  return (
    <section className="owner-workspace portfolio-manager">
      <div className="owner-toolbar">
        <h2>{vehiclePhotos ? 'Car photos' : 'Photography portfolio'}</h2>

        <button
          className="button button-outline"
          disabled={busy}
          onClick={() =>
            void load().catch((error) => setMessage(String(error)))
          }
        >
          Refresh
        </button>
      </div>

      <p role="status">{message}</p>

      {!data ? (
        <p>Portfolio data not loaded.</p>
      ) : (
        <>
          {!data.configured && <p>Image storage is not configured.</p>}
          {vehiclePhotos && (
            <p>
              Create one photo album for each vehicle. Upload real exterior,
              interior and luggage photos. Publish the album and the individual
              photos. Crop or blur number plates and people unless you have
              permission to publish them. Car names come from Vehicles. Set the
              album display order to arrange the vehicle sections. Every
              published photo appears in that vehicle’s own carousel, in photo
              display order. The first photo is its cover. The description and
              photo captions and specifications are public when published;
              include only verified features, not private notes.
            </p>
          )}

          <div className="owner-stats">
            <div className="owner-card">
              <small>Albums</small>
              <h2>{albums.length}</h2>
            </div>

            <div className="owner-card">
              <small>Photographs</small>
              <h2>{photos.length}</h2>
            </div>

            <div className="owner-card">
              <small>Published photographs</small>
              <h2>{photos.filter(isPublic).length}</h2>
            </div>
          </div>

          <div className="owner-card">
            <h3>Storage usage</h3>
            <progress value={used} max={limit} style={{ width: '100%' }} />
            <p>
              {(used / 1000000).toFixed(2)} MB / {limit / 1000000000} GB ·{' '}
              {((limit - used) / 1000000).toFixed(2)} MB available
            </p>
          </div>

          <form
            className="owner-card owner-grid"
            onSubmit={(e) => {
              e.preventDefault();

              const form = new FormData(e.currentTarget);

              void action({
                action: 'CREATE_ALBUM',
                title: form.get('title'),
                description: form.get('description'),
                category: vehiclePhotos ? 'OTHER' : form.get('category'),
                ...(vehiclePhotos
                  ? {
                      vehicleId: form.get('vehicleId'),
                      vehicleAc: form.get('vehicleAc'),
                      vehicleLuggage: form.get('vehicleLuggage'),
                    }
                  : {}),
              });
            }}
          >
            <h3>{vehiclePhotos ? 'Create vehicle album' : 'Create album'}</h3>

            <label>
              Album name
              <input name="title" maxLength={120} required />
            </label>

            {vehiclePhotos ? (
              <label>
                Vehicle
                <select name="vehicleId" required>
                  <option value="">Select vehicle</option>
                  {(data.vehicles ?? [])
                    .filter(
                      (v) =>
                        v.status !== 'RETIRED' &&
                        !albums.some((a) => a.vehicle_id === v.id),
                    )
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.display_name} · {v.registration_number ?? v.id}
                      </option>
                    ))}
                </select>
              </label>
            ) : (
              <label>
                Category
                <select name="category">
                  <CategoryOptions />
                </select>
              </label>
            )}

            <label>
              {vehiclePhotos
                ? 'Public vehicle features / description'
                : 'Description'}
              <textarea
                name="description"
                maxLength={2000}
                placeholder={
                  vehiclePhotos
                    ? 'e.g. verified comfort and interior features'
                    : undefined
                }
              />
            </label>

            {vehiclePhotos && <VehicleSpecificationInputs />}

            <button className="button button-gold" disabled={busy}>
              Create album
            </button>
          </form>

          <div className="owner-card owner-grid">
            <h3>Upload photographs</h3>

            <label>
              Destination album
              <select
                value={albumId}
                disabled={busy}
                onChange={(e) => setAlbumId(e.target.value)}
              >
                <option value="">Select album</option>

                {albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
                if (!busy) setDragging(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                  setDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (!busy) {
                  selectFiles(Array.from(e.dataTransfer.files));
                  if (fileInput.current) fileInput.current.value = '';
                }
              }}
              style={{
                border: '2px dashed',
                borderColor: dragging ? '#a58b50' : '#9ca3af',
                borderRadius: '12px',
                padding: '20px',
                background: dragging ? 'rgba(165,139,80,0.12)' : 'transparent',
              }}
            >
              <label>
                Drop photographs here or choose files
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={busy}
                  onChange={(e) => {
                    selectFiles(Array.from(e.currentTarget.files ?? []));
                    e.currentTarget.value = '';
                  }}
                />
              </label>
              <small>
                Up to 10 photographs per batch. A new selection replaces the
                previous selection.
              </small>
            </div>
            {files.length > 0 && (
              <div>
                <ul className="portfolio-jobs">
                  {files.map((file, i) => (
                    <li key={`${file.name}-${i}`}>
                      <span>{file.name}</span>
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={busy}
                        onClick={() =>
                          setFiles((old) =>
                            old.filter((_, index) => index !== i),
                          )
                        }
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="button button-outline"
                  disabled={busy}
                  onClick={() => {
                    setFiles([]);
                    setJobs([]);
                  }}
                >
                  Clear selection
                </button>
              </div>
            )}

            <small>
              JPEG, PNG or WebP. Automatically compressed to WebP. Maximum 1920
              pixels and 1 MB per upload.
            </small>

            <button
              type="button"
              className="button button-gold"
              disabled={busy || !albumId || !files.length || !data.configured}
              onClick={() => void upload()}
            >
              {jobs.some((j) => j.state === 'Failed')
                ? 'Retry / upload'
                : 'Upload'}{' '}
              {files.length} photographs
            </button>

            <p role="status">{progress}</p>
            <p>Only upload images you have permission to publish.</p>
            {jobs.length > 0 && (
              <ul className="portfolio-jobs">
                {jobs.map((j, i) => (
                  <li key={i}>
                    <span>{j.name}</span>
                    <strong>{j.state}</strong>
                  </li>
                ))}
              </ul>
            )}
            {files.length > 0 && (
              <small>{files.length} selected or awaiting retry.</small>
            )}
          </div>

          <h3>Manage albums</h3>

          {!albums.length && <p>No albums created yet.</p>}

          {albums.map((a) => (
            <form
              key={a.id + JSON.stringify(a)}
              className="owner-card owner-grid"
              onSubmit={(e) => {
                e.preventDefault();

                const f = new FormData(e.currentTarget);

                void action({
                  action: 'UPDATE_ALBUM',
                  id: a.id,
                  title: f.get('title'),
                  description: f.get('description'),
                  category: vehiclePhotos ? 'OTHER' : f.get('category'),
                  ...(vehiclePhotos
                    ? {
                        vehicleAc: f.get('vehicleAc'),
                        vehicleLuggage: f.get('vehicleLuggage'),
                      }
                    : {}),
                  published: f.has('published'),
                  sortOrder: Number(f.get('sortOrder')),
                });
              }}
            >
              <label>
                Album name
                <input
                  name="title"
                  defaultValue={a.title}
                  maxLength={120}
                  required
                />
              </label>

              {vehiclePhotos ? (
                <p>
                  <strong>Vehicle:</strong>{' '}
                  {(data.vehicles ?? []).find((v) => v.id === a.vehicle_id)
                    ?.display_name ?? 'Unavailable vehicle'}
                </p>
              ) : (
                <label>
                  Category
                  <select name="category" defaultValue={a.category}>
                    <CategoryOptions />
                  </select>
                </label>
              )}

              <label>
                {vehiclePhotos
                  ? 'Public vehicle features / description'
                  : 'Description'}
                <textarea
                  name="description"
                  defaultValue={a.description}
                  maxLength={2000}
                />
              </label>

              {vehiclePhotos && <VehicleSpecificationInputs album={a} />}

              <label>
                Display order
                <input
                  type="number"
                  name="sortOrder"
                  min="0"
                  max="100000"
                  defaultValue={a.sort_order}
                />
              </label>

              <label className="owner-check">
                <input
                  type="checkbox"
                  name="published"
                  defaultChecked={Boolean(a.published)}
                />
                Publish album
              </label>

              <button className="button button-gold" disabled={busy}>
                Save album
              </button>

              <button
                type="button"
                className="button button-outline"
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Delete this empty album?')) {
                    void action({
                      action: 'DELETE_ALBUM',
                      id: a.id,
                    });
                  }
                }}
              >
                Delete album
              </button>
            </form>
          ))}

          <h3>Manage photographs</h3>
          <div className="owner-card owner-grid">
            <label>
              Search photographs
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <label>
              Album
              <select
                value={albumFilter}
                onChange={(e) => setAlbumFilter(e.target.value)}
              >
                <option value="ALL">All albums</option>
                {albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Visibility
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="ALL">All photographs</option>
                <option value="PUBLIC">Published</option>
                <option value="PRIVATE">Unpublished</option>
                <option value="FAILED">Needs attention</option>
              </select>
            </label>
            <small>
              {visible.length} of {photos.length} photographs
            </small>
          </div>
          {photos.length > 0 && !visible.length && (
            <p>No matching photographs.</p>
          )}

          {!photos.length && <p>No photographs uploaded yet.</p>}

          <div className="portfolio-photo-grid">
            {visible.map((p) => (
              <form
                key={p.id + JSON.stringify(p)}
                className="owner-card portfolio-photo-card"
                onSubmit={(e) => {
                  e.preventDefault();

                  const f = new FormData(e.currentTarget);

                  void action({
                    action: 'UPDATE_PHOTO',
                    id: p.id,
                    albumId: f.get('albumId'),
                    title: f.get('title'),
                    altText: f.get('altText'),
                    published: f.has('published'),
                    featured: !vehiclePhotos && f.has('featured'),
                    sortOrder: Number(f.get('sortOrder')),
                  });
                }}
              >
                {p.status === 'READY' && (
                  <img
                    src={`${API}/image/${p.id}?v=${previewVersion}`}
                    alt={p.alt_text || 'Private photo preview'}
                    loading="lazy"
                  />
                )}

                <p>
                  {p.status === 'READY'
                    ? isPublic(p)
                      ? 'Published'
                      : 'Unpublished'
                    : p.status}{' '}
                  · {(p.size_bytes / 1024).toFixed(0)} KB
                </p>

                <label>
                  Title
                  <input name="title" defaultValue={p.title} maxLength={120} />
                </label>

                <label>
                  Image description / alt text
                  <textarea
                    name="altText"
                    defaultValue={p.alt_text}
                    maxLength={250}
                  />
                </label>

                <label>
                  Album
                  <select name="albumId" defaultValue={p.album_id}>
                    {albums
                      .filter((a) => !vehiclePhotos || a.id === p.album_id)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.title}
                        </option>
                      ))}
                  </select>
                </label>

                <label>
                  Display order
                  <input
                    name="sortOrder"
                    type="number"
                    min="0"
                    max="100000"
                    defaultValue={p.sort_order}
                  />
                </label>

                <label className="owner-check">
                  <input
                    name="published"
                    type="checkbox"
                    defaultChecked={Boolean(p.published)}
                  />
                  Publish photograph
                </label>

                {!vehiclePhotos && (
                  <label className="owner-check">
                    <input
                      name="featured"
                      type="checkbox"
                      defaultChecked={Boolean(p.featured)}
                    />
                    Feature on homepage
                  </label>
                )}

                <button
                  className="button button-gold"
                  disabled={busy || p.status !== 'READY'}
                >
                  Save photograph
                </button>
                {p.status === 'READY' && (
                  <label>
                    Replace photograph (saved metadata retained)
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busy || !data.configured}
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0];
                        e.currentTarget.value = '';
                        if (file) void replacePhoto(p.id, file);
                      }}
                    />
                  </label>
                )}

                <button
                  type="button"
                  className="button button-outline"
                  disabled={busy || p.status === 'UPLOADING'}
                  onClick={() => {
                    if (window.confirm('Permanently delete photograph?')) {
                      void action({
                        action: 'DELETE_PHOTO',
                        id: p.id,
                      });
                    }
                  }}
                >
                  Delete photograph
                </button>
              </form>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
