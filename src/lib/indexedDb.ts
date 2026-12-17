import type { AuditEvent, CorridorHazard, SyncMutation, Vehicle } from '../types/vajra';

const DB_NAME = 'vajraops_corridor_db';
const DB_VERSION = 2;

const STORES = {
  STATE: 'app_state',
  MUTATIONS: 'sync_mutations',
  AUDIT: 'audit_events',
  META: 'app_meta',
} as const;

export interface PersistedSnapshot {
  id: string;
  vehicles: Vehicle[];
  hazards: CorridorHazard[];
  updatedAtIso: string;
}

export interface PersistedMeta {
  id: string;
  deadZoneActive: boolean;
  disruptionStep: number;
  selectedVehicleId: string;
  autoSyncOnReconnect: boolean;
  lastSyncedAtIso: string | null;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.STATE)) {
        db.createObjectStore(STORES.STATE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.MUTATIONS)) {
        db.createObjectStore(STORES.MUTATIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.AUDIT)) {
        db.createObjectStore(STORES.AUDIT, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.META)) {
        db.createObjectStore(STORES.META, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveSnapshotToIDB(snapshot: PersistedSnapshot): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORES.STATE, 'readwrite');
      tx.objectStore(STORES.STATE).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      localStorage.setItem('vajraops_snapshot', JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export async function loadSnapshotFromIDB(): Promise<PersistedSnapshot | null> {
  try {
    const db = await openDatabase();
    const data = await new Promise<PersistedSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(STORES.STATE, 'readonly');
      const req = tx.objectStore(STORES.STATE).get('corridor_live');
      req.onsuccess = () => resolve((req.result as PersistedSnapshot | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return data;
  } catch {
    try {
      const raw = localStorage.getItem('vajraops_snapshot');
      return raw ? (JSON.parse(raw) as PersistedSnapshot) : null;
    } catch {
      return null;
    }
  }
}

export async function saveMetaToIDB(meta: PersistedMeta): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORES.META, 'readwrite');
      tx.objectStore(STORES.META).put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      localStorage.setItem('vajraops_meta', JSON.stringify(meta));
    } catch {
      // Ignore
    }
  }
}

export async function loadMetaFromIDB(): Promise<PersistedMeta | null> {
  try {
    const db = await openDatabase();
    const meta = await new Promise<PersistedMeta | null>((resolve, reject) => {
      const tx = db.transaction(STORES.META, 'readonly');
      const req = tx.objectStore(STORES.META).get('corridor_meta');
      req.onsuccess = () => resolve((req.result as PersistedMeta | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return meta;
  } catch {
    try {
      const raw = localStorage.getItem('vajraops_meta');
      return raw ? (JSON.parse(raw) as PersistedMeta) : null;
    } catch {
      return null;
    }
  }
}

export async function replaceMutationsInIDB(mutations: SyncMutation[]): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORES.MUTATIONS, 'readwrite');
      const store = tx.objectStore(STORES.MUTATIONS);
      store.clear();
      for (const m of mutations) {
        store.put(m);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      localStorage.setItem('vajraops_mutations', JSON.stringify(mutations));
    } catch {
      // Ignore
    }
  }
}

export async function loadMutationsFromIDB(): Promise<SyncMutation[] | null> {
  try {
    const db = await openDatabase();
    const list = await new Promise<SyncMutation[]>((resolve, reject) => {
      const tx = db.transaction(STORES.MUTATIONS, 'readonly');
      const req = tx.objectStore(STORES.MUTATIONS).getAll();
      req.onsuccess = () => resolve((req.result as SyncMutation[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list.length > 0
      ? list.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso))
      : null;
  } catch {
    try {
      const raw = localStorage.getItem('vajraops_mutations');
      return raw ? (JSON.parse(raw) as SyncMutation[]) : null;
    } catch {
      return null;
    }
  }
}

export async function replaceAuditInIDB(events: AuditEvent[]): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORES.AUDIT, 'readwrite');
      const store = tx.objectStore(STORES.AUDIT);
      store.clear();
      for (const e of events.slice(0, 200)) {
        store.put(e);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      localStorage.setItem('vajraops_audit', JSON.stringify(events.slice(0, 200)));
    } catch {
      // Ignore
    }
  }
}

export async function loadAuditFromIDB(): Promise<AuditEvent[] | null> {
  try {
    const db = await openDatabase();
    const list = await new Promise<AuditEvent[]>((resolve, reject) => {
      const tx = db.transaction(STORES.AUDIT, 'readonly');
      const req = tx.objectStore(STORES.AUDIT).getAll();
      req.onsuccess = () => resolve((req.result as AuditEvent[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list.length > 0 ? list.sort((a, b) => b.tick - a.tick) : null;
  } catch {
    try {
      const raw = localStorage.getItem('vajraops_audit');
      return raw ? (JSON.parse(raw) as AuditEvent[]) : null;
    } catch {
      return null;
    }
  }
}

export async function clearAllIDB(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORES.STATE, STORES.MUTATIONS, STORES.AUDIT, STORES.META],
        'readwrite'
      );
      tx.objectStore(STORES.STATE).clear();
      tx.objectStore(STORES.MUTATIONS).clear();
      tx.objectStore(STORES.AUDIT).clear();
      tx.objectStore(STORES.META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    localStorage.removeItem('vajraops_snapshot');
    localStorage.removeItem('vajraops_mutations');
    localStorage.removeItem('vajraops_audit');
    localStorage.removeItem('vajraops_meta');
  }
}

export async function getIDBStats(): Promise<{
  byteEstimate: number;
  supported: boolean;
  swCacheCount: number;
}> {
  const supported = typeof indexedDB !== 'undefined';
  let byteEstimate = 0;
  let swCacheCount = 0;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      byteEstimate = est.usage ?? 0;
    }
  } catch {
    // Ignore
  }
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      for (const key of keys) {
        const cache = await caches.open(key);
        const reqs = await cache.keys();
        swCacheCount += reqs.length;
      }
    }
  } catch {
    // Ignore
  }
  return { byteEstimate, supported, swCacheCount };
}
