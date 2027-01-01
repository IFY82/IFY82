'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const e = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const cfg = window.APP_CONFIG || {};
const store = cfg.url && cfg.key ? new LiveStore(cfg) : new DemoStore();
const LIMIT_NOTE = 'For anything urgent, or if you feel unwell, please see a doctor.';
let S = null, role = '', door = 'in', calDay = new Date(), tab = 'activity', pending = '', busy = false;

/* ---------- small helpers ---------- */
const fmt = (d, o) => new Intl.DateTimeFormat('en-GB', o).format(new Date(d));
const time = d => fmt(d, { hour: 'numeric', minute: '2-digit', hour12: true }).replace(' ', '');
const dayName = d => { const k = dkey(new Date(d)), n = new Date(); return k === dkey(n) ? 'Today' : k === dkey(addDays(n, 1)) ? 'Tomorrow' : k === dkey(addDays(n, -1)) ? 'Yesterday' : fmt(d, { weekday: 'long', day: 'numeric', month: 'short' }); };
const fromKey = k => new Date(k + 'T12:00');
const byStart = (a, b) => new Date(a.starts_at) - new Date(b.starts_at);
const onDay = (ev, d) => dkey(new Date(ev.starts_at)) === dkey(d);
const conf = () => ({ name: 'Your coach', buffer: 30, link: '', ...S?.settings[0]?.data });
const client = id => S.clients.find(c => c.id === id);
const logOf = ev => S.session_logs.find(l => l.event_id === ev.id);
const dayLog = (cid, k) => S.day_logs.find(l => l.client_id === cid && l.day === k);
const num = n => Number(n).toLocaleString('en-GB');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';
const code = () => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; return [...crypto.getRandomValues(new Uint8Array(12))].map(x => a[x % a.length]).join(''); };
const MODES = { physical: 'In person', virtual: 'Virtual', solo: 'On their own' };
const STAGES = { lead: 'To pitch', pitched: 'Pitched', talking: 'In talks', booked: 'Booked', closed: 'Not now' };
const opts = (o, v) => Object.entries(o).map(([k, t]) => `<option value="${e(k)}"${k === v ? ' selected' : ''}>${e(t)}</option>`).join('');
let tt; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 3200); };
const say = err => err?.code === '23P01' ? 'You already have something at that time.' : /fetch|network/i.test(err?.message || '') ? 'No connection. Check your internet and try again.' : err?.message || 'Something went wrong. Try again.';
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Could not copy. Press and hold the text instead.'); } }

/* ---------- what the coach needs to know ---------- */
function flags(c) {
  const out = [], now = Date.now(), week = now - 7 * 864e5;
  const missed = S.events.filter(x => x.client_id === c.id && new Date(x.ends_at) < now && new Date(x.starts_at) > week && !logOf(x)?.completed_at);
  if (!c.user_id) return ['Has not joined the app yet'];
  if (missed.length) out.push(`${plural(missed.length, 'workout')} not ticked off this week`);
  const last = S.day_logs.filter(l => l.client_id === c.id).map(l => l.day).sort().pop();
  const gap = last ? Math.round((fromKey(dkey(new Date())) - fromKey(last)) / 864e5) : null;
  if (gap === null) out.push('Has not logged a day yet'); else if (gap >= 2) out.push(`Last logged ${gap} days ago`);
  return out;
}
const unread = cid => S.messages.filter(m => !m.read_at && (!cid || m.client_id === cid) && m.from_coach === (role === 'client')).length;
function clash(start, end, mode, skip) {
  const hard = [], tight = [];
  if (mode === 'solo') return { hard, tight };
  for (const x of S.events) {
    if (x.mode === 'solo' || x.id === skip) continue;
    const a = +new Date(x.starts_at), b = +new Date(x.ends_at), gap = mode === 'physical' || x.mode === 'physical' ? conf().buffer * 6e4 : 0;
    if (start < b && end > a) hard.push(x); else if (start < b + gap && end + gap > a) tight.push(x);
  }
  return { hard, tight };
}
function freeTimes(day, mins, mode, skip) {
  const out = []; let d = new Date(day); d.setHours(6, 0, 0, 0); const stop = new Date(day); stop.setHours(21, 0, 0, 0);
  while (+d + mins * 6e4 <= stop && out.length < 6) { const r = clash(+d, +d + mins * 6e4, mode, skip); if (+d > Date.now() && !r.hard.length && !r.tight.length) { out.push(new Date(d)); d = new Date(+d + 90 * 6e4); } else d = new Date(+d + 15 * 6e4); }
  return out;
}

// Moves to a page without firing hashchange, which would close an open form.
const go = h => history.pushState(null, '', location.pathname + location.search + (h ? '#' + h : ''));

/* ---------- start, load, draw ---------- */
async function start() {
  const m = location.hash.match(/^#join-([A-Za-z0-9]+)/);
  if (m) { pending = m[1].toUpperCase(); door = 'up'; try { localStorage.invite = pending; } catch {} history.replaceState(null, '', location.pathname + location.search); }
  else try { pending = localStorage.invite || ''; } catch {}
  store.onRecovery(() => { door = 'new'; drawDoor(); });
  await enter();
}
async function enter() {
  try {
    const u = await store.user();
    if (!u || door === 'new') { S = null; return drawDoor(); }
    role = await store.whoami();
    if (role === 'none' || role === 'paused') { S = null; pending ||= u.user_metadata?.invite || ''; door = role === 'paused' ? 'paused' : 'link'; return drawDoor(); }
    await load(); draw(true);
  } catch (err) { $('#app').innerHTML = `<div class="door"><div><h1>Fit to Be Me</h1><p>${e(say(err))}</p><button class="gold" data-a="retry">Try again</button></div></div>`; }
}
// Bookings always show the client's or organization's current name.
async function load() { S = await store.load(role); for (const x of S.events) x.title = (client(x.client_id) || S.orgs.find(o => o.id === x.org_id))?.name || x.title; }
async function refresh(redraw = true) { await load(); if (redraw) draw(); }
// Redraws keep whatever is half-typed on the page.
function draw(top) {
  if (!S) return;
  const keep = {}, act = document.activeElement?.id;
  $$('#app input[id],#app textarea[id],#app select[id]').forEach(i => { if (!/checkbox|radio/.test(i.type) && i.tagName !== 'SELECT' && i.value !== i.defaultValue) keep[i.id] = i.value; if (i.type === 'radio' && i.checked !== i.defaultChecked) keep[i.id] = i.checked; });
  const [v, ...rest] = (location.hash.slice(1) || 'today').split('-'), id = rest.join('-');
  const views = role === 'coach' ? { today: coachToday, clients: clientsView, client: clientPage, calendar: calendarView, messages: inbox, offices: officesView, office: officePage, workouts: workoutsView } : { today: myToday, plan: myPlan, progress: myProgress, messages: myChat };
  const fn = views[v] || views.today;
  const links = role === 'coach' ? [['today', 'Today', 'sun'], ['clients', 'Clients', 'people'], ['calendar', 'Calendar', 'cal'], ['messages', 'Messages', 'chat'], ['offices', 'Corporate', 'office'], ['workouts', 'Workouts', 'bell']]
    : [['today', 'Today', 'sun'], ['plan', 'My plan', 'cal'], ['progress', 'Progress', 'chart'], ['messages', 'Coach', 'chat']];
  const cur = { client: 'clients', office: 'offices' }[v] || (views[v] ? v : 'today'), n = unread();
  $('#app').innerHTML = `<div class="shell">${store.live ? '' : `<div class="demo"><span>Demo with made-up people. Nothing is saved.</span><button data-a="flip">${role === 'coach' ? 'See the client side' : 'See the coach side'}</button></div>`}
    <nav aria-label="Main"><span class="logo">Fit to Be Me</span>${links.map(([k, t, i]) => `<a href="#${k}"${k === cur ? ' aria-current="page"' : ''}>${ICON[i]}<span>${t}</span>${k === 'messages' && n ? `<i class="dot" style="font-style:normal" aria-label="${n} unread">${n}</i>` : ''}</a>`).join('')}${store.live ? '<button class="out" data-a="out">Log out</button>' : ''}</nav>
    <main>${fn(id)}</main></div>`;
  for (const k in keep) { const i = document.getElementById(k); if (i) typeof keep[k] === 'boolean' ? i.checked = keep[k] : i.value = keep[k]; }
  if (act && !top) document.getElementById(act)?.focus({ preventScroll: true });
  if (top) scrollTo(0, 0);
  const chatFor = v === 'messages' && role === 'client' ? S.clients[0].id : v === 'client' && tab === 'messages' ? id : null;
  if (chatFor && unread(chatFor)) store.rpc('mark_read', { cid: chatFor }).then(() => refresh()).catch(() => {});
}
const P = { sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>', people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-4 3-6 6.500-6s6 2 6.500 6M16 5a3.500 3.500 0 0 1 0 6.500M18 14.500c2 .8 3.200 2.700 3.500 5.500"/>', cal: '<rect x="3.500" y="5" width="17" height="15.500" rx="3"/><path d="M3.500 10h17M8 3v4M16 3v4"/>', chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>', office: '<path d="M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3M8 12h3M8 16h3"/>', bell: '<path d="M3 9v6M6 7v10M6 12h12M18 7v10M21 9v6"/>', chart: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>' };
const ICON = Object.fromEntries(Object.entries(P).map(([k, p]) => [k, `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`]));
const head = (title, sub = '', extra = '') => `<header class="head"><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}${extra}</header>`;
const empty = (t, p, b = '') => `<div class="empty"><h3>${t}</h3><p>${p}</p>${b}</div>`;

/* ---------- login screens ---------- */
function drawDoor() {
  const mail = '<label>Email<input name="email" type="email" autocomplete="email" required></label>';
  const pass = (t, ac) => `<label>${t}<input name="password" type="password" autocomplete="${ac}" minlength="${ac === 'new-password' ? 8 : 1}" required></label>`;
  const consent = `<label class="check"><input type="checkbox" name="consent" required><span>I agree that my coach can keep my health and fitness details in this app to plan my training. I can ask for them to be deleted at any time.</span></label>`;
  const inv = `<label>Invite code<input name="invite" value="${e(pending)}" autocapitalize="characters" autocomplete="off" required></label>`;
  const F = {
    in: ['Welcome back. Log in to see your day.', mail + pass('Password', 'current-password') + '<p class="err"></p><button class="gold">Log in</button>', '<button class="ghost on-dark" data-a="door" data-v="up">I have an invite</button><button class="ghost on-dark" data-a="door" data-v="forgot">Forgot password</button>'],
    up: ['Create your login. You only do this once.', inv + mail + pass('Choose a password (8 characters or more)', 'new-password') + consent + '<p class="err"></p><button class="gold">Create my login</button>', '<button class="ghost on-dark" data-a="door" data-v="in">I already have a login</button>'],
    link: ['One last step. Connect your login to your coach.', inv + consent + '<p class="err"></p><button class="gold">Connect</button>', '<button class="ghost on-dark" data-a="out">Log out</button>'],
    forgot: ['We will email you a link to choose a new password.', mail + '<p class="err"></p><button class="gold">Send the link</button>', '<button class="ghost on-dark" data-a="door" data-v="in">Back to log in</button>'],
    new: ['Choose a new password.', pass('New password (8 characters or more)', 'new-password') + '<p class="err"></p><button class="gold">Save password</button>', ''],
    paused: ['Your plan is paused right now. Speak to your coach to start again.', '', '<button class="ghost on-dark" data-a="out">Log out</button>'] }[door];
  $('#app').innerHTML = `<div class="door"><div><div><h1>Fit to Be Me</h1><span class="script">Fit is not a size</span></div><p>${F[0]}</p>${F[1] ? `<form data-f="door">${F[1]}</form>` : ''}<div class="links">${F[2]}</div></div></div>`;
}
async function doDoor(f) {
  const v = Object.fromEntries(new FormData(f)), done = () => { pending = ''; try { localStorage.removeItem('invite'); } catch {} };
  if (door === 'in') await store.signIn(v.email, v.password);
  if (door === 'forgot') { await store.forgot(v.email); door = 'in'; drawDoor(); return toast('Check your email for the link'); }
  if (door === 'new') { await store.newPassword(v.password); door = 'in'; toast('Password saved'); }
  if (door === 'up') {
    pending = v.invite.trim().toUpperCase();
    const r = await store.signUp(v.email, v.password, pending);
    if (!r.session) { door = 'in'; drawDoor(); return toast('Check your email to confirm, then log in'); }
    try { await store.rpc('claim_invite', { code: pending, consent: true }); done(); } catch (err) { door = 'link'; drawDoor(); throw err; }
  }
  if (door === 'link') { await store.rpc('claim_invite', { code: v.invite, consent: true }); done(); door = 'in'; }
  go(''); await enter();
}

/* ---------- coach: today and calendar ---------- */
function dayLine(d) {
  const evs = S.events.filter(x => x.mode !== 'solo' && onDay(x, d)).sort(byStart), H = 68;
  const mid = new Date(d); mid.setHours(0, 0, 0, 0);
  const mins = x => (new Date(x) - mid) / 6e4;
  const from = Math.min(7, ...evs.map(x => Math.floor(mins(x.starts_at) / 60))), to = Math.min(24, Math.max(19, ...evs.map(x => Math.ceil(mins(x.ends_at) / 60))));
  const y = m => 14 + (m / 60 - from) * H;
  let h = ''; for (let i = from; i <= to; i++) h += `<div class="hr" style="top:${y(i * 60)}px">${i % 12 || 12}${i < 12 || i === 24 ? 'am' : 'pm'}</div>`;
  for (const x of evs) { const a = mins(x.starts_at), px = (mins(x.ends_at) - a) / 60 * H;
    h += `<button class="slot ${x.kind === 'client' ? x.mode : x.kind}" data-a="event" data-id="${x.id}" style="top:${y(a) + 1}px;height:${Math.max(px - 2, 26)}px"><b>${e(x.title)}${px < 46 ? `, ${time(x.starts_at)}` : ''}</b>${px >= 46 ? `<span>${time(x.starts_at)} to ${time(x.ends_at)}${x.kind === 'personal' ? '' : ', ' + MODES[x.mode].toLowerCase()}${x.place && !safeUrl(x.place) ? ', ' + e(x.place) : ''}</span>` : ''}</button>`; }
  const n = mins(new Date()); if (onDay({ starts_at: new Date() }, d) && n > from * 60 && n < to * 60) h += `<div class="now" style="top:${y(n)}px"></div>`;
  return `<div class="line" style="height:${y(to * 60) + 22}px">${h}</div>`;
}
const KEYLINE = `<div class="key">${[['mul', 'In person'], ['sand', 'Virtual'], ['gold', 'Corporate']].map(([c, t]) => `<span><i style="background:var(--${c})"></i>${t}</span>`).join('')}<span><i style="background:#dfe6e1"></i>My own time</span></div>`;
function soloList(d) {
  const l = S.events.filter(x => x.mode === 'solo' && onDay(x, d)).sort(byStart);
  return l.length ? `<section class="panel"><h3>Training on their own</h3><ul class="list">${l.map(x => `<li><button class="who" data-a="event" data-id="${x.id}"><b>${e(x.title)}</b><span>${time(x.starts_at)}${x.workout ? ', ' + e(x.workout.name) : ''}</span></button>${statusTag(x)}</li>`).join('')}</ul></section>` : '';
}
function statusTag(x) {
  const l = logOf(x), t = x.workout?.exercises.length || 0;
  if (l?.completed_at) return `<span class="tag ok">Done${t ? ` ${l.done.length}/${t}` : ''}</span>`;
  if (l?.done.length) return `<span class="tag">Started ${l.done.length}/${t}</span>`;
  return new Date(x.ends_at) < Date.now() ? '<span class="tag no">Not ticked</span>' : `<span class="tag">${time(x.starts_at)}</span>`;
}
function coachToday() {
  const d = new Date(), evs = S.events.filter(x => onDay(x, d) && x.mode !== 'solo').sort(byStart), next = evs.find(x => new Date(x.ends_at) > d);
  const act = S.clients.filter(c => c.status === 'active'), logged = act.filter(c => dayLog(c.id, dkey(d))).length, need = act.map(c => [c, flags(c)]).filter(x => x[1].length);
  const due = S.orgs.filter(o => o.follow_up && o.follow_up <= dkey(d) && !['booked', 'closed'].includes(o.stage));
  return head(`Hello, ${e(conf().name)}`, next ? `${new Date(next.starts_at) < d ? 'Happening now' : 'Next up'}: ${e(next.title)} at ${time(next.starts_at)}.` : evs.length ? 'You are finished for today.' : 'Nothing is booked today.',
    `<div class="nums"><div><div class="big">${evs.filter(x => x.kind !== 'personal').length}</div><span>sessions today</span></div><div><div class="big">${logged}/${act.length}</div><span>clients logged today</span></div><div><div class="big">${unread()}</div><span>new messages</span></div></div>
    <div class="row"><button class="gold" data-a="book">Book something</button><button class="on-dark" data-a="settings">Settings</button>${store.live ? '<button class="on-dark signout" data-a="out">Log out</button>' : ''}</div>`)
  + `<div class="in cols"><section class="stack"><h2>${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>${KEYLINE}${dayLine(d)}</section>
    <div class="stack"><section class="panel sand"><h3>Check on these clients</h3>${need.length ? `<ul class="list">${need.map(([c, f]) => `<li><a class="who" href="#client-${c.id}"><b>${e(c.name)}</b><span>${e(f.join('. '))}</span></a><button data-a="nudge" data-id="${c.id}">Message</button></li>`).join('')}</ul>` : `<p>${act.length ? 'Everyone is up to date.' : 'Add your first client and they will show here.'}</p>${act.length ? '' : '<button class="go" data-a="addclient">Add a client</button>'}`}</section>
    ${soloList(d)}${due.length ? `<section class="panel"><h3>Follow up with</h3><ul class="list">${due.map(o => `<li><a class="who" href="#office-${o.id}"><b>${e(o.name)}</b><span>${STAGES[o.stage]}, due ${dayName(fromKey(o.follow_up)).toLowerCase()}</span></a></li>`).join('')}</ul></section>` : ''}</div></div>`;
}
function calendarView() {
  const mon = addDays(calDay, -((calDay.getDay() + 6) % 7)), week = [...Array(7)].map((_, i) => addDays(mon, i));
  return head(fmt(calDay, { month: 'long', year: 'numeric' }), 'In person, virtual, corporate and your own workouts share one calendar, so they can’t clash.', '<div class="row"><button class="gold" data-a="book">Book something</button></div>')
  + `<div class="in"><section class="stack"><div class="row sp"><button data-a="week" data-n="-7">Earlier</button><button class="ghost" data-a="week" data-n="0">Go to today</button><button data-a="week" data-n="7">Later</button></div>
    <div class="week">${week.map(d => { const n = S.events.filter(x => x.mode !== 'solo' && onDay(x, d)).length; return `<button data-a="day" data-k="${dkey(d)}" aria-pressed="${dkey(d) === dkey(calDay)}" aria-label="${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}, ${n} booked"><small>${fmt(d, { weekday: 'short' })}</small><span class="big">${d.getDate()}</span><small>${n ? n : 'Free'}</small></button>`; }).join('')}</div></section>
    <div class="in cols" style="padding:0"><section class="stack"><h2>${dayName(calDay)}</h2>${KEYLINE}${dayLine(calDay)}</section><div class="stack">${soloList(calDay) || '<section class="panel"><h3>Training on their own</h3><p>No one has a solo workout on this day.</p></section>'}</div></div></div>`;
}

/* ---------- coach: clients ---------- */
function clientsView() {
  const row = c => { const f = flags(c); return `<li><a class="who" href="#client-${c.id}"><b>${e(c.name)}</b><span>${e(c.goal || 'No goal written yet')}</span></a>${unread(c.id) ? `<span class="dot">${unread(c.id)}</span>` : ''}<span class="tag${f.length ? '' : ' ok'}">${c.status === 'paused' ? 'Paused' : !c.user_id ? 'Not joined' : f.length ? 'Check in' : 'On track'}</span></li>`; };
  const l = [...S.clients].sort((a, b) => (a.status > b.status) - (a.status < b.status) || a.name.localeCompare(b.name));
  return head('Clients', `${plural(l.filter(c => c.status === 'active').length, 'active client')}.`, '<div class="row"><button class="gold" data-a="addclient">Add a client</button></div>')
  + `<div class="in">${l.length ? `<label>Find a client<input id="find" type="search" data-c="find" placeholder="Type a name"></label><section class="panel"><ul class="list" id="clist">${l.map(row).join('')}</ul></section>` : empty('No clients yet', 'Take their details here before they start, then send them their invite so they can log in.', '<button class="go" data-a="addclient">Add a client</button>')}</div>`;
}
const INTAKE = [['age', 'Age group', { '': 'Choose', '18 to 29': '18 to 29', '30 to 39': '30 to 39', '40 to 49': '40 to 49', '50 to 59': '50 to 59', '60 and over': '60 and over' }], ['why', 'Why does this matter to them now?', 't'], ['experience', 'What exercise are they doing at the moment?', 't'], ['start', 'Starting point (only what they want to track: energy, fitness, measurements)', 't'],
  ['injuries', 'Injuries, pain or health conditions', 't'], ['meds', 'Medication that affects exercise', 'i'], ['pregnancy', 'Pregnant, or had a baby in the last year?', { '': 'Choose', No: 'No', Yes: 'Yes', 'Does not apply': 'Does not apply' }], ['clearance', 'Has a doctor cleared them to exercise?', { '': 'Choose', Yes: 'Yes', 'Not yet': 'Not yet', 'Not needed': 'Not needed' }],
  ['allergies', 'Food allergies and foods they avoid', 'i'], ['foods', 'Foods they like and eat often', 't'], ['availability', 'Days and times that suit them', 'i'], ['emergency', 'Emergency contact (name and number)', 'i'], ['notes', 'My private notes', 't']];
function clientPage(id) {
  const c = client(id); if (!c) return head('Client not found') + '<div class="in"><a href="#clients">Back to clients</a></div>';
  const pv = S.client_private.find(p => p.client_id === id) || { intake: {} };
  const T = { activity: 'Activity', plan: 'Plan', sessions: 'Sessions', details: 'Details', messages: 'Messages' };
  return head(e(c.name), e(c.goal || ''), `<div class="row"><button class="gold" data-a="book" data-client="${id}">Book a workout</button><button class="on-dark" data-a="plan" data-id="${id}">Edit plan</button></div>`)
  + `<div class="in">${c.user_id ? '' : inviteBox(c, pv)}<div class="tabs">${Object.entries(T).map(([k, t]) => `<button data-a="tab" data-v="${k}" aria-pressed="${k === tab}">${t}${k === 'messages' && unread(id) ? ` <i class="dot" style="font-style:normal">${unread(id)}</i>` : ''}</button>`).join('')}</div>
  ${{ activity: () => activity(c), plan: () => planPanels(c) + `<button class="go" data-a="plan" data-id="${id}" style="justify-self:start">Edit plan</button>`, sessions: () => sessions(c), details: () => details(c, pv), messages: () => chat(c) }[tab]()}</div>`;
}
const inviteLink = pv => store.live ? `${location.origin}${location.pathname}#join-${pv.invite_code}` : `https://your-app-address/#join-${pv.invite_code}`;
const inviteText = (c, pv) => `Hi ${c.name.split(' ')[0]}, your Fit to Be Me plan is ready. Open this link to create your login:\n\n${inviteLink(pv)}\n\nYour workouts, meals and targets are all inside, and you can message me there too.`;
const inviteBox = (c, pv) => `<section class="panel sand"><h3>${e(c.name.split(' ')[0])} has not joined yet</h3>${pv.invite_code ? `<p>Send this invite. It works once, only for them.</p><p style="white-space:pre-wrap;overflow-wrap:anywhere;background:#fff;border-radius:12px;padding:14px">${e(inviteText(c, pv))}</p><div class="row"><button class="go" data-a="copyinvite" data-id="${c.id}">Copy invite</button>` : '<div class="row">'}<button data-a="newinvite" data-id="${c.id}">Make a new code</button></div></section>`;
function stepBars(c, n = 14) {
  const t = c.targets.steps || 0, ds = [...Array(n)].map((_, i) => addDays(new Date(), i - n + 1)), v = ds.map(d => dayLog(c.id, dkey(d))?.steps), max = Math.max(t, ...v.map(x => x || 0), 1);
  return `<div class="bars" role="img" aria-label="Steps for the last ${n} days">${ds.map((d, i) => `<div><i class="${v[i] == null ? 'none' : t && v[i] >= t ? 'hit' : ''}" style="height:${(v[i] || 0) / max * 82}%" title="${v[i] == null ? 'No log' : num(v[i])}"></i>${fmt(d, { weekday: 'narrow' })}</div>`).join('')}</div>`;
}
const possible = c => [...c.meals.map(m => 'm:' + m.name), ...c.habits.map(x => 'h:' + x)];
function dayTable(c, n = 14) {
  const t = c.targets, all = possible(c), cell = (v, g, f = num) => v == null ? '<td>None</td>' : `<td class="${g && v >= g ? 'hit' : ''}">${f(v)}</td>`;
  return `<div class="scroll"><table class="days"><thead><tr><th>Day</th><th>Steps</th><th>Sleep</th><th>Water</th><th>Plan</th></tr></thead><tbody>${[...Array(n)].map((_, i) => { const d = addDays(new Date(), -i), l = dayLog(c.id, dkey(d)); return `<tr><td>${fmt(d, { weekday: 'short', day: 'numeric' })}</td>${l ? cell(l.steps, t.steps) + cell(l.sleep, t.sleep, v => +v + 'h') + cell(l.water, t.water) + `<td>${l.ticks.filter(x => all.includes(x)).length}/${all.length}</td>` : '<td colspan="4"><small>No log</small></td>'}</tr>${l?.note ? `<tr><td></td><td colspan="4">“${e(l.note)}”</td></tr>` : ''}`; }).join('')}</tbody></table></div>`;
}
function activity(c) {
  const f = c.status === 'active' ? flags(c) : [], past = S.events.filter(x => x.client_id === c.id && new Date(x.starts_at) < Date.now()).sort(byStart).reverse();
  const recent = past.filter(x => new Date(x.ends_at) > Date.now() - 14 * 864e5), done = recent.filter(x => logOf(x)?.completed_at).length;
  return `${f.length && c.user_id ? `<section class="panel sand"><p><b>${e(f.join('. '))}.</b></p></section>` : ''}<div class="in cols" style="padding:0"><section class="panel"><h3>Steps, last 14 days</h3>${stepBars(c)}<small>${c.targets.steps ? `Green days reached the ${num(c.targets.steps)} target.` : 'No step target set.'}</small>${dayTable(c)}</section>
  <section class="panel"><h3>${done} of ${plural(recent.length, 'workout')} done in 14 days</h3>${past.length ? `<ul class="list">${past.slice(0, 10).map(x => `<li><button class="who" data-a="event" data-id="${x.id}"><b>${e(x.workout?.name || MODES[x.mode] + ' session')}</b><span>${dayName(x.starts_at)}, ${MODES[x.mode].toLowerCase()}${logOf(x)?.feeling ? `. Felt ${e(logOf(x).feeling.toLowerCase())}` : ''}</span>${logOf(x)?.note ? `<span>“${e(logOf(x).note)}”</span>` : ''}</button>${statusTag(x)}</li>`).join('')}</ul>` : '<p>No past workouts yet.</p>'}</section></div>`;
}
function planPanels(c) {
  const t = c.targets, L = [['steps', 'steps a day', num], ['sleep', 'hours of sleep', x => x], ['water', 'glasses of water', x => x]].filter(x => t[x[0]]);
  return `<div class="in cols" style="padding:0"><section class="panel"><h3>What to eat</h3>${c.meals.length ? `<dl class="facts">${c.meals.map(m => `<div><dt>${e(m.name)}</dt><dd>${e(m.what)}</dd></div>`).join('')}</dl>` : '<p>No meals written yet.</p>'}</section>
  <section class="panel sand"><h3>Every day</h3>${L.length || c.habits.length ? `<ul class="list">${L.map(([k, w, f]) => `<li><span><span class="big" style="font-size:30px;color:var(--mul)">${f(t[k])}</span> ${w}</span></li>`).join('')}${c.habits.map(x => `<li>${e(x)}</li>`).join('')}</ul>` : '<p>No daily targets yet.</p>'}</section></div>`;
}
function sessions(c) {
  const up = S.events.filter(x => x.client_id === c.id && new Date(x.ends_at) >= Date.now()).sort(byStart);
  return up.length ? `<section class="panel"><h3>${plural(up.length, 'session')} coming up</h3><ul class="list">${up.slice(0, 40).map(x => `<li><button class="who" data-a="event" data-id="${x.id}"><b>${dayName(x.starts_at)}, ${time(x.starts_at)}</b><span>${MODES[x.mode]}${x.workout ? ', ' + e(x.workout.name) : ', no workout added yet'}</span></button></li>`).join('')}</ul></section>` : empty('Nothing booked', 'Book a workout and it shows on their phone straight away.', `<button class="go" data-a="book" data-client="${c.id}">Book a workout</button>`);
}
function details(c, pv) {
  return `<section class="panel"><div class="row sp"><h3>Details</h3><button data-a="editclient" data-id="${c.id}">Edit details</button></div><dl class="facts">${[['Email', c.email], ['Phone', c.phone], ['Training', { physical: 'In person', virtual: 'Virtual', both: 'In person and virtual' }[c.training]], ['Agreed to data use', c.consent_at ? dayName(c.consent_at) : 'Not yet'], ...INTAKE.map(([k, t]) => [t, pv.intake[k]])].map(([t, v]) => `<div><dt>${e(t)}</dt><dd>${e(v) || 'Not answered'}</dd></div>`).join('')}</dl>
  <div class="row"><button data-a="pause" data-id="${c.id}">${c.status === 'paused' ? 'Turn access back on' : 'Pause access'}</button><button class="ghost" data-a="del" data-t="clients" data-id="${c.id}" data-what="${e(c.name)} and every record they have">Delete client</button></div></section>`;
}
function chat(c) {
  const l = S.messages.filter(m => m.client_id === c.id).sort((a, b) => new Date(a.created_at) - new Date(b.created_at)), mine = role === 'coach';
  return `<section class="stack"><div class="chat">${l.map(m => `<p class="${m.from_coach === mine ? 'me' : ''}">${e(m.body)}<time>${dayName(m.created_at)}, ${time(m.created_at)}</time></p>`).join('') || `<span>No messages yet.${mine ? '' : ' Ask anything about your plan here.'}</span>`}</div>
  <form class="say" data-f="say" data-id="${c.id}"><textarea id="say-${c.id}" name="body" maxlength="4000" aria-label="Your message" placeholder="Write a message" required></textarea><button class="go">Send</button></form></section>`;
}
function inbox() {
  const l = S.clients.map(c => [c, S.messages.filter(m => m.client_id === c.id).sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0]]).sort((a, b) => unread(b[0].id) - unread(a[0].id) || new Date(b[1]?.created_at || 0) - new Date(a[1]?.created_at || 0));
  return head('Messages', 'Every client question, in one place.') + `<div class="in">${l.length ? `<section class="panel"><ul class="list">${l.map(([c, m]) => `<li><button class="who" data-a="nudge" data-id="${c.id}"><b>${e(c.name)}</b><span>${m ? (m.from_coach ? 'You: ' : '') + e(m.body.slice(0, 90)) : 'No messages yet'}</span></button>${unread(c.id) ? `<span class="dot">${unread(c.id)}</span>` : m ? `<small>${dayName(m.created_at)}</small>` : ''}</li>`).join('')}</ul></section>` : empty('No messages yet', 'Clients can write to you here once they join.')}</div>`;
}

/* ---------- coach: workouts and corporate ---------- */
function workoutsView() {
  return head('Workouts', 'Write a workout once, then give it to any client when you book.', '<div class="row"><button class="gold" data-a="workout">New workout</button></div>')
  + `<div class="in">${S.workouts.length ? `<section class="panel"><ul class="list">${S.workouts.map(w => `<li><button class="who" data-a="workout" data-id="${w.id}"><b>${e(w.name)}</b><span>${e(w.exercises.map(x => x.name).join(', '))}</span></button><span class="tag">${w.exercises.length}</span></li>`).join('')}</ul></section>` : empty('No workouts yet', 'Write your own, or begin with three simple ones you can change.', '<button class="go" data-a="starters">Add three starter workouts</button>')}</div>`;
}
function officesView() {
  return head('Corporate', 'Offices and organizations, from first pitch to booked.', '<div class="row"><button class="gold" data-a="org">Add an organization</button></div>')
  + `<div class="in">${S.orgs.length ? Object.entries(STAGES).map(([k, t]) => { const l = S.orgs.filter(o => o.stage === k); return l.length ? `<section class="panel"><h3>${t}</h3><ul class="list">${l.map(o => `<li><a class="who" href="#office-${o.id}"><b>${e(o.name)}</b><span>${[o.staff && `${e(o.staff)} staff`, o.contact && e(o.contact)].filter(Boolean).join(', ') || 'No contact yet'}</span></a>${o.follow_up && !['booked', 'closed'].includes(k) ? `<span class="tag${o.follow_up <= dkey(new Date()) ? ' no' : ''}">${o.follow_up <= dkey(new Date()) ? 'Follow up' : fmt(fromKey(o.follow_up), { day: 'numeric', month: 'short' })}</span>` : ''}</li>`).join('')}</ul></section>` : ''; }).join('') : empty('Who do you want to train in 2027?', 'Add an office, school or church. The app writes the first draft of your pitch and reminds you to follow up.', '<button class="go" data-a="org">Add an organization</button>')}</div>`;
}
const PACK = { weekly: 'Weekly workout at their office', wellness: 'Staff wellness day', virtual: 'Virtual lunch-break sessions', steps: 'Staff step challenge' };
function pitch(o, p, price) {
  const me = conf().name, mid = { weekly: 'I would like to come to you once a week and take your team through a 45 minute workout. It can be before work, at lunch or after closing. I bring the plan, and your staff only need comfortable clothes and some space.',
    wellness: 'I would like to run a wellness day for your staff. We would do a group workout that every fitness level can join, then talk about food, sleep and how to keep moving on a busy work day, with time for questions.',
    virtual: 'I would like to run a short live workout for your team online, during lunch. People can join from the office or from home, and nothing needs to be set up on your side except a screen.',
    steps: 'I would like to run a four week step challenge for your staff. Everyone gets a daily target that suits them, we check in each week, and we finish with a group walk.' }[p];
  return `Subject: Getting your team moving at ${o.name}\n\nHello ${o.contact || 'there'},\n\nMy name is ${me} and I am a fitness coach at Fit to Be Me. My sessions are made for every size and every starting point, so nobody on your team has to sit out.\n\n${mid}\n\n${price ? `The cost is ${price}.` : 'I can send you the cost once I know how many people would join and which days suit you.'}\n\nCould we have a 15 minute call this week or next to talk about what would work for ${o.staff ? `your team of ${o.staff}` : 'your team'}?\n\nThank you,\n${me}\nFit to Be Me`;
}
function officePage(id) {
  const o = S.orgs.find(x => x.id === id); if (!o) return head('Not found') + '<div class="in"><a href="#offices">Back</a></div>';
  const ev = S.events.filter(x => x.org_id === id).sort(byStart), up = ev.filter(x => new Date(x.ends_at) > Date.now());
  return head(e(o.name), [o.contact, o.role, o.staff && `${o.staff} staff`].filter(Boolean).map(e).join(', '), `<div class="row"><button class="gold" data-a="book" data-org="${id}">Book a session</button><button class="on-dark" data-a="org" data-id="${id}">Edit</button></div>`)
  + `<div class="in cols"><section class="panel"><h3>Pitch letter</h3><div class="grid2"><label>What are you offering?<select id="pk-${id}" data-c="pitch" data-id="${id}">${opts(PACK, 'weekly')}</select></label><label>Price (leave empty to skip)<input id="pp-${id}" data-c="pitch" data-id="${id}" placeholder="e.g. ₦150,000 a month"></label></div>
    <label>Change anything you like<textarea id="pt-${id}" style="min-height:400px">${e(o.pitch || pitch(o, 'weekly', ''))}</textarea></label><div class="row"><button class="go" data-a="copypitch" data-id="${id}">Copy letter</button><button data-a="savepitch" data-id="${id}">Save</button>${o.email ? `<button data-a="mail" data-id="${id}">Open in email</button>` : ''}</div>
    ${o.stage === 'lead' ? `<button data-a="pitched" data-id="${id}">I have sent it. Remind me in 7 days</button>` : ''}</section>
  <div class="stack"><section class="panel sand"><h3>Where things stand</h3><label>Stage<select data-c="stage" data-id="${id}">${opts(STAGES, o.stage)}</select></label><label>Follow up on<input type="date" data-c="follow" data-id="${id}" value="${e(o.follow_up)}"></label>${o.email ? `<p>${e(o.email)}</p>` : ''}${o.phone ? `<p>${e(o.phone)}</p>` : ''}${o.notes ? `<p style="white-space:pre-wrap">${e(o.notes)}</p>` : ''}</section>
  <section class="panel"><h3>${up.length ? 'Coming up' : 'No sessions booked'}</h3><ul class="list">${up.slice(0, 12).map(x => `<li><button class="who" data-a="event" data-id="${x.id}"><b>${dayName(x.starts_at)}, ${time(x.starts_at)}</b><span>${e(x.place || MODES[x.mode])}</span></button></li>`).join('')}</ul></section>
  <button class="ghost" data-a="del" data-t="orgs" data-id="${id}" data-what="${e(o.name)} and its sessions">Delete organization</button></div></div>`;
}

/* ---------- client side ---------- */
function exTicks(x, open) {
  const l = logOf(x) || { done: [] };
  return `<ul class="ticks">${x.workout.exercises.map(k => { const u = safeUrl(k.video), body = `<span><b>${e(k.name)}</b><span>${e([k.sets && `${k.sets} sets`, k.reps && `${k.reps}${/^\d+$/.test(k.reps) ? ' reps' : ''}`].filter(Boolean).join(' of '))}${k.note ? `. ${e(k.note)}` : ''}</span>${u ? `<a href="${e(u)}" target="_blank" rel="noopener noreferrer">Watch how</a>` : ''}</span>`;
    return `<li>${open ? `<label><input type="checkbox" id="x-${x.id}-${e(k.k)}" data-c="ex" data-id="${x.id}" data-k="${e(k.k)}"${l.done.includes(k.k) ? ' checked' : ''}>${body}</label>` : `<label style="cursor:default">${body}</label>`}</li>`; }).join('')}</ul>`;
}
function workoutCard(x) {
  const l = logOf(x), now = new Date(), live = new Date(x.starts_at) <= now && new Date(x.ends_at) >= now, u = safeUrl(x.place);
  return `<section class="hero-w"><div><p class="when">${l?.completed_at ? 'Done' : live ? 'It’s time' : new Date(x.ends_at) < now ? `Was at ${time(x.starts_at)}` : time(x.starts_at)}</p><h2 style="margin-top:8px">${e(x.workout?.name || 'Session with your coach')}</h2><small>${x.mode === 'solo' ? 'On your own' : x.mode === 'virtual' ? 'Live online with your coach' : `In person${x.place ? ', ' + e(x.place) : ''}`}, ${Math.round((new Date(x.ends_at) - new Date(x.starts_at)) / 6e4)} minutes</small></div>
  ${x.mode === 'virtual' && u && !l?.completed_at ? `<a class="btn gold" href="${e(u)}" target="_blank" rel="noopener noreferrer">Join the session</a>` : ''}${x.workout?.notes ? `<p>${e(x.workout.notes)}</p>` : ''}${x.workout ? exTicks(x, true) : ''}
  <form data-f="finish" data-id="${x.id}" class="stack"><fieldset class="feel"><legend>How did it feel?</legend>${['Easy', 'Good', 'Hard'].map(f => `<label><input type="radio" name="feeling" id="f-${x.id}-${f}" value="${f}"${l?.feeling === f ? ' checked' : ''} required><span>${f}</span></label>`).join('')}</fieldset><label>Anything to tell your coach?<textarea id="n-${x.id}" name="note" maxlength="1000">${e(l?.note)}</textarea></label><button class="gold">${l?.completed_at ? 'Update' : 'I finished this workout'}</button></form></section>`;
}
function myToday() {
  const c = S.clients[0], d = new Date(), k = dkey(d), evs = S.events.filter(x => onDay(x, d)).sort(byStart), l = dayLog(c.id, k) || { ticks: [] }, t = c.targets, next = S.events.filter(x => new Date(x.starts_at) > d && !onDay(x, d)).sort(byStart)[0];
  const f = (n, lab, g, max, step) => `<label>${lab}<input id="${n}-${k}" name="${n}" type="number" inputmode="decimal" min="0" max="${max}" step="${step}" value="${l[n] ?? ''}"><span class="hint" style="display:block">${g ? `Aim for ${num(g)}${n === 'water' ? ' glasses' : ''}` : n === 'water' ? 'Glasses' : ''}</span></label>`;
  const tick = (id, b, s = '') => `<li><label><input type="checkbox" id="t-${e(id)}" data-c="tick" data-k="${e(id)}"${l.ticks.includes(id) ? ' checked' : ''}><span><b>${e(b)}</b>${s ? `<span>${e(s)}</span>` : ''}</span></label></li>`;
  return head(`Hello, ${e(c.name.split(' ')[0])}`, e(c.goal || ''), store.live ? '<div class="row signout"><button class="on-dark" data-a="out">Log out</button></div>' : '')
  + `<div class="in cols"><div class="stack">${evs.length ? evs.map(workoutCard).join('') : `<section class="hero-w"><h2>No workout today</h2><p>${next ? `Your next one is ${dayName(next.starts_at).replace(/^T/, 't')} at ${time(next.starts_at)}.` : 'Your coach has not booked your next workout yet.'} You still have your steps, food and sleep below.</p></section>`}</div>
  <div class="stack"><form class="panel" data-f="day"><h3>Your day</h3><div class="logs">${f('steps', 'Steps', t.steps, 200000, 1)}${f('sleep', 'Hours slept', t.sleep, 24, 0.25)}${f('water', 'Water', t.water, 60, 1)}</div>${t.steps ? `<div class="meter${(l.steps || 0) < t.steps ? ' low' : ''}"><i style="width:${Math.min(100, (l.steps || 0) / t.steps * 100)}%"></i></div><small>${(l.steps || 0) >= t.steps ? 'You reached your steps today.' : `${num(t.steps - (l.steps || 0))} steps to go.`}</small>` : ''}<label>How was today?<textarea id="dn-${k}" name="note" maxlength="1000">${e(l.note)}</textarea></label><button class="go">Save my day</button></form>
  ${c.meals.length ? `<section class="panel"><h3>Food today</h3><ul class="ticks">${c.meals.map(m => tick('m:' + m.name, m.name, m.what)).join('')}</ul></section>` : ''}${c.habits.length ? `<section class="panel sand"><h3>Also today</h3><ul class="ticks">${c.habits.map(h => tick('h:' + h, h)).join('')}</ul></section>` : ''}</div></div>`;
}
function myPlan() {
  const c = S.clients[0], up = S.events.filter(x => new Date(x.ends_at) >= Date.now()).sort(byStart);
  return head('My plan', 'Everything your coach has set for you.', up.length && store.live ? '<div class="row"><button class="gold" data-a="ics">Add to my phone calendar</button></div>' : '')
  + `<div class="in">${planPanels(c)}<section class="stack"><h2>Coming up</h2>${up.length ? up.slice(0, 20).map(x => `<details class="panel"><summary style="cursor:pointer"><b>${dayName(x.starts_at)}, ${time(x.starts_at)}</b><br><small>${{ solo: 'On your own', virtual: 'Online with your coach', physical: 'In person with your coach' }[x.mode]}${x.workout ? '. ' + e(x.workout.name) : ''}</small></summary>${x.workout ? exTicks(x, false) : '<p>Your coach will add the exercises.</p>'}</details>`).join('') : '<p>Nothing booked yet. Your coach will add your workouts.</p>'}</section></div>`;
}
function myProgress() {
  const c = S.clients[0], past = S.events.filter(x => new Date(x.starts_at) < Date.now() && !onDay(x, new Date())).sort(byStart).reverse(), m = past.filter(x => new Date(x.starts_at) > Date.now() - 28 * 864e5), done = m.filter(x => logOf(x)?.completed_at).length;
  const days = S.day_logs.filter(l => fromKey(l.day) > addDays(new Date(), -28)).length;
  return head('Progress', 'The last four weeks.', `<div class="nums" style="grid-template-columns:1fr 1fr"><div><div class="big">${done}</div><span>workouts finished</span></div><div><div class="big">${days}</div><span>days logged</span></div></div>`)
  + `<div class="in cols"><section class="panel"><h3>Your steps</h3>${stepBars(c)}<small>${c.targets.steps ? `Green days reached ${num(c.targets.steps)}.` : ''}</small>${dayTable(c)}</section><section class="panel"><h3>Past workouts</h3>${past.length ? `<ul class="list">${past.slice(0, 15).map(x => `<li><button class="who" data-a="late" data-id="${x.id}"><b>${e(x.workout?.name || 'Session')}</b><span>${dayName(x.starts_at)}</span></button>${statusTag(x)}</li>`).join('')}</ul><small>Forgot to tick one? Tap it.</small>` : '<p>Your finished workouts will show here.</p>'}</section></div>`;
}
const myChat = () => head('Your coach', `Questions about your plan go here. ${LIMIT_NOTE}`) + `<div class="in">${chat(S.clients[0])}</div>`;

/* ---------- pop-up forms ---------- */
const dlg = $('#dlg');
function open(html) { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
const close = () => { if (dlg.open) dlg.close(); };
const foot = (t, x = '') => `<p class="err"></p><div class="foot"><button class="go">${t}</button><button type="button" class="ghost" data-a="close">Cancel</button>${x}</div>`;
const field = (n, t, v = '', k = 'i', x = '') => `<label>${t}${typeof k === 'object' ? `<select name="${n}">${opts(k, v || '')}</select>` : k === 't' ? `<textarea name="${n}" maxlength="3000">${e(v)}</textarea>` : `<input name="${n}" value="${e(v)}" ${x}>`}</label>`;
function clientForm(id) {
  const c = id ? client(id) : {}, pv = S.client_private.find(p => p.client_id === id)?.intake || {};
  open(`<form data-f="client" data-id="${id || ''}"><h2>${id ? 'Edit details' : 'New client'}</h2>${field('name', 'Full name', c.name, 'i', 'required')}<div class="grid2">${field('email', 'Email', c.email, 'i', 'type="email"')}${field('phone', 'Phone', c.phone, 'i', 'type="tel"')}</div>${field('goal', 'What do they want to achieve? (they will see this)', c.goal, 't')}${field('training', 'How will you train them?', c.training || 'both', { both: 'In person and virtual', physical: 'In person', virtual: 'Virtual' })}
  <h3>Their answers</h3><p class="hint">Only you can see this part.</p>${INTAKE.map(([k, t, ty]) => field('q_' + k, t, pv[k], ty)).join('')}${foot(id ? 'Save' : 'Save and write their plan')}</form>`);
}
function planForm(id) {
  const c = client(id), t = c.targets, m = n => c.meals.find(x => x.name === n)?.what || '';
  open(`<form data-f="plan" data-id="${id}"><h2>Plan for ${e(c.name.split(' ')[0])}</h2><h3>Every day</h3><div class="logs">${[['steps', 'Steps', 200000, 1], ['sleep', 'Hours of sleep', 24, 0.5], ['water', 'Glasses of water', 60, 1]].map(([k, l, x, st]) => `<label>${l}<input name="${k}" type="number" min="0" max="${x}" step="${st}" value="${t[k] || ''}"></label>`).join('')}</div>
  <label>Other things to do each day, one on each line<textarea name="habits">${e(c.habits.join('\n'))}</textarea></label><h3>What to eat</h3>${['Breakfast', 'Lunch', 'Dinner', 'Snack'].map(n => field('meal_' + n, n, m(n), 't')).join('')}${foot('Save plan')}</form>`);
}
const exRow = (x = {}) => `<div class="exr" data-k="${e(x.k || crypto.randomUUID())}"><label>Exercise<input data-n="name" value="${e(x.name)}" required></label><div class="grid2"><label>Sets<input data-n="sets" value="${e(x.sets)}" inputmode="numeric"></label><label>Reps or time<input data-n="reps" value="${e(x.reps)}" placeholder="12 or 30 sec"></label></div><label>Tip<input data-n="note" value="${e(x.note)}"></label><label>Video link<input data-n="video" type="url" value="${e(x.video)}" placeholder="https://"></label><button type="button" class="ghost" data-a="rmex" style="justify-self:start">Remove exercise</button></div>`;
function workoutForm(w, evId) {
  open(`<form data-f="workout" data-id="${w?.id || ''}" data-ev="${evId || ''}"><h2>${evId ? 'Change this workout' : w ? 'Edit workout' : 'New workout'}</h2>${evId ? '<p>This changes it for this booking only.</p>' : ''}${field('name', 'Workout name', w?.name, 'i', 'required')}${field('notes', 'Notes for the client', w?.notes, 't')}<div id="exs" class="stack">${(w?.exercises || [{}]).map(exRow).join('')}</div><button type="button" data-a="addex">Add exercise</button>${foot('Save workout', w?.id && !evId ? `<button type="button" class="ghost" data-a="del" data-t="workouts" data-id="${w.id}" data-what="the workout ${e(w.name)}">Delete</button>` : '')}</form>`);
}
function orgForm(id) {
  const o = S.orgs.find(x => x.id === id) || {};
  open(`<form data-f="org" data-id="${id || ''}"><h2>${id ? 'Edit organization' : 'New organization'}</h2>${field('name', 'Organization', o.name, 'i', 'required')}<div class="grid2">${field('contact', 'Contact name', o.contact)}${field('role', 'Their job', o.role)}${field('email', 'Email', o.email, 'i', 'type="email"')}${field('phone', 'Phone', o.phone, 'i', 'type="tel"')}</div>${field('staff', 'How many staff?', o.staff, 'i', 'inputmode="numeric"')}${field('notes', 'Notes', o.notes, 't')}${foot('Save')}</form>`);
}
function bookForm({ ev, clientId, orgId } = {}) {
  const c = client(clientId), s = ev ? new Date(ev.starts_at) : null, mins = ev ? (new Date(ev.ends_at) - s) / 6e4 : 45;
  const day = ev ? dkey(s) : dkey(calDay < new Date() ? new Date() : calDay), who = ev ? (ev.client_id ? 'c:' + ev.client_id : ev.org_id ? 'o:' + ev.org_id : 'me') : clientId ? 'c:' + clientId : orgId ? 'o:' + orgId : '';
  const grp = (t, l, p) => l.length ? `<optgroup label="${t}">${l.map(x => `<option value="${p}:${x.id}"${who === p + ':' + x.id ? ' selected' : ''}>${e(x.name)}</option>`).join('')}</optgroup>` : '';
  const mode = ev?.mode || (c?.training === 'virtual' ? 'virtual' : 'physical');
  open(`<form data-f="book" data-id="${ev?.id || ''}"><h2>${ev ? 'Move or change' : 'Book something'}</h2><label>Who is it for?<select name="who" data-c="who" required><option value="">Choose</option>${grp('Clients', S.clients.filter(x => x.status === 'active' || who === 'c:' + x.id), 'c')}${grp('Organizations', S.orgs, 'o')}<optgroup label="Me"><option value="me"${who === 'me' ? ' selected' : ''}>My own walk, workout or plan</option></optgroup></select></label>
  <label data-me>What is it?<input name="title" value="${e(ev?.kind === 'personal' ? ev.title : 'My walk')}"></label>
  <label data-notme>How?<select name="mode" data-c="mode">${opts({ physical: 'In person with me', virtual: 'Virtual with me', solo: 'On their own, without me' }, mode)}</select></label>
  <div class="grid2"><label>Date<input type="date" name="date" value="${day}" required></label><label>Time<input type="time" name="time" value="${s ? `${pad(s.getHours())}:${pad(s.getMinutes())}` : ''}" required></label></div>
  <label>How long?<select name="mins">${[...new Set([15, 20, 30, 45, 60, 75, 90, 120, 180, mins])].sort((a, b) => a - b).map(m => `<option value="${m}"${m === mins ? ' selected' : ''}>${m < 60 ? m + ' minutes' : m === 60 ? '1 hour' : `${Math.floor(m / 60)} hour${m >= 120 ? 's' : ''}${m % 60 ? ` ${m % 60} minutes` : ''}`}</option>`).join('')}</select></label>
  <label data-client>Workout<select name="workout">${ev?.workout ? `<option value="keep">${e(ev.workout.name)} (current)</option>` : ''}<option value="">Add it later</option>${S.workouts.map(w => `<option value="${w.id}">${e(w.name)}</option>`).join('')}</select></label>
  <label data-place><span>Place or meeting link</span><input name="place" value="${e(ev?.place ?? (mode === 'virtual' ? conf().link : ''))}"></label>
  ${ev ? '' : `<div><label>Repeat every week on</label><div class="dow" style="margin-top:8px">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => `<label><input type="checkbox" name="dow" value="${(i + 1) % 7}" aria-label="${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i]}"><span>${x}</span></label>`).join('')}</div><p class="hint">Leave empty for a one-off.</p></div><label data-weeks hidden>For how many weeks?<input name="weeks" type="number" min="1" max="26" value="4"></label>`}
  <div id="clash"></div>${foot(ev ? 'Save change' : 'Book')}</form>`);
  bookVis();
}
function bookVis() {
  const f = $('form[data-f=book]', dlg); if (!f) return;
  const w = f.who.value, me = w === 'me', solo = f.mode.value === 'solo' && !me;
  $('[data-me]', f).hidden = !me; $('[data-notme]', f).hidden = me; $('[data-client]', f).hidden = !w.startsWith('c:'); $('[data-place]', f).hidden = solo;
  const wk = $('[data-weeks]', f); if (wk) wk.hidden = !$('[name=dow]:checked', f);
  f.mode.querySelector('[value=solo]').disabled = w.startsWith('o:'); if (w.startsWith('o:') && f.mode.value === 'solo') f.mode.value = 'physical';
}
function occurrences(f) {
  const first = new Date(`${f.date.value}T${f.time.value}`), dows = $$('[name=dow]:checked', f).map(x => +x.value), out = [];
  if (!dows.length) return [first];
  const n = Math.min(26, Math.max(1, +f.weeks.value || 1)) * 7;
  for (let i = 0; i < n; i++) { const d = addDays(first, i); if (dows.includes(d.getDay())) out.push(d); }
  return out;
}
async function doBook(f, anyway) {
  const id = f.dataset.id, old = S.events.find(x => x.id === id), w = f.who.value, me = w === 'me', cid = w.startsWith('c:') ? w.slice(2) : null, oid = w.startsWith('o:') ? w.slice(2) : null, mode = me ? 'physical' : f.mode.value, mins = +f.mins.value;
  const all = occurrences(f).map(s => ({ s, r: clash(+s, +s + mins * 6e4, mode, id) })), hard = all.filter(x => x.r.hard.length), tight = all.filter(x => !x.r.hard.length && x.r.tight.length), fit = all.filter(x => !x.r.hard.length);
  if ((hard.length || tight.length) && !anyway) {
    const line = (x, k) => `<li><b>${dayName(x.s)}, ${time(x.s)}</b>: ${k === 'hard' ? 'you have' : 'less than ' + conf().buffer + ' minutes from'} ${e(x.r[k][0].title)} (${time(x.r[k][0].starts_at)} to ${time(x.r[k][0].ends_at)})</li>`;
    const free = all.length === 1 ? freeTimes(all[0].s, mins, mode, id) : [];
    $('#clash').innerHTML = `<div class="warn"><b>${hard.length ? 'This clashes' : 'Not enough travel time'}</b><ul>${hard.slice(0, 5).map(x => line(x, 'hard')).join('')}${tight.slice(0, 5).map(x => line(x, 'tight')).join('')}</ul>${hard.length + tight.length > 10 ? '<p>And more after that.</p>' : ''}${free.length ? `<p>Free that day:</p><div class="row">${free.map(d => `<button type="button" data-a="settime" data-v="${pad(d.getHours())}:${pad(d.getMinutes())}">${time(d)}</button>`).join('')}</div>` : ''}${fit.length ? `<button type="button" data-a="anyway">${all.length === 1 ? 'Book it anyway' : hard.length ? `Book the ${fit.length} that fit` : `Book all ${fit.length} anyway`}</button>` : ''}</div>`;
    $('#clash').scrollIntoView({ block: 'center' }); return;
  }
  const wid = f.workout.value, tpl = S.workouts.find(x => x.id === wid);
  const base = { kind: me ? 'personal' : cid ? 'client' : 'corporate', client_id: cid, org_id: oid, mode, title: me ? f.title.value.trim() || 'My time' : cid ? client(cid).name : S.orgs.find(o => o.id === oid).name, place: mode === 'solo' ? '' : f.place.value.trim(), workout: !cid ? null : wid === 'keep' ? old.workout : tpl ? { name: tpl.name, notes: tpl.notes, exercises: tpl.exercises } : null };
  const rows = fit.map(({ s }) => ({ ...base, starts_at: s.toISOString(), ends_at: new Date(+s + mins * 6e4).toISOString() }));
  if (id) await store.update('events', id, rows[0]); else { const sid = rows.length > 1 ? crypto.randomUUID() : null; await store.insert('events', rows.map(r => ({ ...r, series_id: sid }))); }
  close(); calDay = fit[0].s; await refresh(); toast(id ? 'Saved' : rows.length > 1 ? `${rows.length} sessions booked` : 'Booked');
}
function eventCard(id) {
  const x = S.events.find(v => v.id === id); if (!x) return; const l = logOf(x), u = safeUrl(x.place);
  open(`<div class="body"><h2>${e(x.title)}</h2><p><b>${dayName(x.starts_at)}, ${time(x.starts_at)} to ${time(x.ends_at)}</b><br>${x.kind === 'personal' ? 'My own time' : MODES[x.mode]}${x.place ? `. ${u ? `<a href="${e(u)}" target="_blank" rel="noopener noreferrer">Open meeting</a>` : e(x.place)}` : ''}</p>
  ${x.workout ? `<section class="panel"><h3>${e(x.workout.name)}</h3><ul class="list">${x.workout.exercises.map(k => `<li><span class="who"><b>${e(k.name)}</b><span>${e([k.sets, k.reps].filter(Boolean).join(' x '))}</span></span>${l ? `<span class="tag${l.done.includes(k.k) ? ' ok' : ''}">${l.done.includes(k.k) ? 'Done' : 'Not ticked'}</span>` : ''}</li>`).join('')}</ul></section>` : x.kind === 'client' ? '<p>No workout added yet.</p>' : ''}
  ${l?.feeling || l?.note ? `<p>${l.feeling ? `Felt ${e(l.feeling.toLowerCase())}.` : ''} ${l.note ? `“${e(l.note)}”` : ''}</p>` : ''}
  <div class="foot"><button class="go" data-a="move" data-id="${id}">Move or change</button>${x.workout ? `<button data-a="evworkout" data-id="${id}">Edit exercises</button>` : ''}<button data-a="del" data-t="events" data-id="${id}" data-series="${x.series_id || ''}" data-what="this booking">Cancel booking</button><button class="ghost" data-a="close">Close</button></div></div>`);
}
function settingsForm() {
  const c = conf();
  open(`<form data-f="settings"><h2>Settings</h2>${field('name', 'Your name', c.name, 'i', 'required')}${field('buffer', 'Travel time to keep around in-person sessions (minutes)', String(c.buffer), 'i', 'type="number" min="0" max="180"')}${field('link', 'Your usual meeting link for virtual sessions', c.link, 'i', 'type="url" placeholder="https://"')}${foot('Save')}</form>`);
}
function confirmDel(b) {
  const { t, id, what, series } = b.dataset, x = S.events.find(v => v.id === id), later = series ? S.events.filter(v => v.series_id === series && v.starts_at >= x.starts_at) : [];
  open(`<div class="body"><h2>${t === 'events' ? 'Cancel' : 'Delete'} ${e(what)}?</h2><p>This cannot be undone.</p><div class="foot"><button class="go" data-a="delyes" data-t="${t}" data-id="${id}">Yes${later.length > 1 ? ', only this one' : ''}</button>${later.length > 1 ? `<button data-a="delseries" data-id="${id}">This and the ${later.length - 1} after it</button>` : ''}<button class="ghost" data-a="close">Keep it</button></div></div>`);
}
function ics() {
  const z = d => new Date(d).toISOString().replace(/[-:]|\.\d{3}/g, ''), q = s => String(s || '').replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const up = S.events.filter(x => new Date(x.starts_at) > Date.now());
  const t = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Fit to Be Me//EN', ...up.flatMap(x => ['BEGIN:VEVENT', `UID:${x.id}@fittobeme`, `DTSTAMP:${z(new Date())}`, `DTSTART:${z(x.starts_at)}`, `DTEND:${z(x.ends_at)}`, `SUMMARY:${q('Workout: ' + (x.workout?.name || 'Fit to Be Me'))}`, `LOCATION:${q(x.place)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Workout time', 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/calendar' })); a.download = 'my-workouts.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}

/* ---------- saving ---------- */
async function saveDay(patch = {}) {
  const c = S.clients[0], f = $('form[data-f=day]'), k = f ? $('[name=steps]', f).id.slice(6) : dkey(new Date()), l = dayLog(c.id, k) || {};
  const n = x => { const v = f?.elements[x].value; return v === '' || v == null ? null : +v; };
  if (f && !f.reportValidity()) throw new Error('Check the numbers first.');
  await store.upsert('day_logs', { client_id: c.id, day: k, steps: n('steps'), sleep: n('sleep'), water: n('water'), note: f?.note.value.trim() || null, ticks: l.ticks || [], ...patch, updated_at: new Date().toISOString() });
}
const saveSession = (x, patch) => { const l = logOf(x); return store.upsert('session_logs', { event_id: x.id, client_id: x.client_id, done: l?.done || [], completed_at: l?.completed_at || null, feeling: l?.feeling || null, note: l?.note || null, ...patch, updated_at: new Date().toISOString() }); };
const F = {
  door: doDoor,
  async client(f) {
    const v = Object.fromEntries(new FormData(f)), id = f.dataset.id, row = { name: v.name.trim(), email: v.email.trim(), phone: v.phone.trim(), goal: v.goal.trim(), training: v.training }, intake = Object.fromEntries(INTAKE.map(([k]) => [k, v['q_' + k].trim()]));
    if (id) { await store.update('clients', id, row); await store.update('client_private', id, { intake }); close(); await refresh(); return toast('Saved'); }
    const [c] = await store.insert('clients', { ...row, ...(store.live ? {} : { user_id: null, status: 'active', targets: {}, meals: [], habits: [] }) });
    await store.upsert('client_private', { client_id: c.id, intake, invite_code: code() });
    await refresh(false); tab = 'plan'; go('client-' + c.id); draw(true); planForm(c.id);
  },
  async plan(f) {
    const v = Object.fromEntries(new FormData(f));
    await store.update('clients', f.dataset.id, { targets: Object.fromEntries(['steps', 'sleep', 'water'].filter(k => +v[k]).map(k => [k, +v[k]])), habits: [...new Set(v.habits.split('\n').map(x => x.trim()).filter(Boolean))], meals: ['Breakfast', 'Lunch', 'Dinner', 'Snack'].filter(n => v['meal_' + n].trim()).map(n => ({ name: n, what: v['meal_' + n].trim() })) });
    close(); await refresh(); toast('Plan saved. They can see it now.');
  },
  async workout(f) {
    const ex = $$('.exr', f).map(r => ({ k: r.dataset.k, ...Object.fromEntries($$('[data-n]', r).map(i => [i.dataset.n, i.value.trim()])) })), w = { name: f.elements.name.value.trim(), notes: f.elements.notes.value.trim(), exercises: ex };
    if (!ex.length) throw new Error('Add at least one exercise.');
    if (f.dataset.ev) await store.update('events', f.dataset.ev, { workout: w }); else if (f.dataset.id) await store.update('workouts', f.dataset.id, w); else await store.insert('workouts', w);
    close(); await refresh(); toast('Workout saved');
  },
  async org(f) {
    const v = Object.fromEntries([...new FormData(f)].map(([k, x]) => [k, x.trim()])), id = f.dataset.id;
    if (id) { await store.update('orgs', id, v); close(); await refresh(); } else { const [o] = await store.insert('orgs', store.live ? v : { ...v, stage: 'lead', follow_up: null }); close(); await refresh(false); go('office-' + o.id); draw(true); }
    toast('Saved');
  },
  book: f => doBook(f),
  async settings(f) { await store.update('settings', 1, { data: { name: f.elements.name.value.trim(), buffer: +f.buffer.value || 0, link: f.link.value.trim() } }); close(); await refresh(); toast('Saved'); },
  async say(f) {
    const body = f.body.value.trim(); if (!body) return;
    await store.insert('messages', { client_id: f.dataset.id, from_coach: role === 'coach', body, ...(store.live ? {} : { read_at: null }) }); f.body.value = ''; await refresh(); scrollTo(0, document.body.scrollHeight);
  },
  async day() { await saveDay(); await refresh(); toast('Saved. Your coach can see it.'); },
  async finish(f) {
    const x = S.events.find(v => v.id === f.dataset.id), v = new FormData(f);
    await saveSession(x, { feeling: v.get('feeling'), note: v.get('note').trim() || null, completed_at: logOf(x)?.completed_at || new Date().toISOString() });
    close(); await refresh(); toast('Well done. Your coach can see it.');
  },
};
const A = {
  retry: enter, close, settings: settingsForm, ics, door: b => { door = b.dataset.v; drawDoor(); },
  async out() { await store.signOut(); S = null; role = ''; door = 'in'; go(''); drawDoor(); },
  async flip() { store.role = role = role === 'coach' ? 'client' : 'coach'; await load(); go('today'); draw(true); },
  book: b => bookForm({ clientId: b.dataset.client, orgId: b.dataset.org }), event: b => eventCard(b.dataset.id), move: b => bookForm({ ev: S.events.find(x => x.id === b.dataset.id) }),
  evworkout: b => workoutForm(S.events.find(x => x.id === b.dataset.id).workout, b.dataset.id),
  addclient: () => clientForm(), editclient: b => clientForm(b.dataset.id), plan: b => planForm(b.dataset.id), workout: b => workoutForm(S.workouts.find(w => w.id === b.dataset.id)), org: b => orgForm(b.dataset.id),
  async starters() { await store.insert('workouts', starterWorkouts()); await refresh(); },
  addex: () => { $('#exs').insertAdjacentHTML('beforeend', exRow()); $('#exs').lastElementChild.querySelector('input').focus(); }, rmex: b => b.closest('.exr').remove(),
  tab: b => { tab = b.dataset.v; draw(); }, nudge: b => { tab = 'messages'; go('client-' + b.dataset.id); draw(true); },
  day: b => { calDay = fromKey(b.dataset.k); draw(); }, week: b => { calDay = +b.dataset.n ? addDays(calDay, +b.dataset.n) : new Date(); draw(); },
  settime: b => { const f = b.closest('form'); f.time.value = b.dataset.v; $('#clash').innerHTML = ''; }, anyway: b => doBook(b.closest('form'), true),
  copyinvite: b => copy(inviteText(client(b.dataset.id), S.client_private.find(p => p.client_id === b.dataset.id))),
  async newinvite(b) { await store.update('client_private', b.dataset.id, { invite_code: code() }); await refresh(); toast('New code made. The old one no longer works.'); },
  async pause(b) { const c = client(b.dataset.id); await store.update('clients', c.id, { status: c.status === 'paused' ? 'active' : 'paused' }); await refresh(); },
  del: confirmDel,
  async delyes(b) { const { t, id } = b.dataset; await store.remove(t, 'id', id); close(); if (t === 'clients') go('clients'); if (t === 'orgs') go('offices'); await refresh(); toast(t === 'events' ? 'Booking cancelled' : 'Deleted'); },
  async delseries(b) { const x = S.events.find(v => v.id === b.dataset.id); for (const v of S.events.filter(v => v.series_id === x.series_id && v.starts_at >= x.starts_at)) await store.remove('events', 'id', v.id); close(); await refresh(); toast('Bookings cancelled'); },
  copypitch: b => copy($('#pt-' + b.dataset.id).value),
  async savepitch(b) { await store.update('orgs', b.dataset.id, { pitch: $('#pt-' + b.dataset.id).value }); await refresh(); toast('Letter saved'); },
  mail(b) { const o = S.orgs.find(x => x.id === b.dataset.id), [, s, t] = $('#pt-' + o.id).value.match(/^(?:Subject: (.*)\n+)?([\s\S]*)$/); location.href = `mailto:${encodeURIComponent(o.email)}?subject=${encodeURIComponent(s || 'Fit to Be Me')}&body=${encodeURIComponent(t)}`; },
  async pitched(b) { await store.update('orgs', b.dataset.id, { stage: 'pitched', follow_up: dkey(addDays(new Date(), 7)), pitch: $('#pt-' + b.dataset.id).value }); await refresh(); toast('You will see a follow-up on your Today page in 7 days'); },
  late: b => open(`<div class="body">${workoutCard(S.events.find(x => x.id === b.dataset.id))}<button class="ghost" data-a="close">Close</button></div>`),
};
const C = {
  find: i => $$('#clist li').forEach(li => li.hidden = !$('b', li).textContent.toLowerCase().includes(i.value.toLowerCase())),
  who: bookVis, mode: i => { const p = i.form.place; if (i.value === 'virtual' && !p.value) p.value = conf().link; bookVis(); },
  pitch: i => { const o = S.orgs.find(x => x.id === i.dataset.id); $('#pt-' + o.id).value = pitch(o, $('#pk-' + o.id).value, $('#pp-' + o.id).value.trim()); },
  async stage(i) { await store.update('orgs', i.dataset.id, { stage: i.value }); await refresh(); toast('Saved'); },
  async follow(i) { await store.update('orgs', i.dataset.id, { follow_up: i.value || null }); await refresh(); toast('Saved'); },
  async tick(i) { const d = dayLog(S.clients[0].id, $('form[data-f=day] [name=steps]').id.slice(6)), t = new Set(d?.ticks || []); i.checked ? t.add(i.dataset.k) : t.delete(i.dataset.k); await saveDay({ ticks: [...t] }); await refresh(); },
  async ex(i) { const x = S.events.find(v => v.id === i.dataset.id), t = new Set(logOf(x)?.done || []); i.checked ? t.add(i.dataset.k) : t.delete(i.dataset.k); await saveSession(x, { done: [...t] }); await refresh(!dlg.open); },
};
// Saves run one after another, so quick taps never overwrite each other.
let queue = Promise.resolve();
const run = (fn, onErr) => queue = queue.then(async () => { busy = true; try { await fn(); } catch (err) { onErr(say(err)); } finally { busy = false; } });
document.addEventListener('click', ev => { const b = ev.target.closest('[data-a]'); if (b) { ev.preventDefault(); run(() => A[b.dataset.a](b), toast); } });
document.addEventListener('submit', ev => {
  const f = ev.target.closest('[data-f]'); if (!f) return; ev.preventDefault();
  const b = $('button:not([type=button])', f); if (b.disabled) return; b.disabled = true;
  const box = $('.err', f); if (box) box.textContent = '';
  run(() => F[f.dataset.f](f), m => { const bx = f.isConnected ? box : $('.door .err'); if (bx) { bx.textContent = m; bx.scrollIntoView({ block: 'nearest' }); } else toast(m); }).then(() => b.disabled = false);
});
document.addEventListener('change', ev => { const i = ev.target; if (i.name === 'dow') bookVis(); const k = i.dataset.c; if (k && k !== 'find') run(() => C[k](i), m => { toast(m); if (i.type === 'checkbox') i.checked = !i.checked; }); });
document.addEventListener('input', ev => { if (ev.target.dataset.c === 'find') C.find(ev.target); });
addEventListener('hashchange', () => { if (/^#join-/.test(location.hash)) return start(); close(); draw(true); });
setInterval(() => { if (S && store.live && !busy && !dlg.open && !document.hidden) run(() => refresh(), () => {}); }, 30000);
document.addEventListener('visibilitychange', () => { if (S && store.live && !document.hidden && !dlg.open) run(() => refresh(), () => {}); });
if (store.live && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
start();
