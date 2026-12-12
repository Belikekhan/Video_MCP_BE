import { GoogleGenAI } from '@google/genai';
import { assertEnvVars } from '../middlewares/error.middleware.js';

let geminiInstance = null;

/**
 * Lazily initialize and return the GoogleGenAI client.
 * Fails gracefully with a clear JSON error if GEMINI_API_KEY is missing.
 * @returns {GoogleGenAI}
 */
export function getGeminiClient() {
  assertEnvVars(['GEMINI_API_KEY']);

  if (!geminiInstance) {
    geminiInstance = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY.trim(),
    });
  }

  return geminiInstance;
}
