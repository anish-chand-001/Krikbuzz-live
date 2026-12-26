import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ValidatedAudioFormat = {
  mimeType: string;
  extension: string;
  needsTranscodeForStt: boolean;
};

export class AudioValidationError extends Error {
  constructor(
    public readonly code:
      | 'EMPTY_AUDIO'
      | 'AUDIO_TOO_LARGE'
      | 'AUDIO_TOO_LONG'
      | 'UNSUPPORTED_AUDIO_TYPE'
      | 'CORRUPTED_AUDIO'
      | 'TRANSCODE_FAILED',
    public readonly status: 400 | 413 | 415 | 422,
    message: string
  ) {
    super(message);
    this.name = 'AudioValidationError';
  }
}

const ALLOWED_MIME_BASE = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/flac',
  'audio/aac',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/webm',
]);

export function normalizeAudioMime(rawMime: string | null | undefined): string {
  if (!rawMime) return '';
  return rawMime.split(';')[0].trim().toLowerCase();
}

/**
 * Inspect actual container magic bytes so spoofed MIME types or arbitrary files are rejected.
 */
export function detectAudioSignature(buffer: Buffer): ValidatedAudioFormat | null {
  if (buffer.length < 12) return null;

  // RIFF....WAVE
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') {
    return { mimeType: 'audio/wav', extension: 'wav', needsTranscodeForStt: false };
  }
  // OggS
  if (buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return { mimeType: 'audio/ogg', extension: 'ogg', needsTranscodeForStt: false };
  }
  // fLaC
  if (buffer.subarray(0, 4).toString('ascii') === 'fLaC') {
    return { mimeType: 'audio/flac', extension: 'flac', needsTranscodeForStt: false };
  }
  // MP3 (ID3 tag or MPEG frame sync)
  if (
    buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0 && (buffer[1] & 0x06) !== 0x00)
  ) {
    return { mimeType: 'audio/mpeg', extension: 'mp3', needsTranscodeForStt: false };
  }
  // AAC ADTS (FF F1 / FF F9)
  if (buffer[0] === 0xff && (buffer[1] === 0xf1 || buffer[1] === 0xf9)) {
    return { mimeType: 'audio/aac', extension: 'aac', needsTranscodeForStt: false };
  }
  // MP4 / M4A (....ftyp)
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { mimeType: 'audio/mp4', extension: 'm4a', needsTranscodeForStt: false };
  }
  // WebM / Matroska EBML header (1A 45 DF A3)
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { mimeType: 'audio/webm', extension: 'webm', needsTranscodeForStt: true };
  }
  return null;
}

export function validateAudioUpload(params: {
  buffer: Buffer;
  declaredMimeType?: string | null;
  durationMs?: number | null;
  maxBytes: number;
  maxDurationSec: number;
}): ValidatedAudioFormat {
  const { buffer, maxBytes, maxDurationSec } = params;
  if (!buffer || buffer.length < 32) {
    throw new AudioValidationError('EMPTY_AUDIO', 400, 'Recording is empty or too short. Please try speaking again.');
  }
  if (buffer.length > maxBytes) {
    throw new AudioValidationError(
      'AUDIO_TOO_LARGE',
      413,
      `Audio file exceeds the maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`
    );
  }
  if (params.durationMs !== undefined && params.durationMs !== null) {
    if (!Number.isFinite(params.durationMs) || params.durationMs < 200) {
      throw new AudioValidationError('EMPTY_AUDIO', 400, 'Recording is too short. Please hold/record at least 1 second.');
    }
    if (params.durationMs > maxDurationSec * 1000 + 2_000) {
      throw new AudioValidationError(
        'AUDIO_TOO_LONG',
        422,
        `Recording exceeds the maximum allowed duration (${maxDurationSec} seconds).`
      );
    }
  }

  const declared = normalizeAudioMime(params.declaredMimeType);
  if (declared && !ALLOWED_MIME_BASE.has(declared)) {
    throw new AudioValidationError(
      'UNSUPPORTED_AUDIO_TYPE',
      415,
      `Unsupported audio format (${declared}). Use WAV, MP3, OGG, M4A, FLAC, AAC, or WebM.`
    );
  }

  const detected = detectAudioSignature(buffer);
  if (!detected) {
    throw new AudioValidationError(
      'CORRUPTED_AUDIO',
      422,
      'Could not verify audio file format. The recording may be corrupted or unsupported.'
    );
  }

  return detected;
}

/**
 * Transcode WebM (common browser MediaRecorder format) to 16 kHz mono WAV via `ffmpeg`
 * using safe `execFile` argument arrays (zero shell interpolation) with guaranteed cleanup.
 */
export async function transcodeToWavForStt(
  inputBuffer: Buffer,
  inputExtension: string
): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-voice-'));
  const safeExt = /^[a-z0-9]{2,5}$/i.test(inputExtension) ? inputExtension : 'webm';
  const id = randomUUID();
  const inPath = path.join(dir, `${id}.${safeExt}`);
  const outPath = path.join(dir, `${id}.wav`);
  try {
    await fs.writeFile(inPath, inputBuffer, { mode: 0o600 });
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', inPath, '-vn', '-ac', '1', '-ar', '16000', '-f', 'wav', outPath],
      { timeout: 10_000, maxBuffer: 1024 * 1024 }
    );
    const wav = await fs.readFile(outPath);
    if (wav.length < 44) {
      throw new AudioValidationError('TRANSCODE_FAILED', 422, 'Converted audio was empty.');
    }
    return { buffer: wav, mimeType: 'audio/wav', filename: 'recording.wav' };
  } catch (err) {
    if (err instanceof AudioValidationError) throw err;
    throw new AudioValidationError(
      'TRANSCODE_FAILED',
      422,
      'Unable to process browser WebM audio. Please retry or use text input.'
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
