/**
 * Browser sync using chrome.storage.sync.
 *
 * Stores all local settings in sync storage under chunked keys, with per-key
 * timestamps to enable last-write-wins merging across devices.
 *
 * Sync storage layout:
 *   __sync_meta__      → JSON: { lastSynced: number, keyTimestamps: Record<string, number> }
 *   __sync_chunk_0__   → JSON: first portion of { [localKey]: value } pairs
 *   __sync_chunk_N__   → JSON: subsequent chunks (each ≤ CHUNK_SIZE bytes)
 */

const META_KEY = '__sync_meta__';
const CHUNK_PREFIX = '__sync_chunk_';
const LAST_SYNC_LOCAL_KEY = '__last_sync_time__';
const CHUNK_SIZE = 7500; // bytes, safely under chrome.storage.sync's 8KB per-item limit

interface SyncMeta {
  lastSynced: number;
  keyTimestamps: Record<string, number>;
}

async function getLocalData(): Promise<Record<string, string>> {
  return await chrome.storage.local.get();
}

async function getSyncMeta(): Promise<SyncMeta | null> {
  const result = await chrome.storage.sync.get(META_KEY);

  if (!result[META_KEY]) {
    return null;
  }

  try {
    return JSON.parse(result[META_KEY] as string) as SyncMeta;
  } catch {
    return null;
  }
}

async function getSyncData(): Promise<Record<string, string>> {
  // Find all chunk keys
  const allSyncKeys = await chrome.storage.sync.get(null);
  const chunkKeys = Object.keys(allSyncKeys)
    .filter((k) => k.startsWith(CHUNK_PREFIX))
    .sort();

  const merged: Record<string, string> = {};

  for (const key of chunkKeys) {
    try {
      const chunk = JSON.parse(allSyncKeys[key] as string) as Record<string, string>;

      Object.assign(merged, chunk);
    } catch {
      // skip corrupt chunk
    }
  }

  return merged;
}

function chunkObject(data: Record<string, string>): string[] {
  const chunks: string[] = [];
  let current: Record<string, string> = {};
  let currentSize = 2; // '{}'

  for (const [key, value] of Object.entries(data)) {
    const entry = `${JSON.stringify(key)}:${JSON.stringify(value)},`;
    const entrySize = entry.length;

    if (currentSize + entrySize > CHUNK_SIZE && Object.keys(current).length > 0) {
      chunks.push(JSON.stringify(current));
      current = {};
      currentSize = 2;
    }

    current[key] = value;
    currentSize += entrySize;
  }

  if (Object.keys(current).length > 0) {
    chunks.push(JSON.stringify(current));
  }

  return chunks;
}

async function clearSyncChunks(): Promise<void> {
  const allSyncKeys = await chrome.storage.sync.get(null);
  const oldChunkKeys = Object.keys(allSyncKeys).filter((k) => k.startsWith(CHUNK_PREFIX));

  if (oldChunkKeys.length > 0) {
    await chrome.storage.sync.remove(oldChunkKeys);
  }
}

/** Push local storage to sync. */
export async function pushToSync(): Promise<void> {
  const localData = await getLocalData();
  const now = Date.now();

  // Build per-key timestamps: keep existing sync timestamps, update only changed keys
  const existingMeta = await getSyncMeta();
  const existingSyncData = existingMeta ? await getSyncData() : {};
  const keyTimestamps: Record<string, number> = existingMeta?.keyTimestamps ?? {};

  for (const key of Object.keys(localData)) {
    if (existingSyncData[key] !== localData[key]) {
      keyTimestamps[key] = now;
    }
  }

  // Remove timestamps for keys no longer in local
  for (const key of Object.keys(keyTimestamps)) {
    if (!(key in localData)) {
      delete keyTimestamps[key];
    }
  }

  const meta: SyncMeta = { lastSynced: now, keyTimestamps };
  const chunks = chunkObject(localData);

  await clearSyncChunks();

  const toWrite: Record<string, string> = {
    [META_KEY]: JSON.stringify(meta),
  };

  chunks.forEach((chunk, i) => {
    toWrite[`${CHUNK_PREFIX}${i}__`] = chunk;
  });

  await chrome.storage.sync.set(toWrite);
  await chrome.storage.local.set({ [LAST_SYNC_LOCAL_KEY]: String(now) });
}

/** Pull from sync and merge into local using last-write-wins per key. */
export async function pullFromSync(): Promise<boolean> {
  const syncMeta = await getSyncMeta();

  if (!syncMeta) {
    return false;
  }

  const syncData = await getSyncData();
  const localData = await getLocalData();
  const now = Date.now();

  // Per-key timestamps for local: use the last sync time as a baseline,
  // meaning any local key that hasn't changed since last sync is treated as older.
  const lastLocalSync = localData[LAST_SYNC_LOCAL_KEY]
    ? parseInt(localData[LAST_SYNC_LOCAL_KEY], 10)
    : 0;

  const merged: Record<string, string> = { ...localData };
  let changed = false;

  for (const [key, syncValue] of Object.entries(syncData)) {
    if (key === LAST_SYNC_LOCAL_KEY) {
      continue;
    }

    const syncTimestamp = syncMeta.keyTimestamps[key] ?? syncMeta.lastSynced;
    // If sync key is newer than our last sync, prefer sync value
    const localValue = localData[key];

    if (syncTimestamp > lastLocalSync || localValue === undefined) {
      if (localValue !== syncValue) {
        merged[key] = syncValue;
        changed = true;
      }
    }
  }

  if (changed) {
    await chrome.storage.local.set(merged);
  }

  await chrome.storage.local.set({ [LAST_SYNC_LOCAL_KEY]: String(now) });

  return changed;
}

/** Full bidirectional sync: merge remote into local, then push merged result. */
export async function syncBrowser(): Promise<void> {
  await pullFromSync();
  await pushToSync();
}

export async function getLastSyncTime(): Promise<number | null> {
  const result = await chrome.storage.local.get(LAST_SYNC_LOCAL_KEY);
  const val = result[LAST_SYNC_LOCAL_KEY];

  return val ? parseInt(val as string, 10) : null;
}
