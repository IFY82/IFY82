// Two stores with the same methods: Live (Supabase) and Demo (made-up data, nothing saved).
const TABLES = ['settings', 'clients', 'client_private', 'orgs', 'workouts', 'events', 'session_logs', 'day_logs', 'messages'];
const COACH_ONLY = ['client_private', 'orgs', 'workouts'];
const KEYS = { client_private: ['client_id'], session_logs: ['event_id'], day_logs: ['client_id', 'day'] };
const keyOf = t => KEYS[t] || ['id'];
const pad = n => String(n).padStart(2, '0');
const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

class LiveStore {
  constructor(cfg) { this.sb = supabase.createClient(cfg.url, cfg.key); this.live = true; }
  async ok(q) { const { data, error } = await q; if (error) throw error; return data; }
  async user() { const { data } = await this.sb.auth.getSession(); return data.session?.user || null; }
  onRecovery(fn) { this.sb.auth.onAuthStateChange(ev => ev === 'PASSWORD_RECOVERY' && setTimeout(fn)); }
  signIn(email, password) { return this.ok(this.sb.auth.signInWithPassword({ email, password })); }
  signUp(email, password, invite) {
    return this.ok(this.sb.auth.signUp({ email, password, options: { data: { invite }, emailRedirectTo: location.origin + location.pathname } }));
  }
  signOut() { return this.sb.auth.signOut(); }
  forgot(email) { return this.ok(this.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); }
  newPassword(password) { return this.ok(this.sb.auth.updateUser({ password })); }
  whoami() { return this.ok(this.sb.rpc('whoami')); }
  rpc(name, args) { return this.ok(this.sb.rpc(name, args)); }
  async load(role) {
    const since = addDays(new Date(), -60), out = {};
    await Promise.all(TABLES.map(async t => {
      if (role !== 'coach' && COACH_ONLY.includes(t)) { out[t] = []; return; }
      const rows = [];
      for (let from = 0; ; from += 1000) {
        let q = this.sb.from(t).select('*');
        if (t === 'events') q = q.gte('starts_at', since.toISOString());
        if (t === 'day_logs') q = q.gte('day', dkey(since));
        if (t === 'session_logs') q = q.gte('updated_at', since.toISOString());
        if (t === 'messages') q = q.gte('created_at', addDays(new Date(), -120).toISOString());
        for (const k of keyOf(t)) q = q.order(k);
        const page = await this.ok(q.range(from, from + 999));
        rows.push(...page);
        if (page.length < 1000) break;
      }
      out[t] = rows;
    }));
    return out;
  }
  insert(t, rows) { return this.ok(this.sb.from(t).insert(rows).select()); }
  update(t, id, patch) { return this.ok(this.sb.from(t).update(patch).eq(keyOf(t)[0], id).select()); }
  upsert(t, row) { return this.ok(this.sb.from(t).upsert(row, { onConflict: keyOf(t).join(',') }).select()); }
  remove(t, col, val) { return this.ok(this.sb.from(t).delete().eq(col, val)); }
}

const EX = (name, sets, reps, note = '') => ({ k: crypto.randomUUID(), name, sets, reps, note, video: '' });
const starterWorkouts = () => [
  { name: 'Full body, no equipment', notes: 'Warm up for 5 minutes first. Rest 45 seconds between sets.', exercises: [
    EX('Sit to stand from a chair', '3', '12', 'Push through your heels'), EX('Wall push-ups', '3', '10'), EX('Glute bridge', '3', '15', 'Squeeze at the top for 2 seconds'),
    EX('Standing knee lifts', '3', '20', 'Alternate legs'), EX('Plank on knees', '3', '20 sec')] },
  { name: 'Lower body strength', notes: 'Go slow on the way down.', exercises: [
    EX('Goblet squat', '3', '10'), EX('Romanian deadlift', '3', '10', 'Soft knees, flat back'), EX('Step-ups', '3', '8 each leg'), EX('Calf raises', '3', '15')] },
  { name: 'Low impact cardio', notes: 'No jumping. Keep moving between exercises.', exercises: [
    EX('March on the spot', '1', '3 min'), EX('Side steps with arm reach', '3', '1 min'), EX('Boxer punches', '3', '45 sec'), EX('Heel digs', '3', '1 min')] },
];

class DemoStore {
  constructor() { this.live = false; this.role = 'coach'; this.seed(); }
  seed() {
    const id = () => crypto.randomUUID(), now = new Date();
    const at = (off, h, m = 0) => { const d = addDays(now, off); d.setHours(h, m, 0, 0); return d.toISOString(); };
    const W = starterWorkouts().map(w => ({ id: id(), ...w }));
    const mk = (name, goal, training, targets, more = {}) => ({ id: id(), user_id: id(), name, goal, training, targets, status: 'active',
      email: name.split(' ')[0].toLowerCase() + '@example.com', phone: '', habits: ['Stretch for 10 minutes', 'In bed by 10:30pm'],
      meals: [{ name: 'Breakfast', what: 'Two boiled eggs, half a plantain, tea without sugar' }, { name: 'Lunch', what: 'Jollof rice (one cup), grilled chicken, plenty of salad' },
        { name: 'Dinner', what: 'Vegetable soup with fish, small swallow' }, { name: 'Snack', what: 'Handful of groundnuts or one fruit' }], created_at: at(-30, 9), consent_at: at(-29, 9), ...more });
    const C = [mk('Amara Obi', 'Build strength and have energy for the kids after work', 'both', { steps: 7000, sleep: 7, water: 8 }),
      mk('Bisi Adeyemi', 'Move without knee pain', 'physical', { steps: 5000, sleep: 7, water: 8 }),
      mk('Claire Mensah', 'Get back into a routine after having a baby', 'virtual', { steps: 6000, sleep: 6, water: 10 }),
      mk('Dami Cole', 'Feel confident on my 40th birthday', 'virtual', { steps: 8000, sleep: 7, water: 8 }, { user_id: null, consent_at: null })];
    const orgs = [
      { id: id(), name: 'Harbour Insurance', contact: 'Tola', role: 'HR manager', email: 'hr@harbour.example', phone: '', staff: '60', stage: 'booked', follow_up: null, notes: 'Meeting room on 3rd floor. Mats needed.' },
      { id: id(), name: 'Brightside School', contact: 'Mrs Eze', role: 'Head teacher', email: 'office@brightside.example', phone: '', staff: '35', stage: 'pitched', follow_up: dkey(now), notes: 'Asked about Fridays after school.' },
      { id: id(), name: 'Linden Tech', contact: '', role: '', email: '', phone: '', staff: '120', stage: 'lead', follow_up: dkey(addDays(now, 3)), notes: '' }];
    const E = [], ev = (kind, off, h, m, mins, mode, title, x = {}) => { const s = at(off, h, m);
      const row = { id: id(), kind, client_id: null, org_id: null, mode, title, starts_at: s, ends_at: new Date(+new Date(s) + mins * 6e4).toISOString(), place: '', workout: null, series_id: null, ...x }; E.push(row); return row; };
    const snap = w => ({ name: w.name, notes: w.notes, exercises: w.exercises });
    for (let o = -12; o <= 9; o++) {
      ev('personal', o, 6, 0, 45, 'physical', 'My morning walk');
      if (o % 2 === 0) ev('client', o, 8, 0, 60, 'physical', 'Bisi Adeyemi', { client_id: C[1].id, place: 'Her home', workout: snap(W[1]) });
      if (o % 2 === 0) ev('client', o, 18, 0, 45, 'virtual', 'Amara Obi', { client_id: C[0].id, place: 'https://meet.example.com/amara', workout: snap(W[0]) });
      else ev('client', o, 7, 0, 30, 'solo', 'Amara Obi', { client_id: C[0].id, workout: snap(W[2]) });
      if (o % 3 === 0) ev('client', o, 10, 30, 45, 'virtual', 'Claire Mensah', { client_id: C[2].id, place: 'https://meet.example.com/claire', workout: snap(W[2]) });
      if (o % 7 === 0) ev('corporate', o, 13, 0, 60, 'physical', 'Harbour Insurance', { org_id: orgs[0].id, place: 'Their office' });
    }
    const logs = [], days = [];
    for (const e of E) if (e.client_id && new Date(e.ends_at) < now) {
      const off = Math.round((now - new Date(e.starts_at)) / 864e5);
      if ((e.client_id === C[2].id && off < 5) || off === 5) continue;
      logs.push({ event_id: e.id, client_id: e.client_id, done: e.workout.exercises.map(x => x.k), completed_at: e.ends_at, feeling: ['Good', 'Hard', 'Easy'][off % 3], note: '' });
    }
    C.slice(0, 3).forEach((c, ci) => { for (let o = 14; o >= 1; o--) {
      if (ci === 2 && o < 5) continue;
      if (o === 9) continue;
      const wave = [0.95, 1.1, 0.7, 1.02, 0.85, 1.2, 0.6][(o + ci) % 7];
      days.push({ client_id: c.id, day: dkey(addDays(now, -o)), steps: Math.round(c.targets.steps * wave / 10) * 10, sleep: [7, 6.5, 8, 5.5, 7][(o + ci) % 5], water: [8, 6, 7, 9][o % 4],
        ticks: o % 3 ? ['m:Breakfast', 'm:Lunch', 'm:Dinner', 'h:Stretch for 10 minutes'] : ['m:Breakfast', 'm:Dinner'], note: '' });
    } });
    days.push({ client_id: C[0].id, day: dkey(now), steps: 3200, sleep: 7, water: 3, ticks: ['m:Breakfast'], note: '' });
    const msg = (c, from_coach, mins, body, read = true) => ({ id: id(), client_id: c.id, from_coach, body, created_at: new Date(+now - mins * 6e4).toISOString(), read_at: read ? at(0, 0) : null });
    this.db = { settings: [{ id: 1, data: { name: 'Ify', buffer: 30, link: '' } }], clients: C, orgs, workouts: W, events: E, session_logs: logs, day_logs: days,
      client_private: C.map((c, i) => ({ client_id: c.id, invite_code: i === 3 ? 'DEMO7K2QXP' : null, intake: { age: ['30 to 39', '50 to 59', '30 to 39', '30 to 39'][i], injuries: i === 1 ? 'Left knee, had physio last year' : '', clearance: i === 1 ? 'Yes' : '', allergies: '', availability: 'Weekday evenings', notes: '' } })),
      messages: [msg(C[0], false, 1500, 'Can I swap the wall push-ups for something else? My wrist is sore.'), msg(C[0], true, 1460, 'Yes. Do them on your fists against the wall, or leave them out today. Tell me how it feels tomorrow.'),
        msg(C[0], false, 50, 'Wrist is much better today, thank you!', false), msg(C[2], false, 4000, 'Baby is not sleeping so I may miss a few days.')] };
  }
  async user() { return { id: 'demo', email: '' }; }
  onRecovery() {}
  async signOut() {}
  async whoami() { return this.role; }
  async load(role) {
    const d = structuredClone(this.db), me = this.db.clients[0].id;
    if (role === 'client') {
      for (const t of COACH_ONLY) d[t] = [];
      d.clients = d.clients.filter(c => c.id === me);
      for (const t of ['events', 'session_logs', 'day_logs', 'messages']) d[t] = d[t].filter(r => r.client_id === me);
    }
    return d;
  }
  async insert(t, rows) { const r = [].concat(rows).map(x => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...x })); this.db[t].push(...r); return structuredClone(r); }
  async update(t, id, patch) { this.db[t].filter(r => r[keyOf(t)[0]] === id).forEach(r => Object.assign(r, patch)); return []; }
  async upsert(t, row) { const old = this.db[t].find(r => keyOf(t).every(k => r[k] === row[k])); old ? Object.assign(old, row) : this.db[t].push({ ...row }); return []; }
  async remove(t, col, val) {
    this.db[t] = this.db[t].filter(r => r[col] !== val);
    const fk = { clients: 'client_id', orgs: 'org_id', events: 'event_id' }[t];
    if (fk && col === 'id') for (const k of TABLES) this.db[k] = this.db[k].filter(r => r[fk] !== val);
  }
  async rpc(name, { cid }) { if (name === 'mark_read') this.db.messages.forEach(m => { if (m.client_id === cid && m.from_coach === (this.role === 'client')) m.read_at ||= new Date().toISOString(); }); }
}
