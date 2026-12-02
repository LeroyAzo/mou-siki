/* =========================================================
   LIBRARY — persistencia de canciones (IndexedDB) y
             récords por canción + dificultad (localStorage)
   ========================================================= */
(function (root) {
  'use strict';
  const NOC = root.NOC = root.NOC || {};

  const DB_NAME = 'nocturne.library.v1';
  const DB_VER = 1;
  const STORE_SONGS = 'songs';
  const SCORES_KEY = 'nocturne.records.v1';

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_SONGS)) {
          const st = db.createObjectStore(STORE_SONGS, { keyPath: 'id' });
          st.createIndex('addedAt', 'addedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  /* hash rápido sobre muestra del ArrayBuffer + tamaño + nombre */
  function computeSongId(name, arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    let h = 2166136261 >>> 0;
    const step = Math.max(1, Math.floor(bytes.length / 4096));
    for (let i = 0; i < bytes.length; i += step) {
      h ^= bytes[i];
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= bytes.length;
    h = Math.imul(h, 16777619) >>> 0;
    return 'song_' + h.toString(16);
  }

  async function saveSong(meta, arrayBuffer) {
    const db = await openDB();
    if (!db) return meta;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_SONGS, 'readwrite');
        const st = tx.objectStore(STORE_SONGS);
        const rec = {
          id: meta.id,
          name: meta.name,
          type: meta.type || 'audio',
          bpm: Math.round(meta.bpm || 120),
          duration: meta.duration || 0,
          size: arrayBuffer ? arrayBuffer.byteLength : 0,
          addedAt: meta.addedAt || Date.now(),
          blob: arrayBuffer
        };
        st.put(rec);
        tx.oncomplete = () => resolve(rec);
        tx.onerror = () => resolve(meta);
      } catch (e) {
        resolve(meta);
      }
    });
  }

  async function listSongs() {
    const db = await openDB();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_SONGS, 'readonly');
        const st = tx.objectStore(STORE_SONGS);
        const req = st.getAll();
        req.onsuccess = () => {
          const items = (req.result || []).map((r) => ({
            id: r.id,
            name: r.name,
            type: r.type || 'audio',
            bpm: r.bpm,
            duration: r.duration,
            size: r.size,
            addedAt: r.addedAt
          }));
          items.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
          resolve(items);
        };
        req.onerror = () => resolve([]);
      } catch (e) {
        resolve([]);
      }
    });
  }

  async function getSongData(id) {
    const db = await openDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_SONGS, 'readonly');
        const st = tx.objectStore(STORE_SONGS);
        const req = st.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  async function deleteSong(id) {
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_SONGS, 'readwrite');
        tx.objectStore(STORE_SONGS).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  /* ---------------- récords por canción y dificultad ---------------- */

  function loadAllRecords() {
    try {
      const raw = localStorage.getItem(SCORES_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveAllRecords(all) {
    try {
      localStorage.setItem(SCORES_KEY, JSON.stringify(all));
    } catch (e) {}
  }

  function getRecord(songId, diff) {
    const all = loadAllRecords();
    return (all[songId] && all[songId][diff]) ? all[songId][diff] : null;
  }

  function getSongRecords(songId) {
    const all = loadAllRecords();
    return all[songId] || {};
  }

  function saveRecord(songId, diff, entry) {
    if (!songId || !diff) return { isNewBest: false, record: entry };
    const all = loadAllRecords();
    if (!all[songId]) all[songId] = {};
    const prev = all[songId][diff];
    const isNewBest = !prev || entry.score > prev.score;

    const merged = {
      score: isNewBest ? entry.score : prev.score,
      rank: isNewBest ? entry.rank : prev.rank,
      acc: isNewBest ? entry.acc : Math.max(prev.acc || 0, entry.acc || 0),
      maxCombo: Math.max(prev ? (prev.maxCombo || 0) : 0, entry.maxCombo || 0),
      plays: ((prev && prev.plays) || 0) + 1,
      updatedAt: Date.now()
    };
    all[songId][diff] = merged;
    saveAllRecords(all);
    return { isNewBest, record: merged };
  }

  NOC.Library = {
    computeSongId,
    saveSong,
    listSongs,
    getSongData,
    deleteSong,
    getRecord,
    getSongRecords,
    saveRecord
  };
})(window);
