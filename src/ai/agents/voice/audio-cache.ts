/**
 * Bounded ephemeral in-memory cache for generated TTS audio playback & replay.
 * - Strictly scoped to (interactionId, userId) so another fan can NEVER fetch audio.
 * - Raw audio is never stored permanently in PostgreSQL or written to logs.
 */

interface CachedAudioEntry {
  userId: string;
  buffer: Buffer;
  contentType: string;
  storedAt: number;
}

const TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ENTRIES = 100;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024; // 40 MB cap

const cache = new Map<string, CachedAudioEntry>();
let totalBytes = 0;

function pruneExpired(now = Date.now()): void {
  for (const [key, entry] of cache.entries()) {
    if (now - entry.storedAt > TTL_MS) {
      totalBytes -= entry.buffer.length;
      cache.delete(key);
    }
  }
}

export function storeEphemeralTtsAudio(params: {
  interactionId: string;
  userId: string;
  buffer: Buffer;
  contentType: string;
}): void {
  pruneExpired();
  const existing = cache.get(params.interactionId);
  if (existing) {
    totalBytes -= existing.buffer.length;
    cache.delete(params.interactionId);
  }
  if (params.buffer.length > MAX_TOTAL_BYTES / 4) return;

  while (
    (cache.size >= MAX_ENTRIES || totalBytes + params.buffer.length > MAX_TOTAL_BYTES) &&
    cache.size > 0
  ) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const evicted = cache.get(oldestKey);
    if (evicted) totalBytes -= evicted.buffer.length;
    cache.delete(oldestKey);
  }

  cache.set(params.interactionId, {
    userId: params.userId,
    buffer: params.buffer,
    contentType: params.contentType,
    storedAt: Date.now(),
  });
  totalBytes += params.buffer.length;
}

export function getEphemeralTtsAudio(params: {
  interactionId: string;
  userId: string;
}): { buffer: Buffer; contentType: string } | null {
  pruneExpired();
  const entry = cache.get(params.interactionId);
  if (!entry) return null;
  if (entry.userId !== params.userId) return null;
  return { buffer: entry.buffer, contentType: entry.contentType };
}

export function deleteEphemeralTtsAudio(interactionId: string): void {
  const entry = cache.get(interactionId);
  if (entry) {
    totalBytes -= entry.buffer.length;
    cache.delete(interactionId);
  }
}
