// Separate keys let different tabs record different works without overwriting one another.
export const seenWorkPrefix = "shuazhihu.seen.";
const memory = new Set<string>();
let database: IDBDatabase | undefined;
let restoring: Promise<void> | undefined;

// Wait for this browser's durable history before selecting the first unread page.
export function restoreSeenWorks(): Promise<void> {
  if (restoring) return restoring;
  restoring = new Promise<void>(resolve => {
    // 浏览器禁用或卡住 IndexedDB 时也要放行，否则首屏会一直停在加载态。
    const guard = setTimeout(() => resolve(), 1200);
    const done = () => { clearTimeout(guard); resolve(); };
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(seenWorkPrefix)) memory.add(key.slice(seenWorkPrefix.length));
      }
    } catch { /* IndexedDB can remain available when Web Storage is full or disabled. */ }
    try {
      const request = indexedDB.open("shuazhihu-reading", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("seen");
      request.onerror = request.onblocked = done;
      request.onsuccess = () => {
        database = request.result;
        database.onversionchange = () => { request.result.close(); database = undefined; restoring = undefined; };
        let transaction: IDBTransaction;
        try { transaction = database.transaction("seen", "readwrite"); }
        catch { done(); return; }
        transaction.oncomplete = transaction.onabort = done;
        const store = transaction.objectStore("seen");
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
          const saved = new Set(keys.result);
          for (const work of memory) if (!saved.has(work)) store.put(1, work);
          for (const key of saved) if (typeof key === "string") memory.add(key);
        };
      };
    } catch { done(); }
  });
  return restoring;
}

export function hasSeenWork(work: string) {
  if (memory.has(work)) return true;
  try { return localStorage.getItem(seenWorkPrefix + work) !== null; }
  catch { return false; }
}

export function markSeenWork(work: string) {
  if (memory.has(work)) return;
  memory.add(work);
  try { localStorage.setItem(seenWorkPrefix + work, "1"); } catch { /* Use the durable store below. */ }
  try { database?.transaction("seen", "readwrite").objectStore("seen").put(1, work); }
  catch { /* Web Storage and the current page still have their own copy. */ }
}

export function migrateSeenIds(ids: readonly (string | number)[], byId: ReadonlyMap<string, { work: string }>) {
  const works = ids.map(id => byId.get(String(id))?.work ?? String(id));
  for (const work of works) markSeenWork(work);
  // An older edition may be unavailable on migration day and return under the same card ID later.
  for (const [id, item] of byId) if (id !== item.work && hasSeenWork(id)) markSeenWork(item.work);
  return works;
}
