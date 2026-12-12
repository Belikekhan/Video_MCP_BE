import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getCloudinary } from '../config/cloudinary.js';
import {
  createVideo,
  deleteVideoById,
  findLatestVideos,
  findVideoById,
  updateVideoById,
} from '../models/video.model.js';
import { generateVideoScript } from '../services/script.service.js';
import { synthesizeSpeechBase64 } from '../services/tts.service.js';
import {
  buildPollinationsImage,
  fetchPixabayVideo,
  fetchProxiedMedia,
} from '../services/media.service.js';
import { AppError, assertEnvVars } from '../middlewares/error.middleware.js';

const SUPPORTED_LANGUAGES = new Set(['hi', 'en', 'mr']);
const SUPPORTED_VISUAL_MODES = new Set(['stock', 'ai']);
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidUuid(id) {
  if (!id || !UUID_REGEX.test(id)) {
    throw new AppError('Invalid video ID format. Expected a valid UUID.', 400);
  }
}

/**
 * Upload an in-memory video buffer to Cloudinary using upload_stream.
 * @param {Buffer} buffer
 * @returns {Promise<{ secure_url: string, public_id: string }>}
 */
function uploadVideoBufferToCloudinary(buffer) {
  const cloudinary = getCloudinary();

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        resource_type: 'video',
        folder: 'ai-videos',
      },
      (error, result) => {
        if (error) {
          return reject(
            new AppError(`Cloudinary upload failed: ${error.message}`, 502)
          );
        }
        if (!result?.secure_url || !result?.public_id) {
          return reject(
            new AppError('Cloudinary upload did not return a valid video URL.', 502)
          );
        }
        return resolve(result);
      }
    );

    Readable.from(buffer).pipe(uploadStream);
  });
}

/**
 * POST /api/videos/generate-assets
 * Generates script, TTS voiceovers (base64 MP3), and visual media
 * (Pixabay HD MP4 clips in 'stock' mode, or style-consistent Pollinations
 * images with a shared seed in 'ai' mode), then saves record in Supabase.
 */
export async function generateAssets(req, res) {
  const { prompt, language, visualMode = 'stock' } = req.body ?? {};

  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new AppError('Field "prompt" is required and must be a non-empty string.', 400);
  }

  const trimmedPrompt = prompt.trim();
  if (trimmedPrompt.length > 2000) {
    throw new AppError('Field "prompt" must not exceed 2000 characters.', 400);
  }

  if (typeof language !== 'string' || !SUPPORTED_LANGUAGES.has(language.trim())) {
    throw new AppError('Field "language" must be one of: "hi", "en", or "mr".', 400);
  }

  if (
    typeof visualMode !== 'string' ||
    !SUPPORTED_VISUAL_MODES.has(visualMode.trim())
  ) {
    throw new AppError('Field "visualMode" must be one of: "stock" or "ai".', 400);
  }

  const normalizedLanguage = language.trim();
  const normalizedVisualMode = visualMode.trim();

  // Fail fast with a clear JSON error before calling external services if env vars are missing
  assertEnvVars(['GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

  const { title, visualStyle, scenes } = await generateVideoScript(
    trimmedPrompt,
    normalizedLanguage,
    normalizedVisualMode
  );

  const sharedSeed = Math.floor(Math.random() * 1_000_000_000) + 1;
  const usedVideoIds = new Set();

  // Generate voiceover audio in parallel across all scenes
  const audioTracks = await Promise.all(
    scenes.map((scene) => synthesizeSpeechBase64(scene.narration, normalizedLanguage))
  );

  // Resolve visual media sequentially when in 'stock' mode so Pixabay video IDs stay deduplicated
  const enrichedScenes = [];
  for (let i = 0; i < scenes.length; i += 1) {
    const scene = scenes[i];
    const media =
      normalizedVisualMode === 'stock'
        ? await fetchPixabayVideo(scene.videoQuery, {
            usedVideoIds,
            visualStyle,
            imagePrompt: scene.imagePrompt,
            sharedSeed,
          })
        : buildPollinationsImage(visualStyle, scene.imagePrompt, sharedSeed);

    enrichedScenes.push({
      narration: scene.narration,
      caption: scene.caption,
      videoQuery: scene.videoQuery,
      imagePrompt: scene.imagePrompt,
      audioBase64: audioTracks[i],
      mediaType: media.mediaType,
      mediaUrl: media.mediaUrl,
    });
  }

  // Store lightweight scene metadata in Supabase JSONB (excluding large base64 audio)
  const storedScenes = enrichedScenes.map(
    ({ narration, caption, videoQuery, imagePrompt, mediaType, mediaUrl }) => ({
      narration,
      caption,
      videoQuery,
      imagePrompt,
      mediaType,
      mediaUrl,
    })
  );

  const created = await createVideo({
    prompt: trimmedPrompt,
    language: normalizedLanguage,
    title,
    scenes: storedScenes,
    status: 'processing',
  });

  res.status(201).json({
    videoId: created.id,
    title,
    visualStyle,
    visualMode: normalizedVisualMode,
    language: normalizedLanguage,
    scenes: enrichedScenes,
  });
}

/**
 * GET /api/videos/proxy-media?url=... (also aliased on /proxy-image)
 * Streams allowlisted external media (video/mp4 or image/*) with permissive CORS headers
 * for client-side FFmpeg.wasm.
 */
export async function proxyMedia(req, res) {
  const { stream, contentType, contentLength } = await fetchProxiedMedia(
    req.query?.url
  );

  const headers = {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'public, max-age=3600',
  };

  if (contentLength) {
    headers['Content-Length'] = contentLength;
  }

  res.status(200).set(headers);

  try {
    await pipeline(stream, res);
  } catch (err) {
    // Client aborted request or stream broke mid-transfer
    if (!res.headersSent) {
      throw new AppError(`Failed to stream proxied media: ${err.message}`, 502);
    }
    res.destroy(err);
  }
}

/**
 * POST /api/videos/:id/upload
 * Uploads a client-rendered MP4 video buffer to Cloudinary and marks Supabase row completed.
 */
export async function uploadVideo(req, res) {
  const { id } = req.params;
  assertValidUuid(id);

  if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
    throw new AppError(
      'Missing video file. Please upload an MP4 using multipart field "video".',
      400
    );
  }

  assertEnvVars([
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
  ]);

  const existing = await findVideoById(id);
  if (!existing) {
    throw new AppError(`Video with ID "${id}" not found.`, 404);
  }

  const uploadResult = await uploadVideoBufferToCloudinary(req.file.buffer);

  const updated = await updateVideoById(id, {
    video_url: uploadResult.secure_url,
    cloudinary_public_id: uploadResult.public_id,
    status: 'completed',
  });

  res.status(200).json({
    success: true,
    video: updated,
  });
}

/**
 * GET /api/videos
 * Returns the latest 20 videos ordered by created_at descending.
 */
export async function getVideos(_req, res) {
  const videos = await findLatestVideos(20);

  res.status(200).json({
    success: true,
    videos,
  });
}

/**
 * DELETE /api/videos/:id
 * Deletes the video from Cloudinary (if present) and removes the row from Supabase.
 */
export async function deleteVideo(req, res) {
  const { id } = req.params;
  assertValidUuid(id);

  assertEnvVars(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

  const existing = await findVideoById(id);
  if (!existing) {
    throw new AppError(`Video with ID "${id}" not found.`, 404);
  }

  if (existing.cloudinary_public_id) {
    const cloudinary = getCloudinary();
    try {
      await cloudinary.uploader.destroy(existing.cloudinary_public_id, {
        resource_type: 'video',
        invalidate: true,
      });
    } catch (err) {
      throw new AppError(`Failed to delete video from Cloudinary: ${err.message}`, 502);
    }
  }

  await deleteVideoById(id);

  res.status(200).json({
    success: true,
    message: 'Video deleted successfully.',
    id,
  });
}
