// Local persistence shim for the Vaad Bayit app (replaces Claude Artifact runtime APIs)
(function () {
  if (window.claude?.use) return;

  const PREFIX = 'vaad_bayit_db_v1:';
  const docListeners = new Map();
  const colListeners = new Map();

  const clone = (v) => (v == null ? v : structuredClone(v));

  const readDoc = (path) => {
    const raw = localStorage.getItem(PREFIX + path);
    if (raw == null) return { exists: false, data: undefined };
    try {
      return { exists: true, data: JSON.parse(raw) };
    } catch {
      return { exists: false, data: undefined };
    }
  };

  const makeDocSnap = (path) => {
    const id = path.split('/').pop();
    const { exists, data } = readDoc(path);
    return {
      id,
      exists,
      data: () => clone(data),
      metadata: { fromCache: false },
    };
  };

  const makeColSnap = (colName) => {
    const colPrefix = PREFIX + colName + '/';
    const docs = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(colPrefix)) continue;
      const id = k.slice(colPrefix.length);
      if (id.includes('/')) continue;
      const raw = localStorage.getItem(k);
      if (raw == null) continue;
      try {
        const parsed = JSON.parse(raw);
        docs.push({
          id,
          exists: true,
          data: () => clone(parsed),
          metadata: { fromCache: false },
        });
      } catch {
        // skip corrupted entry
      }
    }
    return { docs, metadata: { fromCache: false } };
  };

  const notifyPath = (path) => {
    const dSet = docListeners.get(path);
    if (dSet) {
      const snap = makeDocSnap(path);
      for (const cb of dSet) cb(snap);
    }
    const colName = path.split('/')[0];
    const cSet = colListeners.get(colName);
    if (cSet) {
      const snap = makeColSnap(colName);
      for (const cb of cSet) cb(snap);
    }
  };

  window.addEventListener('storage', (e) => {
    if (!e.key || !e.key.startsWith(PREFIX)) return;
    notifyPath(e.key.slice(PREFIX.length));
  });

  const db = {
    doc(path) {
      return {
        async get() {
          return makeDocSnap(path);
        },
        async set(value) {
          localStorage.setItem(PREFIX + path, JSON.stringify(value));
          notifyPath(path);
        },
        async delete() {
          localStorage.removeItem(PREFIX + path);
          notifyPath(path);
        },
        onSnapshot(cb) {
          let set = docListeners.get(path);
          if (!set) {
            set = new Set();
            docListeners.set(path, set);
          }
          set.add(cb);
          queueMicrotask(() => {
            if (set.has(cb)) cb(makeDocSnap(path));
          });
          return () => set.delete(cb);
        },
      };
    },
    collection(colName) {
      return {
        async get() {
          return makeColSnap(colName);
        },
        onSnapshot(cb) {
          let set = colListeners.get(colName);
          if (!set) {
            set = new Set();
            colListeners.set(colName, set);
          }
          set.add(cb);
          queueMicrotask(() => {
            if (set.has(cb)) cb(makeColSnap(colName));
          });
          return () => set.delete(cb);
        },
      };
    },
  };

  const user = {
    async canEdit() {
      return true;
    },
  };

  const downloads = {
    async save({ filename, data }) {
      const blob = new Blob([data], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'vaad-bayit.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  };

  window.claude = {
    async use(name) {
      if (name === 'db') return db;
      if (name === 'user') return user;
      if (name === 'downloads') return downloads;
      return null;
    },
  };
})();
