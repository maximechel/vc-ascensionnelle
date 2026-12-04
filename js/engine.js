// Moteur de calcul — VC ascensionnelle (Ruthène Coach'in)
// Indépendant de l'interface : utilisable dans le navigateur et sous Node.

export const PROTOCOL_DURATIONS = [9, 6, 3]; // minutes

// ---------- Lecture des messages FIT décodés ----------
// messages = sortie de new Decoder(stream).read().messages (SDK Garmin)
export function seriesFromFit(messages) {
  const recs = (messages.recordMesgs || []).filter(r => r.timestamp);
  if (!recs.length) throw new Error("Aucun point d'enregistrement dans ce fichier.");
  const t0 = new Date(recs[0].timestamp).getTime();
  const raw = [];
  for (const r of recs) {
    const alt = r.enhancedAltitude ?? r.altitude;
    if (alt == null || !isFinite(alt)) continue;
    raw.push({
      t: (new Date(r.timestamp).getTime() - t0) / 1000,
      alt,
      hr: r.heartRate ?? null,
      dist: r.distance ?? null,
    });
  }
  if (raw.length < 30) throw new Error("Pas assez de données d'altitude (altimètre absent ?).");
  const s = resample1Hz(raw);
  const session = (messages.sessionMesgs || [])[0] || {};
  return {
    startTime: new Date(recs[0].timestamp),
    sport: session.sport || null,
    device: ((messages.fileIdMesgs || [])[0] || {}).manufacturer || null,
    ...s,
  };
}

// Rééchantillonnage à 1 Hz par interpolation linéaire (gère les enregistrements « intelligents »)
export function resample1Hz(raw) {
  const T = Math.floor(raw[raw.length - 1].t);
  const t = [], alt = [], hr = [], dist = [];
  let k = 0;
  for (let s = 0; s <= T; s++) {
    while (k < raw.length - 2 && raw[k + 1].t < s) k++;
    const a = raw[k], b = raw[Math.min(k + 1, raw.length - 1)];
    const w = b.t === a.t ? 0 : Math.min(1, Math.max(0, (s - a.t) / (b.t - a.t)));
    t.push(s);
    alt.push(a.alt + w * (b.alt - a.alt));
    hr.push(a.hr == null || b.hr == null ? (a.hr ?? b.hr) : a.hr + w * (b.hr - a.hr));
    dist.push(a.dist == null || b.dist == null ? null : a.dist + w * (b.dist - a.dist));
  }
  return { t, alt: smooth(alt, 7), altRaw: alt, hr, dist };
}

// Moyenne glissante centrée (atténue le bruit du baromètre)
export function smooth(arr, win = 7) {
  const h = Math.floor(win / 2), out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - h); j <= Math.min(arr.length - 1, i + h); j++) { s += arr[j]; n++; }
    out[i] = s / n;
  }
  return out;
}

// ---------- Détection de l'effort ----------
// Devine la durée d'effort (9, 6 ou 3 min) d'après la durée du fichier
export function guessDuration(series, durations = PROTOCOL_DURATIONS) {
  const len = series.t.length / 60;
  const ok = durations.filter(d => d <= len + 0.25).sort((a, b) => b - a);
  return ok[0] ?? null;
}

// Meilleure fenêtre de `minutes` (plus grand D+) — Hunter et al. 2023
export function bestWindow(series, minutes) {
  const d = Math.round(minutes * 60), a = series.alt;
  if (a.length <= d) {
    if (a.length < d - 15) throw new Error(`Le fichier dure moins de ${minutes} min.`);
    return windowStats(series, 0, a.length - 1, minutes);
  }
  let best = -Infinity, bi = 0;
  for (let i = 0; i + d < a.length; i++) {
    const g = a[i + d] - a[i];
    if (g > best) { best = g; bi = i; }
  }
  return windowStats(series, bi, bi + d, minutes);
}

export function windowStats(series, i0, i1, minutes) {
  const dplus = series.alt[i1] - series.alt[i0];
  const durS = series.t[i1] - series.t[i0];
  const hrs = series.hr.slice(i0, i1 + 1).filter(x => x != null);
  let hDist = null;
  if (series.dist[i0] != null && series.dist[i1] != null) hDist = series.dist[i1] - series.dist[i0];
  return {
    minutes,
    i0, i1,
    durationS: durS,
    dplus,
    vasc: dplus / (durS / 3600),
    slopePct: hDist && hDist > 20 ? (dplus / Math.sqrt(Math.max(hDist ** 2 - dplus ** 2, 1))) * 100 : null,
    hrMean: hrs.length ? hrs.reduce((p, c) => p + c, 0) / hrs.length : null,
    hrMax: hrs.length ? Math.max(...hrs) : null,
  };
}

// ---------- Modèle VC : D+ = VC·t + D' ----------
// points : [{ t_h, dplus }]
export function fitCriticalSpeed(points) {
  const n = points.length;
  if (n < 2) throw new Error('Il faut au moins 2 efforts.');
  const x = points.map(p => p.t_h), y = points.map(p => p.dplus);
  const mx = mean(x), my = mean(y);
  const sxx = x.reduce((s, xi) => s + (xi - mx) ** 2, 0);
  const sxy = x.reduce((s, xi, i) => s + (xi - mx) * (y[i] - my), 0);
  if (sxx === 0) throw new Error('Les efforts doivent avoir des durées différentes.');
  const vc = sxy / sxx, dp = my - vc * mx;
  const pred = x.map(xi => vc * xi + dp);
  const ssr = y.reduce((s, yi, i) => s + (yi - pred[i]) ** 2, 0);
  const sst = y.reduce((s, yi) => s + (yi - my) ** 2, 0);
  let seVc = null, seDp = null;
  if (n > 2) {
    const sigma = Math.sqrt(ssr / (n - 2));
    seVc = sigma / Math.sqrt(sxx);
    seDp = sigma * Math.sqrt(1 / n + mx ** 2 / sxx);
  }
  const res = {
    vc, dprime: dp, n,
    r2: sst ? 1 - ssr / sst : 1,
    seVcPct: seVc != null ? (seVc / vc) * 100 : null,
    seDpPct: seVc != null && dp ? Math.abs(seDp / dp) * 100 : null,
    residuals: y.map((yi, i) => yi - pred[i]),
  };
  res.quality = qualityOf(res);
  return res;
}

export function qualityOf(r) {
  if (r.vc <= 0 || r.dprime <= 0) return { level: 'bad', label: 'Incohérent', msg: "VC ou D' négatif : un effort n'a sans doute pas été fait à fond." };
  if (r.n < 3) return { level: 'warn', label: '2 efforts', msg: "Calcul possible, mais pas de contrôle de qualité de l'ajustement." };
  if (r.seVcPct < 5 && r.seDpPct < 10) return { level: 'good', label: 'Fiable', msg: "Erreur-type VC < 5 % et D' < 10 %." };
  if (r.seVcPct < 5) return { level: 'warn', label: "D' imprécis", msg: "VC fiable, mais D' peu précis : à interpréter avec prudence." };
  return { level: 'bad', label: 'À refaire', msg: 'Erreur-type de la VC ≥ 5 % : un effort a probablement été mal géré.' };
}

// ---------- Zones (modèle à 3 domaines — Hunter et al. 2024) ----------
export function zones(vc, thresholdPct = 82, factor = 1) {
  const z12 = vc * thresholdPct / 100 * factor, z23 = vc * factor;
  return [
    { id: 'Z1', name: 'Modéré', domain: 'Endurance', from: 0, to: z12 },
    { id: 'Z2', name: 'Lourd', domain: 'Seuil', from: z12, to: z23 },
    { id: 'Z3', name: 'Sévère', domain: 'Au-dessus de la VC', from: z23, to: Infinity },
  ];
}

// ---------- Correction de pente (Minetti et al. 2002) ----------
export function minettiCost(i) { // J·kg-1·m-1, i = tan(angle)
  return 155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6;
}
export function slopeFactor(testPct, targetPct) {
  const k = p => { const i = p / 100; return minettiCost(i) / Math.sin(Math.atan(i)); };
  if (!(testPct > 0) || !(targetPct > 0)) return 1;
  return k(testPct) / k(targetPct);
}

// ---------- Au-dessus de la VC ----------
export function timeLimitMin(vc, dprime, vasc) { // minutes
  if (vasc <= vc) return Infinity;
  return dprime / (vasc - vc) * 60;
}

// ---------- Calibration FC ----------
// Cherche, dans une séance, le bloc de `blockMin` minutes le plus proche de la vitesse cible
export function findSteadyBlock(series, targetVasc, blockMin = 10) {
  const d = blockMin * 60, a = series.alt;
  if (a.length <= d) return null;
  let best = null;
  for (let i = 0; i + d < a.length; i += 5) {
    const v = (a[i + d] - a[i]) / (d / 3600);
    // régularité : écart des 4 quarts de bloc
    const q = [0, 1, 2, 3].map(k => (a[i + (k + 1) * d / 4] - a[i + k * d / 4]) / (d / 4 / 3600));
    const cv = Math.sqrt(mean(q.map(x => (x - v) ** 2))) / Math.max(v, 1);
    const score = Math.abs(v - targetVasc) / targetVasc + cv * 0.5;
    if (!best || score < best.score) best = { i0: i, i1: i + d, vasc: v, cv, score };
  }
  if (!best) return null;
  const half = Math.floor(d / 2);
  const hrs = series.hr.slice(best.i0 + half, best.i1 + 1).filter(x => x != null);
  best.hrLast5 = hrs.length ? mean(hrs) : null;
  best.ok = Math.abs(best.vasc - targetVasc) / targetVasc < 0.08 && best.cv < 0.15;
  return best;
}

export function hrZones(hrA, hrB) {
  if (!hrA || !hrB) return null;
  return [
    { id: 'Z1', to: hrA },
    { id: 'Z2', from: hrA, to: hrB },
    { id: 'Z3', from: hrB },
  ];
}

// ---------- Utilitaires ----------
export const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
export const fmt = (x, d = 0) => x == null || !isFinite(x) ? '—' : x.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
