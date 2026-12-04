import { Decoder, Stream } from '../vendor/fitsdk/index.js';
import * as E from './engine.js';
import { buildPdf } from './pdf.js';

// ---------- Configuration ----------
const SB_URL = 'https://mqibmkulgrrofvodxyia.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1xaWJta3VsZ3Jyb2Z2b2R4eWlhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEwMDI3ODMsImV4cCI6MjA5NjU3ODc4M30.Zf6akkIXtvmSOcGwrl471XplO8jDhOq8InxQh_wHOYY';
const DEFAULTS = { slope: 13, threshold: 82, location: "Côte de l'Académie" };
const SLOPES = [8, 10, 12, 15, 20, 25];
const BACKUP_KEY = 'vcasc_last_export';
const ZCOL = { Z1: 'var(--z1)', Z2: 'var(--z2)', Z3: 'var(--z3)' };
const ZHEX = { Z1: '#2E9A88', Z2: '#EFA23A', Z3: '#E63E50' };

const sb = window.supabase.createClient(SB_URL, SB_KEY);
const S = { user: null, athletes: [], tests: [], clients: [], athleteId: null, draft: null, viewSlope: null, charts: [] };
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = E.fmt;
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
const fullName = a => [a.first_name, a.last_name].filter(Boolean).join(' ');

// ---------- Statut de synchronisation ----------
function sync(state, text) {
  const el = $('#sync'); el.className = 'sync ' + state; $('.sync-text', el).textContent = text;
}
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.className = 'toast', err ? 6000 : 2600);
}
async function run(label, fn) {
  sync('saving', 'Enregistrement…');
  try {
    const r = await fn();
    if (r?.error) throw r.error;
    sync('ok', 'Enregistré dans le cloud');
    return r;
  } catch (e) {
    console.error(e);
    sync('err', 'Échec de l’enregistrement');
    toast(`${label} : échec (${e.message || e}). Rien n’a été perdu à l’écran, réessaie.`, true);
    throw e;
  }
}

// ---------- Authentification ----------
async function boot() {
  const { data } = await sb.auth.getSession();
  if (data.session) return start(data.session.user);
  $('#login').hidden = false;
}
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('#login-error').textContent = '';
  const { data, error } = await sb.auth.signInWithPassword({ email: $('#login-email').value.trim(), password: $('#login-pass').value });
  if (error) { $('#login-error').textContent = 'E-mail ou mot de passe incorrect.'; return; }
  start(data.user);
});
$('#btn-logout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

async function start(user) {
  S.user = user;
  $('#login').hidden = true; $('#app').hidden = false;
  await loadAll();
  route();
}

async function loadAll() {
  sync('saving', 'Chargement…');
  const [a, t, c] = await Promise.all([
    sb.from('vc_athletes').select('*').is('deleted_at', null).order('first_name'),
    sb.from('vc_tests').select('*').is('deleted_at', null).order('test_date', { ascending: false }),
    sb.from('clients').select('id, full_name').order('full_name'),
  ]);
  if (a.error || t.error) { sync('err', 'Base inaccessible'); toast('Impossible de charger les données : ' + (a.error || t.error).message, true); return; }
  S.athletes = a.data; S.tests = t.data; S.clients = c.data || [];
  sync('ok', 'Synchronisé avec le cloud');
  renderSide(); backupBanner();
}

// ---------- Routage ----------
window.addEventListener('hashchange', route);
function route() {
  const [, kind, id, sub] = location.hash.split('/');
  S.charts.forEach(c => c.destroy()); S.charts = [];
  $('#side').classList.remove('open');
  if (kind === 'athlete' && id) {
    S.athleteId = id;
    if (sub === 'new') return viewTest(id, null);
    if (sub) return viewTest(id, sub);
    return viewAthlete(id);
  }
  S.athleteId = null; viewEmpty();
}
const go = h => { if (location.hash === h) route(); else location.hash = h; };

// ---------- Barre latérale ----------
function lastTest(aid) { return S.tests.find(t => t.athlete_id === aid && t.results); }
function renderSide() {
  const q = ($('#athlete-search').value || '').toLowerCase();
  const list = S.athletes.filter(a => fullName(a).toLowerCase().includes(q));
  $('#athlete-list').innerHTML = list.length ? list.map(a => {
    const lt = lastTest(a.id);
    return `<button class="athlete-item ${a.id === S.athleteId ? 'active' : ''}" data-id="${a.id}">
      <span>${esc(fullName(a))}</span><span class="vc">${lt ? fmt(lt.results.vc) + ' m/h' : ''}</span></button>`;
  }).join('') : `<p class="muted" style="padding:.5rem .75rem;font-size:14px">${S.athletes.length ? 'Aucun résultat.' : 'Aucun athlète pour le moment.'}</p>`;
}
$('#athlete-search').addEventListener('input', renderSide);
$('#athlete-list').addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) go(`#/athlete/${b.dataset.id}`); });
$('#btn-new-athlete').addEventListener('click', () => athleteModal());
$('#menu-btn').addEventListener('click', () => $('#side').classList.toggle('open'));

// ---------- Modale athlète ----------
function athleteModal(a = null) {
  const f = $('#modal-form');
  f.innerHTML = `<h2>${a ? 'Modifier l’athlète' : 'Nouvel athlète'}</h2>
    <label>Prénom<input type="text" name="first_name" required value="${esc(a?.first_name)}"></label>
    <label>Nom<input type="text" name="last_name" value="${esc(a?.last_name)}"></label>
    <label>Relier à une fiche client (facultatif)
      <select name="client_id"><option value="">Aucune</option>${S.clients.map(c => `<option value="${c.id}" ${a?.client_id === c.id ? 'selected' : ''}>${esc(c.full_name)}</option>`).join('')}</select></label>
    <label>Notes<textarea name="notes" rows="2">${esc(a?.notes)}</textarea></label>
    <div class="row"><button class="btn btn-ghost" value="cancel" formnovalidate>Annuler</button><button class="btn btn-primary" value="ok">${a ? 'Enregistrer' : 'Ajouter'}</button></div>`;
  const dlg = $('#modal');
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    const fd = Object.fromEntries(new FormData(f));
    const row = { first_name: fd.first_name.trim(), last_name: fd.last_name.trim() || null, client_id: fd.client_id || null, notes: fd.notes || null };
    if (!row.first_name) return;
    if (a) {
      const r = await run('Athlète', () => sb.from('vc_athletes').update(row).eq('id', a.id).select().single());
      Object.assign(a, r.data);
    } else {
      const r = await run('Athlète', () => sb.from('vc_athletes').insert(row).select().single());
      S.athletes.push(r.data); S.athletes.sort((x, y) => fullName(x).localeCompare(fullName(y)));
      go(`#/athlete/${r.data.id}`);
    }
    renderSide(); route();
  };
  dlg.returnValue = ''; dlg.showModal();
  f.querySelector('input').focus();
}
function confirmModal(title, text, okLabel = 'Supprimer') {
  return new Promise(res => {
    const f = $('#modal-form');
    f.innerHTML = `<h2>${esc(title)}</h2><p class="muted" style="margin:0">${esc(text)}</p>
      <div class="row"><button class="btn btn-ghost" value="cancel">Annuler</button><button class="btn btn-red" value="ok">${esc(okLabel)}</button></div>`;
    const dlg = $('#modal'); dlg.returnValue = '';
    dlg.onclose = () => res(dlg.returnValue === 'ok');
    dlg.showModal();
  });
}

// ---------- Vue vide ----------
function viewEmpty() {
  renderSide();
  $('#view').innerHTML = `<div class="empty"><div>
    <img src="assets/icon.png" alt="" style="width:64px;margin-bottom:1.2rem">
    <h1>Profil de vitesse critique en côte</h1>
    <p>${S.athletes.length ? 'Choisis un athlète dans la liste pour voir ses tests ou en ajouter un nouveau.' : 'Ajoute ton premier athlète, puis importe ses trois fichiers .fit (9, 6 et 3 min) pour obtenir sa VC ascensionnelle et ses zones.'}</p>
    <button class="btn btn-primary" id="empty-add">Ajouter un athlète</button></div></div>`;
  $('#empty-add').onclick = () => athleteModal();
}

// ---------- Vue athlète ----------
function viewAthlete(id) {
  const a = S.athletes.find(x => x.id === id);
  if (!a) return viewEmpty();
  renderSide();
  const tests = S.tests.filter(t => t.athlete_id === id);
  const client = S.clients.find(c => c.id === a.client_id);
  $('#view').innerHTML = `
    <div class="view-head"><div><h1>${esc(fullName(a))}</h1>
      <div class="sub">${tests.length} test${tests.length > 1 ? 's' : ''}${client ? ' · fiche client : ' + esc(client.full_name) : ''}</div></div>
      <div class="head-actions"><button class="btn btn-ghost" id="edit-ath">Modifier</button><button class="btn btn-primary" id="new-test">Nouveau test</button></div></div>
    ${tests.length ? `<div class="panel">
      <h2>Évolution de la VC ascensionnelle</h2>
      ${tests.filter(t => t.results).length > 1 ? '<div class="history-chart"><canvas id="hist"></canvas></div>' : '<p class="hint">La courbe d’évolution apparaîtra à partir du deuxième test.</p>'}
      <div>${tests.map(t => `<div class="test-row" data-t="${t.id}" tabindex="0" role="button">
        <div><span class="date">${fmtDate(t.test_date)}</span><small>${esc(t.location || '')}</small></div>
        <div><span class="big">${t.results ? fmt(t.results.vc) : '—'}</span><small>VCasc (m/h)</small></div>
        <div><span class="big">${t.results ? fmt(t.results.dprime) : '—'}</span><small>D'asc (m)</small></div>
        <div><span class="big">${t.results?.zones ? fmt(t.results.zones[0].to) : '—'}</span><small>Limite Z1 (m/h)</small></div>
        <div>${t.results ? `<span class="pill ${t.results.quality.level}">${esc(t.results.quality.label)}</span>` : ''}</div></div>`).join('')}</div>
    </div>` : `<div class="empty" style="min-height:40vh"><div><h1 style="font-size:1.5rem">Aucun test pour l’instant</h1>
      <p>Importe les trois fichiers .fit du test en côte (9, 6 et 3 min).</p><button class="btn btn-primary" id="new-test-2">Commencer un test</button></div></div>`}
    <p style="margin-top:2rem"><button class="link danger" id="del-ath">Supprimer cet athlète</button></p>`;
  $('#edit-ath').onclick = () => athleteModal(a);
  $('#new-test').onclick = () => go(`#/athlete/${id}/new`);
  if ($('#new-test-2')) $('#new-test-2').onclick = () => go(`#/athlete/${id}/new`);
  $('#view').querySelectorAll('[data-t]').forEach(r => {
    r.onclick = () => go(`#/athlete/${id}/${r.dataset.t}`);
    r.onkeydown = e => { if (e.key === 'Enter') r.click(); };
  });
  $('#del-ath').onclick = async () => {
    if (!await confirmModal('Supprimer cet athlète ?', 'L’athlète et ses tests seront retirés de la liste. Les données restent récupérables dans la base pendant toute la durée de vie du projet.')) return;
    const now = new Date().toISOString();
    await run('Suppression', () => sb.from('vc_tests').update({ deleted_at: now }).eq('athlete_id', id));
    await run('Suppression', () => sb.from('vc_athletes').update({ deleted_at: now }).eq('id', id));
    S.athletes = S.athletes.filter(x => x.id !== id); S.tests = S.tests.filter(t => t.athlete_id !== id);
    go('#/');
  };
  const done = tests.filter(t => t.results).slice().reverse();
  if (done.length > 1) {
    S.charts.push(new Chart($('#hist'), {
      type: 'line',
      data: { labels: done.map(t => new Date(t.test_date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })),
        datasets: [{ data: done.map(t => Math.round(t.results.vc)), borderColor: '#1E2D6E', backgroundColor: 'rgba(30,45,110,.08)', fill: true, tension: .35, pointRadius: 5, pointBackgroundColor: '#E63E50', pointBorderWidth: 0 }] },
      options: baseChartOpts({ y: 'm/h' }),
    }));
  }
}

function baseChartOpts({ x, y } = {}) {
  return {
    responsive: true, maintainAspectRatio: false, animation: { duration: 500 },
    plugins: { legend: { display: false }, tooltip: { backgroundColor: '#1E2D6E', padding: 10, cornerRadius: 8, displayColors: false } },
    scales: {
      x: { grid: { display: false }, border: { display: false }, ticks: { color: '#8990AC', font: { family: 'Figtree' } }, title: x ? { display: true, text: x, color: '#8990AC' } : undefined },
      y: { grid: { color: '#EEF0F6' }, border: { display: false }, ticks: { color: '#8990AC', font: { family: 'Figtree' } }, title: y ? { display: true, text: y, color: '#8990AC' } : undefined },
    },
  };
}

// ---------- Lecture des fichiers .fit ----------
async function readFit(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const stream = Stream.fromByteArray(buf);
  if (!Decoder.isFIT(stream)) throw new Error(`${file.name} n’est pas un fichier .fit valide.`);
  const dec = new Decoder(stream);
  const { messages, errors } = dec.read({ convertDateTimesToDates: true });
  if (errors.length && !(messages.recordMesgs || []).length) throw new Error(`${file.name} : ${errors[0].message}`);
  return E.seriesFromFit(messages);
}
const pack = s => ({ alt: s.alt.map(v => Math.round(v * 10) / 10), hr: s.hr.map(v => v == null ? null : Math.round(v)), dist: s.dist.map(v => v == null ? null : Math.round(v)) });
const unpack = p => ({ t: p.alt.map((_, i) => i), alt: p.alt, hr: p.hr, dist: p.dist || p.alt.map(() => null) });

function effortFromSeries(series, minutes, fileName) {
  const w = E.bestWindow(series, minutes);
  return { minutes, fileName, ...w, dplusAuto: w.dplus, edited: false, series: pack(series) };
}

// ---------- Vue test ----------
function newDraft(aid) {
  return { athlete_id: aid, test_date: new Date().toISOString().slice(0, 10), location: DEFAULTS.location, slope_test_pct: DEFAULTS.slope, threshold_pct: DEFAULTS.threshold, efforts: [], hr_calibration: null, notes: '' };
}
function compute(d) {
  const ef = d.efforts.filter(e => e.dplus > 0);
  if (ef.length < 2) return null;
  try {
    const r = E.fitCriticalSpeed(ef.map(e => ({ t_h: e.minutes / 60, dplus: e.dplus })));
    r.zones = E.zones(r.vc, d.threshold_pct);
    r.slope_test_pct = d.slope_test_pct;
    r.threshold_pct = d.threshold_pct;
    const hc = d.hr_calibration;
    const hrA = hc?.manualA || hc?.blockA?.hrLast5, hrB = hc?.manualB || hc?.blockB?.hrLast5;
    r.hr = hrA && hrB ? { a: Math.round(hrA), b: Math.round(hrB) } : null;
    return r;
  } catch { return null; }
}

function viewTest(aid, tid) {
  const a = S.athletes.find(x => x.id === aid);
  if (!a) return viewEmpty();
  renderSide();
  if (!S.draft || S.draft._key !== (tid || 'new:' + aid)) {
    const saved = tid ? S.tests.find(t => t.id === tid) : null;
    if (tid && !saved) return viewAthlete(aid);
    S.draft = saved ? structuredClone(saved) : newDraft(aid);
    S.draft._key = tid || 'new:' + aid;
    S.viewSlope = null;
  }
  const d = S.draft;
  $('#view').innerHTML = `
    <a href="#/athlete/${aid}" class="link back">${esc(fullName(a))}</a>
    <div class="view-head"><div><h1>${tid ? 'Test du ' + fmtDate(d.test_date) : 'Nouveau test'}</h1>
      <div class="sub">Protocole 9 · 6 · 3 min en côte</div></div>
      <div class="head-actions">${tid ? '<button class="btn btn-ghost" id="btn-pdf">Compte rendu PDF</button>' : ''}</div></div>

    <div class="panel">
      <h2>Fichiers du test</h2>
      <p class="hint">Glisse les trois fichiers .fit (un par effort). L’appli retient, dans chaque fichier, la fenêtre de 9, 6 ou 3 min qui a le plus grand D+.</p>
      <label class="drop" id="drop" tabindex="0"><input type="file" id="fit-input" accept=".fit" multiple hidden>
        <strong>Déposer les fichiers .fit</strong><span>ou cliquer pour les choisir</span></label>
      <div class="efforts" id="efforts"></div>
    </div>

    <div class="panel">
      <h2>Réglages du test</h2>
      <div class="form-row" style="margin-top:1rem">
        <label>Date<input type="date" id="f-date" value="${esc(d.test_date)}"></label>
        <label>Côte<input type="text" id="f-loc" value="${esc(d.location)}"></label>
        <label>Pente de la côte (%)<input type="number" id="f-slope" step="0.5" min="3" max="50" value="${d.slope_test_pct ?? ''}"></label>
        <label>Limite Z1 / Z2 (% VC)<input type="number" id="f-thr" step="0.5" min="70" max="95" value="${d.threshold_pct}"></label>
      </div>
    </div>

    <div id="results"></div>

    <div class="panel">
      <h2>Calibration de la fréquence cardiaque</h2>
      <p class="hint">Facultatif. Fichier .fit de la séance 2 × 10 min (bloc A à 80 % et bloc B à 95 % de la VCasc). La FC moyenne des 5 dernières minutes de chaque bloc donne les limites des zones.</p>
      <div id="hr-cal"></div>
    </div>

    <div class="panel"><h2>Notes</h2><textarea id="f-notes" rows="3" style="margin-top:.8rem" placeholder="Météo, état du terrain, sensations…">${esc(d.notes)}</textarea></div>

    <div class="save-bar">
      ${tid ? '<button class="btn btn-ghost" id="btn-del" style="background:#fff">Supprimer</button>' : ''}
      <button class="btn btn-primary" id="btn-save">${tid ? 'Enregistrer les modifications' : 'Enregistrer le test'}</button>
    </div>
    <p class="refs">Méthode : modèle linéaire D+ = VCasc × t + D'asc (Lipková et al., 2025) · zones à 3 domaines, limite Z1/Z2 à 82 % de la VC (Hunter et al., 2024) · dépendance de la vitesse ascensionnelle à la pente (Hingrand et al., 2023) · correction de pente par l’équation de coût énergétique de Minetti et al. (2002). La correction de pente est une estimation : à recouper avec la FC et les sensations sur les pentes très différentes de la côte test.</p>`;

  const input = $('#fit-input'), drop = $('#drop');
  input.onchange = () => addFiles([...input.files]);
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles([...e.dataTransfer.files]));

  $('#f-date').onchange = e => d.test_date = e.target.value;
  $('#f-loc').oninput = e => d.location = e.target.value;
  $('#f-slope').oninput = e => { d.slope_test_pct = parseFloat(e.target.value) || null; S.viewSlope = null; renderResults(); };
  $('#f-thr').oninput = e => { d.threshold_pct = parseFloat(e.target.value) || DEFAULTS.threshold; renderResults(); };
  $('#f-notes').oninput = e => d.notes = e.target.value;
  $('#btn-save').onclick = saveTest;
  if ($('#btn-del')) $('#btn-del').onclick = deleteTest;
  if ($('#btn-pdf')) $('#btn-pdf').onclick = () => makePdf(a);

  renderEfforts(); renderResults(); renderHrCal();
}

async function addFiles(files) {
  const d = S.draft;
  for (const f of files.filter(f => /\.fit$/i.test(f.name))) {
    try {
      const s = await readFit(f);
      const taken = d.efforts.map(e => e.minutes);
      let m = E.guessDuration(s);
      if (m == null) throw new Error(`${f.name} dure moins de 3 min.`);
      if (taken.includes(m)) { const free = E.PROTOCOL_DURATIONS.filter(x => !taken.includes(x) && x <= s.t.length / 60 + .25); if (free.length) m = free[0]; }
      d.efforts = d.efforts.filter(e => e.minutes !== m);
      d.efforts.push(effortFromSeries(s, m, f.name));
      if (!d.slope_test_pct && d.efforts.at(-1).slopePct) d.slope_test_pct = Math.round(d.efforts.at(-1).slopePct * 2) / 2;
    } catch (e) { toast(e.message, true); }
  }
  d.efforts.sort((x, y) => y.minutes - x.minutes);
  renderEfforts(); renderResults(); renderHrCal();
}

function renderEfforts() {
  const d = S.draft, box = $('#efforts');
  S.charts = S.charts.filter(c => { if (c.canvas?.dataset.mini) { c.destroy(); return false; } return true; });
  box.innerHTML = E.PROTOCOL_DURATIONS.map(m => {
    const e = d.efforts.find(x => x.minutes === m);
    if (!e) return `<div class="effort missing"><div><div class="effort-dur" style="color:var(--line)">${m} min</div>Fichier manquant</div></div>`;
    return `<div class="effort" data-m="${m}">
      <button class="remove" title="Retirer ce fichier" aria-label="Retirer l’effort de ${m} min" data-rm="${m}">×</button>
      <div class="effort-top"><select class="dur-sel" data-m="${m}" aria-label="Durée de l’effort" style="width:auto;border:0;padding:0;font-family:var(--display);font-size:1.6rem;font-weight:600;background:none">
        ${E.PROTOCOL_DURATIONS.map(x => `<option value="${x}" ${x === m ? 'selected' : ''}>${x} min</option>`).join('')}</select>
        <span class="effort-file" title="${esc(e.fileName)}">${esc(e.fileName || '')}</span></div>
      <canvas data-mini="1" id="mini-${m}"></canvas>
      <div class="effort-stats">
        <div><div class="k">D+ (m)</div><input type="number" step="0.1" value="${Math.round(e.dplus * 10) / 10}" data-dp="${m}" aria-label="D+ de l’effort de ${m} min"></div>
        <div><div class="k">V. asc.</div><div class="v">${fmt(e.dplus / (m / 60))} <small class="muted">m/h</small></div></div>
        <div><div class="k">FC moy.</div><div class="v">${fmt(e.hrMean)}</div></div>
      </div>
      ${e.edited ? `<div class="tag">D+ corrigé à la main (auto : ${fmt(e.dplusAuto, 1)} m)</div>` : ''}
    </div>`;
  }).join('');
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { d.efforts = d.efforts.filter(e => e.minutes !== +b.dataset.rm); renderEfforts(); renderResults(); renderHrCal(); });
  box.querySelectorAll('[data-dp]').forEach(i => i.onchange = () => {
    const e = d.efforts.find(x => x.minutes === +i.dataset.dp); const v = parseFloat(i.value);
    if (!(v > 0)) { i.value = e.dplus; return; }
    e.dplus = v; e.edited = Math.abs(v - e.dplusAuto) > 0.05; renderEfforts(); renderResults(); renderHrCal();
  });
  box.querySelectorAll('.dur-sel').forEach(s => s.onchange = () => {
    const from = +s.dataset.m, to = +s.value;
    const e = d.efforts.find(x => x.minutes === from), other = d.efforts.find(x => x.minutes === to);
    try {
      const ne = effortFromSeries(unpack(e.series), to, e.fileName);
      d.efforts = d.efforts.filter(x => x !== e && x !== other);
      d.efforts.push(ne);
      if (other) d.efforts.push(effortFromSeries(unpack(other.series), from, other.fileName));
      d.efforts.sort((x, y) => y.minutes - x.minutes);
    } catch (err) { toast(err.message, true); }
    renderEfforts(); renderResults(); renderHrCal();
  });
  for (const e of d.efforts) {
    const c = $(`#mini-${e.minutes}`); if (!c) continue;
    const step = Math.max(1, Math.round(e.series.alt.length / 160));
    const idx = e.series.alt.map((_, i) => i).filter(i => i % step === 0);
    S.charts.push(new Chart(c, {
      type: 'line',
      data: { labels: idx, datasets: [
        { data: idx.map(i => e.series.alt[i]), borderColor: '#B5BBD0', borderWidth: 1.5, pointRadius: 0, tension: .3 },
        { data: idx.map(i => i >= e.i0 && i <= e.i1 ? e.series.alt[i] : null), borderColor: '#E63E50', backgroundColor: 'rgba(230,62,80,.08)', fill: 'start', borderWidth: 2.2, pointRadius: 0, tension: .3 },
      ] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { display: false }, y: { display: false } } },
    }));
  }
}

// Élément signature : la rampe des zones, inclinée selon la pente choisie
function rampSVG(zs, slopePct, vc) {
  const W = 680, H = 250, x0 = 18, base = 236, len = W - 36;
  const vmin = vc * 0.5, vmax = vc * 1.25;
  const rise = Math.min(0.42, Math.max(0.08, slopePct / 100 * 1.7));
  const X = v => x0 + (Math.min(Math.max(v, vmin), vmax) - vmin) / (vmax - vmin) * len;
  const Y = x => base - (x - x0) * rise;
  const bands = zs.map(z => {
    const xa = X(Math.max(z.from, vmin)), xb = X(Math.min(z.to, vmax));
    return `<path class="band" fill="${ZHEX[z.id]}" d="M ${xa} ${base} L ${xa} ${Y(xa)} L ${xb} ${Y(xb)} L ${xb} ${base} Z"/>`;
  }).join('');
  const marks = [zs[0].to, zs[1].to].map((v, k) => {
    const x = X(v), y = Y(x);
    return `<line x1="${x}" y1="${y - 4}" x2="${x}" y2="${y - 30}" stroke="#1E2D6E" stroke-width="1.5"/>
      <text x="${x}" y="${y - 38}" text-anchor="middle" font-family="Outfit, Futura, system-ui, sans-serif" font-size="19" font-weight="600" fill="#1E2D6E">${fmt(v)}</text>
      <text x="${x}" y="${y - 60}" text-anchor="middle" font-family="Figtree, system-ui, sans-serif" font-size="12.5" fill="#8990AC">${k ? 'VC' : 'Z1 | Z2'}</text>`;
  }).join('');
  return `<svg class="ramp" viewBox="0 0 ${W} ${H}" role="img" aria-label="Zones de vitesse ascensionnelle sur une pente de ${fmt(slopePct, 1)} %">
    <path d="M ${x0} ${base} L ${x0 + len} ${base}" stroke="#E3E6EF" stroke-width="2"/>${bands}${marks}
    <text x="${x0 + len}" y="${base - 6}" text-anchor="end" font-family="Figtree, system-ui, sans-serif" font-size="12.5" fill="#fff" opacity=".9">m/h</text></svg>`;
}

function contoursSVG(e) {
  const alt = e?.series?.alt?.slice(e.i0, e.i1 + 1);
  if (!alt || alt.length < 10) return '';
  const mn = Math.min(...alt), mx = Math.max(...alt), n = alt.length;
  let paths = '';
  for (let k = 0; k < 9; k++) {
    const pts = [];
    for (let i = 0; i < n; i += Math.ceil(n / 120)) {
      const x = i / (n - 1) * 1000, y = 420 - (alt[i] - mn) / (mx - mn || 1) * 300 - k * 34 + Math.sin(i / 40 + k) * 6;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    paths += `<polyline points="${pts.join(' ')}" fill="none" stroke="#fff" stroke-width="1.2"/>`;
  }
  return `<svg class="contours" viewBox="0 0 1000 440" preserveAspectRatio="none">${paths}</svg>`;
}

function renderResults() {
  const d = S.draft, box = $('#results'); if (!box) return;
  S.charts = S.charts.filter(c => { if (c.canvas?.id === 'reg') { c.destroy(); return false; } return true; });
  const r = compute(d);
  if (!r) { box.innerHTML = d.efforts.length ? `<div class="panel" style="margin-top:1.4rem"><p class="hint" style="margin:0">Ajoute au moins un deuxième effort pour calculer la VC ascensionnelle.</p></div>` : ''; return; }
  const test = d.slope_test_pct || DEFAULTS.slope;
  const vs = S.viewSlope ?? test;
  const f = E.slopeFactor(test, vs);
  const zs = E.zones(r.vc, d.threshold_pct, f);
  const hz = r.hr ? E.hrZones(r.hr.a, r.hr.b) : null;
  const chips = [...new Set([...SLOPES, test])].sort((a, b) => a - b);
  box.innerHTML = `
    <div class="hero">${contoursSVG(d.efforts[0])}
      <div><div class="hero-label">Vitesse critique ascensionnelle · pente de ${fmt(test, 1)} %</div>
        <div class="hero-value">${fmt(r.vc)}<small>m/h</small></div></div>
      <div class="hero-side">
        <div><div class="v">${fmt(r.dprime)} m</div><div class="k">D'asc, réserve au-dessus de la VC</div></div>
        <div><span class="pill ${r.quality.level}">${esc(r.quality.label)}</span>
          <div class="quality-msg">${esc(r.quality.msg)}${r.seVcPct != null ? ` (VC ±${fmt(r.seVcPct, 1)} %, D' ±${fmt(r.seDpPct, 0)} %)` : ''}</div></div>
      </div>
    </div>
    <div class="grid-2" style="margin-top:1.4rem">
      <div class="panel">
        <h2>Zones d’intensité</h2>
        <p class="hint">Choisis la pente de la séance : les zones sont corrigées par rapport à la côte du test.</p>
        <div class="slope-chips">${chips.map(p => `<button class="chip ${p === vs ? 'active' : ''} ${p === test ? 'test' : ''}" data-s="${p}">${fmt(p, p % 1 ? 1 : 0)} %</button>`).join('')}</div>
        <div class="ramp-wrap">${rampSVG(zs, vs, r.vc * f)}</div>
        <div class="zone-list">${zs.map((z, k) => `<div class="zone">
          <span class="sw" style="background:${ZCOL[z.id]}"></span>
          <span class="zn">${z.id} · ${z.name}<small>${['Endurance, sorties longues, allure ultra', 'Tempo et seuil en côte (haut de zone pour le seuil)', 'Fractionné court, dosé avec le D\'asc'][k]}</small></span>
          <span class="zv">${k === 0 ? '< ' + fmt(z.to) : k === 1 ? fmt(z.from) + ' – ' + fmt(z.to) : '> ' + fmt(z.from)} <small class="muted">m/h</small></span>
          <span class="zh ${hz ? '' : 'none'}">${hz ? (k === 0 ? '< ' + hz[0].to : k === 1 ? hz[1].from + ' – ' + hz[1].to : 'à la vitesse') + (k < 2 ? ' bpm' : '') : (k === 0 ? 'FC : calibration' : '')}</span>
        </div>`).join('')}</div>
        ${f !== 1 ? `<p class="hint" style="margin:.8rem 0 0">Coefficient de pente : × ${fmt(f, 2)} (Minetti et al., 2002).</p>` : ''}
      </div>
      <div class="panel">
        <h2>Relation D+ – temps</h2>
        <p class="hint">Pente de la droite = VCasc, ordonnée à l’origine = D'asc.${r.n > 2 ? ' Avec 3 points, le R² est presque toujours très proche de 1 : l’erreur-type (voyant de qualité) est plus parlante.' : ' Avec 2 efforts, la droite passe forcément par les deux points : pas de R².'}</p>
        <div class="chart-box"><canvas id="reg"></canvas></div>
        <h2 style="margin-top:1.4rem">Temps limite au-dessus de la VC</h2>
        <div class="tlim"><input type="number" id="tlim-v" value="${Math.round(r.vc * 1.15 / 10) * 10}" step="10" aria-label="Vitesse ascensionnelle visée en m/h"><span class="muted">m/h sur la côte test</span>
          <span class="tlim-out" id="tlim-out"></span></div>
      </div>
    </div>`;
  box.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { S.viewSlope = parseFloat(b.dataset.s); renderResults(); });
  const upd = () => { const v = parseFloat($('#tlim-v').value); const t = E.timeLimitMin(r.vc, r.dprime, v); $('#tlim-out').textContent = !isFinite(t) ? 'sous la VC : tenable longtemps' : `≈ ${fmt(t, 1)} min`; };
  $('#tlim-v').oninput = upd; upd();
  const pts = d.efforts.filter(e => e.dplus > 0).map(e => ({ x: e.minutes, y: e.dplus }));
  S.charts.push(new Chart($('#reg'), {
    type: 'scatter',
    data: { datasets: [
      { type: 'line', data: [{ x: 0, y: r.dprime }, { x: 10, y: r.dprime + r.vc / 6 }], borderColor: '#1E2D6E', borderWidth: 2, pointRadius: 0 },
      { data: pts, backgroundColor: '#E63E50', pointRadius: 7, pointHoverRadius: 9 },
    ] },
    plugins: [{ id: 'equation', afterDraw(c) {
      const { ctx, chartArea: a } = c;
      const lines = [`D+ = ${fmt(r.vc / 60, 2)} × t + ${fmt(r.dprime, 1)}   (t en min)`, r.n > 2 ? `R² = ${fmt(r.r2, 4)}` : 'R² : non calculable (2 points)'];
      ctx.save();
      const w = Math.max(...lines.map(l => { ctx.font = '600 13px Outfit, system-ui, sans-serif'; return ctx.measureText(l).width; })) + 22;
      ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.strokeStyle = '#E3E6EF';
      ctx.beginPath(); ctx.roundRect(a.left + 10, a.top + 6, w, 46, 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1E2D6E'; ctx.textBaseline = 'top';
      ctx.font = '600 13px Outfit, system-ui, sans-serif'; ctx.fillText(lines[0], a.left + 21, a.top + 13);
      ctx.font = '500 12.5px Figtree, system-ui, sans-serif'; ctx.fillStyle = r.n > 2 ? '#1E2D6E' : '#8990AC'; ctx.fillText(lines[1], a.left + 21, a.top + 32);
      ctx.restore();
    } }],
    options: { ...baseChartOpts({ x: 'Durée (min)', y: 'D+ (m)' }), scales: { ...baseChartOpts({ x: 'Durée (min)', y: 'D+ (m)' }).scales, x: { ...baseChartOpts({ x: 'Durée (min)' }).scales.x, type: 'linear', min: 0, max: 10 }, y: { ...baseChartOpts({ y: 'D+ (m)' }).scales.y, min: 0 } } },
  }));
}

function renderHrCal() {
  const d = S.draft, box = $('#hr-cal'); if (!box) return;
  const r = compute(d), hc = d.hr_calibration;
  box.innerHTML = `
    ${r ? `<label class="drop" id="drop-hr" style="padding:1.2rem" tabindex="0"><input type="file" id="hr-input" accept=".fit" hidden>
      <strong style="font-size:1rem">${hc?.fileName ? esc(hc.fileName) : 'Déposer le fichier de la séance de calibration'}</strong>
      <span>Cibles : bloc A ${fmt(r.vc * 0.8)} m/h · bloc B ${fmt(r.vc * 0.95)} m/h (10 min chacun)</span></label>` : '<p class="hint" style="margin:0">Disponible une fois la VC calculée.</p>'}
    ${r ? `<div class="form-row" style="margin-top:1rem;grid-template-columns:1fr 1fr">
      <label>FC bloc A (bpm)${hc?.blockA ? ` <span class="muted">détecté à ${fmt(hc.blockA.vasc)} m/h${hc.blockA.ok ? '' : ' — à vérifier'}</span>` : ''}
        <input type="number" id="hr-a" value="${hc?.manualA ?? (hc?.blockA?.hrLast5 ? Math.round(hc.blockA.hrLast5) : '')}" placeholder="ex. 148"></label>
      <label>FC bloc B (bpm)${hc?.blockB ? ` <span class="muted">détecté à ${fmt(hc.blockB.vasc)} m/h${hc.blockB.ok ? '' : ' — à vérifier'}</span>` : ''}
        <input type="number" id="hr-b" value="${hc?.manualB ?? (hc?.blockB?.hrLast5 ? Math.round(hc.blockB.hrLast5) : '')}" placeholder="ex. 167"></label>
    </div><p class="hint" style="margin:.6rem 0 0">Tu peux aussi saisir directement les FC issues d’un test lactate.</p>` : ''}`;
  if (!r) return;
  const inp = $('#hr-input'), drop = $('#drop-hr');
  inp.onchange = () => calFile(inp.files[0]);
  drop.onkeydown = e => { if (e.key === 'Enter') inp.click(); };
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => calFile(e.dataTransfer.files[0]));
  const setHr = (k, v) => { d.hr_calibration = d.hr_calibration || {}; d.hr_calibration[k] = parseFloat(v) || null; renderResults(); };
  $('#hr-a').onchange = e => setHr('manualA', e.target.value);
  $('#hr-b').onchange = e => setHr('manualB', e.target.value);
  async function calFile(f) {
    if (!f) return;
    try {
      const s = await readFit(f);
      const A = E.findSteadyBlock(s, r.vc * 0.8), B = E.findSteadyBlock(s, r.vc * 0.95);
      if (!A || !B) throw new Error('Séance trop courte pour y trouver deux blocs de 10 min.');
      const strip = b => ({ vasc: b.vasc, hrLast5: b.hrLast5, ok: b.ok, i0: b.i0, i1: b.i1 });
      d.hr_calibration = { fileName: f.name, blockA: strip(A), blockB: strip(B), manualA: null, manualB: null };
      if (!A.ok || !B.ok) toast('Un des blocs n’a pas été couru à la vitesse cible : vérifie les FC proposées.', true);
      renderHrCal(); renderResults();
    } catch (e) { toast(e.message, true); }
  }
}

// ---------- Enregistrement ----------
async function saveTest() {
  const d = S.draft, r = compute(d);
  if (!d.efforts.length) return toast('Ajoute au moins les fichiers du test avant d’enregistrer.', true);
  const row = {
    athlete_id: d.athlete_id, test_date: d.test_date, location: d.location, protocol: '9-6-3',
    slope_test_pct: d.slope_test_pct, threshold_pct: d.threshold_pct, efforts: d.efforts,
    results: r ? { vc: r.vc, dprime: r.dprime, n: r.n, r2: r.r2, seVcPct: r.seVcPct, seDpPct: r.seDpPct, quality: r.quality, zones: r.zones.map(z => ({ ...z, to: isFinite(z.to) ? z.to : null })), hr: r.hr, threshold_pct: d.threshold_pct, slope_test_pct: d.slope_test_pct } : null,
    hr_calibration: d.hr_calibration, notes: d.notes || null,
  };
  $('#btn-save').disabled = true;
  try {
    let res;
    if (d.id) res = await run('Test', () => sb.from('vc_tests').update(row).eq('id', d.id).select().single());
    else res = await run('Test', () => sb.from('vc_tests').insert(row).select().single());
    S.tests = S.tests.filter(t => t.id !== res.data.id); S.tests.push(res.data);
    S.tests.sort((a, b) => b.test_date.localeCompare(a.test_date));
    toast('Test enregistré dans le cloud');
    S.draft = null; renderSide();
    go(`#/athlete/${row.athlete_id}/${res.data.id}`);
  } catch { $('#btn-save').disabled = false; }
}
async function deleteTest() {
  const d = S.draft;
  if (!await confirmModal('Supprimer ce test ?', 'Le test sera retiré de la liste. Il reste récupérable dans la base.')) return;
  await run('Suppression', () => sb.from('vc_tests').update({ deleted_at: new Date().toISOString() }).eq('id', d.id));
  S.tests = S.tests.filter(t => t.id !== d.id); S.draft = null;
  go(`#/athlete/${d.athlete_id}`);
}

// ---------- PDF ----------
async function makePdf(a) {
  const d = S.draft, r = compute(d);
  if (!r) return toast('Il faut au moins deux efforts pour le compte rendu.', true);
  const reg = $('#reg');
  const test = d.slope_test_pct || DEFAULTS.slope;
  const slopes = [...new Set([...SLOPES, test])].sort((x, y) => x - y).map(p => {
    const z = E.zones(r.vc, d.threshold_pct, E.slopeFactor(test, p));
    return { p, z1: z[0].to, vc: z[1].to, test: p === test };
  });
  await buildPdf({ athlete: fullName(a), d, r, slopes, hz: r.hr ? E.hrZones(r.hr.a, r.hr.b) : null, chart: reg?.toDataURL('image/png', 1), fmt, fmtDate });
}

// ---------- Sauvegarde de secours ----------
$('#btn-export').addEventListener('click', async () => {
  const [a, t] = await Promise.all([sb.from('vc_athletes').select('*'), sb.from('vc_tests').select('*')]);
  if (a.error || t.error) return toast('Export impossible : base inaccessible.', true);
  const blob = new Blob([JSON.stringify({ app: 'vc-ascensionnelle', version: 1, exported_at: new Date().toISOString(), athletes: a.data, tests: t.data }, null, 1)], { type: 'application/json' });
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
  link.download = `VC-ascensionnelle-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`; link.click();
  localStorage.setItem(BACKUP_KEY, Date.now()); backupBanner();
  toast('Sauvegarde téléchargée');
});
$('#import-file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.app !== 'vc-ascensionnelle') throw new Error('Ce fichier ne vient pas de cette appli.');
    if (!await confirmModal('Importer la sauvegarde ?', `${j.athletes.length} athlètes et ${j.tests.length} tests. Les éléments déjà présents sont mis à jour, rien n’est supprimé.`, 'Importer')) return;
    const me = S.user.id;
    await run('Import', () => sb.from('vc_athletes').upsert(j.athletes.map(x => ({ ...x, coach_id: me }))));
    await run('Import', () => sb.from('vc_tests').upsert(j.tests.map(x => ({ ...x, coach_id: me }))));
    await loadAll(); route(); toast('Import terminé');
  } catch (err) { toast(err.message, true); }
  e.target.value = '';
});
function backupBanner() {
  const last = +localStorage.getItem(BACKUP_KEY) || 0, b = $('#backup-banner');
  const due = S.tests.length && Date.now() - last > 30 * 864e5;
  b.hidden = !due;
  if (due) {
    b.innerHTML = `<span>${last ? 'Ta dernière sauvegarde de secours date de plus d’un mois.' : 'Tu n’as encore jamais téléchargé de sauvegarde de secours.'} Tes données sont dans le cloud ; ce fichier est une sécurité en plus.</span><button class="btn btn-ghost" id="bb-go">Télécharger</button>`;
    $('#bb-go').onclick = () => $('#btn-export').click();
  }
}

boot();
