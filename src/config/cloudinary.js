import { v2 as cloudinary } from 'cloudinary';
import { assertEnvVars } from '../middlewares/error.middleware.js';

let isConfigured = false;

/**
 * Lazily configure and return the Cloudinary v2 client.
 * Fails gracefully with a clear JSON error if env vars are missing.
 * @returns {typeof cloudinary}
 */
export function getCloudinary() {
  assertEnvVars([
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
  ]);

  if (!isConfigured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME.trim(),
      api_key: process.env.CLOUDINARY_API_KEY.trim(),
      api_secret: process.env.CLOUDINARY_API_SECRET.trim(),
      secure: true,
    });
    isConfigured = true;
  }

  return cloudinary;
}

export default cloudinary;
