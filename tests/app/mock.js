// Заглушка supabase-js для тестов: тот же интерфейс, что использует приложение, но всё идёт на server.mjs
const CID = Math.random().toString(36).slice(2);
let session = null;
try { session = JSON.parse(localStorage.getItem('mock-session') || 'null'); } catch {}
const listeners = [];
const api = async (p, body, extra = '') => {
  const r = await fetch(`/api/${p}?c=${CID}${session ? '&uid=' + session.user.id : ''}${extra}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  return r.json();
};
window.__mockApi = api;
const emit = (ev) => listeners.forEach((f) => f(ev, session));
const setSession = (user) => {
  localStorage.removeItem('mock-aal');
  session = user ? { user, access_token: 'tok-' + user.id } : null;
  if (session) localStorage.setItem('mock-session', JSON.stringify(session)); else localStorage.removeItem('mock-session');
};

class Query {
  constructor(table) { this.q = { table, op: 'select', filters: [] }; }
  select() { if (this.q.op === 'select') this.q.op = 'select'; this.q.returning = true; return this; }
  insert(values) { this.q.op = 'insert'; this.q.values = values; return this; }
  upsert(values, o = {}) { this.q.op = 'upsert'; this.q.values = values; this.q.onConflict = o.onConflict; return this; }
  update(values) { this.q.op = 'update'; this.q.values = values; return this; }
  delete() { this.q.op = 'delete'; return this; }
  eq(c, v) { this.q.filters.push(['eq', c, v]); return this; }
  neq(c, v) { this.q.filters.push(['neq', c, v]); return this; }
  in(c, v) { this.q.filters.push(['in', c, v]); return this; }
  lt(c, v) { this.q.filters.push(['lt', c, v]); return this; }
  gt(c, v) { this.q.filters.push(['gt', c, v]); return this; }
  order(col, o = {}) { this.q.order = { col, asc: o.ascending !== false }; return this; }
  limit(n) { this.q.limit = n; return this; }
  match(obj) { for (const [c, v] of Object.entries(obj)) this.eq(c, v); return this; }
  single() { this.q.single = true; return this; }
  maybeSingle() { this.q.single = true; this.q.maybe = true; return this; }
  then(ok, bad) { return api('q', this.q).then((r) => ({ data: r.data ?? null, error: r.error || null })).then(ok, bad); }
}

class Channel {
  constructor(topic, opts) { this.topic = topic; this.subs = []; this.handlers = []; this.presenceKey = opts?.config?.presence?.key; this.state = {}; this.joinState = 'closed'; }
  on(kind, filter, cb) {
    const id = this.handlers.length;
    this.handlers.push({ kind, filter, cb });
    if (kind === 'postgres_changes') this.subs.push({ kind: 'pg', id, table: filter.table, event: filter.event, filter: filter.filter });
    if (kind === 'broadcast') this.subs.push({ kind: 'broadcast', event: filter.event });
    if (kind === 'presence') this.subs.push({ kind: 'presence' });
    return this;
  }
  // Как в supabase-js: повторный subscribe() у уже подключённого канала ничего не делает и колбэк НЕ вызывает
  subscribe(cb) {
    if (this.joinState !== 'closed') return this;
    this.joinState = 'joining';
    channels.add(this);
    api('subscribe', { topic: this.topic, subs: this.subs }).then(() => { if (this.joinState === 'joining') { this.joinState = 'joined'; cb?.('SUBSCRIBED'); } });
    return this;
  }
  async send({ event, payload }) { await api('broadcast', { topic: this.topic, event, payload }); return 'ok'; }
  track() { return api('presence', { topic: this.topic, key: this.presenceKey, track: true }); }
  untrack() { return api('presence', { topic: this.topic, key: this.presenceKey, track: false }); }
  presenceState() { return this.state; }
  deliver(ev) {
    if (ev.type === 'pg') { const h = this.handlers[ev.id]; h?.cb(ev.payload); return; }
    if (ev.type === 'presence') { this.state = ev.state; for (const h of this.handlers) if (h.kind === 'presence') h.cb({}); return; }
    for (const h of this.handlers) if (h.kind === 'broadcast' && h.filter.event === ev.event) h.cb({ payload: ev.payload });
  }
}
const channels = new Set();     // подписанные (получают события)
const allChannels = new Set();  // все созданные и ещё не разобранные
(async function poll() {
  for (;;) {
    try {
      const evs = await (await fetch(`/api/poll?c=${CID}${session ? '&uid=' + session.user.id : ''}`, { method: 'POST' })).json();
      for (const ev of evs) for (const ch of channels) if (ch.topic === ev.topic) { try { ch.deliver(ev); } catch (e) { console.error(e); } }
    } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
})();

export function createClient() {
  return {
    auth: {
      mfa: {
        async getAuthenticatorAssuranceLevel() {
          const factors = JSON.parse(localStorage.getItem('mock-mfa:' + session?.user.id) || '[]');
          return { data: { currentLevel: localStorage.getItem('mock-aal') || 'aal1', nextLevel: factors.some(f => f.status === 'verified') ? 'aal2' : 'aal1' }, error: null };
        },
        async listFactors() {
          const all = JSON.parse(localStorage.getItem('mock-mfa:' + session?.user.id) || '[]');
          return { data: { all, totp: all.filter(f => f.status === 'verified') }, error: null };
        },
        async enroll({ friendlyName }) {
          const id = crypto.randomUUID(), k = 'mock-mfa:' + session.user.id;
          const all = JSON.parse(localStorage.getItem(k) || '[]');
          all.push({ id, friendly_name: friendlyName, status: 'unverified' });
          localStorage.setItem(k, JSON.stringify(all));
          return { data: { id, totp: { secret: 'TESTONLY', qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="white"/></svg>' } }, error: null };
        },
        async challengeAndVerify({ factorId, code }) {
          const k = 'mock-mfa:' + session.user.id, all = JSON.parse(localStorage.getItem(k) || '[]');
          const f = all.find(x => x.id === factorId);
          if (!f || code !== '123456') return { error: { message: 'Invalid test code' } };
          f.status = 'verified'; localStorage.setItem(k, JSON.stringify(all)); localStorage.setItem('mock-aal', 'aal2');
          emit('MFA_CHALLENGE_VERIFIED'); return { data: {}, error: null };
        },
        async unenroll({ factorId }) {
          const k = 'mock-mfa:' + session.user.id;
          localStorage.setItem(k, JSON.stringify(JSON.parse(localStorage.getItem(k) || '[]').filter(f => f.id !== factorId)));
          return { error: null };
        }
      },
      async getSession() { return { data: { session } }; },
      onAuthStateChange(f) { listeners.push(f); setTimeout(() => f('INITIAL_SESSION', session), 0); return { data: { subscription: { unsubscribe() {} } } }; },
      async signInWithPassword({ email, password }) {
        const r = await api('login', { email, password });
        if (r.error) return { error: r.error };
        setSession(r.data); emit('SIGNED_IN'); return { data: { session }, error: null };
      },
      async signUp({ email, password, options }) {
        const r = await api('signup', { email, password, username: options.data.username });
        if (r.error) return { error: r.error };
        setSession(r.data); emit('SIGNED_IN'); return { data: { session, user: r.data }, error: null };
      },
      async signOut(o) { window.__signOutScope = o?.scope || 'global'; setSession(null); emit('SIGNED_OUT'); return { error: null }; },
      async updateUser({ password }) { await api('password', { password }); return { data: {}, error: null }; },
      async resetPasswordForEmail() { window.__resetAsked = true; return { data: {}, error: null }; },
    },
    from: (t) => new Query(t),
    rpc: (fn, args) => api('rpc', { fn, args }).then((r) => ({ data: r.data ?? null, error: r.error || null })),
    // Как в supabase-js: канал с тем же именем, который ещё не разобран, возвращается тот же самый
    channel: (topic, opts) => [...allChannels].find((c) => c.topic === topic) || (() => { const c = new Channel(topic, opts); allChannels.add(c); return c; })(),
    getChannels: () => [...allChannels],
    // Edge Functions: как в рабочем проекте — функции turn-credentials нет (404)
    functions: { async invoke(name, o = {}) {
      await new Promise((r) => setTimeout(r, 150));
      if (name === 'turn-check') { const r = await api('fn/turn-check', o.body || {}); return { data: r.data, error: null }; }
      // тест: два TURN с одинаковым адресом и разными логинами (как у партнёров) — браузер должен их принять
      if (name === 'turn-credentials' && localStorage.getItem('mock-turn')) return { data: { iceServers: [
        { urls: ['turn:127.0.0.1:3479'], username: 'u1', credential: 'p1' }, { urls: ['turn:127.0.0.1:3479'], username: 'u2', credential: 'p2' }], ttlSeconds: 3600 }, error: null };
      return { data: null, error: { name: 'FunctionsHttpError', message: 'Edge Function returned a non-2xx status code' } };   // turn-credentials: TURN не настроен
    } },
    // Разбор канала занимает время (ответ сервера), до этого sb.channel(то же имя) вернёт этот же канал
    async removeChannel(ch) {
      ch.joinState = 'leaving';
      await api('unsubscribe', { topic: ch.topic });
      await new Promise((r) => setTimeout(r, 250));
      channels.delete(ch); allChannels.delete(ch); ch.joinState = 'closed';
      return 'ok';
    },
    storage: {
      from: (bucket) => ({
        async upload(p, blob, o = {}) {
          const r = await fetch(`/api/storage/upload?c=${CID}&uid=${session?.user.id}&b=${bucket}&p=${encodeURIComponent(p)}`, { method: 'POST', headers: { 'Content-Type': o.contentType || 'application/octet-stream' }, body: blob });
          const j = await r.json(); return { data: j.data, error: j.error || null };
        },
        async download(p) {
          const r = await fetch(`/api/storage/download?b=${bucket}&p=${encodeURIComponent(p)}`, { method: 'POST' });
          return r.ok ? { data: await r.blob(), error: null } : { data: null, error: { message: 'Object not found' } };
        },
        async remove(paths) { const r = await api('storage/remove', { bucket, paths }); return { data: r.data, error: null }; },
        async list(prefix) { const r = await api('storage/list', { bucket, prefix }); return { data: r.data, error: null }; },
      }),
    },
  };
}
