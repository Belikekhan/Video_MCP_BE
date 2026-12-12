import { Readable } from 'node:stream';
import { AppError } from '../middlewares/error.middleware.js';

const POLLINATIONS_BASE_URL = 'https://image.pollinations.ai/prompt';
const PIXABAY_VIDEO_SEARCH_URL = 'https://pixabay.com/api/videos/';

const IMAGE_PROXY_TIMEOUT_MS = 15000;
const VIDEO_PROXY_TIMEOUT_MS = 45000;
const PIXABAY_API_TIMEOUT_MS = 12000;
const MAX_POLLINATIONS_RETRIES = 1;

const ALLOWED_MEDIA_HOSTS = new Set([
  'cdn.pixabay.com',
  'pixabay.com',
  'image.pollinations.ai',
  'gen.pollinations.ai',
]);

/**
 * Build a style-consistent Pollinations vertical (720x1280) image result
 * using a shared visualStyle and sharedSeed across scenes.
 * @param {string} visualStyle
 * @param {string} imagePrompt
 * @param {number} sharedSeed
 * @returns {{ mediaType: 'image', mediaUrl: string }}
 */
export function buildPollinationsImage(visualStyle, imagePrompt, sharedSeed) {
  const parts = [visualStyle, imagePrompt]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean);

  if (parts.length === 0) {
    throw new AppError('Scene imagePrompt must be a non-empty string.', 500);
  }

  const combinedPrompt = parts.join(', ');
  const encoded = encodeURIComponent(combinedPrompt);
  const seed = Number.isFinite(sharedSeed) ? Math.floor(sharedSeed) : 1;

  return {
    mediaType: 'image',
    mediaUrl: `${POLLINATIONS_BASE_URL}/${encoded}?width=720&height=1280&nologo=true&seed=${seed}`,
  };
}

/**
 * Fetch a deduplicated MP4 stock clip from Pixabay Video API for a scene query.
 * Falls back cleanly to buildPollinationsImage if PIXABAY_API_KEY is missing,
 * Pixabay returns 0 hits, or the Pixabay request fails.
 * @param {string} query
 * @param {object} [options]
 * @param {Set<number>} [options.usedVideoIds]
 * @param {string} [options.visualStyle]
 * @param {string} [options.imagePrompt]
 * @param {number} [options.sharedSeed]
 * @returns {Promise<{ mediaType: 'video' | 'image', mediaUrl: string }>}
 */
export async function fetchPixabayVideo(
  query,
  { usedVideoIds = new Set(), visualStyle = '', imagePrompt = '', sharedSeed = 1 } = {}
) {
  const apiKey = process.env.PIXABAY_API_KEY?.trim();
  const fallback = () =>
    buildPollinationsImage(visualStyle, imagePrompt || query, sharedSeed);

  if (!apiKey || !query || !query.trim()) {
    return fallback();
  }

  try {
    const searchUrl = `${PIXABAY_VIDEO_SEARCH_URL}?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query.trim())}&per_page=5&safesearch=true`;
    const response = await fetch(searchUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(PIXABAY_API_TIMEOUT_MS),
    });

    if (!response.ok) {
      return fallback();
    }

    const data = await response.json();
    const hits = Array.isArray(data?.hits) ? data.hits : [];

    for (const hit of hits) {
      if (!hit?.id || usedVideoIds.has(hit.id)) {
        continue;
      }

      const mediaUrl =
        hit?.videos?.medium?.url?.trim() || hit?.videos?.small?.url?.trim() || '';

      if (mediaUrl) {
        usedVideoIds.add(hit.id);
        return {
          mediaType: 'video',
          mediaUrl,
        };
      }
    }

    return fallback();
  } catch {
    return fallback();
  }
}

/**
 * Perform a single upstream media fetch and validate response headers.
 */
async function attemptMediaFetch(targetUrl, timeoutMs) {
  const response = await fetch(targetUrl, {
    method: 'GET',
    headers: {
      Accept: 'video/mp4,video/*,image/*,*/*;q=0.8',
      'User-Agent': 'AI-Video-Generator/1.0',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const err = new Error(
      `Upstream media server responded with status ${response.status}.`
    );
    err.status = response.status;
    throw err;
  }

  const rawContentType = response.headers.get('content-type') || '';
  const contentType = rawContentType.split(';')[0].trim() || 'application/octet-stream';

  const isAllowedMediaType =
    contentType.startsWith('image/') ||
    contentType.startsWith('video/') ||
    contentType === 'application/octet-stream';

  if (rawContentType && !isAllowedMediaType) {
    throw new Error(
      `Upstream URL did not return image or video media (received ${contentType}).`
    );
  }

  const contentLength = response.headers.get('content-length') || null;
  const stream = response.body
    ? Readable.fromWeb(response.body)
    : Readable.from(Buffer.from(await response.arrayBuffer()));

  return {
    stream,
    contentType,
    contentLength,
  };
}

/**
 * Stream an allowlisted external image or video server-side with CORS headers
 * so client-side FFmpeg.wasm can download clips without browser CORS errors.
 * @param {string} rawUrl
 * @returns {Promise<{ stream: Readable, contentType: string, contentLength: string | null }>}
 */
export async function fetchProxiedMedia(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new AppError('Query parameter "url" is required.', 400);
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl.trim());
  } catch {
    throw new AppError('Invalid "url" query parameter.', 400);
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new AppError('Only http and https URLs are supported.', 400);
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  if (!ALLOWED_MEDIA_HOSTS.has(hostname)) {
    throw new AppError(
      `Media proxy host "${hostname}" is not in the allowed media host list.`,
      403
    );
  }

  const isPollinations =
    hostname === 'image.pollinations.ai' || hostname === 'gen.pollinations.ai';
  const timeoutMs = hostname.includes('pixabay.com')
    ? VIDEO_PROXY_TIMEOUT_MS
    : IMAGE_PROXY_TIMEOUT_MS;

  let lastError;
  const attempts = isPollinations ? MAX_POLLINATIONS_RETRIES + 1 : 1;

  for (let i = 0; i < attempts; i++) {
    try {
      return await attemptMediaFetch(parsedUrl.toString(), timeoutMs);
    } catch (err) {
      lastError = err;
      const retryable =
        err.status === 502 ||
        err.status === 503 ||
        err.status === 504 ||
        err.status === 429;
      if (!isPollinations || !retryable || i === attempts - 1) {
        break;
      }
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }

  if (isPollinations) {
    try {
      const seed = encodeURIComponent(
        parsedUrl.pathname.slice(0, 48).replace(/[^a-zA-Z0-9_-]/g, '') || 'scene'
      );
      return await attemptMediaFetch(
        `https://picsum.photos/seed/${seed}/720/1280`,
        IMAGE_PROXY_TIMEOUT_MS
      );
    } catch (fallbackErr) {
      lastError = fallbackErr;
    }
  }

  throw new AppError(
    `Failed to fetch media from upstream: ${lastError?.message || 'Unknown error'}`,
    502
  );
}
