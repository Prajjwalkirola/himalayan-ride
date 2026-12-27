import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { BookingBindings } from './public-booking';
import { ImageKitError } from './imagekit';

import {
  PortfolioError,
  portfolioOverview,
  createAlbum,
  updateAlbum,
  deleteAlbum,
  uploadPortfolioPhoto,
  replacePortfolioPhoto,
  updatePortfolioPhoto,
  deletePortfolioPhoto,
  publicPortfolio,
  publicVehicleGallery,
  portfolioImage,
  type PortfolioBindings,
} from './portfolio';

const router = new Hono<{
  Bindings: BookingBindings & PortfolioBindings;
}>();

async function readBody(request: Request, limit: number): Promise<Uint8Array> {
  const length = Number(request.headers.get('Content-Length') ?? 0);

  if (length > limit) {
    throw new PortfolioError('Request too large.', 413);
  }

  if (!request.body) {
    throw new PortfolioError('Request body required.');
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > limit) {
        await reader.cancel();
        throw new PortfolioError('Request too large.', 413);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
}

async function jsonInput(request: Request): Promise<Record<string, unknown>> {
  if (
    !request.headers
      .get('Content-Type')
      ?.toLowerCase()
      .startsWith('application/json')
  ) {
    throw new PortfolioError('JSON required.', 415);
  }

  const bytes = await readBody(request, 8192);
  let input: unknown;

  try {
    input = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new PortfolioError('Invalid JSON.');
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new PortfolioError('Invalid request.');
  }

  return input as Record<string, unknown>;
}

router.onError((error, c) => {
  if (error instanceof PortfolioError) {
    return c.json(
      { error: error.message },
      error.status as ContentfulStatusCode,
    );
  }

  if (error instanceof ImageKitError) {
    return c.json({ error: error.message }, 400);
  }

  return c.json({ error: 'Portfolio service unavailable.' }, 503);
});

// Admin routes rely on the existing parent application's
// session authentication and same-origin middleware.

router.get('/api/v1/admin/portfolio', async (c) => {
  return c.json(await portfolioOverview(c.env));
});

router.post('/api/v1/admin/portfolio', async (c) => {
  const input = await jsonInput(c.req.raw);

  switch (input.action) {
    case 'CREATE_ALBUM':
      return c.json(await createAlbum(c.env, input), 201);

    case 'UPDATE_ALBUM':
      return c.json(await updateAlbum(c.env, input));

    case 'DELETE_ALBUM':
      return c.json(await deleteAlbum(c.env, input.id));

    case 'UPDATE_PHOTO':
      return c.json(await updatePortfolioPhoto(c.env, input));

    case 'DELETE_PHOTO':
      return c.json(await deletePortfolioPhoto(c.env, input.id));

    default:
      return c.json({ error: 'Invalid portfolio action.' }, 400);
  }
});

router.post('/api/v1/admin/portfolio/upload', async (c) => {
  const contentType = c.req.header('Content-Type') ?? '';

  if (!/^multipart\/form-data;/i.test(contentType)) {
    return c.json({ error: 'Multipart upload required.' }, 415);
  }

  const bytes = await readBody(c.req.raw, 1048576 + 16384);

  const request = new Request(c.req.url, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: new Uint8Array(bytes),
  });

  let form: FormData;

  try {
    form = await request.formData();
  } catch {
    return c.json({ error: 'Invalid upload data.' }, 400);
  }

  const file = form.get('file');

  if (
    !(file instanceof File) ||
    file.type !== 'image/webp' ||
    file.size < 20 ||
    file.size > 1048576
  ) {
    return c.json({ error: 'A valid WebP image up to 1 MB is required.' }, 400);
  }

  const result = await uploadPortfolioPhoto(c.env, {
    albumId: form.get('albumId'),
    title: form.get('title'),
    altText: form.get('altText'),
    bytes: new Uint8Array(await file.arrayBuffer()),
  });

  return c.json(result, 201);
});

router.post('/api/v1/admin/portfolio/replace', async (c) => {
  const contentType = c.req.header('Content-Type') ?? '';

  if (!/^multipart\/form-data;/i.test(contentType)) {
    return c.json({ error: 'Multipart upload required.' }, 415);
  }

  const bytes = await readBody(c.req.raw, 1048576 + 16384);

  const request = new Request(c.req.url, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: new Uint8Array(bytes),
  });

  let form: FormData;

  try {
    form = await request.formData();
  } catch {
    return c.json({ error: 'Invalid upload data.' }, 400);
  }

  const file = form.get('file');

  if (
    !(file instanceof File) ||
    file.type !== 'image/webp' ||
    file.size < 20 ||
    file.size > 1048576
  ) {
    return c.json({ error: 'A valid WebP image up to 1 MB is required.' }, 400);
  }

  return c.json(
    await replacePortfolioPhoto(
      c.env,
      form.get('photoId'),
      new Uint8Array(await file.arrayBuffer()),
    ),
  );
});

router.get('/api/v1/admin/portfolio/image/:id', async (c) => {
  return portfolioImage(c.env, c.req.param('id'), true);
});

router.get('/api/v1/vehicle-gallery', async (c) =>
  c.json(await publicVehicleGallery(c.env)),
);

router.get('/api/v1/portfolio', async (c) => {
  return c.json(await publicPortfolio(c.env, c.req.query('featured') === '1'));
});

router.get('/api/v1/portfolio/image/:id', async (c) => {
  return portfolioImage(c.env, c.req.param('id'), false);
});

export default router;
