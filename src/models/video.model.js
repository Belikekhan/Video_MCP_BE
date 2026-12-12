import { getSupabaseClient } from '../config/supabase.js';
import { AppError } from '../middlewares/error.middleware.js';

const TABLE_NAME = 'videos';

/**
 * Insert a new video record into Supabase.
 * @param {object} data
 * @param {string} data.prompt
 * @param {'hi' | 'en' | 'mr'} data.language
 * @param {string} data.title
 * @param {Array<object>} data.scenes
 * @param {string} [data.status='processing']
 */
export async function createVideo({
  prompt,
  language,
  title,
  scenes,
  status = 'processing',
}) {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .insert({
      prompt,
      language,
      title,
      scenes,
      status,
    })
    .select()
    .single();

  if (error) {
    throw new AppError(`Database error creating video: ${error.message}`, 500);
  }

  return data;
}

/**
 * Fetch a single video record by ID.
 * Returns null if not found.
 * @param {string} id
 */
export async function findVideoById(id) {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    throw new AppError(`Database error fetching video: ${error.message}`, 500);
  }

  return data;
}

/**
 * Update a video record after Cloudinary upload completes.
 * @param {string} id
 * @param {object} updates
 * @param {string} updates.video_url
 * @param {string} updates.cloudinary_public_id
 * @param {string} [updates.status='completed']
 */
export async function updateVideoById(
  id,
  { video_url, cloudinary_public_id, status = 'completed' }
) {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .update({
      video_url,
      cloudinary_public_id,
      status,
    })
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) {
    throw new AppError(`Database error updating video: ${error.message}`, 500);
  }

  return data;
}

/**
 * Fetch latest videos ordered by created_at descending.
 * @param {number} [limit=20]
 */
export async function findLatestVideos(limit = 20) {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) {
    throw new AppError(`Database error listing videos: ${error.message}`, 500);
  }

  return data ?? [];
}

/**
 * Delete a video record by ID.
 * @param {string} id
 */
export async function deleteVideoById(id) {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .delete()
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) {
    throw new AppError(`Database error deleting video: ${error.message}`, 500);
  }

  return data;
}
