/**
 * Browser sync using chrome.storage.sync.
 *
 * Stores all local settings as a single JSON value alongside a per-key
 * timestamp map for last-write-wins merging across devices.
 */

const SYNC_KEY = '__sync__';
const LAST_SYNC_LOCAL_KEY = '__last_sync_time__';

interface SyncPayload {
  data: Record<string, string>;
  keyTimestamps: Record<string, number>;
  lastSynced: number;
}

async function getSyncPayload(): Promise<SyncPayload | null> {
  const result = await chrome.storage.sync.get(SYNC_KEY);

  if (!result[SYNC_KEY]) {
    return null;
  }

  try {
    return JSON.parse(result[SYNC_KEY] as string) as SyncPayload;
  } catch {
    return null;
  }
}

/** Push local storage to sync. */
export async function pushToSync(): Promise<void> {
  const localData = await chrome.storage.local.get();
  const now = Date.now();

  const existing = await getSyncPayload();
  const keyTimestamps: Record<string, number> = existing?.keyTimestamps ?? {};

  for (const key of Object.keys(localData)) {
    if (existing?.data[key] !== localData[key]) {
      keyTimestamps[key] = now;
    }
  }

  // Remove timestamps for deleted keys
  for (const key of Object.keys(keyTimestamps)) {
    if (!(key in localData)) {
      delete keyTimestamps[key];
    }
  }

  const payload: SyncPayload = { data: localData, keyTimestamps, lastSynced: now };

  await chrome.storage.sync.set({ [SYNC_KEY]: JSON.stringify(payload) });
  await chrome.storage.local.set({ [LAST_SYNC_LOCAL_KEY]: String(now) });
}

/** Pull from sync and merge into local using last-write-wins per key. */
export async function pullFromSync(): Promise<boolean> {
  const sync = await getSyncPayload();

  if (!sync) {
    return false;
  }

  // Per-key timestamps for local: use the last sync time as a baseline,
  // meaning any local key that hasn't changed since last sync is treated as older.
  const localData = await chrome.storage.local.get();
  const lastLocalSync = localData[LAST_SYNC_LOCAL_KEY]
    ? parseInt(localData[LAST_SYNC_LOCAL_KEY], 10)
    : 0;

  const updates: Record<string, string> = {};

  for (const [key, syncValue] of Object.entries(sync.data)) {
    if (key === LAST_SYNC_LOCAL_KEY) {
      continue;
    }

    // If sync key is newer than our last sync, prefer sync value
    const localValue = localData[key];
    const syncTimestamp = sync.keyTimestamps[key] ?? sync.lastSynced;

    if (syncTimestamp > lastLocalSync || !(key in localData)) {
      if (localData[key] !== syncValue) {
        updates[key] = syncValue;
      }
    }
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }

  await chrome.storage.local.set({ [LAST_SYNC_LOCAL_KEY]: String(Date.now()) });

  return Object.keys(updates).length > 0;
}

/** Bidirectional sync: pull remote changes, then push merged result. */
export async function syncBrowser(): Promise<void> {
  await pullFromSync();
  await pushToSync();
}

export async function getLastSyncTime(): Promise<number | null> {
  const result = await chrome.storage.local.get(LAST_SYNC_LOCAL_KEY);
  const val = result[LAST_SYNC_LOCAL_KEY];

  return val ? parseInt(val as string, 10) : null;
}
