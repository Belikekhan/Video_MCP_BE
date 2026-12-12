import { Type } from '@google/genai';
import { getGeminiClient } from '../config/gemini.js';
import { AppError } from '../middlewares/error.middleware.js';

const GEMINI_MODEL = 'gemini-3.8-flash';

const LANGUAGE_INSTRUCTIONS = {
  hi: 'Hindi in Devanagari script (हिंदी). Do NOT use Hinglish or Romanized Hindi.',
  mr: 'Marathi in Devanagari script (मराठी). Do NOT use Romanized Marathi.',
  en: 'English.',
};

const VIDEO_PLAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Short catchy video title in the requested target language.',
    },
    visualStyle: {
      type: Type.STRING,
      description:
        'One consistent visual art direction in English shared across all scenes (e.g., "cinematic 3D Pixar style, warm golden lighting, consistent main character").',
    },
    scenes: {
      type: Type.ARRAY,
      description: 'Exactly 4 sequential scenes for a short vertical video.',
      items: {
        type: Type.OBJECT,
        properties: {
          narration: {
            type: Type.STRING,
            description:
              '1-2 natural spoken sentences in the requested target language, plain text without emojis or markdown.',
          },
          caption: {
            type: Type.STRING,
            description:
              'Concise on-screen subtitle text in the requested target language matching the narration.',
          },
          videoQuery: {
            type: Type.STRING,
            description:
              '2 to 3 broad, concrete English keywords for Pixabay stock video search (e.g., "indian city night", "coding laptop dark"). No abstract concepts or character names.',
          },
          imagePrompt: {
            type: Type.STRING,
            description:
              'Detailed English scene description matching the shared visualStyle for vertical 9:16 AI image generation with no text overlays.',
          },
        },
        required: ['narration', 'caption', 'videoQuery', 'imagePrompt'],
      },
    },
  },
  required: ['title', 'visualStyle', 'scenes'],
};

/**
 * Generate a 4-scene structured AI video script & visual plan via Gemini.
 * @param {string} prompt
 * @param {'hi' | 'en' | 'mr'} language
 * @param {'stock' | 'ai'} [visualMode='stock']
 * @returns {Promise<{
 *   title: string,
 *   visualStyle: string,
 *   scenes: Array<{ narration: string, caption: string, videoQuery: string, imagePrompt: string }>
 * }>}
 */
export async function generateVideoScript(prompt, language, visualMode = 'stock') {
  const ai = getGeminiClient();
  const languageDescription = LANGUAGE_INSTRUCTIONS[language];

  const modeGuidance =
    visualMode === 'stock'
      ? 'The video will use real vertical stock video clips, so make each scene\'s "videoQuery" especially concrete, visual, and searchable (2-3 simple English keywords like "mumbai traffic night" or "sunrise ocean waves").'
      : 'The video will use style-consistent AI artwork with Ken Burns motion, so make "visualStyle" cohesive and every scene\'s "imagePrompt" rich and strictly aligned with that "visualStyle".';

  const systemInstruction = [
    'You are an expert short-form vertical video scriptwriter and visual director.',
    'Generate a cohesive 4-scene short video plan based on the user prompt.',
    `Write "title", every scene's "narration", and every scene's "caption" strictly in ${languageDescription}`,
    'Write "visualStyle" as one consistent English art direction (lighting, palette, rendering style, subject continuity).',
    'Write every scene\'s "videoQuery" as 2 to 3 broad, concrete English keywords suitable for stock video search — avoid abstract words, metaphors, or proper character names.',
    'Write every scene\'s "imagePrompt" in detailed English describing the scene to match "visualStyle" for a 9:16 vertical frame without any text or watermarks.',
    modeGuidance,
    'Keep each narration concise (1-2 sentences, ideal for a 5-8 second scene) and free of emojis, asterisks, or markdown formatting so text-to-speech reads it naturally.',
    'Return exactly 4 scenes.',
  ].join(' ');

  let response;
  try {
    response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Create a 4-scene vertical video script about: ${prompt}`,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: VIDEO_PLAN_SCHEMA,
        temperature: 0.7,
      },
    });
  } catch (err) {
    throw new AppError(`Gemini script generation failed: ${err.message}`, 502);
  }

  const rawText = response?.text?.trim();
  if (!rawText) {
    throw new AppError('Gemini returned an empty response for script generation.', 502);
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new AppError('Gemini returned invalid JSON for script generation.', 502);
  }

  if (
    !parsed ||
    typeof parsed.title !== 'string' ||
    !parsed.title.trim() ||
    typeof parsed.visualStyle !== 'string' ||
    !parsed.visualStyle.trim() ||
    !Array.isArray(parsed.scenes) ||
    parsed.scenes.length === 0
  ) {
    throw new AppError('Gemini response did not match expected video plan structure.', 502);
  }

  const normalizedScenes = parsed.scenes.slice(0, 4).map((scene, index) => {
    const narration = typeof scene?.narration === 'string' ? scene.narration.trim() : '';
    const caption = typeof scene?.caption === 'string' ? scene.caption.trim() : '';
    const videoQuery = typeof scene?.videoQuery === 'string' ? scene.videoQuery.trim() : '';
    const imagePrompt =
      typeof scene?.imagePrompt === 'string' ? scene.imagePrompt.trim() : '';

    if (!narration || !caption || !videoQuery || !imagePrompt) {
      throw new AppError(
        `Scene ${index + 1} from Gemini is missing required fields.`,
        502
      );
    }

    return { narration, caption, videoQuery, imagePrompt };
  });

  return {
    title: parsed.title.trim(),
    visualStyle: parsed.visualStyle.trim(),
    scenes: normalizedScenes,
  };
}
