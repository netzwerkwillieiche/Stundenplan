// --- raumplan ---
// Der Gebaeudeplan der Schule: Etagen aus Rechtecken auf einem Kachelraster - Raeume, Flure,
// Treppen, Freizeitbereiche, Hof, Sport, Waende. Hier steht alles, was ohne Browser geht: das
// Rastern, die Wegsuche und das Zeichnen als SVG-Text. Der Editor (admin.js) und das Fenster
// (plan.js) haengen daran. Die Tests laden diese Datei in Node - deshalb kein DOM.

import { $, api, h, oops, toast } from './kern.js';

export const ARTEN = {
  raum: { name: 'Raum', farbe: '#dbe7ff', rand: '#7a9bd6' },
  flur: { name: 'Flur', farbe: '#f1f1f1', rand: '#cfcfcf' },
  treppe: { name: 'Treppe', farbe: '#ffe7b3', rand: '#d9a53a' },
  freizeit: { name: 'Freizeit', farbe: '#d9f2d9', rand: '#6fb36f' },
  hof: { name: 'Hof', farbe: '#e9f5c8', rand: '#a6c455' },
  sport: { name: 'Sport', farbe: '#fbd9d9', rand: '#d97b7b' },
  wand: { name: 'Wand', farbe: '#555', rand: '#333' },
};
export const ZUGANG = { beide: 'beide Richtungen', nur_rein: 'nur hinein', nur_raus: 'nur heraus' };
const WEG_FARBE = '#e60000';   // Weglinie und Etagenhinweise - kraeftig, sonst geht sie im Plan unter
const BEGEHBAR = new Set(['flur', 'treppe', 'freizeit', 'hof', 'sport']);
export const GRENZEN = { etagen: 12, breite: 120, hoehe: 80, felder: 400 };

const norm = s => String(s ?? '').trim().toLowerCase();

/** "213 Physik" → Nummer und Bezeichnung; null, wenn vorne kein Wort mit einer Ziffer steht. */
const zerlegt = name => {
  const m = String(name ?? '').trim().match(/^(\S+)\s+(.+)$/);
  return m && /\d/.test(m[1]) ? { nummer: m[1], bezeichnung: m[2] } : null;
};
/**
 * Meint `gesucht` diesen Raum? Im Stundenplan steht nur "213", im Plan "213 Physik" - also zaehlt
 * die Nummer allein, ebenso die Bezeichnung allein ("Mensa") und natuerlich der ganze Name.
 */
export const trifft = (name, gesucht) => {
  const g = norm(gesucht), z = zerlegt(name);
  return !!g && (norm(name) === g || (!!z && (norm(z.nummer) === g || norm(z.bezeichnung) === g)));
};

/** Leerer Plan mit einer Etage. */
export const leererPlan = () => ({ kachel: 24, etagen: [{ name: 'EG', b: 40, h: 25, felder: [] }] });

/**
 * Den Plan in Form bringen: Zahlen als Zahlen, Arten bekannt, Groessen gedeckelt. Was nicht
 * passt, fliegt raus statt zu stoeren - der Server pruefft damit, der Editor auch.
 */
export function saeubern(roh) {
  const p = roh && typeof roh === 'object' ? roh : {};
  const etagen = (Array.isArray(p.etagen) ? p.etagen : []).slice(0, GRENZEN.etagen).map((e, i) => {
    const b = Math.min(Math.max(Math.trunc(Number(e?.b) || 40), 5), GRENZEN.breite);
    const h = Math.min(Math.max(Math.trunc(Number(e?.h) || 25), 5), GRENZEN.hoehe);
    const felder = (Array.isArray(e?.felder) ? e.felder : []).slice(0, GRENZEN.felder)
      .map(f => ({
        x: Math.trunc(Number(f?.x) || 0), y: Math.trunc(Number(f?.y) || 0),
        w: Math.max(1, Math.trunc(Number(f?.w) || 1)), h: Math.max(1, Math.trunc(Number(f?.h) || 1)),
        art: f?.art in ARTEN ? f.art : 'flur',
        name: String(f?.name ?? '').trim().slice(0, 30),
        gesperrt: f?.gesperrt ? 1 : 0,
        zugang: f?.zugang in ZUGANG ? f.zugang : 'beide',
        // Eine Treppe reicht ueber so viele Etagen nach oben (0 = nur diese) - einmal gezeichnet,
        // auf jeder Etage dazwischen an derselben Stelle da.
        hoch: f?.art === 'treppe' ? Math.min(Math.max(Math.trunc(Number(f?.hoch) || 0), 0), GRENZEN.etagen - 1) : 0,
      }))
      .filter(f => f.x >= 0 && f.y >= 0 && f.x < b && f.y < h)
      .map(f => ({ ...f, w: Math.min(f.w, b - f.x), h: Math.min(f.h, h - f.y) }));
    return { name: String(e?.name ?? `Etage ${i + 1}`).trim().slice(0, 30) || `Etage ${i + 1}`, b, h, felder };
  });
  if (!etagen.length) return leererPlan();
  return { kachel: Math.min(Math.max(Math.trunc(Number(p.kachel) || 24), 10), 60), etagen };
}

/**
 * Die Felder einer Etage samt der Treppen, die von tieferen Etagen bis hierher reichen. Die
 * Kopie traegt `von` (Index der Etage, auf der sie gezeichnet ist) und ist in beide Richtungen
 * offen - die Richtung gilt nur dort, wo die Treppe gezeichnet wurde. Gezaehlt wird in Etagen,
 * nicht in Namen: wer die Etagen umsortiert, sortiert damit auch die Treppen richtig.
 */
export function felderAuf(plan, e) {
  const etagen = plan?.etagen ?? [];
  const eigene = etagen[e]?.felder ?? [];
  const kopien = [];
  for (let k = 0; k < e; k++)
    for (const f of etagen[k].felder)
      if (f.art === 'treppe' && (f.hoch ?? 0) >= e - k) kopien.push({ ...f, zugang: 'beide', von: k });
  return [...eigene, ...kopien];
}

/** Das Kachelgitter einer Etage: je Kachel das oberste Feld, leer = null (= Wand). */
export function rastern(etage, felder = etage.felder) {
  const gitter = Array.from({ length: etage.h }, () => Array(etage.b).fill(null));
  for (const f of felder)
    for (let y = f.y; y < Math.min(etage.h, f.y + f.h); y++)
      for (let x = f.x; x < Math.min(etage.b, f.x + f.w); x++) gitter[y][x] = f;
  return gitter;
}

/** Alle Raumnamen des Plans, einmal je Name, wie eingetragen. */
export function raumNamen(plan) {
  const namen = new Map();
  for (const e of plan?.etagen ?? [])
    for (const f of e.felder) if (f.art === 'raum' && f.name && !namen.has(norm(f.name))) namen.set(norm(f.name), f.name);
  return [...namen.values()].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
}

/** Auf welchen Etagen ein Raum liegt - Index der ersten, oder -1. */
export function etageVon(plan, raum) {
  return (plan?.etagen ?? []).findIndex(e => e.felder.some(f => f.art === 'raum' && trifft(f.name, raum)));
}

/**
 * Der Weg von Raum zu Raum: Breitensuche ueber (Etage, x, y).
 *
 * Begehbar sind Flur, Treppe, Freizeit, Hof und Sport; Raeume nur als Start oder Ziel - durch einen
 * Klassenraum laeuft niemand hindurch. Gesperrtes nie. Treppen gleichen Namens verbinden die
 * Etagen - immer zur naechsten Etage darueber und darunter, die diese Treppe hat, nicht quer
 * ueber alle: so geht der Weg EG → 1. OG → 2. OG, und ein Plan mit Treppe nur im EG und 2. OG
 * bleibt trotzdem verbunden. "nur hinein" heisst: von dieser Etage in die Treppe, aber nicht aus
 * ihr heraus auf diese Etage, "nur heraus" umgekehrt. Ergebnis: Liste { etage, x, y } - oder null.
 */
export function weg(plan, startRaum, zielRaum) {
  const etagen = plan?.etagen ?? [];
  if (!etagen.length || !norm(startRaum) || !norm(zielRaum)) return null;
  // Je Etage einmal die Felder samt durchgehender Treppen - dieselben Objekte fuer Gitter und
  // Treppen-Index, sonst erkennt der Vergleich unten die Kopien nicht wieder.
  const felder = etagen.map((et, e) => felderAuf(plan, e));
  const gitter = etagen.map((et, e) => rastern(et, felder[e]));
  // Einmal je Feld verglichen, nicht je Kachel.
  const raeume = name => new Set(felder.flat().filter(f => f.art === 'raum' && trifft(f.name, name)));
  const istStart = raeume(startRaum), istZiel = raeume(zielRaum);
  const key = (e, x, y) => `${e}|${x}|${y}`;
  // Start: alle Kacheln des Startraums, Ziel: alle des Zielraums.
  const start = [], ziel = new Set();
  etagen.forEach((et, e) => {
    for (let y = 0; y < et.h; y++) for (let x = 0; x < et.b; x++) {
      const f = gitter[e][y][x];
      if (istStart.has(f) && !f.gesperrt) start.push({ e, x, y });
      if (istZiel.has(f) && !f.gesperrt) ziel.add(key(e, x, y));
    }
  });
  if (!start.length || !ziel.size) return null;
  // Schon da - auch, wenn der eine "213" und der andere "213 Physik" schreibt.
  const schonDa = start.find(c => ziel.has(key(c.e, c.x, c.y)));
  if (schonDa) return [{ etage: schonDa.e, x: schonDa.x, y: schonDa.y }];

  // Treppen je Name je Etage, fuer den Etagenwechsel.
  const treppen = new Map();   // name -> [{ e, x, y, f }]
  etagen.forEach((et, e) => {
    for (const f of felder[e]) if (f.art === 'treppe' && f.name && !f.gesperrt)
      for (let y = f.y; y < Math.min(et.h, f.y + f.h); y++) for (let x = f.x; x < Math.min(et.b, f.x + f.w); x++)
        if (gitter[e][y][x] === f) (treppen.get(norm(f.name)) ?? treppen.set(norm(f.name), []).get(norm(f.name))).push({ e, x, y, f });
  });
  // Die naechste Etage ueber und unter e, auf der die Treppe steht.
  const nachbarEtagen = (name, e) => {
    const es = [...new Set((treppen.get(name) ?? []).map(t => t.e))];
    const oben = es.filter(x => x > e), unten = es.filter(x => x < e);
    return [oben.length ? Math.min(...oben) : -1, unten.length ? Math.max(...unten) : -1].filter(x => x >= 0);
  };

  const darfBetreten = (f, von) => {
    if (!f || f.gesperrt) return false;
    if (f.art === 'raum') return istZiel.has(f) || istStart.has(f);
    if (f.art === 'treppe' && von?.art !== 'treppe' && f.zugang === 'nur_raus') return false;
    return BEGEHBAR.has(f.art);
  };
  const darfVerlassen = (f, nach) => !(f?.art === 'treppe' && nach?.art !== 'treppe' && f.zugang === 'nur_rein');

  const vor = new Map();
  const queue = [];
  for (const s of start) { vor.set(key(s.e, s.x, s.y), null); queue.push(s); }
  let gefunden = null;
  while (queue.length && !gefunden) {
    const c = queue.shift();
    const hier = gitter[c.e][c.y][c.x];
    const nachbarn = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, y = c.y + dy;
      if (x < 0 || y < 0 || x >= etagen[c.e].b || y >= etagen[c.e].h) continue;
      const f = gitter[c.e][y][x];
      if (f === hier || (darfVerlassen(hier, f) && darfBetreten(f, hier))) nachbarn.push({ e: c.e, x, y });
    }
    // Etagenwechsel: von einer Treppenkachel zur gleichnamigen auf der naechsten Etage darueber
    // oder darunter.
    if (hier?.art === 'treppe' && hier.name) {
      const ziele = nachbarEtagen(norm(hier.name), c.e);
      for (const t of treppen.get(norm(hier.name)) ?? []) if (ziele.includes(t.e)) nachbarn.push({ e: t.e, x: t.x, y: t.y });
    }
    for (const n of nachbarn) {
      const k = key(n.e, n.x, n.y);
      if (vor.has(k)) continue;
      vor.set(k, c);
      if (ziel.has(k)) { gefunden = n; break; }
      queue.push(n);
    }
  }
  if (!gefunden) return null;
  const pfad = [];
  for (let c = gefunden; c; c = vor.get(key(c.e, c.x, c.y))) pfad.push({ etage: c.e, x: c.x, y: c.y });
  return pfad.reverse();
}

/**
 * Den Weg in Etappen zerlegen: je durchgehendem Stueck auf einer Etage eine, in der Reihenfolge des
 * Gehens. `stueck` sind die Kacheln dieser Etage, `pfad` dieselben samt der Kachel davor und danach
 * auf der anderen Etage - daran beschriftet zeichnen() die Treppe mit Woher und Wohin.
 */
export function etappen(plan, pfad) {
  const liste = [];
  for (let i = 0, j; i < (pfad?.length ?? 0); i = j) {
    const etage = pfad[i].etage;
    for (j = i + 1; j < pfad.length && pfad[j].etage === etage; j++);
    const gitter = rastern(plan.etagen[etage], felderAuf(plan, etage));
    const von = gitter[pfad[i].y][pfad[i].x], nach = gitter[pfad[j - 1].y][pfad[j - 1].x];
    const heisst = f => (f.art !== 'treppe' || /treppe/i.test(f.name) ? f.name : `Treppe ${f.name}`);
    const wohin = j < pfad.length ? (pfad[j].etage > etage ? 'hoch' : 'runter') : '';
    const text = !wohin ? `${heisst(von)} → ${heisst(nach)}`
      : von === nach ? `auf ${heisst(nach)} weiter ${wohin}`
        : `${heisst(von)} → ${heisst(nach)}, dann ${wohin}`;
    liste.push({ etage, text, von, nach, stueck: pfad.slice(i, j), pfad: pfad.slice(Math.max(0, i - 1), j + 1) });
  }
  return liste;
}

/**
 * Je Etappe der Ausschnitt rund um den Weg (in Kacheln): das Stueck, dazu Raum oder Treppe an beiden
 * Enden und etwas Rand. Alle gleich breit, damit der Massstab von Karte zu Karte derselbe bleibt.
 */
export function ausschnitte(plan, liste, rand = 3) {
  const kaesten = liste.map(({ von, nach, stueck }) => {
    const xs = [von.x, von.x + von.w, nach.x, nach.x + nach.w, ...stueck.map(p => p.x)];
    const ys = [von.y, von.y + von.h, nach.y, nach.y + nach.h, ...stueck.map(p => p.y)];
    return { x: Math.min(...xs) - rand, y: Math.min(...ys) - rand,
      w: Math.max(...xs) - Math.min(...xs) + 2 * rand, h: Math.max(...ys) - Math.min(...ys) + 2 * rand };
  });
  const w = Math.max(36, ...kaesten.map(c => c.w));
  const schieben = (mitte, laenge, ende) => Math.max(0, Math.min(mitte - laenge / 2, ende - laenge));
  return kaesten.map((c, i) => {
    const et = plan.etagen[liste[i].etage], h = Math.min(Math.max(c.h, 11), et.h);
    return { x: schieben(c.x + c.w / 2, w, et.b), y: schieben(c.y + c.h / 2, h, et.h), w, h };
  });
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Eine Etage als SVG-Text: Felder in ihrer Farbe mit Namen, Gesperrtes schraffiert, Treppen mit
 * Richtung, der Weg als Linie. `hervor` hebt einen Raum hervor (Suche), `start`/`ziel` die Enden.
 */
export function zeichnen(plan, etageIndex, pfad = null, { start = '', ziel = '', hervor = '', raster = false } = {}) {
  const et = plan.etagen[etageIndex];
  if (!et) return '';
  const k = plan.kachel ?? 24;
  const W = et.b * k, H = et.h * k;
  const teile = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="raumplan-svg">`,
    `<defs><pattern id="rp-sperre" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`
    + `<line x1="0" y1="0" x2="0" y2="8" stroke="#c0392b" stroke-width="3"/></pattern></defs>`,
    `<rect width="${W}" height="${H}" fill="#fafafa"/>`];
  if (raster) {
    for (let x = 0; x <= et.b; x++) teile.push(`<line x1="${x * k}" y1="0" x2="${x * k}" y2="${H}" stroke="#eee"/>`);
    for (let y = 0; y <= et.h; y++) teile.push(`<line x1="0" y1="${y * k}" x2="${W}" y2="${y * k}" stroke="#eee"/>`);
  }
  // Kopien durchgehender Treppen (von tieferen Etagen) gestrichelt, mit Herkunft im Namen.
  felderAuf(plan, etageIndex).forEach((f, i) => {
    const a = ARTEN[f.art] ?? ARTEN.flur;
    const istZiel = f.art === 'raum' && f.name && [start, ziel, hervor].some(n => trifft(f.name, n));
    const kopie = f.von != null;
    teile.push(`<g data-feld="${kopie ? -1 : i}"><rect x="${f.x * k}" y="${f.y * k}" width="${f.w * k}" height="${f.h * k}"`
      + ` fill="${a.farbe}" stroke="${istZiel ? '#1e90ff' : a.rand}" stroke-width="${istZiel ? 4 : 1.5}"${kopie ? ' stroke-dasharray="6 4"' : ''}/>`);
    if (f.gesperrt) teile.push(`<rect x="${f.x * k}" y="${f.y * k}" width="${f.w * k}" height="${f.h * k}" fill="url(#rp-sperre)" opacity=".6"/>`);
    const text = f.art === 'treppe'
      ? `${f.name || 'Treppe'} ${f.zugang === 'nur_rein' ? '⇥' : f.zugang === 'nur_raus' ? '⇤' : '⇅'}`
        + (kopie ? ` · von ${plan.etagen[f.von]?.name ?? ''}` : f.hoch ? ` · bis ${plan.etagen[Math.min(etageIndex + f.hoch, plan.etagen.length - 1)]?.name ?? ''}` : '')
      : f.name || (f.art === 'raum' ? '' : a.name);
    // "213 Physik": die Nummer gross, die Bezeichnung klein darunter - wie auf dem Plan an der Wand.
    // Passt die Bezeichnung nicht ins Feld, faellt sie weg statt in den Nachbarraum zu ragen.
    const zwei = f.art === 'raum' ? zerlegt(f.name) : null;
    if (zwei && f.w * k >= 18 && f.h * k >= 34) {
      const passt = (t, max) => Math.min(max, f.w * k / Math.max(3, t.length * .6));
      const klein = passt(zwei.bezeichnung, 11), mitte = (f.x + f.w / 2) * k, y = (f.y + f.h / 2) * k;
      const zeile = (t, dy, gross) => `<text x="${mitte}" y="${y + dy}" font-size="${gross.toFixed(1)}" text-anchor="middle"`
        + ` dominant-baseline="middle" fill="#222" font-family="system-ui, sans-serif">${esc(t)}</text>`;
      teile.push(zeile(zwei.nummer, klein < 5 ? 0 : -6, Math.max(9, passt(zwei.nummer, 14))));
      if (klein >= 5) teile.push(zeile(zwei.bezeichnung, 8, klein));
    } else if (text && f.w * k >= 18 && f.h * k >= 12) {
      const gross = Math.max(9, Math.min(14, Math.floor(Math.min(f.w * k / Math.max(3, text.length * .6), f.h * k * .5))));
      teile.push(`<text x="${(f.x + f.w / 2) * k}" y="${(f.y + f.h / 2) * k}" font-size="${gross}" text-anchor="middle"`
        + ` dominant-baseline="middle" fill="${f.art === 'wand' ? '#ddd' : '#222'}" font-family="system-ui, sans-serif">${esc(text)}</text>`);
    }
    teile.push('</g>');
  });
  if (pfad?.length) {
    const hier = pfad.filter(p => p.etage === etageIndex);
    // Der Weg auf dieser Etage kann in Stuecken liegen (rauf, runter, wieder her) - jedes Stueck
    // eine Linie.
    let stueck = [];
    const stuecke = [];
    for (let i = 0; i < pfad.length; i++) {
      if (pfad[i].etage === etageIndex) stueck.push(pfad[i]);
      if (pfad[i].etage !== etageIndex || i === pfad.length - 1) { if (stueck.length) stuecke.push(stueck); stueck = []; }
    }
    for (const s of stuecke) {
      const punkte = s.map(p => `${(p.x + .5) * k},${(p.y + .5) * k}`).join(' ');
      teile.push(`<polyline class="rp-weg" points="${punkte}" fill="none" stroke="${WEG_FARBE}" stroke-width="${Math.max(5, k * .4)}"`
        + ` stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>`);
    }
    const erster = pfad[0], letzter = pfad[pfad.length - 1];
    const punkt = (p, farbe, text) => `<g class="rp-ende"><circle cx="${(p.x + .5) * k}" cy="${(p.y + .5) * k}" r="${Math.max(9, k * .4)}" fill="${farbe}" stroke="#fff" stroke-width="2"/>`
      + `<text x="${(p.x + .5) * k}" y="${(p.y + .5) * k}" font-size="${Math.max(11, k * .5)}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-weight="700">${text}</text></g>`;
    if (erster.etage === etageIndex) teile.push(punkt(erster, '#2e9e4f', 'S'));
    if (letzter.etage === etageIndex) teile.push(punkt(letzter, '#c0392b', 'Z'));
    // Wo der Weg die Etage verlaesst oder betritt: die Treppe rot umrandet, darunter in einer Zeile
    // woher und wohin. Gesammelt je Treppe - wer auf einer Etage nur durchlaeuft, kommt und geht
    // auf derselben Kachel, und zwei einzelne Hinweise laegen uebereinander.
    const gitter = rastern(et, felderAuf(plan, etageIndex));
    const hinweise = new Map();
    const dazu = (p, text) => {
      const f = gitter[p.y][p.x];
      if (f) hinweise.set(f, [...(hinweise.get(f) ?? []), text]);
    };
    const nameVon = p => plan.etagen[p.etage]?.name ?? '';
    for (let i = 0; i < pfad.length - 1; i++) {
      const a = pfad[i], b = pfad[i + 1];
      if (a.etage === b.etage) continue;
      if (a.etage === etageIndex) dazu(a, `${b.etage > a.etage ? '▲' : '▼'} ${nameVon(b)}`);
      if (b.etage === etageIndex) dazu(b, `von ${nameVon(a)}`);
    }
    for (const [f, texte] of hinweise) {
      const text = texte.join(' · '), gross = Math.max(14, k * .6), halb = text.length * gross * .3;
      const x = Math.min(Math.max((f.x + f.w / 2) * k, halb), Math.max(halb, W - halb));
      const unten = (f.y + f.h) * k + gross;
      teile.push(`<rect class="rp-treppe" x="${f.x * k}" y="${f.y * k}" width="${f.w * k}" height="${f.h * k}" fill="none" stroke="${WEG_FARBE}" stroke-width="4"/>`,
        `<text x="${x}" y="${unten < H - 4 ? unten : f.y * k - 5}" font-size="${gross}" text-anchor="middle" fill="${WEG_FARBE}"`
        + ` stroke="#fff" stroke-width="4" paint-order="stroke" font-weight="700" font-family="system-ui, sans-serif">${esc(text)}</text>`);
    }
  }
  teile.push('</svg>');
  return teile.join('');
}

/** SVG-Text als Element - ueber den Parser statt innerHTML, wie ueberall in der App. */
export const svgElement = text =>
  new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;

/** Die Etappen als Karten untereinander: Etage, was zu tun ist, und der Ausschnitt des Plans. */
function etappenKarten(plan, pfad, start, ziel) {
  const liste = etappen(plan, pfad), teile = ausschnitte(plan, liste), k = plan.kachel;
  return liste.map((e, i) => {
    const svg = svgElement(zeichnen(plan, e.etage, e.pfad, { start, ziel })), a = teile[i];
    svg.setAttribute('viewBox', `${a.x * k} ${a.y * k} ${a.w * k} ${a.h * k}`);
    svg.setAttribute('width', '100%');
    svg.removeAttribute('height');
    const karte = h('section', { className: 'rp-etappe' },
      h('div', { className: 'rp-etappe-kopf' }, h('span', { className: 'rp-nr', textContent: String(i + 1) }),
        h('strong', { textContent: plan.etagen[e.etage].name }), h('span', { className: 'muted', textContent: e.text })),
      h('div', { className: 'rp-etappe-bild' }, svg));
    return { karte, svg, stueck: e.stueck };
  });
}

/**
 * Den Weg ablaufen: ein Punkt zieht die Linie hinter sich her, an der Treppe blinkt sie kurz, dann
 * geht es in der naechsten Karte weiter. `lebt` sagt, ob noch jemand zuschaut (Fenster offen, kein
 * neuer Weg). Wer im System weniger Bewegung eingestellt hat, sieht gleich den fertigen Weg.
 */
function ablaufen(karten, k, lebt) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ns = 'http://www.w3.org/2000/svg', PAUSE = 700;
  const kacheln = karten.reduce((n, x) => n + x.stueck.length, 0);
  const jeKachel = Math.min(Math.max(kacheln * 60, 2500), 7000) / kacheln;
  const szenen = karten.map(({ karte, svg, stueck }) => {
    const linie = svg.querySelector('.rp-weg'), n = Math.max(1, stueck.length - 1);
    linie.setAttribute('pathLength', n);
    linie.setAttribute('stroke-dasharray', `${n} ${n + 1}`);
    svg.querySelector('.rp-laeufer')?.remove();
    const laeufer = document.createElementNS(ns, 'g');
    laeufer.setAttribute('class', 'rp-laeufer');
    for (const [klasse, r] of [['rp-hof', k * 1.1], ['rp-punkt', k * .55]]) {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('class', klasse); c.setAttribute('r', r); laeufer.append(c);
    }
    const stelle = t => {
      const s = t * (stueck.length - 1), i = Math.floor(s), a = stueck[i], b = stueck[i + 1] ?? a;
      laeufer.setAttribute('transform', `translate(${(a.x + (b.x - a.x) * (s - i) + .5) * k} ${(a.y + (b.y - a.y) * (s - i) + .5) * k})`);
      linie.setAttribute('stroke-dashoffset', n * (1 - t));
    };
    stelle(0);
    linie.setAttribute('visibility', 'hidden');   // sonst stuende am Anfang schon ein runder Punkt
    karte.classList.add('wartet');
    karte.classList.remove('steigt');
    return { karte, svg, linie, laeufer, stelle, dauer: Math.max(400, stueck.length * jeKachel) };
  });
  let nr = 0, beginn = null;
  const bild = jetzt => {
    if (!lebt()) return;
    const s = szenen[nr], letzte = nr === szenen.length - 1;
    if (beginn === null) {
      beginn = jetzt;
      s.karte.classList.remove('wartet');
      s.linie.removeAttribute('visibility');
      s.svg.insertBefore(s.laeufer, s.svg.querySelector('.rp-ende'));   // unter S und Z
      s.karte.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    const t = Math.min(1, (jetzt - beginn) / s.dauer);
    s.stelle(t);
    if (t === 1 && !letzte) s.karte.classList.add('steigt');
    if (t === 1 && (letzte || jetzt - beginn > s.dauer + PAUSE)) {
      if (letzte) return;                          // am Ziel bleibt er unter dem Z und pulsiert
      s.laeufer.remove();
      nr++; beginn = null;
    }
    requestAnimationFrame(bild);
  };
  requestAnimationFrame(bild);
}

// --- Das Fenster fuer alle: Karte, Raumsuche, Weg -------------------------------------------
let geladen = null;   // { plan, frei } - einmal je Sitzung, der Plan aendert sich selten

export async function raumplanLaden(frisch = false) {
  if (!geladen || frisch) geladen = await api('GET', '/api/raumplan').catch(() => ({ plan: null, frei: false }));
  return geladen;
}

/**
 * Die Karte mit Etagen-Reitern, einer Raumsuche und - wahlweise - Start und Ziel. Aus der Stunde
 * heraus sind beide vorbelegt und der Weg steht schon; sonst sieht man einfach den Plan.
 */
export async function raumplanFenster({ start = '', ziel = '' } = {}) {
  const { plan } = await raumplanLaden();
  if (!plan) return toast('Kein Raumplan hinterlegt.');
  const dlg = $('#raumplanDlg');
  const namen = raumNamen(plan);
  const liste = h('datalist', { id: 'rpRaeume' }, ...namen.map(n => h('option', { value: n })));
  const feld = (platzhalter, wert = '') => {
    const f = h('input', { placeholder: platzhalter, value: wert, autocomplete: 'off' });
    f.setAttribute('list', 'rpRaeume');
    return f;
  };
  const suche = feld('Raum suchen …');
  suche.type = 'search';
  const von = feld('Start (Raum)', start), nach = feld('Ziel (Raum)', ziel);
  const tabs = h('div', { className: 'reiter rp-etagen' });
  const flaeche = h('div', { className: 'raumplan-flaeche' });
  const hinweis = h('p', { className: 'muted small' });
  const nochmal = h('button', { type: 'button', className: 'tiny ghost', textContent: '▶ Nochmal abspielen', onclick: () => male() });
  // Der Reiter "Weg" (WEG) zeigt die Etappen untereinander, die anderen je eine ganze Etage.
  const WEG = -1;
  let etage = 0, pfad = null, lauf = 0;

  const male = () => {
    const meiner = ++lauf;                         // haelt eine noch laufende Animation an
    const reiter = [...plan.etagen.map((e, i) => [i, e.name])];
    if (pfad) reiter.unshift([WEG, 'Weg']);
    tabs.replaceChildren(...reiter.map(([i, name]) => h('button', {
      type: 'button', textContent: name, className: i === etage ? 'active' : '',
      onclick: () => { etage = i; male(); },
    })));
    nochmal.hidden = etage !== WEG;
    flaeche.classList.toggle('etappen', etage === WEG);
    if (etage === WEG) {
      const karten = etappenKarten(plan, pfad, von.value, nach.value);
      flaeche.replaceChildren(...karten.map(x => x.karte));
      return ablaufen(karten, plan.kachel, () => lauf === meiner && dlg.open);
    }
    flaeche.replaceChildren(svgElement(zeichnen(plan, etage, pfad,
      { start: von.value, ziel: nach.value, hervor: suche.value })));
  };
  const rechne = () => {
    if (von.value.trim() && nach.value.trim()) {
      pfad = weg(plan, von.value, nach.value);
      if (pfad) {
        const etagen = [...new Set(pfad.map(p => plan.etagen[p.etage]?.name))];
        hinweis.textContent = `${pfad.length} Schritte` + (etagen.length > 1 ? ` · über ${etagen.join(' → ')}` : '');
        etage = WEG;
      } else hinweis.textContent = 'Kein Weg gefunden — sind beide Räume im Plan (Name wie im Stundenplan)?';
    } else { pfad = null; hinweis.textContent = ''; }
    if (!pfad && etage === WEG) etage = 0;
    male();
  };
  suche.oninput = () => { const e = etageVon(plan, suche.value); if (e >= 0) etage = e; male(); };
  von.onchange = nach.onchange = rechne;

  dlg.replaceChildren(
    h('h2', { textContent: 'Raumplan' }),
    h('div', { className: 'row rp-felder' }, suche, von, nach,
      h('button', { type: 'button', className: 'primary', textContent: 'Weg zeigen', onclick: rechne })),
    tabs, h('div', { className: 'row rp-hinweis' }, hinweis, nochmal), flaeche, liste,
    h('div', { className: 'row end' },
      h('button', { className: 'ghost', textContent: 'Schließen', onclick: () => dlg.close() })));
  dlg.showModal();
  rechne();
}
