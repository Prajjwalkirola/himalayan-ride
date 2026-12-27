import {
  imageKitConfigured,
  validateWebP,
  uploadImage,
  deleteImage,
  signedImageUrl,
  type ImageKitBindings,
} from './imagekit';
import { idSchema } from '@himalayan/validation/reservation';

export type PortfolioBindings = ImageKitBindings & {
  DB: D1Database;
};

const CATEGORIES = [
  'WEDDING',
  'PRE_WEDDING',
  'EVENT',
  'VIDEOGRAPHY',
  'OTHER',
] as const;

const MAX_IMAGE_BYTES = 1048576;

export class PortfolioError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'PortfolioError';
  }
}

function cleanText(value: unknown, max: number, required = false): string {
  if (typeof value !== 'string') {
    if (!required && value == null) return '';
    throw new PortfolioError('Invalid text value.');
  }

  const text = value.trim();

  if (text.length > max || (required && !text)) {
    throw new PortfolioError('Invalid text length.');
  }

  return text;
}

function vehicleAc(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (value === 'AVAILABLE' || value === 'NOT_AVAILABLE') return value;
  throw new PortfolioError('Invalid air conditioning value.');
}

function identifier(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
      value,
    )
  ) {
    throw new PortfolioError('Invalid identifier.');
  }

  return value;
}

function flag(value: unknown): number {
  if (value === true || value === 1) return 1;
  if (value === false || value === 0) return 0;

  throw new PortfolioError('Invalid status.');
}

function order(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 100000
  ) {
    throw new PortfolioError('Invalid display order.');
  }

  return value;
}

// ======================================================
// ADMIN DASHBOARD
// ======================================================

export async function portfolioOverview(env: PortfolioBindings) {
  const [albums, photos, storage, vehicles] = await Promise.all([
    env.DB.prepare(
      `
      SELECT *
      FROM portfolio_albums
      ORDER BY sort_order, created_at DESC
    `,
    ).all(),

    env.DB.prepare(
      `
      SELECT *
      FROM portfolio_photos
      ORDER BY sort_order, created_at DESC
    `,
    ).all(),

    env.DB.prepare(
      `
      SELECT *
      FROM portfolio_storage_usage
    `,
    ).first(),
    env.DB.prepare(
      'SELECT id,display_name,registration_number,status,capacity_status FROM vehicles ORDER BY display_name,id',
    ).all(),
  ]);

  return {
    configured: imageKitConfigured(env),
    albums: albums.results,
    photos: photos.results,
    storage,
    vehicles: vehicles.results,
  };
}

// ======================================================
// CREATE ALBUM
// ======================================================

export async function createAlbum(
  env: PortfolioBindings,
  input: Record<string, unknown>,
) {
  const title = cleanText(input.title, 120, true);
  const description = cleanText(input.description, 2000);

  const category = cleanText(input.category, 30, true);

  if (!(CATEGORIES as readonly string[]).includes(category)) {
    throw new PortfolioError('Invalid album category.');
  }

  const vehicleId =
    input.vehicleId == null || input.vehicleId === '' ? null : input.vehicleId;
  if (vehicleId !== null) {
    if (!idSchema.safeParse(vehicleId).success || category !== 'OTHER')
      throw new PortfolioError('Invalid vehicle album.');
    if (
      !(await env.DB.prepare(
        "SELECT id FROM vehicles WHERE id=? AND status<>'RETIRED'",
      )
        .bind(vehicleId)
        .first())
    )
      throw new PortfolioError('Vehicle not found.', 404);
    if (
      await env.DB.prepare('SELECT id FROM portfolio_albums WHERE vehicle_id=?')
        .bind(vehicleId)
        .first()
    )
      throw new PortfolioError('This vehicle already has a photo album.', 409);
  }
  const ac = vehicleAc(input.vehicleAc);
  const luggage = cleanText(input.vehicleLuggage, 120) || null;
  if (vehicleId === null && (ac !== null || luggage !== null))
    throw new PortfolioError('Specifications require a vehicle album.');
  const id = crypto.randomUUID();

  await env.DB.prepare(
    `
    INSERT INTO portfolio_albums (
      id, title, description, category, vehicle_id, vehicle_ac, vehicle_luggage
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `,
  )
    .bind(id, title, description, category, vehicleId, ac, luggage)
    .run();

  return { id, status: 'CREATED' };
}

// ======================================================
// UPDATE ALBUM
// ======================================================

export async function updateAlbum(
  env: PortfolioBindings,
  input: Record<string, unknown>,
) {
  const id = identifier(input.id);
  const title = cleanText(input.title, 120, true);
  const description = cleanText(input.description, 2000);
  const category = cleanText(input.category, 30, true);

  if (!(CATEGORIES as readonly string[]).includes(category)) {
    throw new PortfolioError('Invalid album category.');
  }

  const setAc = Object.hasOwn(input, 'vehicleAc');
  const setLuggage = Object.hasOwn(input, 'vehicleLuggage');
  const ac = vehicleAc(input.vehicleAc);
  const luggage = cleanText(input.vehicleLuggage, 120) || null;
  if (ac !== null || luggage !== null) {
    const album = await env.DB.prepare(
      'SELECT vehicle_id FROM portfolio_albums WHERE id=?',
    )
      .bind(id)
      .first<{ vehicle_id: string | null }>();
    if (!album) throw new PortfolioError('Album not found.', 404);
    if (!album.vehicle_id)
      throw new PortfolioError('Specifications require a vehicle album.');
  }

  const result = await env.DB.prepare(
    `
    UPDATE portfolio_albums
    SET title = ?,
        description = ?,
        category = ?,
        published = ?,
        sort_order = ?,
        vehicle_ac = CASE WHEN ?=1 THEN ? ELSE vehicle_ac END,
        vehicle_luggage = CASE WHEN ?=1 THEN ? ELSE vehicle_luggage END,
        updated_at = unixepoch()
    WHERE id = ?
  `,
  )
    .bind(
      title,
      description,
      category,
      flag(input.published),
      order(input.sortOrder ?? 0),
      Number(setAc),
      ac,
      Number(setLuggage),
      luggage,
      id,
    )
    .run();

  if (!result.meta.changes) {
    throw new PortfolioError('Album not found.', 404);
  }

  return { status: 'UPDATED' };
}

// ======================================================
// DELETE EMPTY ALBUM
// ======================================================

export async function deleteAlbum(env: PortfolioBindings, value: unknown) {
  const id = identifier(value);

  const result = await env.DB.prepare(
    `
    DELETE FROM portfolio_albums
    WHERE id = ?
      AND NOT EXISTS (
        SELECT 1
        FROM portfolio_photos
        WHERE album_id = ?
      )
  `,
  )
    .bind(id, id)
    .run();

  if (!result.meta.changes) {
    throw new PortfolioError(
      'Album does not exist or still contains photographs.',
      409,
    );
  }

  return { status: 'DELETED' };
}

// ======================================================
// UPLOAD PHOTOGRAPH
// ======================================================

export async function uploadPortfolioPhoto(
  env: PortfolioBindings,
  input: {
    albumId: unknown;
    title?: unknown;
    altText?: unknown;
    bytes: Uint8Array;
  },
) {
  if (!imageKitConfigured(env)) {
    throw new PortfolioError('Image storage is unavailable.', 503);
  }

  const albumId = identifier(input.albumId);
  const title = cleanText(input.title, 120);
  const altText = cleanText(input.altText, 250);

  validateWebP(input.bytes);

  const album = await env.DB.prepare(
    `
    SELECT id
    FROM portfolio_albums
    WHERE id = ?
  `,
  )
    .bind(albumId)
    .first();

  if (!album) {
    throw new PortfolioError('Album not found.', 404);
  }

  const id = crypto.randomUUID();

  // Reserve the maximum allowed size before the
  // external upload. Database triggers enforce quota.

  try {
    await env.DB.prepare(
      `
      INSERT INTO portfolio_photos (
        id,
        album_id,
        title,
        alt_text,
        size_bytes,
        width,
        height,
        status
      )
      VALUES (?, ?, ?, ?, ?, 1, 1, 'UPLOADING')
    `,
    )
      .bind(id, albumId, title, altText, MAX_IMAGE_BYTES)
      .run();
  } catch (error) {
    if (String(error).includes('PORTFOLIO_STORAGE_LIMIT')) {
      throw new PortfolioError('Portfolio storage limit reached.', 409);
    }

    throw error;
  }

  let asset: Awaited<ReturnType<typeof uploadImage>> | undefined;

  try {
    asset = await uploadImage(env, input.bytes, id);

    const result = await env.DB.prepare(
      `
      UPDATE portfolio_photos
      SET imagekit_file_id = ?,
          imagekit_path = ?,
          size_bytes = ?,
          width = ?,
          height = ?,
          status = 'READY',
          updated_at = unixepoch()
      WHERE id = ?
        AND status = 'UPLOADING'
    `,
    )
      .bind(
        asset.fileId,
        asset.filePath,
        asset.size,
        asset.width,
        asset.height,
        id,
      )
      .run();

    if (!result.meta.changes) {
      throw new Error('Upload state changed.');
    }

    return {
      id,
      status: 'READY',
    };
  } catch (error) {
    console.error('[Portfolio upload failed]', {
      photoId: id,
      errorType: error instanceof Error ? error.name : 'UnknownError',
      reason:
        error instanceof Error
          ? error.message
              .slice(0, 300)
              .replace(/(?:private_|public_)[a-zA-Z0-9+/_=-]+/g, '[REDACTED]')
          : 'Unknown upload failure',
    });

    // Keep failed reservations for reconciliation.
    // An external upload might have succeeded even
    // if its response was lost.

    await env.DB.prepare(
      `
      UPDATE portfolio_photos
      SET status = 'FAILED',
          imagekit_file_id = ?,
          imagekit_path = ?,
          published = 0,
          featured = 0,
          updated_at = unixepoch()
      WHERE id = ?
        AND status = 'UPLOADING'
    `,
    )
      .bind(asset?.fileId ?? null, asset?.filePath ?? null, id)
      .run();

    throw new PortfolioError('Image upload could not be completed.', 502);
  }
}

// ======================================================
// UPDATE PHOTOGRAPH
// ======================================================

export async function updatePortfolioPhoto(
  env: PortfolioBindings,
  input: Record<string, unknown>,
) {
  const id = identifier(input.id);
  const albumId = identifier(input.albumId);

  const published = flag(input.published);
  const featured = flag(input.featured);

  if (featured && !published) {
    throw new PortfolioError('Publish a photograph before featuring it.');
  }

  const result = await env.DB.prepare(
    `
    UPDATE portfolio_photos
    SET album_id = ?,
        title = ?,
        alt_text = ?,
        published = ?,
        featured = ?,
        sort_order = ?,
        updated_at = unixepoch()
    WHERE id = ?
      AND status = 'READY'
      AND EXISTS (
        SELECT 1
        FROM portfolio_albums
        WHERE id = ?
      )
  `,
  )
    .bind(
      albumId,
      cleanText(input.title, 120),
      cleanText(input.altText, 250, published === 1),
      published,
      featured,
      order(input.sortOrder ?? 0),
      id,
      albumId,
    )
    .run();

  if (!result.meta.changes) {
    throw new PortfolioError('Photograph or album unavailable.', 404);
  }

  return { status: 'UPDATED' };
}

// ======================================================
// DELETE PHOTOGRAPH
// ======================================================

export async function deletePortfolioPhoto(
  env: PortfolioBindings,
  value: unknown,
) {
  const id = identifier(value);

  const photo = await env.DB.prepare(
    `
    UPDATE portfolio_photos
    SET status = 'DELETING',
        published = 0,
        featured = 0,
        updated_at = unixepoch()
    WHERE id = ?
      AND status IN ('READY', 'FAILED', 'DELETING')
      AND NOT EXISTS (SELECT 1 FROM portfolio_replacements WHERE photo_id = portfolio_photos.id AND status = 'UPLOADING')
      AND imagekit_file_id IS NOT NULL
    RETURNING imagekit_file_id
  `,
  )
    .bind(id)
    .first<{
      imagekit_file_id: string;
    }>();

  if (!photo) {
    throw new PortfolioError(
      'Photograph unavailable or requires reconciliation.',
      409,
    );
  }

  try {
    await deleteImage(env, photo.imagekit_file_id);
  } catch {
    throw new PortfolioError('Image deletion failed. Please retry.', 502);
  }

  await env.DB.prepare(
    `
    DELETE FROM portfolio_photos
    WHERE id = ?
      AND status = 'DELETING'
      AND imagekit_file_id = ?
  `,
  )
    .bind(id, photo.imagekit_file_id)
    .run();

  return { status: 'DELETED' };
}

// ======================================================
// PUBLIC GALLERY
// ======================================================

export async function publicPortfolio(
  env: PortfolioBindings,
  featuredOnly = false,
) {
  const albums = await env.DB.prepare(
    `
    SELECT id, title, description, category, sort_order
    FROM portfolio_albums
    WHERE published = 1 AND vehicle_id IS NULL
    ORDER BY sort_order, created_at DESC
    LIMIT 100
  `,
  ).all();

  const photos = await env.DB.prepare(
    `
    SELECT
      p.id,
      p.album_id,
      p.title,
      p.alt_text,
      p.width,
      p.height,
      p.featured,
      p.sort_order
    FROM portfolio_photos p
    INNER JOIN portfolio_albums a
      ON a.id = p.album_id
    WHERE p.status = 'READY'
      AND p.published = 1
      AND a.published = 1
      AND a.vehicle_id IS NULL
      AND (? = 0 OR p.featured = 1)
    ORDER BY p.sort_order, p.created_at DESC
    LIMIT ?
  `,
  )
    .bind(featuredOnly ? 1 : 0, featuredOnly ? 8 : 200)
    .all();

  return {
    albums: albums.results,
    photos: photos.results.map((photo) => ({
      ...photo,
      imageUrl: `/api/v1/portfolio/image/${photo.id}`,
    })),
  };
}

export async function publicVehicleGallery(env: PortfolioBindings) {
  const [vehicles, photos] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(`
      SELECT v.id,v.display_name,v.passenger_capacity,a.description AS description,
        a.vehicle_ac AS air_conditioning,a.vehicle_luggage AS luggage_space
      FROM vehicles v LEFT JOIN portfolio_albums a ON a.vehicle_id=v.id AND a.published=1
      WHERE v.status='ACTIVE' AND v.capacity_status='VERIFIED'
      ORDER BY coalesce(a.sort_order,100001),v.display_name,v.id LIMIT 100
    `),
    env.DB.prepare(`
      SELECT p.id,a.vehicle_id,p.title,p.alt_text,p.width,p.height
      FROM portfolio_photos p JOIN portfolio_albums a ON a.id=p.album_id JOIN vehicles v ON v.id=a.vehicle_id
      WHERE p.status='READY' AND p.published=1 AND a.published=1 AND v.status='ACTIVE' AND v.capacity_status='VERIFIED'
        AND v.id IN (SELECT vv.id FROM vehicles vv LEFT JOIN portfolio_albums aa ON aa.vehicle_id=vv.id AND aa.published=1 WHERE vv.status='ACTIVE' AND vv.capacity_status='VERIFIED' ORDER BY coalesce(aa.sort_order,100001),vv.display_name,vv.id LIMIT 100)
      ORDER BY a.sort_order,p.sort_order,p.created_at DESC,p.id LIMIT 300
    `),
  ]);
  return {
    vehicles: vehicles?.results ?? [],
    photos: (photos?.results ?? []).map((p) => ({
      ...p,
      imageUrl: '/api/v1/portfolio/image/' + p.id,
    })),
  };
}

// ======================================================
// SECURE IMAGE DELIVERY
// ======================================================

export async function portfolioImage(
  env: PortfolioBindings,
  value: unknown,
  owner = false,
): Promise<Response> {
  const id = identifier(value);

  const photo = await env.DB.prepare(
    `
    SELECT p.imagekit_path
    FROM portfolio_photos p
    INNER JOIN portfolio_albums a
      ON a.id = p.album_id
    WHERE p.id = ?
      AND p.status = 'READY'
      AND (
        ? = 1 OR (
          p.published = 1
          AND a.published = 1
          AND (a.vehicle_id IS NULL OR EXISTS (SELECT 1 FROM vehicles v WHERE v.id=a.vehicle_id AND v.status='ACTIVE' AND v.capacity_status='VERIFIED'))
        )
      )
  `,
  )
    .bind(id, owner ? 1 : 0)
    .first<{
      imagekit_path: string;
    }>();

  if (!photo) {
    throw new PortfolioError('Photograph not found.', 404);
  }

  const url = await signedImageUrl(env, photo.imagekit_path);

  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  console.info('[ImageKit delivery]', {
    photoId: id,
    status: response.status,
    contentType: response.headers.get('Content-Type'),
  });

  if (
    !response.ok ||
    !response.body ||
    !response.headers
      .get('Content-Type')
      ?.toLowerCase()
      .startsWith('image/webp')
  ) {
    throw new PortfolioError('Image temporarily unavailable.', 502);
  }

  return new Response(response.body, {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

export async function replacePortfolioPhoto(
  env: PortfolioBindings,
  value: unknown,
  bytes: Uint8Array,
) {
  const photoId = identifier(value);
  if (!imageKitConfigured(env))
    throw new PortfolioError('Image storage is unavailable.', 503);
  validateWebP(bytes);
  const id = crypto.randomUUID();
  try {
    const reservation = await env.DB.prepare(
      `INSERT INTO portfolio_replacements(id,photo_id,old_file_id,size_bytes,status)
      SELECT ?,id,imagekit_file_id,?,'UPLOADING' FROM portfolio_photos WHERE id=? AND status='READY'`,
    )
      .bind(id, MAX_IMAGE_BYTES, photoId)
      .run();
    if (!reservation.meta.changes)
      throw new PortfolioError('Photograph unavailable.', 409);
  } catch (error) {
    if (error instanceof PortfolioError) throw error;
    if (/PORTFOLIO_STORAGE_LIMIT|UNIQUE constraint/i.test(String(error)))
      throw new PortfolioError(
        'Storage limit or replacement already in progress.',
        409,
      );
    throw error;
  }
  let asset: Awaited<ReturnType<typeof uploadImage>> | undefined;
  try {
    asset = await uploadImage(env, bytes, id);
    await env.DB.prepare(
      `UPDATE portfolio_replacements SET asset_file_id=?,asset_path=? WHERE id=? AND status='UPLOADING'`,
    )
      .bind(asset.fileId, asset.filePath, id)
      .run();
    const result = await env.DB.prepare(
      `UPDATE portfolio_photos SET imagekit_file_id=?,imagekit_path=?,size_bytes=?,width=?,height=?,updated_at=unixepoch()
      WHERE id=? AND status='READY' AND imagekit_file_id=(SELECT old_file_id FROM portfolio_replacements WHERE id=? AND status='UPLOADING')`,
    )
      .bind(
        asset.fileId,
        asset.filePath,
        asset.size,
        asset.width,
        asset.height,
        photoId,
        id,
      )
      .run();
    if (!result.meta.changes) throw new Error('Photograph state changed.');
  } catch {
    // Never delete an asset after an ambiguous database response.
    const committed = await env.DB.prepare(
      `SELECT status FROM portfolio_replacements WHERE id=?`,
    )
      .bind(id)
      .first<{ status: string }>();
    if (committed?.status === 'CLEANUP')
      return { id: photoId, status: 'REPLACED' };
    await env.DB.prepare(
      `UPDATE portfolio_replacements SET status='FAILED',asset_file_id=?,asset_path=? WHERE id=? AND status='UPLOADING'`,
    )
      .bind(asset?.fileId ?? null, asset?.filePath ?? null, id)
      .run();
    throw new PortfolioError(
      'Replacement could not be completed. Original photograph was not replaced.',
      502,
    );
  }
  return { id: photoId, status: 'REPLACED' };
}
