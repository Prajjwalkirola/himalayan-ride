
export type ImageKitBindings = {
  IMAGEKIT_PUBLIC_KEY?: string;
  IMAGEKIT_PRIVATE_KEY?: string;
  IMAGEKIT_URL_ENDPOINT?: string;
};

export type ImageKitAsset = {
  fileId: string;
  filePath: string;
  size: number;
  width: number;
  height: number;
};

const MAX_IMAGE_BYTES = 1048576;
const MAX_DIMENSION = 1920;
const PORTFOLIO_FOLDER = '/himalayan-ride/portfolio';

export class ImageKitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageKitError';
  }
}

// ======================================================
// CONFIGURATION
// ======================================================

export function imageKitConfigured(
  env: ImageKitBindings
): boolean {
  return Boolean(
    env.IMAGEKIT_PUBLIC_KEY?.trim() &&
    env.IMAGEKIT_PRIVATE_KEY?.trim() &&
    /^https:\/\/ik\.imagekit\.io\/[a-zA-Z0-9_-]+\/?$/
      .test(env.IMAGEKIT_URL_ENDPOINT ?? '')
  );
}

function authorization(
  env: ImageKitBindings
): string {
  if (!imageKitConfigured(env)) {
    throw new ImageKitError(
      'Image storage is not configured.'
    );
  }

  return `Basic ${btoa(
    `${env.IMAGEKIT_PRIVATE_KEY}:`
  )}`;
}

// ======================================================
// WEBP VALIDATION
// ======================================================

export function validateWebP(
  bytes: Uint8Array
): void {
  if (
    bytes.byteLength < 20 ||
    bytes.byteLength > MAX_IMAGE_BYTES
  ) {
    throw new ImageKitError(
      'Image must be smaller than or equal to 1 MB.'
    );
  }

  const text = (start: number, end: number) =>
    String.fromCharCode(...bytes.slice(start, end));

  if (
    text(0, 4) !== 'RIFF' ||
    text(8, 12) !== 'WEBP'
  ) {
    throw new ImageKitError(
      'Only WebP images are accepted.'
    );
  }

  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength
  );

  if (
    view.getUint32(4, true) + 8 !==
    bytes.byteLength
  ) {
    throw new ImageKitError(
      'Invalid WebP image length.'
    );
  }

  if (
    !['VP8 ', 'VP8L', 'VP8X']
      .includes(text(12, 16))
  ) {
    throw new ImageKitError(
      'Invalid WebP image.'
    );
  }
}

// ======================================================
// IMAGE DELETION
// ======================================================

export async function deleteImage(
  env: ImageKitBindings,
  fileId: string
): Promise<void> {

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(fileId)) {
    throw new ImageKitError(
      'Invalid image identifier.'
    );
  }

  const response = await fetch(
    `https://api.imagekit.io/v1/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: authorization(env)
      },
      redirect: 'error',
      signal: AbortSignal.timeout(20000)
    }
  );

  if (!response.ok && response.status !== 404) {
    throw new ImageKitError(
      'Image deletion failed.'
    );
  }
}

// ======================================================
// IMAGE UPLOAD
// ======================================================

export async function uploadImage(
  env: ImageKitBindings,
  bytes: Uint8Array,
  photoId: string
): Promise<ImageKitAsset> {

  validateWebP(bytes);

  if (!/^[a-f0-9-]{36}$/.test(photoId)) {
    throw new ImageKitError(
      'Invalid photograph identifier.'
    );
  }

  const form = new FormData();

  const image = new Blob(
    [new Uint8Array(bytes)],
    { type: 'image/webp' }
  );

  form.append(
    'file',
    image,
    `${photoId}.webp`
  );

  form.append(
    'fileName',
    `${photoId}.webp`
  );

  form.append('folder', PORTFOLIO_FOLDER);
  form.append('useUniqueFileName', 'false');
  form.append('overwriteFile', 'false');
  form.append('isPrivateFile', 'true');

  const response = await fetch(
    'https://upload.imagekit.io/api/v1/files/upload',
    {
      method: 'POST',
      headers: {
        Authorization: authorization(env)
      },
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(30000)
    }
  );

  if (!response.ok) {
    const details = await response.json().catch(() => null) as {
      message?: string;
      help?: string;
      error?: string;
    } | null;

    const message = String(
      details?.message ?? details?.error ?? 'Unknown provider error'
    ).slice(0, 500);

    console.error('[ImageKit upload rejected]', {
      status: response.status,
      message: message.replace(
        /(?:private_|public_)[a-zA-Z0-9+/_=-]+/g,
        '[REDACTED]'
      )
    });

    throw new ImageKitError(
      `ImageKit rejected upload: HTTP ${response.status}`
    );
  }

  const result =
    await response.json<Partial<ImageKitAsset>>();

  const valid =
    typeof result.fileId === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(result.fileId) &&
    result.filePath ===
      `${PORTFOLIO_FOLDER}/${photoId}.webp` &&
    typeof result.size === 'number' &&
    Number.isSafeInteger(result.size) &&
    result.size > 0 &&
    result.size <= MAX_IMAGE_BYTES &&
    typeof result.width === 'number' &&
    Number.isSafeInteger(result.width) &&
    result.width > 0 &&
    result.width <= MAX_DIMENSION &&
    typeof result.height === 'number' &&
    Number.isSafeInteger(result.height) &&
    result.height > 0 &&
    result.height <= MAX_DIMENSION;

  if (!valid) {
    if (
      typeof result.fileId === 'string' &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(result.fileId)
    ) {
      await deleteImage(env, result.fileId);
    }

    throw new ImageKitError(
      'Uploaded image failed validation.'
    );
  }

  return result as ImageKitAsset;
}

// ======================================================
// SIGNED IMAGE DELIVERY
// ======================================================

export async function signedImageUrl(
  env: ImageKitBindings,
  path: string
): Promise<string> {

  if (!imageKitConfigured(env)) {
    throw new ImageKitError(
      'Image storage is unavailable.'
    );
  }

  if (
    !/^\/himalayan-ride\/portfolio\/[a-f0-9-]{36}\.webp$/
      .test(path)
  ) {
    throw new ImageKitError(
      'Invalid image path.'
    );
  }

  const endpoint =
    env.IMAGEKIT_URL_ENDPOINT!.replace(/\/+$/, '');

  const deliveryPath = `/tr:f-webp${path}`;

  const expiry =
    Math.floor(Date.now() / 1000) + 300;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(
      env.IMAGEKIT_PRIVATE_KEY!
    ),
    {
      name: 'HMAC',
      hash: 'SHA-1'
    },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(
      deliveryPath.replace(/^\/+/, "") + expiry
    )
  );

  const hex = Array.from(
    new Uint8Array(signature),
    byte => byte.toString(16).padStart(2, '0')
  ).join('');

  return `${endpoint}${deliveryPath}?ik-t=${expiry}&ik-s=${hex}`;
}
