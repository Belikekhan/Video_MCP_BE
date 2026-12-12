import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import xmlEscape from 'xml-escape';
import { AppError } from '../middlewares/error.middleware.js';

export const VOICE_BY_LANGUAGE = {
  hi: 'hi-IN-SwaraNeural',
  mr: 'mr-IN-AarohiNeural',
  en: 'en-IN-NeerjaNeural',
};

/**
 * Synthesize spoken narration to an MP3 data URI using Microsoft Edge Neural TTS.
 * @param {string} narrationText
 * @param {'hi' | 'en' | 'mr'} language
 * @returns {Promise<string>} Base64 MP3 data URL (`data:audio/mp3;base64,...`)
 */
export async function synthesizeSpeechBase64(narrationText, language) {
  const voiceName = VOICE_BY_LANGUAGE[language];
  if (!voiceName) {
    throw new AppError(`Unsupported TTS language: ${language}`, 400);
  }

  if (!narrationText || typeof narrationText !== 'string' || !narrationText.trim()) {
    throw new AppError('Narration text must be a non-empty string for TTS.', 400);
  }

  const sanitizedText = xmlEscape(narrationText.trim());
  const tts = new MsEdgeTTS();

  try {
    await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(sanitizedText);

    const chunks = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    const audioBuffer = Buffer.concat(chunks);
    if (audioBuffer.length === 0) {
      throw new AppError('Edge TTS returned empty audio data.', 502);
    }

    return `data:audio/mp3;base64,${audioBuffer.toString('base64')}`;
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(`Text-to-speech synthesis failed: ${err.message}`, 502);
  } finally {
    tts.close();
  }
}
