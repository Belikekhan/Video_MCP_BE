import net from 'node:net';
import { AppError } from '../middlewares/error.middleware.js';

const POLLINATIONS_BASE_URL = 'https://image.pollinations.ai/prompt';
const IMAGE_PROXY_TIMEOUT_MS = 15000;
const MAX_POLLINATIONS_RETRIES = 1;

/**
 * Build a Pollinations vertical (720x1280) image generation URL from an English prompt.
 * @param {string} imagePrompt
 * @returns {string}
 */
export function buildPollinationsImageUrl(imagePrompt) {
  if (!imagePrompt || typeof imagePrompt !== 'string' || !imagePrompt.trim()) {
    throw new AppError('Scene imagePrompt must be a non-empty string.', 500);
  }

  const encoded = encodeURIComponent(imagePrompt.trim());
  return `${POLLINATIONS_BASE_URL}/${encoded}?width=720&height=1280&nologo=true`;
}

/**
 * Check if a hostname resolves syntactically to a loopback or private IP range.
 * @param {string} hostname
 * @returns {boolean}
 */
function isPrivateOrLocalHost(hostname) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (
    normalized === 'localhost' ||
    normalized.endsWith('.localhost') ||
    normalized === '::1' ||
    normalized === '0.0.0.0'
  ) {
    return true;
  }

  const ipVersion = net.isIP(normalized);
  if (ipVersion === 4) {
    const parts = normalized.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  } else if (ipVersion === 6) {
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Fetch an image URL with a timeout and parse its buffer + content-type.
 */
async function attemptImageFetch(targetUrl) {
  const response = await fetch(targetUrl, {
    method: 'GET',
    headers: {
      Accept: 'image/*',
      'User-Agent': 'AI-Video-Generator/1.0',
    },
    signal: AbortSignal.timeout(IMAGE_PROXY_TIMEOUT_MS),
  });

  if (!response.ok) {
    const err = new Error(`Upstream image server responded with status ${response.status}.`);
    err.status = response.status;
    throw err;
  }

  const rawContentType = response.headers.get('content-type') || '';
  const contentType = rawContentType.split(';')[0].trim() || 'image/jpeg';

  if (rawContentType && !contentType.startsWith('image/')) {
    throw new Error(`Upstream URL did not return an image (received ${contentType}).`);
  }

  const arrayBuffer = await response.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType,
  };
}

/**
 * Fetch an external image server-side so client-side FFmpeg.wasm avoids CORS errors.
 * Retries transient Pollinations 5xx errors and falls back to Picsum if Pollinations
 * returns 402/503 so client-side rendering remains resilient.
 * @param {string} rawUrl
 * @returns {Promise<{ buffer: Buffer, contentType: string }>}
 */
export async function fetchProxiedImage(rawUrl) {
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

  if (isPrivateOrLocalHost(parsedUrl.hostname)) {
    throw new AppError('Access to local or private network URLs is forbidden.', 403);
  }

  const isPollinations = parsedUrl.hostname === 'image.pollinations.ai';
  let lastError;

  const attempts = isPollinations ? MAX_POLLINATIONS_RETRIES + 1 : 1;
  for (let i = 0; i < attempts; i++) {
    try {
      return await attemptImageFetch(parsedUrl.toString());
    } catch (err) {
      lastError = err;
      const retryable = err.status === 502 || err.status === 503 || err.status === 504 || err.status === 429;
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
      return await attemptImageFetch(`https://picsum.photos/seed/${seed}/720/1280`);
    } catch (fallbackErr) {
      lastError = fallbackErr;
    }
  }

  throw new AppError(
    `Failed to fetch image from upstream: ${lastError?.message || 'Unknown error'}`,
    502
  );
}
