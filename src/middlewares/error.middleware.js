export class AppError extends Error {
  /**
   * Create an operational HTTP error with status code and optional details.
   * @param {string} message
   * @param {number} [statusCode=500]
   * @param {unknown} [details=null]
   */
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Wrap async Express route handlers so thrown/rejected errors forward to next(err).
 * @param {import('express').RequestHandler} fn
 * @returns {import('express').RequestHandler}
 */
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

/**
 * Validate that required environment variables are set and non-empty.
 * Throws a clear 500 AppError instead of crashing the server.
 * @param {string[]} keys
 */
export const assertEnvVars = (keys) => {
  const missing = keys.filter((key) => !process.env[key] || !process.env[key].trim());
  if (missing.length > 0) {
    throw new AppError(
      `Missing required environment variable(s): ${missing.join(', ')}. Please configure them in backend/.env.`,
      500,
      { missingEnvVars: missing }
    );
  }
};

/**
 * 404 handler for unmatched routes.
 */
export const notFoundHandler = (req, res, next) => {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
};

/**
 * Centralized Express error middleware returning consistent JSON responses.
 */
export const errorHandler = (err, req, res, _next) => {
  let statusCode = err.statusCode || err.status || 500;
  let message = err.message || 'Internal Server Error';
  let details = err.details || null;

  // Handle Multer upload errors gracefully
  if (err.name === 'MulterError') {
    statusCode = 400;
    if (err.code === 'LIMIT_FILE_SIZE') {
      message = 'Uploaded video file exceeds the maximum allowed size.';
    } else if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      message = 'Unexpected upload field. Expected multipart field name "video".';
    } else {
      message = `File upload error: ${err.message}`;
    }
  }

  // Handle malformed JSON request bodies
  if (err.type === 'entity.parse.failed') {
    statusCode = 400;
    message = 'Invalid JSON payload in request body.';
  }

  if (statusCode >= 500) {
    console.error('[Error]', {
      method: req.method,
      path: req.originalUrl,
      message,
      stack: err.stack,
    });
  }

  const payload = {
    success: false,
    message,
    error: {
      message,
      statusCode,
      ...(details ? { details } : {}),
      ...(process.env.NODE_ENV === 'development' && statusCode >= 500
        ? { stack: err.stack }
        : {}),
    },
  };

  res.status(statusCode).json(payload);
};
