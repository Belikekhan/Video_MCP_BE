import { Router } from 'express';
import multer from 'multer';
import {
  deleteVideo,
  generateAssets,
  getVideos,
  proxyMedia,
  uploadVideo,
} from '../controllers/video.controller.js';
import { AppError, asyncHandler } from '../middlewares/error.middleware.js';

const router = Router();

const MAX_VIDEO_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_VIDEO_SIZE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    const isMp4Mime = file.mimetype === 'video/mp4';
    const isMp4Ext = file.originalname?.toLowerCase().endsWith('.mp4');
    if (isMp4Mime || isMp4Ext) {
      return cb(null, true);
    }
    return cb(new AppError('Only MP4 video files are allowed.', 400));
  },
});

router.post('/generate-assets', asyncHandler(generateAssets));
router.get('/proxy-media', asyncHandler(proxyMedia));
router.get('/proxy-image', asyncHandler(proxyMedia));
router.post('/:id/upload', upload.single('video'), asyncHandler(uploadVideo));
router.get('/', asyncHandler(getVideos));
router.delete('/:id', asyncHandler(deleteVideo));

export default router;
