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
          imagePrompt: {
            type: Type.STRING,
            description:
              'Detailed, cinematic English visual description for vertical 9:16 AI image generation with no text overlays.',
          },
          caption: {
            type: Type.STRING,
            description:
              'Concise on-screen subtitle text in the requested target language matching the narration.',
          },
        },
        required: ['narration', 'imagePrompt', 'caption'],
      },
    },
  },
  required: ['title', 'scenes'],
};

/**
 * Generate a 4-scene structured AI video script & visual plan via Gemini.
 * @param {string} prompt
 * @param {'hi' | 'en' | 'mr'} language
 * @returns {Promise<{ title: string, scenes: Array<{ narration: string, imagePrompt: string, caption: string }> }>}
 */
export async function generateVideoScript(prompt, language) {
  const ai = getGeminiClient();
  const languageDescription = LANGUAGE_INSTRUCTIONS[language];

  const systemInstruction = [
    'You are an expert short-form vertical video scriptwriter and visual director.',
    'Generate a cohesive 4-scene short video plan based on the user prompt.',
    `Write "title", every scene's "narration", and every scene's "caption" strictly in ${languageDescription}`,
    'Write every scene\'s "imagePrompt" ALWAYS in rich, detailed English describing lighting, subject, composition, mood, and style for a 9:16 vertical frame, without any text/words in the image.',
    'Keep each narration concise (1-2 sentences, ideal for a 5-7 second scene) and free of emojis, asterisks, or markdown formatting so text-to-speech reads it naturally.',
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
    !Array.isArray(parsed.scenes) ||
    parsed.scenes.length === 0
  ) {
    throw new AppError('Gemini response did not match expected video plan structure.', 502);
  }

  const normalizedScenes = parsed.scenes.slice(0, 4).map((scene, index) => {
    const narration = typeof scene?.narration === 'string' ? scene.narration.trim() : '';
    const imagePrompt =
      typeof scene?.imagePrompt === 'string' ? scene.imagePrompt.trim() : '';
    const caption = typeof scene?.caption === 'string' ? scene.caption.trim() : '';

    if (!narration || !imagePrompt || !caption) {
      throw new AppError(
        `Scene ${index + 1} from Gemini is missing required fields.`,
        502
      );
    }

    return { narration, imagePrompt, caption };
  });

  return {
    title: parsed.title.trim(),
    scenes: normalizedScenes,
  };
}
