// Vaad Bayit — Supabase + LocalStorage Persistence & Admin Auth Client
// Configure VAAD_CONFIG below with your Supabase URL & Publishable Key.
// When unconfigured, falls back cleanly to localStorage so the app works offline too.
(function () {
  window.VAAD_CONFIG = window.VAAD_CONFIG || {
    supabaseUrl: 'https://zlxhxfsmyrjtwfxiwxpi.supabase.co',
    supabaseKey: 'sb_publishable_TdaSSuPZh7xeb-aY7g4CiQ_9y9o8_8A',
  };

  const PREFIX = 'vaad_bayit_db_v2:';
  const TOKEN_KEY = 'vaad_bayit_session_token';
  const LOCAL_PW_KEY = 'vaad_bayit_local_pw_hash';
  const DEFAULT_PW = 'vaad2027';

  const docListeners = new Map();
  const colListeners = new Map();
  const clone = (v) => (v == null ? v : structuredClone(v));

  const isSupabase = () =>
    Boolean(window.VAAD_CONFIG.supabaseUrl && window.VAAD_CONFIG.supabaseKey);

  const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
  const setToken = (t) => {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  };

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  async function ensureLocalPw() {
    if (!localStorage.getItem(LOCAL_PW_KEY)) {
      localStorage.setItem(LOCAL_PW_KEY, await sha256(DEFAULT_PW));
    }
  }

  async function rpc(fnName, params) {
    const url = window.VAAD_CONFIG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/' + fnName;
    const headers = {
      'Content-Type': 'application/json',
      apikey: window.VAAD_CONFIG.supabaseKey,
    };
    if (window.VAAD_CONFIG.supabaseKey.startsWith('eyJ')) {
      headers.Authorization = 'Bearer ' + window.VAAD_CONFIG.supabaseKey;
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(params || {}),
    });
    if (!res.ok) {
      let msg = res.statusText;
      try {
        const j = await res.json();
        msg = j.message || j.error || msg;
      } catch {}
      const err = new Error(msg);
      err.status = res.status;
      if (/unauthorized/i.test(msg)) err.code = 'unauthorized';
      throw err;
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  // ---- Auth API ----
  const auth = {
    isSupabase,
    async isAuthenticated() {
      const token = getToken();
      if (!token) return false;
      if (isSupabase()) {
        try {
          const ok = await rpc('vaad_verify_session', { p_token: token });
          if (!ok) setToken('');
          return Boolean(ok);
        } catch {
          return false;
        }
      }
      return token === 'local_ok';
    },
    async login(password) {
      if (isSupabase()) {
        const token = await rpc('vaad_login', { p_password: password });
        if (!token) return false;
        setToken(token);
        return true;
      }
      await ensureLocalPw();
      const h = await sha256(password);
      if (h !== localStorage.getItem(LOCAL_PW_KEY)) return false;
      setToken('local_ok');
      return true;
    },
    async logout() {
      const token = getToken();
      if (isSupabase() && token) {
        await rpc('vaad_logout', { p_token: token }).catch(() => {});
      }
      setToken('');
    },
    async changePassword(oldPassword, newPassword) {
      if (!newPassword || newPassword.trim().length < 4) {
        throw new Error('הסיסמה החדשה חייבת להכיל לפחות 4 תווים.');
      }
      if (isSupabase()) {
        const ok = await rpc('vaad_change_password', {
          p_token: getToken(),
          p_old_password: oldPassword,
          p_new_password: newPassword.trim(),
        });
        return Boolean(ok);
      }
      await ensureLocalPw();
      const oldH = await sha256(oldPassword);
      if (oldH !== localStorage.getItem(LOCAL_PW_KEY)) return false;
      localStorage.setItem(LOCAL_PW_KEY, await sha256(newPassword.trim()));
      return true;
    },
  };

  // ---- LocalStorage helpers ----
  const readLocalDoc = (path) => {
    const raw = localStorage.getItem(PREFIX + path);
    if (raw == null) return { exists: false, data: undefined };
    try {
      return { exists: true, data: JSON.parse(raw) };
    } catch {
      return { exists: false, data: undefined };
    }
  };

  const makeLocalDocSnap = (path) => {
    const id = path.split('/').pop();
    const { exists, data } = readLocalDoc(path);
    return { id, exists, data: () => clone(data), metadata: { fromCache: false } };
  };

  const makeLocalColSnap = (colName) => {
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
        docs.push({ id, exists: true, data: () => clone(parsed), metadata: { fromCache: false } });
      } catch {}
    }
    return { docs, metadata: { fromCache: false } };
  };

  // ---- Remote + Local unified fetchers ----
  async function fetchDocSnap(path) {
    const id = path.split('/').pop();
    if (!isSupabase()) return makeLocalDocSnap(path);
    const res = await rpc('vaad_get_doc', { p_token: getToken(), p_path: path });
    if (!res || !res.exists) {
      return { id, exists: false, data: () => undefined, metadata: { fromCache: false } };
    }
    return { id: res.id || id, exists: true, data: () => clone(res.data), metadata: { fromCache: false } };
  }

  async function fetchColSnap(colName) {
    if (!isSupabase()) return makeLocalColSnap(colName);
    const rows = (await rpc('vaad_list_collection', { p_token: getToken(), p_collection: colName })) || [];
    const docs = rows.map((r) => ({
      id: r.id,
      exists: true,
      data: () => clone(r.data),
      metadata: { fromCache: false },
    }));
    return { docs, metadata: { fromCache: false } };
  }

  async function notifyPath(path) {
    const dSet = docListeners.get(path);
    if (dSet && dSet.size) {
      try {
        const snap = await fetchDocSnap(path);
        for (const cb of dSet) cb(snap);
      } catch (e) {
        console.warn('notifyDoc error', e);
      }
    }
    const colName = path.split('/')[0];
    const cSet = colListeners.get(colName);
    if (cSet && cSet.size) {
      try {
        const snap = await fetchColSnap(colName);
        for (const cb of cSet) cb(snap);
      } catch (e) {
        console.warn('notifyCol error', e);
      }
    }
  }

  window.addEventListener('storage', (e) => {
    if (isSupabase()) return;
    if (!e.key || !e.key.startsWith(PREFIX)) return;
    notifyPath(e.key.slice(PREFIX.length));
  });

  // Wait until authenticated before resolving db (so app never loads data before login)
  let authReadyResolve;
  const authReadyPromise = new Promise((r) => (authReadyResolve = r));

  const db = {
    doc(path) {
      const [colName, ...rest] = path.split('/');
      const docId = rest.join('/');
      return {
        async get() {
          return fetchDocSnap(path);
        },
        async set(value) {
          if (isSupabase()) {
            await rpc('vaad_set_doc', {
              p_token: getToken(),
              p_path: path,
              p_collection: colName,
              p_doc_id: docId,
              p_data: value,
            });
          } else {
            localStorage.setItem(PREFIX + path, JSON.stringify(value));
          }
          await notifyPath(path);
        },
        async delete() {
          if (isSupabase()) {
            await rpc('vaad_delete_doc', { p_token: getToken(), p_path: path });
          } else {
            localStorage.removeItem(PREFIX + path);
          }
          await notifyPath(path);
        },
        onSnapshot(cb, errCb) {
          let set = docListeners.get(path);
          if (!set) {
            set = new Set();
            docListeners.set(path, set);
          }
          set.add(cb);
          fetchDocSnap(path)
            .then((snap) => {
              if (set.has(cb)) cb(snap);
            })
            .catch((e) => errCb && errCb(e));
          return () => set.delete(cb);
        },
      };
    },
    collection(colName) {
      return {
        async get() {
          return fetchColSnap(colName);
        },
        onSnapshot(cb, errCb) {
          let set = colListeners.get(colName);
          if (!set) {
            set = new Set();
            colListeners.set(colName, set);
          }
          set.add(cb);
          fetchColSnap(colName)
            .then((snap) => {
              if (set.has(cb)) cb(snap);
            })
            .catch((e) => errCb && errCb(e));
          return () => set.delete(cb);
        },
      };
    },
    async refreshAll() {
      for (const path of docListeners.keys()) await notifyPath(path);
      for (const colName of colListeners.keys()) {
        const cSet = colListeners.get(colName);
        if (cSet && cSet.size) {
          const snap = await fetchColSnap(colName);
          for (const cb of cSet) cb(snap);
        }
      }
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

  window.VAAD_AUTH = auth;
  window.VAAD_DB = db;
  window.VAAD_SIGNAL_AUTH_READY = () => authReadyResolve();

  window.claude = {
    async use(name) {
      await authReadyPromise;
      if (name === 'db') return db;
      if (name === 'user') return user;
      if (name === 'downloads') return downloads;
      return null;
    },
  };
})();
