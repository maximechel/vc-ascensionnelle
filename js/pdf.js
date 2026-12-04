// Compte rendu PDF — Ruthène Coach'in
const NAVY = [30, 45, 110], RED = [230, 62, 80], MUTED = [137, 144, 172], LINE = [227, 230, 239];
const ZC = { Z1: [46, 154, 136], Z2: [239, 162, 58], Z3: [230, 62, 80] };

async function dataUrl(src) {
  const b = await (await fetch(src)).blob();
  return new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
}

export async function buildPdf({ athlete, d, r, slopes, hz, chart, fmt: fmt0, fmtDate }) {
  const fmt = (...a) => fmt0(...a).replace(/[\u202f\u00a0]/g, ' ');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 16;
  const logo = await dataUrl('assets/logo.png');
  const txt = (s, x, y, o = {}) => { doc.setFont('helvetica', o.bold ? 'bold' : 'normal'); doc.setFontSize(o.size || 10); doc.setTextColor(...(o.color || NAVY)); doc.text(String(s), x, y, { align: o.align || 'left' }); };

  // En-tête
  doc.addImage(logo, 'PNG', M, 12, 46, 17.4);
  txt('Test de vitesse critique ascensionnelle', W - M, 19, { align: 'right', size: 11, bold: true });
  txt(`${fmtDate(d.test_date)} - ${d.location || ''}`, W - M, 25, { align: 'right', size: 9, color: MUTED });
  txt(athlete, M, 44, { size: 22, bold: true });
  txt(`Protocole 9 - 6 - 3 min en côte - pente de la côte : ${fmt(d.slope_test_pct, 1)} %`, M, 51, { size: 9.5, color: MUTED });

  // Bandeau résultat
  doc.setFillColor(...NAVY); doc.roundedRect(M, 57, W - 2 * M, 34, 4, 4, 'F');
  txt('VC ascensionnelle', M + 8, 66, { size: 9, color: [200, 205, 225] });
  txt(`${fmt(r.vc)} m/h`, M + 8, 83, { size: 30, color: [255, 255, 255] });
  txt("D'asc (réserve au-dessus de la VC)", 112, 66, { size: 9, color: [200, 205, 225] });
  txt(`${fmt(r.dprime)} m`, 112, 77, { size: 16, color: [255, 255, 255] });
  const ql = { good: [126, 227, 210], warn: [255, 201, 112], bad: [255, 140, 152] }[r.quality.level];
  txt(`Qualité : ${r.quality.label}${r.seVcPct != null ? ` (VC ±${fmt(r.seVcPct, 1)} %, R² = ${fmt(r.r2, 4)})` : ''}`, 112, 86, { size: 9, color: ql, bold: true });

  // Zones
  let y = 104;
  txt(`Zones d'intensité sur la côte du test (${fmt(d.slope_test_pct, 1)} %)`, M, y, { size: 12, bold: true });
  y += 4;
  const zs = r.zones, labels = ['Endurance, sorties longues, allure ultra', 'Tempo et seuil en côte', "Fractionné court, dosé avec le D'asc"];
  zs.forEach((z, k) => {
    y += 10;
    doc.setFillColor(...ZC[z.id]); doc.roundedRect(M, y - 5, 3, 7, 1, 1, 'F');
    txt(`${z.id} - ${z.name}`, M + 6, y, { size: 11, bold: true });
    txt(labels[k], M + 6, y + 4.2, { size: 8, color: MUTED });
    const range = k === 0 ? `< ${fmt(z.to)} m/h` : k === 1 ? `${fmt(z.from)} - ${fmt(z.to)} m/h` : `> ${fmt(z.from)} m/h`;
    txt(range, 140, y, { size: 11, align: 'right' });
    const h = hz ? (k === 0 ? `< ${hz[0].to} bpm` : k === 1 ? `${hz[1].from} - ${hz[1].to} bpm` : 'à la vitesse') : (k === 0 ? 'FC : non calibrée' : '');
    txt(h, W - M, y, { size: 10, align: 'right', color: hz ? NAVY : MUTED });
    doc.setDrawColor(...LINE); doc.line(M, y + 6.5, W - M, y + 6.5);
  });

  // Correction de pente
  y += 18;
  txt('Zones selon la pente de la séance', M, y, { size: 12, bold: true });
  txt('Correction par le coût énergétique de la pente (Minetti et al., 2002). Estimation à recouper avec la FC.', M, y + 5, { size: 8, color: MUTED });
  y += 13;
  txt('Pente', M, y, { size: 8.5, color: MUTED }); txt('Z1 jusqu\'à', 70, y, { size: 8.5, color: MUTED, align: 'right' }); txt('Z2 jusqu\'à (VC)', 105, y, { size: 8.5, color: MUTED, align: 'right' });
  slopes.forEach(s => {
    y += 6.5;
    txt(`${fmt(s.p, s.p % 1 ? 1 : 0)} %${s.test ? '  (côte test)' : ''}`, M, y, { size: 10, bold: s.test });
    txt(`${fmt(s.z1)} m/h`, 70, y, { size: 10, align: 'right', bold: s.test });
    txt(`${fmt(s.vc)} m/h`, 105, y, { size: 10, align: 'right', bold: s.test });
  });
  if (chart) doc.addImage(chart, 'PNG', 115, y - slopes.length * 6.5 - 6, 79, 50);

  // Efforts
  y += 14;
  txt('Efforts retenus', M, y, { size: 12, bold: true });
  y += 7;
  ['Durée', 'D+', 'Vitesse asc.', 'FC moyenne', 'Fichier'].forEach((h, i) => txt(h, [M, 45, 75, 105, 125][i], y, { size: 8.5, color: MUTED }));
  d.efforts.forEach(e => {
    y += 6.5;
    txt(`${e.minutes} min`, M, y, { size: 10 });
    txt(`${fmt(e.dplus, 1)} m${e.edited ? ' *' : ''}`, 45, y, { size: 10 });
    txt(`${fmt(e.dplus / (e.minutes / 60))} m/h`, 75, y, { size: 10 });
    txt(e.hrMean ? `${fmt(e.hrMean)} bpm` : '-', 105, y, { size: 10 });
    txt((e.fileName || '').slice(0, 40), 125, y, { size: 8, color: MUTED });
  });
  if (d.efforts.some(e => e.edited)) { y += 5; txt('* D+ corrigé manuellement (repère au sol).', M, y, { size: 7.5, color: MUTED }); }
  if (d.notes) { y += 9; txt('Notes', M, y, { size: 10, bold: true }); const lines = doc.splitTextToSize(d.notes, W - 2 * M); txt(lines.slice(0, 4).join('\n'), M, y + 5, { size: 9 }); }

  // Pied de page
  const fy = 270;
  doc.setDrawColor(...LINE); doc.line(M, fy, W - M, fy);
  const refs = "Méthode : D+ = VCasc x t + D'asc (Lipková et al., 2025, Front Sports Act Living) ; zones à 3 domaines, limite Z1/Z2 à "
    + `${fmt(d.threshold_pct, 1)} % de la VC (Hunter et al., 2024, IJSPP) ; effet de la pente sur la vitesse ascensionnelle (Hingrand et al., 2023, JSCR) ; correction de pente (Minetti et al., 2002, J Appl Physiol).`;
  txt(doc.splitTextToSize(refs, W - 2 * M).join('\n'), M, fy + 5, { size: 7, color: MUTED });
  txt("Maxime Chelda - Préparation physique & sciences du sport - Ruthène Coach'in", M, fy + 17, { size: 8, bold: true });
  txt('294 avenue de Vabre, 12850 Onet-le-Château - 06 32 19 57 79 - ruthene-coachin.fr', M, fy + 21.5, { size: 8, color: MUTED });

  doc.save(`VC-ascensionnelle_${athlete.replace(/\s+/g, '-')}_${d.test_date}.pdf`);
}
