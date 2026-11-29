/* Dárečky – family wishlist. Data lives in Supabase (see supabase/schema.sql). */

const CFG = window.DARECKY_CONFIG || {};
const configured = CFG.SUPABASE_URL && !CFG.SUPABASE_URL.includes('YOUR-PROJECT');
const sb = configured ? supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => new Intl.NumberFormat('cs-CZ').format(n) + ' Kč';
const safeUrl = u => /^https?:\/\//i.test(u || '') ? u : '';
const emailFor = username => `${username}@${CFG.LOGIN_DOMAIN}`;
const PRIO = ['Hodilo by se', 'Udělá radost', 'Moc si přeju'];
const EMOJIS = ['🎄','🎂','✨','💍','🎓','🐣','💐','🏡'];

/* ---------- state ---------- */
const S = { me: null, profiles: [], occasions: [], items: [], claims: new Map(), loginNames: [] };
const view = { person: null, occ: 'all' };
let busy = false;

const member = id => S.profiles.find(p => p.id === id);
const avatar = (m, cls = '') => `<span class="av ${cls}" style="background:var(--${esc(m?.color || 'pink')})">${esc((m?.name || '?')[0])}</span>`;
const inOcc = i => view.occ === 'all' || i.occasion_id === view.occ;
const prio = n => `<span class="prio" title="${PRIO[n-1]}">${'♥'.repeat(n)}${'♡'.repeat(3-n)}</span>`;
const claimOf = i => S.claims.get(i.id);
const share = i => {
  const c = claimOf(i), p = +i.price || 0;
  return c?.is_group ? Math.ceil(p / Math.max(1, c.participants.length)) : p;
};
// escape a name and allow line breaks after & / + (e.g. "Ondra&Natalka")
const breakable = n => esc(n).replace(/(&amp;|\/|\+)/g, '$1<wbr>');
const names = ids => ids.map(id => esc(member(id)?.name || '?')).join(', ');

/* ---------- data ---------- */
async function call(q) { const { data, error } = await q; if (error) throw error; return data; }

async function loadAll() {
  const [profiles, occasions, items, claims, { data: { user } }] = await Promise.all([
    call(sb.from('profiles').select('id,username,name,color,is_admin,must_change_password').order('created_at')),
    call(sb.from('occasions').select('*').order('created_at')),
    call(sb.from('items').select('*').order('created_at')),
    call(sb.rpc('get_claims')),
    sb.auth.getUser(),
  ]);
  S.profiles = profiles; S.occasions = occasions; S.items = items;
  S.claims = new Map(claims.map(c => [c.item_id, c]));
  S.me = user ? profiles.find(p => p.id === user.id) || null : null;
}

function humanError(e) {
  const m = e?.message || String(e);
  if (m.includes('already_claimed')) return 'Tenhle dárek už mezitím někdo zabral.';
  if (m.includes('not_joinable')) return 'Ke skládání se už nejde přidat.';
  if (m.includes('Invalid login credentials')) return 'Špatné heslo.';
  if (m.includes('Failed to fetch')) return 'Nepodařilo se spojit se serverem. Zkus to znovu.';
  return 'Něco se nepovedlo: ' + m;
}

// run a change, then reload everything so all views are consistent
async function act(fn) {
  if (busy) return;
  busy = true;
  try { await fn(); } catch (e) { console.error(e); toast(humanError(e)); }
  try { await loadAll(); } catch (e) { console.error(e); }
  busy = false;
  render();
}

/* ---------- auth flow ---------- */
async function start() {
  if (!configured) {
    $('#login').innerHTML = `<div class="login-box"><h2>Skoro hotovo</h2><p class="muted">Vyplň adresu a klíč Supabase v souboru <code>config.js</code> (viz README).</p></div>`;
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  if (session) await enter(); else await showLogin();
}

async function showLogin() {
  S.me = null;
  try { S.loginNames = await call(sb.rpc('login_names')); }
  catch (e) { console.error(e); S.loginNames = []; toast(humanError(e)); }
  render();
}

async function enter() {
  try { await loadAll(); } catch (e) { console.error(e); toast(humanError(e)); return showLogin(); }
  if (!S.me) {
    toast('Tvůj účet nemá profil — ozvi se správci rodiny.');
    await sb.auth.signOut();
    return showLogin();
  }
  if (!member(view.person) && view.person !== 'purchases') view.person = S.me.id;
  render();
  if (S.me.must_change_password) forcePassword();
}

/* ---------- rendering ---------- */
function render() {
  document.body.classList.toggle('logged-out', !S.me);
  if (!S.me) { renderLogin(); return; }
  $('#who').innerHTML = `<button class="profile-btn" data-a="profile" title="Můj profil">${avatar(S.me)}<span>${esc(S.me.name)}</span></button><button class="ghost sm" data-a="logout">Odhlásit</button>`;
  renderPeople(); renderHead(); renderOcc(); renderContent();
}

let loginPick = null;
function renderLogin() {
  const people = S.loginNames.length
    ? S.loginNames.map(m => `<label class="choice login-person"><input type="radio" name="who" value="${esc(m.username)}" ${loginPick === m.username ? 'checked' : ''} required>${avatar(m)}<span class="lp-name">${breakable(m.name)}</span></label>`).join('')
    : `<p class="muted">Zatím tu nikdo není.</p>`;
  $('#login').innerHTML = `<form class="login-box" id="loginForm">
    <div class="logo" style="justify-content:center"><div class="logo-mark">🎁</div>Dárečky</div>
    <p class="muted" style="text-align:center">Rodinný seznam přání</p>
    <fieldset><legend>Kdo jsi?</legend><div class="login-people">${people}</div></fieldset>
    <label>Heslo<input name="pw" type="password" required autocomplete="current-password"></label>
    <p class="form-err" hidden></p>
    <button class="primary" style="width:100%;padding:12px">Přihlásit se</button>
  </form>`;
  const f = $('#loginForm');
  f.onchange = e => { if (e.target.name === 'who') loginPick = e.target.value; };
  f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f), btn = f.querySelector('button.primary'), err = f.querySelector('.form-err');
    btn.disabled = true; err.hidden = true;
    const { error } = await sb.auth.signInWithPassword({ email: emailFor(fd.get('who')), password: fd.get('pw') });
    btn.disabled = false;
    if (error) { err.textContent = humanError(error); err.hidden = false; return; }
    view.person = null; view.occ = 'all';
    await enter();
  };
}

function renderPeople() {
  const me = S.me;
  const others = S.profiles.filter(m => m.id !== me.id);
  const free = id => S.items.filter(i => i.owner_id === id && !claimOf(i)).length;
  const mine = S.items.filter(i => claimOf(i)?.mine).length;
  const btn = (id, label, av, count) =>
    `<button class="person ${view.person === id ? 'active' : ''}" data-a="person" data-id="${id}">${av}<span class="name">${label}</span>${count !== '' ? `<span class="count">${count}</span>` : ''}</button>`;
  $('#people').innerHTML =
    `<div class="group-label">Já</div>` +
    btn(me.id, 'Můj seznam', avatar(me), S.items.filter(i => i.owner_id === me.id).length) +
    btn('purchases', 'Co kupuju', `<span class="av" style="background:var(--butter)">🛍</span>`, mine || '') +
    `<div class="group-label">Rodina</div>` +
    others.map(m => btn(m.id, breakable(m.name), avatar(m), free(m.id) ? `${free(m.id)} volné` : '')).join('') +
    (me.is_admin ? `<button class="person" data-a="add-member"><span class="av" style="background:#F4EFE9">+</span><span class="name" style="color:var(--muted)">Přidat člena</span></button>` : '');
}

function renderHead() {
  let h;
  if (view.person === 'purchases') {
    h = `<div class="head"><div class="head-l"><span class="av lg" style="background:var(--butter)">🛍</span><div><h1>Co kupuju</h1><div class="sub">Dárky, které jsi zabral/a pro ostatní</div></div></div></div>`;
  } else if (view.person === S.me.id) {
    h = `<div class="head"><div class="head-l">${avatar(S.me, 'lg')}<div><h1>Můj seznam přání</h1><div class="sub">Co by ti udělalo radost</div></div></div>
         <button class="primary" data-a="new">+ Přidat přání</button></div>`;
  } else {
    const m = member(view.person);
    h = `<div class="head"><div class="head-l">${avatar(m, 'lg')}<div><h1>${esc(m.name)} si přeje</h1><div class="sub">Vyber, co koupíš — ostatní uvidí, že je to zabrané</div></div></div></div>`;
  }
  $('#mainHead').innerHTML = h;
}

function renderOcc() {
  $('#occ').innerHTML =
    `<button class="chip ${view.occ === 'all' ? 'active' : ''}" data-a="occ" data-id="all">Vše</button>` +
    S.occasions.map(o => `<button class="chip ${view.occ === o.id ? 'active' : ''}" data-a="occ" data-id="${o.id}">${esc(o.emoji)} ${esc(o.name)}</button>`).join('') +
    `<button class="chip add" data-a="new-occ">+ Příležitost</button>`;
}

function card(i, opts = {}) {
  const me = S.me.id, own = i.owner_id === me, c = claimOf(i);
  const occ = S.occasions.find(o => o.id === i.occasion_id);
  const url = safeUrl(i.url);
  let status = '', actions = '';
  if (own) {
    actions = `<button class="ghost sm" data-a="edit" data-id="${i.id}">Upravit</button><button class="ghost sm" data-a="del" data-id="${i.id}">Smazat</button>`;
  } else if (!c) {
    actions = `<button class="soft sm" data-a="claim" data-id="${i.id}">Koupím to</button>`;
  } else if (c.is_group && c.mine) {
    const others = c.participants.filter(x => x !== me);
    status = `<div class="status me">${c.bought ? '✓ Koupeno' : '🤝 Skládáš se'}${others.length ? ` s: ${names(others)}` : ' · zatím jen ty, ostatní se můžou přidat'}${i.price ? ` · tvůj podíl cca ${fmt(share(i))}` : ''}</div>
              <div class="group-note">Kupuje a peníze vybírá: <b>${c.organizer_id === me ? 'ty' : esc(member(c.organizer_id)?.name)}</b></div>`;
    actions = (c.bought || c.organizer_id !== me ? '' : `<button class="ghost sm" data-a="bought" data-id="${i.id}">Mám koupeno</button>`) +
              `<button class="ghost sm" data-a="leave" data-id="${i.id}">Odejít</button>`;
  } else if (c.is_group && !c.bought) {
    status = `<div class="status group">🤝 Skládají se: ${names(c.participants)} — můžeš se přidat${i.price ? ` (podíl by byl cca ${fmt(Math.ceil(i.price / (c.participants.length + 1)))})` : ''}</div>`;
    actions = `<button class="soft sm" data-a="join" data-id="${i.id}">Přidám se</button>`;
  } else if (c.is_group) {
    status = `<div class="status taken">🔒 Koupeno společně (${names(c.participants)}) — pro ostatní už není k dispozici</div>`;
  } else if (c.mine) {
    status = `<div class="status me">${c.bought ? '✓ Koupeno' : '🎁 Kupuješ ty'} · ${c.anonymous ? 'anonymně' : 'pod svým jménem'}</div>`;
    actions = (c.bought ? '' : `<button class="ghost sm" data-a="bought" data-id="${i.id}">Mám koupeno</button>`) +
              `<button class="ghost sm" data-a="leave" data-id="${i.id}">Uvolnit</button>`;
  } else {
    status = `<div class="status taken">🔒 ${c.anonymous ? 'Tento dárek už někdo kupuje' : `Kupuje ${esc(member(c.organizer_id)?.name || 'někdo')}`} — pro ostatní už není k dispozici</div>`;
  }
  const taken = c && !own && !c.mine && !(c.is_group && !c.bought);
  return `<article class="card ${taken ? 'taken' : ''}">
    <div class="card-main">
      <div class="card-top"><h3>${esc(i.title)}</h3>${prio(i.prio)}</div>
      ${i.note ? `<p class="note">${esc(i.note)}</p>` : ''}
      <div class="meta">
        ${opts.hideOcc || !occ ? '' : `<span class="tag">${esc(occ.emoji)} ${esc(occ.name)}</span>`}
        ${i.price ? `<span class="price">${fmt(i.price)}</span>` : ''}
        ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Odkaz ↗</a>` : ''}
      </div>
      ${status}
    </div>
    <div class="card-actions">${actions}</div>
  </article>`;
}

const empty = (icon, a, b) => `<div class="empty"><div class="big">${icon}</div><div>${a}</div>${b ? `<div class="muted">${b}</div>` : ''}</div>`;

function renderContent() {
  const el = $('#content');
  if (view.person === 'purchases') {
    const mine = S.items.filter(i => claimOf(i)?.mine && inOcc(i));
    if (!mine.length) { el.innerHTML = empty('🛍', 'Zatím nic nekupuješ.', 'Podívej se do seznamů ostatních.'); return; }
    const total = mine.reduce((s, i) => s + share(i), 0);
    const owners = [...new Set(mine.map(i => i.owner_id))];
    el.innerHTML = owners.map(o => `<section class="group"><div class="group-h">${avatar(member(o))}<h2>${esc(member(o)?.name)}</h2></div>
        <div class="list">${mine.filter(i => i.owner_id === o).map(i => card(i)).join('')}</div></section>`).join('') +
      `<div class="total">Celkem za tebe: <b>${fmt(total)}</b> <span class="muted">(u společných dárků jen tvůj podíl)</span></div>`;
    return;
  }
  const isMe = view.person === S.me.id;
  const items = S.items.filter(i => i.owner_id === view.person && inOcc(i));
  // others' lists: free first; then by priority
  items.sort((a, b) => (isMe ? 0 : (!!claimOf(a) - !!claimOf(b))) || b.prio - a.prio);
  const hint = isMe ? `<div class="hint">🤫 <span>U svých přání neuvidíš, jestli je někdo kupuje — ať zůstane překvapení.</span></div>` : '';
  el.innerHTML = hint + (items.length
    ? `<div class="list">${items.map(i => card(i, { hideOcc: view.occ !== 'all' })).join('')}</div>`
    : isMe ? empty('✨', 'Tady je zatím prázdno.', 'Přidej první přání tlačítkem nahoře.')
           : empty('🌙', `${esc(member(view.person)?.name)} tu zatím nic nemá.`, ''));
}

/* ---------- dialogs ---------- */
// onOk may be async; returning a string keeps the dialog open and shows it as an error
function dlg(body, label, onOk, { cancel = 'Zrušit' } = {}) {
  const d = $('#dlg');
  d.innerHTML = `<form>${body}<p class="form-err" hidden></p><div class="dlg-actions">${cancel ? `<button type="button" class="ghost" data-close>${cancel}</button>` : ''}<button class="primary">${label}</button></div></form>`;
  const f = d.querySelector('form'), err = f.querySelector('.form-err'), ok = f.querySelector('button.primary');
  f.onsubmit = async e => {
    e.preventDefault();
    ok.disabled = true; err.hidden = true;
    let msg;
    try { msg = await onOk(new FormData(f)); } catch (x) { console.error(x); msg = humanError(x); }
    ok.disabled = false;
    if (typeof msg === 'string') { err.textContent = msg; err.hidden = false; return; }
    d.close();
    await act(async () => {});   // reload + render
  };
  d.querySelector('[data-close]')?.addEventListener('click', () => d.close());
  d.oncancel = e => { if (!cancel) e.preventDefault(); };
  d.showModal();
}

function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200);
}

function openItem(id) {
  const i = id ? S.items.find(x => x.id === id)
               : { title: '', url: '', price: '', prio: 2, note: '', occasion_id: view.occ !== 'all' ? view.occ : S.occasions[0]?.id };
  dlg(`<h2>${id ? 'Upravit přání' : 'Nové přání'}</h2>
    <label>Co si přeješ<input name="title" required maxlength="200" value="${esc(i.title)}" placeholder="např. Teplé ponožky"></label>
    <label><span>Odkaz <span class="opt">· nepovinné</span></span><input name="url" type="url" maxlength="2000" value="${esc(i.url)}" placeholder="https://"></label>
    <div class="row">
      <label><span>Cena <span class="opt">· Kč, cca</span></span><input name="price" type="number" min="0" step="1" value="${esc(i.price)}"></label>
      <label>Příležitost<select name="occ"><option value="">— žádná —</option>${S.occasions.map(o => `<option value="${o.id}" ${o.id === i.occasion_id ? 'selected' : ''}>${esc(o.emoji)} ${esc(o.name)}</option>`).join('')}</select></label>
    </div>
    <fieldset class="prio-pick"><legend>Jak moc to chceš</legend>
      ${[1,2,3].map(n => `<label class="choice"><input type="radio" name="prio" value="${n}" ${+i.prio === n ? 'checked' : ''}>${prio(n)}<small>${PRIO[n-1]}</small></label>`).join('')}
    </fieldset>
    <label><span>Poznámka <span class="opt">· velikost, barva…</span></span><textarea name="note" rows="2" maxlength="1000">${esc(i.note)}</textarea></label>`,
    id ? 'Uložit' : 'Přidat',
    async fd => {
      const url = fd.get('url').trim();
      if (url && !safeUrl(url)) return 'Odkaz musí začínat http:// nebo https://';
      const data = {
        title: fd.get('title').trim(),
        url: url || null,
        price: fd.get('price') === '' ? null : Math.round(+fd.get('price')),
        occasion_id: fd.get('occ') || null,
        prio: +fd.get('prio'),
        note: fd.get('note').trim() || null,
      };
      if (id) await call(sb.from('items').update(data).eq('id', id));
      else await call(sb.from('items').insert(data));
    });
}

function openClaim(id) {
  const i = S.items.find(x => x.id === id), owner = member(i.owner_id);
  dlg(`<h2>Koupíš „${esc(i.title)}“?</h2>
    <p class="muted">Ostatní uvidí, že je dárek zabraný, aby ho nikdo nekoupil podruhé. ${esc(owner?.name)} nic neuvidí.</p>
    <fieldset><legend>Jak to koupíš</legend>
      <label class="choice"><input type="radio" name="mode" value="named" checked><span><b>Sám/sama, pod svým jménem</b><small>Ostatní uvidí: „Kupuje ${esc(S.me.name)}“.</small></span></label>
      <label class="choice"><input type="radio" name="mode" value="anon"><span><b>Sám/sama, anonymně</b><small>Ostatní uvidí jen: „Tento dárek už někdo kupuje“.</small></span></label>
      <label class="choice"><input type="radio" name="mode" value="group"><span><b>Chci se složit s ostatními</b><small>Dárek zůstane otevřený, ostatní se můžou přidat a cena se rozpočítá. Ty ho pak koupíš a vybereš peníze.</small></span></label>
    </fieldset>`,
    'Potvrdit',
    async fd => { await call(sb.rpc('claim_item', { p_item: id, p_mode: fd.get('mode') })); });
}

function openOccasion() {
  dlg(`<h2>Nová příležitost</h2>
    <label>Název<input name="name" required maxlength="80" placeholder="např. Narozeniny Ondry 2027"></label>
    <fieldset><legend>Ikonka</legend><div style="display:flex;gap:6px;flex-wrap:wrap">
      ${EMOJIS.map((e, k) => `<label class="choice" style="padding:8px 10px"><input type="radio" name="emoji" value="${e}" ${k === 0 ? 'checked' : ''}>${e}</label>`).join('')}
    </div></fieldset>`,
    'Vytvořit',
    async fd => {
      const [o] = await call(sb.from('occasions').insert({ name: fd.get('name').trim(), emoji: fd.get('emoji') }).select());
      view.occ = o.id;
    });
}

/* ---------- passwords & members ---------- */
const PW_FIELDS = `
    <label>Nové heslo <input name="pw1" type="password" required minlength="6" autocomplete="new-password"></label>
    <label>Nové heslo ještě jednou <input name="pw2" type="password" required minlength="6" autocomplete="new-password"></label>
    <p class="muted" style="font-size:13px">Aspoň 6 znaků. Heslo znáš jen ty — ani správce ho neuvidí.</p>`;

async function setOwnPassword(fd) {
  if (fd.get('pw1') !== fd.get('pw2')) return 'Hesla se neshodují.';
  const { error } = await sb.auth.updateUser({ password: fd.get('pw1') });
  if (error) return error.message.includes('different from the old')
    ? 'Nové heslo musí být jiné než to dočasné.' : humanError(error);
  await call(sb.rpc('password_changed'));
}

function forcePassword() {
  dlg(`<h2>Vítej, ${esc(S.me.name)}! 👋</h2>
    <p class="muted">Přihlásil/a ses dočasným heslem, které ti někdo předal. Nastav si teď vlastní, ať ho víš jen ty.</p>
    ${PW_FIELDS}`,
    'Nastavit heslo',
    async fd => { const e = await setOwnPassword(fd); if (e) return e; toast('Heslo nastaveno ✓'); },
    { cancel: null });
}

function openProfile() {
  const others = S.profiles.filter(p => p.id !== S.me.id);
  const adminPart = S.me.is_admin ? `
    <h3 style="font-size:16px;margin-top:10px">Správa rodiny</h3>
    <p class="muted" style="font-size:13px">Když někdo zapomene heslo, nastav mu nové dočasné. Při dalším přihlášení si ho změní.</p>
    <div class="list">${others.map(p => `<div class="admin-row">${avatar(p)}<span>${esc(p.name)}</span><button type="button" class="ghost sm" data-a="reset-pw" data-id="${p.id}">Nové heslo</button></div>`).join('')}</div>` : '';
  dlg(`<div class="head-l">${avatar(S.me, 'lg')}<div><h2>${esc(S.me.name)}</h2><div class="muted">Můj profil · přihlašovací jméno: ${esc(S.me.username)}</div></div></div>
    <h3 style="font-size:16px;margin-top:6px">Změnit heslo</h3>
    <label>Současné heslo <input name="old" type="password" required autocomplete="current-password"></label>
    ${PW_FIELDS}${adminPart}`,
    'Uložit heslo',
    async fd => {
      // confirm the current password before changing it
      const { error } = await sb.auth.signInWithPassword({ email: emailFor(S.me.username), password: fd.get('old') });
      if (error) return 'Současné heslo nesedí.';
      const e = await setOwnPassword(fd); if (e) return e;
      toast('Heslo bylo změněno ✓');
    });
}

async function adminCall(body) {
  const { data, error } = await sb.functions.invoke('admin-members', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch {}
    return { error: msg };
  }
  return { data };
}

const TMP_PW = `<label><span>Dočasné heslo <span class="opt">· aspoň 6 znaků</span></span><input name="tmp" type="text" required minlength="6" autocomplete="off"></label>`;

function openMember() {
  dlg(`<h2>Přidat člena rodiny</h2>
    <label>Jméno<input name="name" required maxlength="40" placeholder="např. Teta Jana"></label>
    ${TMP_PW}
    <p class="muted" style="font-size:13px">Heslo předej osobně. Při prvním přihlášení si ho člen musí změnit na vlastní, takže ho pak už znát nebudeš.</p>`,
    'Přidat',
    async fd => {
      const r = await adminCall({ action: 'create', name: fd.get('name').trim(), password: fd.get('tmp') });
      if (r.error) return r.error;
      toast(`Člen přidán. Předej mu dočasné heslo.`);
    });
}

function openResetPassword(id) {
  const p = member(id);
  dlg(`<h2>Nové heslo pro ${esc(p.name)}</h2>
    ${TMP_PW}
    <p class="muted" style="font-size:13px">${esc(p.name)} se s ním přihlásí a hned si nastaví vlastní.</p>`,
    'Nastavit',
    async fd => {
      const r = await adminCall({ action: 'reset_password', user_id: id, password: fd.get('tmp') });
      if (r.error) return r.error;
      toast(`Dočasné heslo nastaveno.`);
    });
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || !S.me) return;
  const id = b.dataset.id, item = id && S.items.find(x => x.id === id);
  switch (b.dataset.a) {
    case 'person': view.person = id; return render();
    case 'occ': view.occ = id; return render();
    case 'new': return openItem();
    case 'edit': return openItem(id);
    case 'claim': return openClaim(id);
    case 'new-occ': return openOccasion();
    case 'add-member': return openMember();
    case 'profile': return openProfile();
    case 'reset-pw': $('#dlg').close(); return openResetPassword(id);
    case 'del':
      if (!confirm(`Smazat „${item.title}“?`)) return;
      return act(() => call(sb.from('items').delete().eq('id', id)));
    case 'leave': return act(() => call(sb.rpc('leave_claim', { p_item: id })));
    case 'join': return act(() => call(sb.rpc('join_group', { p_item: id })));
    case 'bought': return act(() => call(sb.rpc('mark_bought', { p_item: id })));
    case 'logout': return (async () => { await sb.auth.signOut(); loginPick = null; await showLogin(); })();
  }
});

// pick up changes made by other family members when the tab comes back into focus
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.me && !$('#dlg').open) act(async () => {});
});

start();
