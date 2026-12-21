// --- raumplan ---
// Der Gebaeudeplan der Schule: Etagen aus Rechtecken auf einem Kachelraster - Raeume, Flure,
// Treppen, Freizeitbereiche, Hof, Sport, Waende. Hier steht alles, was ohne Browser geht: das
// Rastern, die Wegsuche und das Zeichnen als SVG-Text. Der Editor (admin.js) und das Fenster
// (plan.js) haengen daran. Die Tests laden diese Datei in Node - deshalb kein DOM.

import { $, api, frageFenster, h, oops, state, toast } from './kern.js';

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
const START_FARBE = '#2e9e4f', TUER_FARBE = '#8a5a2b', ZWISCHEN_FARBE = '#4f6078';
const BEGEHBAR = new Set(['flur', 'treppe', 'freizeit', 'hof', 'sport']);
export const GRENZEN = { etagen: 12, breite: 120, hoehe: 80, felder: 400, tueren: 600 };
/**
 * Fuer Felder und Tueren. "nur mit Erlaubnis": begehbar, aber nur, wenn es keinen anderen Weg gibt -
 * und dort gestrichelt gezeichnet (der Flur am Sekretariat, der Nebenraum als Durchgang).
 */
export const SPERRE = { 0: 'offen', 2: 'nur mit Erlaubnis', 1: 'gesperrt' };
const sperre = v => (Number(v) === 2 ? 2 : v ? 1 : 0);

const norm = s => String(s ?? '').trim().toLowerCase().replace(/turnhalle/g, 'sporthalle');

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
export const leererPlan = () => ({ kachel: 24, etagen: [{ name: 'EG', b: 40, h: 25, felder: [], tueren: [] }] });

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
        gesperrt: sperre(f?.gesperrt),
        zugang: f?.zugang in ZUGANG ? f.zugang : 'beide',
        // Eine Treppe reicht ueber so viele Etagen nach oben (0 = nur diese) - einmal gezeichnet,
        // auf jeder Etage dazwischen an derselben Stelle da.
        hoch: f?.art === 'treppe' ? Math.min(Math.max(Math.trunc(Number(f?.hoch) || 0), 0), GRENZEN.etagen - 1) : 0,
      }))
      .filter(f => f.x >= 0 && f.y >= 0 && f.x < b && f.y < h)
      .map(f => ({ ...f, w: Math.min(f.w, b - f.x), h: Math.min(f.h, h - f.y) }));
    // Tueren liegen auf den Linien zwischen den Kacheln: 'v' senkrecht links von Spalte x, 'h' waagerecht
    // ueber Zeile y, `l` Kacheln lang. Ob Raum- oder Zwischentuer, sagt, was daneben liegt.
    const tueren = (Array.isArray(e?.tueren) ? e.tueren : []).slice(0, GRENZEN.tueren)
      .map(t => ({ x: Math.trunc(Number(t?.x) || 0), y: Math.trunc(Number(t?.y) || 0), r: t?.r === 'h' ? 'h' : 'v',
        l: Math.max(1, Math.trunc(Number(t?.l) || 1)), gesperrt: sperre(t?.gesperrt) }))
      .filter(t => (t.r === 'v' ? t.x > 0 && t.y >= 0 : t.x >= 0 && t.y > 0) && t.x < b && t.y < h)
      .map(t => ({ ...t, l: Math.min(t.l, t.r === 'v' ? h - t.y : b - t.x) }));
    return { name: String(e?.name ?? `Etage ${i + 1}`).trim().slice(0, 30) || `Etage ${i + 1}`, b, h, felder, tueren };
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

/** Wo ein Weg beginnen oder enden kann: Raeume und benannte Flaechen wie Schulhof oder Sporthalle. */
const ORTE = new Set(['raum', 'hof', 'sport', 'freizeit']);
export const istOrt = f => !!f?.name && f.gesperrt !== 1 && ORTE.has(f.art);

/** 'damen', 'herren', 'egal' (ohne Angabe), 'barrierefrei' oder 'lehrer' - und null, wenn es kein WC ist. */
export const wcArt = name => {
  const s = String(name ?? '');
  if (!/^\s*(wc|toiletten?|klo)(?![a-zäöüß])/i.test(s)) return null;
  if (/\blk\b|lehr|personal/i.test(s)) return 'lehrer';
  if (/behindert|barrierefrei|rolli|♿/i.test(s)) return 'barrierefrei';
  return /damen|mädchen|frauen/i.test(s) ? 'damen' : /herren|jungen|männer/i.test(s) ? 'herren' : 'egal';
};
/** Der Name nach aussen. WCs heissen auf jeder Etage gleich - deshalb steht die Etage dabei. */
export const ortName = (etage, f) => (wcArt(f.name) && !norm(f.name).includes(norm(etage.name))
  ? `${f.name} ${etage.name}` : f.name);
/** Alle WCs des Plans mit Etage und Art. Der Server prueft damit, was man als gesperrt melden darf. */
export const wcOrte = plan => (plan?.etagen ?? []).flatMap((e, i) => e.felder
  .filter(f => istOrt(f) && wcArt(f.name)).map(f => ({ ort: ortName(e, f), etage: i, art: wcArt(f.name) })));

/** Meint `gesucht` - ein Text oder eine Pruefung (f, etage) - diesen Ort? "WC" allein meint jedes ausser dem der Lehrer
 *  und dem Behinderten-WC - das soll frei bleiben fuer die, die es brauchen. */
const gemeint = (etage, f, gesucht) => {
  if (!istOrt(f)) return false;
  if (typeof gesucht === 'function') return gesucht(f, etage);
  const art = wcArt(f.name);
  return trifft(f.name, gesucht) || (!!art && (norm(ortName(etage, f)) === norm(gesucht)
    || (!['lehrer', 'barrierefrei'].includes(art) && /^(wc|toiletten?|klo)$/.test(norm(gesucht)))));
};

/** Alle Orte des Plans, einmal je Name, wie eingetragen (WCs mit Etage). */
export function raumNamen(plan) {
  const namen = new Map();
  for (const e of plan?.etagen ?? [])
    for (const f of e.felder) if (istOrt(f)) { const n = ortName(e, f); if (!namen.has(norm(n))) namen.set(norm(n), n); }
  return [...namen.values()].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
}

/** Auf welchen Etagen ein Ort liegt - Index der ersten, oder -1. */
export function etageVon(plan, gesucht) {
  return (plan?.etagen ?? []).findIndex(e => e.felder.some(f => gemeint(e, f, gesucht)));
}

/** Sport? Am Fach, am Titel oder am Kuerzel ("SP-GK1") - Spanisch ist keiner. */
const istSport = s => [s?.subject, s?.title, s?.pref_name].some(t => /sport|turnen/i.test(t ?? ''))
  || [s?.subject_short, s?.subject, s?.title].some(t => /^spo?(?![a-zäöüß])/i.test(String(t ?? '').trim()));
/**
 * Wo eine Stunde stattfindet, als Name im Plan. Der eingetragene Raum gilt, wenn der Plan ihn kennt.
 * Kennt er ihn nicht ("TH2") oder fehlt er, ist Sport in der Sporthalle.
 */
export function ortDerStunde(plan, stunde) {
  const raeume = String(stunde?.room ?? '').split(/[,;]/).map(r => r.trim()).filter(Boolean);
  const bekannt = raeume.find(r => etageVon(plan, r) >= 0);
  if (bekannt) return bekannt;
  if (istSport(stunde)) for (const e of plan?.etagen ?? []) {
    const halle = e.felder.find(f => istOrt(f) && (f.art === 'sport' || /sporthalle/.test(norm(f.name))));
    if (halle) return halle.name;
  }
  return raeume[0] ?? '';
}

/** Ab so vielen Minuten zwischen zwei Stunden ist es eine Pause, in der man den Raum verlaesst. */
const PAUSE_MIN = 15;
/**
 * Wo man vor der i-ten Stunde des Tages ist. `tag`: je Stunde { von, bis, stunde } mit Uhrzeiten;
 * `stunde` ist null, wenn nichts stattfindet (frei, entfernt, ausgefallen).
 * 1. noch nichts gehabt: am Eingang. 2. nach einer Pause oder Freistunde: im eigenen Pausenraum.
 * 3. sonst im Raum davor. In einer Doppelstunde zaehlt der Weg zu ihrem Anfang.
 */
export function wegStart(plan, tag, i, pausenraum = '') {
  const min = t => { const [st, m] = String(t).split(':').map(Number); return st * 60 + m; };
  for (;;) {
    let j = i - 1;
    while (j >= 0 && !tag[j].stunde) j--;
    if (j < 0) {
      for (const e of plan?.etagen ?? []) for (const f of e.felder) if (istOrt(f) && /eingang/i.test(f.name)) return f.name;
      return '';
    }
    const pause = j < i - 1 || min(tag[i].von) - min(tag[j].bis) >= PAUSE_MIN;
    if (pause && pausenraum && etageVon(plan, pausenraum) >= 0) return pausenraum;
    const davor = ortDerStunde(plan, tag[j].stunde);
    if (pause || davor !== ortDerStunde(plan, tag[i].stunde)) return davor;
    i = j;
  }
}

/** Die Tueren einer Etage nach der Linie, auf der sie liegen: (Kachel * 2) links davon, + 1 darueber. */
function tuerLinien(etage) {
  if (!etage.tueren?.length) return null;
  const linien = new Map();
  for (const t of etage.tueren) for (let i = 0; i < t.l; i++)
    linien.set(((t.r === 'v' ? t.y + i : t.y) * etage.b + (t.r === 'v' ? t.x : t.x + i)) * 2 + (t.r === 'v' ? 0 : 1), t);
  return linien;
}
/** Die Tuer zwischen zwei benachbarten Kacheln - oder undefined. */
const tuerZwischen = (linien, b, x, y, dx, dy) => linien?.get(
  dx ? (y * b + (dx > 0 ? x + 1 : x)) * 2 : ((dy > 0 ? y + 1 : y) * b + x) * 2 + 1);
/** Raumtuer, wenn auf einer Seite ein Raum liegt - sonst eine Zwischentuer im Gang. */
export const istRaumtuer = (gitter, t) => {
  for (let i = 0; i < t.l; i++) {
    const [x, y] = t.r === 'v' ? [t.x, t.y + i] : [t.x + i, t.y];
    const a = gitter[y]?.[x], b = t.r === 'v' ? gitter[y]?.[x - 1] : gitter[y - 1]?.[x];
    if (a !== b && (a?.art === 'raum' || b?.art === 'raum')) return true;
  }
  return false;
};

/**
 * Fuer jeden Raum ohne Tuer eine vorschlagen: in der Mitte seiner laengsten Seite am Flur (sonst an
 * Aufenthalt, Hof, Treppe). Wo sie wirklich ist, weiss nur der Admin - aber verschieben geht schneller
 * als zweihundertmal zeichnen. Ergebnis: die neuen Tueren.
 */
export function tuerenVorschlagen(plan, e) {
  const et = plan.etagen[e], gitter = rastern(et, felderAuf(plan, e)), linien = tuerLinien(et);
  const rang = { flur: 0, freizeit: 1, hof: 2, sport: 2, treppe: 3 };
  const seiten = new Map();   // Raum -> Map('v|x' -> [{ x, y, rang }])
  const hatTuer = new Set();
  for (let y = 0; y < et.h; y++) for (let x = 0; x < et.b; x++) {
    const f = gitter[y][x];
    if (f?.art !== 'raum') continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = gitter[y + dy]?.[x + dx];
      if (n === f) continue;
      if (tuerZwischen(linien, et.b, x, y, dx, dy)) hatTuer.add(f);
      if (!n || n.gesperrt === 1 || !(n.art in rang)) continue;
      const t = dx ? { r: 'v', x: dx > 0 ? x + 1 : x, y } : { r: 'h', x, y: dy > 0 ? y + 1 : y };
      const s = `${rang[n.art]}|${t.r}|${dx ? t.x : t.y}|${dx || dy}`;
      if (!seiten.has(f)) seiten.set(f, new Map());
      seiten.get(f).set(s, [...(seiten.get(f).get(s) ?? []), t]);
    }
  }
  const neu = [];
  for (const [f, stuecke] of seiten) {
    if (hatTuer.has(f) || f.gesperrt === 1) continue;
    const [, beste] = [...stuecke].reduce((a, b) => (b[0][0] < a[0][0] || (b[0][0] === a[0][0] && b[1].length > a[1].length) ? b : a));
    neu.push({ ...beste[Math.floor(beste.length / 2)], l: 1, gesperrt: 0 });
  }
  return neu.slice(0, Math.max(0, GRENZEN.tueren - (et.tueren?.length ?? 0)));
}

/**
 * Was ein Weg ausser den Kacheln noch kostet - in Kacheln gerechnet. Gesucht wird der guenstigste,
 * also der kuerzeste, den auch ein Mensch ginge:
 * - etage: so teuer, dass die Etage nur gewechselt wird, wenn es sein muss. Als ein Wechsel nur so
 *   viel kostete wie ein Schritt, ging es vom 2. OG ins 2. OG ueber das EG.
 * - treppe: je neu betretener Treppe. Unterwegs umzusteigen muss sich lohnen.
 * - quer: ueber eine Treppe hinweglaufen, ohne sie zu benutzen.
 * - treppenhaus, fenster: vom Raum direkt auf die Treppe bzw. auf Hof oder Sportplatz. Die Tuer ist
 *   fast immer am Flur - nur wo es keinen gibt, geht es so.
 * - wand: direkt in den Nachbarraum. Nebeneinander heisst nicht, dass es eine Tuer dazwischen gibt;
 *   ein Nebenraum ohne Flur bleibt so trotzdem erreichbar. Ist eine Tuer eingezeichnet, entfallen
 *   treppenhaus, fenster und wand - dann ist es ja klar.
 * - erlaubnis: je Bereich oder Tuer "nur mit Erlaubnis". Teurer als alles andere zusammen: dort geht es
 *   nur durch, wenn das Ziel sonst nicht zu erreichen ist.
 * - durchgang: durch einen fremden Raum, von Tuer zu Tuer. Der allerletzte Ausweg, fuer Nebenraeume, die
 *   nur dort ihre Tuer haben (die Kueche hinter der Mensa) - ebenso gestrichelt.
 */
const KOSTEN = { etage: 1000, treppe: 8, quer: 20, treppenhaus: 10, fenster: 40, wand: 200, erlaubnis: 1e6, durchgang: 1e8 };
/** Kein Eintrag im Plan, sondern der Rest einer Kante, in der eine Tuer sitzt. */
const WAND = { gesperrt: 1 };

/** Kleinster zuerst - ein Binaerheap, mehr braucht die Wegsuche nicht. */
function heap() {
  const a = [];
  return {
    get leer() { return !a.length; },
    rein(x) {
      let i = a.push(x) - 1;
      for (let v; i && a[v = (i - 1) >> 1].k > x.k; i = v) a[i] = a[v];
      a[i] = x;
    },
    raus() {
      const kopf = a[0], x = a.pop();
      if (!a.length) return kopf;
      let i = 0;
      for (let c; (c = 2 * i + 1) < a.length; i = c) {
        if (c + 1 < a.length && a[c + 1].k < a[c].k) c++;
        if (a[c].k >= x.k) break;
        a[i] = a[c];
      }
      a[i] = x;
      return kopf;
    },
  };
}

/**
 * Der Weg von Raum zu Raum: Dijkstra ueber (Etage, x, y) mit den KOSTEN oben.
 *
 * Begehbar sind Flur, Treppe, Freizeit, Hof und Sport; Raeume nur als Start oder Ziel - durch einen
 * Klassenraum laeuft niemand hindurch, ausser ein Nebenraum hat nur dort seine Tuer. Gesperrtes nie. Treppen gleichen Namens verbinden die
 * Etagen - immer zur naechsten Etage darueber und darunter, die diese Treppe hat, nicht quer
 * ueber alle: so geht der Weg EG → 1. OG → 2. OG, und ein Plan mit Treppe nur im EG und 2. OG
 * bleibt trotzdem verbunden. Man kommt dort an, wo man losgegangen ist: hat eine Treppe mehrere
 * Felder (zwei Laeufe), im naechstgelegenen, und darin an derselben Stelle. "nur hinein" heisst: von
 * dieser Etage in die Treppe, aber nicht aus ihr heraus auf diese Etage, "nur heraus" umgekehrt.
 * Hat ein Raum Tueren, geht es nur durch sie hinein und hinaus. Liegt eine Tuer zwischen zwei Flaechen
 * (Foyer und Halle), ist der Rest dieser Kante Wand. `zu`: Namen gesperrter Orte (WCs), die
 * als Ziel ausscheiden, solange ein anderes in Frage kommt.
 * Ergebnis: Liste { etage, x, y } - oder null.
 */
export function weg(plan, startRaum, zielRaum, { zu = null } = {}) {
  const etagen = plan?.etagen ?? [];
  const leer = s => typeof s !== 'function' && !norm(s);
  if (!etagen.length || leer(startRaum) || leer(zielRaum)) return null;
  // Je Etage einmal die Felder samt durchgehender Treppen - dieselben Objekte fuer Gitter und
  // Treppen-Index, sonst erkennt der Vergleich unten die Kopien nicht wieder.
  const felder = etagen.map((et, e) => felderAuf(plan, e));
  const gitter = etagen.map((et, e) => rastern(et, felder[e]));
  // Einmal je Feld verglichen, nicht je Kachel.
  const orte = wer => new Set(etagen.flatMap((et, e) => felder[e].filter(f => gemeint(et, f, wer))));
  const istStart = orte(startRaum);
  let istZiel = orte(zielRaum);
  if (zu?.size) {
    const offen = new Set(etagen.flatMap((et, e) => felder[e].filter(f => istZiel.has(f) && !zu.has(ortName(et, f)))));
    if (offen.size) istZiel = offen;
  }
  // Tueren: je Etage die Linien, dazu die Raeume, die welche haben - bei denen sind die Waende dicht.
  const linien = etagen.map(tuerLinien), mitTuer = new Set();
  etagen.forEach((et, e) => {
    for (const t of et.tueren ?? []) for (let i = 0; i < t.l; i++) {
      const [x, y] = t.r === 'v' ? [t.x, t.y + i] : [t.x + i, t.y];
      const a = gitter[e][y][x], b = t.r === 'v' ? gitter[e][y][x - 1] : gitter[e][y - 1][x];
      if (a === b) continue;
      for (const f of [a, b]) if (f?.art === 'raum') mitTuer.add(f);
      if (!a || !b || a.art === 'raum' || b.art === 'raum') continue;
      for (const s of [1, -1]) for (let j = 1; ; j++) {
        const [x2, y2] = t.r === 'v' ? [x, y + s * j] : [x + s * j, y];
        const kante = (y2 * et.b + x2) * 2 + (t.r === 'v' ? 0 : 1);
        if (gitter[e][y2]?.[x2] !== a || (t.r === 'v' ? gitter[e][y2][x2 - 1] : gitter[e][y2 - 1][x2]) !== b || linien[e].has(kante)) break;
        linien[e].set(kante, WAND);
      }
    }
  });

  // Jede Kachel hat zwei Zustaende: g = 1 heisst, man ist auf dieser Treppe gerade angekommen oder
  // schon unterwegs - wer dann aussteigt, hat sie benutzt und ist nicht nur darueber gelaufen.
  const basis = [];
  let n = 0;
  for (const et of etagen) { basis.push(n); n += et.b * et.h; }
  const nummer = (e, x, y, g) => (basis[e] + y * etagen[e].b + x) * 2 + g;
  const stelle = i => {
    const t = i >> 1, e = basis.findLastIndex(b => b <= t), r = t - basis[e];
    return { etage: e, x: r % etagen[e].b, y: Math.floor(r / etagen[e].b) };
  };
  const kosten = new Float64Array(2 * n).fill(Infinity), vor = new Int32Array(2 * n).fill(-1);
  const fertig = new Uint8Array(2 * n), offen = heap();

  // Start: alle Kacheln des Startraums. Sichtbare Kacheln je Treppenfeld fuer den Etagenwechsel.
  const treppen = new Map();   // name -> Map(Feld -> { e, kacheln })
  let gibtZiel = false;
  for (let e = 0; e < etagen.length; e++) for (let y = 0; y < etagen[e].h; y++) for (let x = 0; x < etagen[e].b; x++) {
    const f = gitter[e][y][x];
    if (!f) continue;
    if (istZiel.has(f)) {
      if (istStart.has(f)) return [{ etage: e, x, y }];   // schon da - auch "213" und "213 Physik"
      gibtZiel = true;
    }
    if (istStart.has(f)) { const i = nummer(e, x, y, 0); kosten[i] = 0; offen.rein({ k: 0, i, e, x, y, g: 0 }); }
    if (f.art === 'treppe' && f.name && f.gesperrt !== 1) {
      const name = norm(f.name);
      if (!treppen.has(name)) treppen.set(name, new Map());
      if (!treppen.get(name).has(f)) treppen.get(name).set(f, { e, kacheln: [] });
      treppen.get(name).get(f).kacheln.push({ x, y });
    }
  }
  if (!gibtZiel || offen.leer) return null;

  /** Das Gegenstueck eines Treppenfelds auf der naechsten Etage oben und unten - einmal je Feld gesucht. */
  const gegenstuecke = new Map();
  const gegenstueck = (f, e) => {
    if (!gegenstuecke.has(f)) {
      const laeufe = [...(treppen.get(norm(f.name)) ?? [])];
      const oben = Math.min(...laeufe.filter(([, t]) => t.e > e).map(([, t]) => t.e));
      const unten = Math.max(...laeufe.filter(([, t]) => t.e < e).map(([, t]) => t.e));
      const abstand = g => Math.hypot(g.x + g.w / 2 - f.x - f.w / 2, g.y + g.h / 2 - f.y - f.h / 2);
      gegenstuecke.set(f, [oben, unten].filter(Number.isFinite).map(e2 =>
        laeufe.filter(([, t]) => t.e === e2).reduce((a, b) => (abstand(b[0]) < abstand(a[0]) ? b : a))));
    }
    return gegenstuecke.get(f);
  };
  /** Wo man ankommt: an derselben Stelle im Feld, auch wenn es dort anders gross ist. */
  const ankunft = (f, e, x, y) => gegenstueck(f, e).map(([g, t]) => {
    const zx = Math.round(g.x + (x - f.x + .5) / f.w * g.w - .5), zy = Math.round(g.y + (y - f.y + .5) / f.h * g.h - .5);
    if (gitter[t.e][zy]?.[zx] === g) return { e: t.e, x: zx, y: zy };
    const fern = q => (q.x - zx) ** 2 + (q.y - zy) ** 2;   // dort verdeckt: die naechste sichtbare
    return { e: t.e, ...t.kacheln.reduce((a, b) => (fern(b) < fern(a) ? b : a)) };
  });
  const darfBetreten = (f, von, tuer) => {
    if (!f || f.gesperrt === 1) return false;
    if (f.art === 'raum') return !!tuer || istZiel.has(f) || istStart.has(f) || f.gesperrt === 2;
    if (f.art === 'treppe' && von?.art !== 'treppe' && f.zugang === 'nur_raus') return false;
    return BEGEHBAR.has(f.art);
  };
  const darfVerlassen = (f, nach) => !(f?.art === 'treppe' && nach?.art !== 'treppe' && f.zugang === 'nur_rein');
  const aufschlag = (a, b, g, tuer) => {
    const quer = a.art === 'treppe' && !g ? KOSTEN.quer : 0, erlaubt = b.gesperrt === 2 ? KOSTEN.erlaubnis
      : b.art === 'raum' && !istZiel.has(b) && !istStart.has(b) ? KOSTEN.durchgang : 0;
    if (tuer) return quer + erlaubt;
    // Ein Raum als Durchgang (nur mit Erlaubnis) hat eine Tuer - sonst waere er keiner.
    if (a.art === 'raum' && b.art === 'raum') return erlaubt + (a.gesperrt === 2 || b.gesperrt === 2 ? 0 : KOSTEN.wand);
    const neben = a.art === 'raum' ? b : b.art === 'raum' ? a : null;
    return quer + erlaubt
      + (neben?.art === 'treppe' ? KOSTEN.treppenhaus : neben?.art === 'hof' || neben?.art === 'sport' ? KOSTEN.fenster : 0);
  };

  let ende = -1;
  while (!offen.leer) {
    const c = offen.raus();
    if (fertig[c.i]) continue;
    fertig[c.i] = 1;
    const hier = gitter[c.e][c.y][c.x];
    if (istZiel.has(hier)) { ende = c.i; break; }
    const weiter = (e, x, y, g, preis) => {
      const i = nummer(e, x, y, g), k = c.k + preis;
      if (k >= kosten[i]) return;
      kosten[i] = k; vor[i] = c.i;
      offen.rein({ k, i, e, x, y, g });
    };
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, y = c.y + dy;
      if (x < 0 || y < 0 || x >= etagen[c.e].b || y >= etagen[c.e].h) continue;
      const f = gitter[c.e][y][x], t = tuerZwischen(linien[c.e], etagen[c.e].b, c.x, c.y, dx, dy);
      if (t?.gesperrt === 1) continue;
      const preis = 1 + (t?.gesperrt === 2 ? KOSTEN.erlaubnis : 0);
      if (f === hier) weiter(c.e, x, y, c.g, preis);
      else if (!t && (mitTuer.has(f) || mitTuer.has(hier))) continue;   // Wand - die Tuer ist woanders
      else if (darfVerlassen(hier, f) && darfBetreten(f, hier, t)) weiter(c.e, x, y, 0, preis + aufschlag(hier, f, c.g, t));
    }
    if (hier.art === 'treppe' && hier.name)
      for (const a of ankunft(hier, c.e, c.x, c.y))
        weiter(a.e, a.x, a.y, 1, KOSTEN.etage * Math.abs(a.e - c.e) + (c.g ? 0 : KOSTEN.treppe));
  }
  if (ende < 0) return null;
  // Zurueck zum Start. Unter gleich kurzen Wegen den mit weniger Ecken: solange es geradeaus genauso
  // guenstig ist, geradeaus - sonst liefe die Linie im Zickzack durch breite Flure.
  const frei = f => !!f && !f.gesperrt && f.art !== 'treppe' && BEGEHBAR.has(f.art);
  const pfad = [];
  for (let i = ende, nach = null; i >= 0;) {
    const p = stelle(i);
    pfad.push(p);
    let davor = vor[i];
    if (nach?.etage === p.etage) {
      const x = 2 * p.x - nach.x, y = 2 * p.y - nach.y, reihe = gitter[p.etage][y];
      if (frei(gitter[p.etage][p.y][p.x]) && frei(reihe?.[x]) && kosten[nummer(p.etage, x, y, 0)] + 1 === kosten[i]
        && !tuerZwischen(linien[p.etage], etagen[p.etage].b, p.x, p.y, x - p.x, y - p.y)?.gesperrt)
        davor = nummer(p.etage, x, y, 0);
    }
    nach = p; i = davor;
  }
  return pfad.reverse();
}

/**
 * Ein Wegstueck auf einer Etage in Abschnitte teilen: frei oder "nur mit Erlaubnis" (gestrichelt), wozu
 * auch ein fremder Raum gehoert, durch den es geht.
 * `von`/`bis` sind Stellen im Stueck; ein Abschnitt beginnt, wo der vorige endet. An einer Tuer gehoert
 * je ein Schritt davor und danach dazu - ein einzelner waere kaum zu sehen.
 */
export function abschnitte(plan, e, stueck, gitter = rastern(plan.etagen[e], felderAuf(plan, e))) {
  const et = plan.etagen[e], linien = tuerLinien(et), raus = [];
  const enden = [stueck[0], stueck.at(-1)].map(p => gitter[p?.y]?.[p?.x]);
  const zu = p => { const f = gitter[p.y]?.[p.x]; return f?.gesperrt === 2 || (f?.art === 'raum' && !enden.includes(f)); };
  const tuer = i => i > 0 && i < stueck.length && tuerZwischen(linien, et.b, stueck[i - 1].x, stueck[i - 1].y,
    stueck[i].x - stueck[i - 1].x, stueck[i].y - stueck[i - 1].y)?.gesperrt === 2;
  for (let i = 1; i < stueck.length; i++) {
    const strich = zu(stueck[i - 1]) || zu(stueck[i]) || tuer(i - 1) || tuer(i) || tuer(i + 1);
    if (raus.length && raus.at(-1).strich === strich) raus.at(-1).bis = i;
    else raus.push({ von: i - 1, bis: i, strich });
  }
  return raus.length ? raus : [{ von: 0, bis: 0, strich: !!stueck.length && zu(stueck[0]) }];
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
    const stueck = pfad.slice(i, j);
    liste.push({ etage, text, von, nach, stueck, pfad: pfad.slice(Math.max(0, i - 1), j + 1),
      erlaubnis: abschnitte(plan, etage, stueck, gitter).some(a => a.strich) });
  }
  return liste;
}

/**
 * Je Etappe der Ausschnitt rund um den Weg (in Kacheln): das Stueck, dazu Raum oder Treppe an beiden
 * Enden und etwas Rand. Alle gleich breit, damit der Massstab von Karte zu Karte derselbe bleibt.
 */
export function ausschnitte(plan, liste, rand = 3) {
  const kaesten = liste.map(({ von, nach, stueck }) => {
    // Hof und Sportplatz sind riesig - da genuegt die Stelle, an der man sie verlaesst.
    const enden = [von, nach].filter(f => f.art === 'raum' || f.art === 'treppe');
    const xs = [...enden.flatMap(f => [f.x, f.x + f.w]), ...stueck.map(p => p.x)];
    const ys = [...enden.flatMap(f => [f.y, f.y + f.h]), ...stueck.map(p => p.y)];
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
 * Richtung, Tueren, der Weg als Linie. `hervor` hebt Orte hervor (Suche), `start`/`ziel` die Enden -
 * jeweils Text oder Pruefung wie bei gemeint(). `zu`: Namen als gesperrt gemeldeter WCs.
 */
export function zeichnen(plan, etageIndex, pfad = null, { start = '', ziel = '', hervor = '', zu = null, raster = false } = {}) {
  const et = plan.etagen[etageIndex];
  if (!et) return '';
  const k = plan.kachel ?? 24;
  const W = et.b * k, H = et.h * k;
  const teile = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="raumplan-svg">`,
    `<defs><pattern id="rp-sperre" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`
    + `<line x1="0" y1="0" x2="0" y2="8" stroke="#c0392b" stroke-width="3"/></pattern>`
    + `<pattern id="rp-erlaubnis" width="10" height="10" patternUnits="userSpaceOnUse">`
    + `<circle cx="5" cy="5" r="1.6" fill="#e08a00"/></pattern></defs>`,
    `<rect width="${W}" height="${H}" fill="#fafafa"/>`];
  if (raster) {
    for (let x = 0; x <= et.b; x++) teile.push(`<line x1="${x * k}" y1="0" x2="${x * k}" y2="${H}" stroke="#eee"/>`);
    for (let y = 0; y <= et.h; y++) teile.push(`<line x1="0" y1="${y * k}" x2="${W}" y2="${y * k}" stroke="#eee"/>`);
  }
  // Kopien durchgehender Treppen (von tieferen Etagen) gestrichelt, mit Herkunft im Namen.
  const felder = felderAuf(plan, etageIndex), gitter = rastern(et, felder), markiert = [];
  // Heissen mehrere Orte wie das Ziel (jedes WC), ist nur der markiert, zu dem der Weg fuehrt.
  const ende = p => (p?.etage === etageIndex ? gitter[p.y]?.[p.x] : null);
  const istStart = f => (pfad ? ende(pfad[0]) === f : gemeint(et, f, start));
  const istZiel = f => (pfad ? ende(pfad.at(-1)) === f : gemeint(et, f, ziel)) || gemeint(et, f, hervor);
  felder.forEach((f, i) => {
    const a = ARTEN[f.art] ?? ARTEN.flur;
    if (ORTE.has(f.art) && f.name) {
      if (istZiel(f)) markiert.push([f, WEG_FARBE]); else if (istStart(f)) markiert.push([f, START_FARBE]);
    }
    const kopie = f.von != null, sperr = f.gesperrt === 1 || zu?.has(ortName(et, f)) ? 'rp-sperre' : f.gesperrt ? 'rp-erlaubnis' : '';
    teile.push(`<g data-feld="${kopie ? -1 : i}"><rect x="${f.x * k}" y="${f.y * k}" width="${f.w * k}" height="${f.h * k}"`
      + ` fill="${a.farbe}" stroke="${a.rand}" stroke-width="1.5"${kopie ? ' stroke-dasharray="6 4"' : ''}/>`);
    if (sperr) teile.push(`<rect x="${f.x * k}" y="${f.y * k}" width="${f.w * k}" height="${f.h * k}" fill="url(#${sperr})" opacity=".6"/>`);
    const text = f.art === 'treppe'
      ? `${f.name || 'Treppe'} ${f.zugang === 'nur_rein' ? '⇥' : f.zugang === 'nur_raus' ? '⇤' : '⇅'}`
        + (kopie ? ` · von ${plan.etagen[f.von]?.name ?? ''}` : f.hoch ? ` · bis ${plan.etagen[Math.min(etageIndex + f.hoch, plan.etagen.length - 1)]?.name ?? ''}` : '')
      : f.name || (f.art === 'raum' ? '' : a.name);
    // "213 Physik": die Nummer gross, die Bezeichnung klein darunter - wie auf dem Plan an der Wand.
    // Passt die Bezeichnung nicht ins Feld, faellt sie weg statt in den Nachbarraum zu ragen.
    // "WC Damen" wird ebenso umgebrochen, wenn es in eine Zeile nicht passt.
    const [erstes, ...rest] = f.name.split(/\s+/);
    const eng = rest.length && f.name.length * 5.4 > f.w * k;
    const zwei = f.art !== 'raum' ? null
      : ortName(et, f) !== f.name && !eng ? { nummer: f.name, bezeichnung: et.name }   // WC mit Etage darunter
        : zerlegt(f.name) ?? (eng ? { nummer: erstes, bezeichnung: rest.join(' ') } : null);
    if (zwei && f.w * k >= 18 && f.h * k >= 34) {
      const passt = (t, max) => Math.min(max, f.w * k / Math.max(3, t.length * .6));
      const klein = passt(zwei.bezeichnung, 11), mitte = (f.x + f.w / 2) * k, y = (f.y + f.h / 2) * k;
      const zeile = (t, dy, gross) => `<text x="${mitte}" y="${y + dy}" font-size="${gross.toFixed(1)}" text-anchor="middle"`
        + ` dominant-baseline="middle" fill="#222" font-family="system-ui, sans-serif">${esc(t)}</text>`;
      teile.push(zeile(zwei.nummer, klein < 5 ? 0 : -6, Math.max(9, passt(zwei.nummer, 14))));
      if (klein >= 5) teile.push(zeile(zwei.bezeichnung, 8, klein));
    } else if (text && f.w * k >= 18 && f.h * k >= 12) {
      // Schmal und hoch (die Nische am Gang): von unten nach oben geschrieben.
      const hochkant = f.h > f.w && text.length * 5.4 > f.w * k, [lang, quer] = hochkant ? [f.h, f.w] : [f.w, f.h];
      const gross = Math.max(9, Math.min(14, Math.floor(Math.min(lang * k / Math.max(3, text.length * .6), quer * k * .5))));
      const [x, y] = [(f.x + f.w / 2) * k, (f.y + f.h / 2) * k];
      teile.push(`<text x="${x}" y="${y}"${hochkant ? ` transform="rotate(-90 ${x} ${y})"` : ''} font-size="${gross}" text-anchor="middle"`
        + ` dominant-baseline="middle" fill="${f.art === 'wand' ? '#ddd' : '#222'}" font-family="system-ui, sans-serif">${esc(text)}</text>`);
    }
    teile.push('</g>');
  });
  (et.tueren ?? []).forEach((t, i) => {
    const raum = istRaumtuer(gitter, t), [x1, y1] = [t.x * k, t.y * k];
    const [x2, y2] = t.r === 'v' ? [x1, y1 + t.l * k] : [x1 + t.l * k, y1];
    const farbe = t.gesperrt === 1 ? '#c0392b' : t.gesperrt === 2 ? '#e08a00' : raum ? TUER_FARBE : ZWISCHEN_FARBE;
    const linie = (stroke, breite, mehr = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${breite}"${mehr}/>`;
    // Raumtuer: ein kurzes Stueck in der Wand. Zwischentuer: quer durch den Gang, mit Pfosten.
    teile.push(`<g class="rp-tuer" data-tuer="${i}">`, linie('#fff', k * .5), linie(farbe, k * .3, t.gesperrt === 2 ? ` stroke-dasharray="${k * .4} ${k * .25}"` : ''),
      raum ? '' : `<circle cx="${x1}" cy="${y1}" r="${k * .28}" fill="${farbe}"/><circle cx="${x2}" cy="${y2}" r="${k * .28}" fill="${farbe}"/>`, '</g>');
  });
  // Die Markierung zuletzt, sonst laege die Haelfte des Rahmens unter dem Nachbarraum. Die Welle
  // (style.css) pulsiert wie der Punkt am Ziel.
  for (const [f, farbe] of markiert) {
    const rahmen = (klasse, breite) => `<rect class="${klasse}" x="${f.x * k}" y="${f.y * k}" width="${f.w * k}" height="${f.h * k}" fill="none" stroke="${farbe}" stroke-width="${breite}"/>`;
    if (farbe === WEG_FARBE) teile.push(rahmen('rp-welle', 4));
    teile.push(rahmen('rp-markiert', 5));
  }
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
    const dick = Math.max(5, k * .4);
    for (const s of stuecke) for (const { von, bis, strich } of abschnitte(plan, etageIndex, s, gitter)) {
      const punkte = s.slice(von, bis + 1).map(p => `${(p.x + .5) * k},${(p.y + .5) * k}`).join(' ');
      teile.push(`<polyline class="rp-weg" data-von="${von}" data-bis="${bis}" points="${punkte}" fill="none" stroke="${WEG_FARBE}" stroke-width="${dick}"`
        + (strich ? ` stroke-dasharray="${dick * 1.4} ${dick * 1.1}"` : ' stroke-linecap="round"') + ` stroke-linejoin="round" opacity=".85"/>`);
    }
    const erster = pfad[0], letzter = pfad[pfad.length - 1];
    const punkt = (p, farbe, text) => `<g class="rp-ende"><circle cx="${(p.x + .5) * k}" cy="${(p.y + .5) * k}" r="${Math.max(9, k * .4)}" fill="${farbe}" stroke="#fff" stroke-width="2"/>`
      + `<text x="${(p.x + .5) * k}" y="${(p.y + .5) * k}" font-size="${Math.max(11, k * .5)}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-weight="700">${text}</text></g>`;
    if (erster.etage === etageIndex) teile.push(punkt(erster, START_FARBE, 'S'));
    if (letzter.etage === etageIndex) teile.push(punkt(letzter, '#c0392b', 'Z'));
    // Wo der Weg die Etage verlaesst oder betritt: die Treppe rot umrandet, darunter in einer Zeile
    // woher und wohin. Gesammelt je Treppe - wer auf einer Etage nur durchlaeuft, kommt und geht
    // auf derselben Kachel, und zwei einzelne Hinweise laegen uebereinander.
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

/** Ab so vielen Bildpunkten je Planeinheit ist die Schrift gut lesbar - kleiner faengt kein Plan an. */
const LESBAR = .62, MAX_ZOOM = 3;

/**
 * Den Plan im Rahmen vergroessern und verschieben: zwei Finger, Mausrad, Doppeltipp und Knoepfe
 * zoomen; ein Finger verschiebt (das normale Scrollen), am Rechner auch die gedrueckte Maus. Gezoomt
 * wird ueber die Groesse des SVG, deshalb bleibt die Schrift scharf. Der Rahmen muss schon sichtbar
 * sein. `start`: der stand() der vorigen Etage oder { p } - sonst oben links. `nurStrg`: das Mausrad
 * zoomt nur mit Strg - fuer die Karten untereinander, durch die man mit dem Rad scrollen will.
 */
function lupe(rahmen, svg, start = null, nurStrg = false) {
  const [x0, y0, breite, hoehe] = svg.getAttribute('viewBox').split(' ').map(Number);
  let z = 1, beruehrt = false;
  svg.style.width = svg.style.height = '0';        // sonst misst ganz() die Scrollbalken des noch riesigen Plans mit
  const ganz = () => (rahmen.clientWidth - 1) / breite;   // -1: clientWidth ist gerundet
  const mitte = () => { const r = rahmen.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const unter = ([cx, cy]) => {
    const r = svg.getBoundingClientRect();
    return { x: x0 + (cx - r.left) / z, y: y0 + (cy - r.top) / z };
  };
  // Auf `neu` zoomen und dabei den Planpunkt `p` an die Stelle `wo` im Fenster legen.
  const zeige = (neu, p, wo = mitte()) => {
    z = Math.min(Math.max(neu, ganz()), Math.max(MAX_ZOOM, ganz()));
    svg.style.width = `${breite * z}px`; svg.style.height = `${hoehe * z}px`;
    const r = svg.getBoundingClientRect();
    rahmen.scrollLeft += r.left + (p.x - x0) * z - wo[0];
    rahmen.scrollTop += r.top + (p.y - y0) * z - wo[1];
  };
  const stufe = (faktor, wo = mitte()) => { beruehrt = true; zeige(z * faktor, unter(wo), wo); };

  const finger = e => {
    const [a, b] = e.touches;
    return { weite: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
      wo: [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2] };
  };
  let griff = null, maus = null;
  svg.addEventListener('touchstart', e => {
    beruehrt = true;
    griff = null;
    if (e.touches.length === 2) { const f = finger(e); griff = { weite: f.weite, z, p: unter(f.wo) }; }
  }, { passive: true });
  svg.addEventListener('touchmove', e => {
    if (!griff || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const f = finger(e);
    zeige(griff.z * f.weite / griff.weite, griff.p, f.wo);
  }, { passive: false });
  svg.addEventListener('touchend', () => { griff = null; }, { passive: true });
  svg.addEventListener('wheel', e => {
    if (!e.deltaY || e.shiftKey || (nurStrg && !e.ctrlKey)) return;
    const vorher = z;
    // Firefox zaehlt in Zeilen statt in Bildpunkten. Ein Ruck zoomt um hoechstens das Anderthalbfache.
    const weit = Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 33 : 1)));
    stufe(Math.exp(-weit / 300), [e.clientX, e.clientY]);
    // Am Anschlag (ganz draussen) scrollt das Fenster weiter, statt haengen zu bleiben. Mit Strg nie:
    // sonst zoomte der Browser die ganze Seite.
    if (z !== vorher || e.ctrlKey) e.preventDefault();
  }, { passive: false });
  svg.addEventListener('dblclick', e => {
    const wo = [e.clientX, e.clientY];
    if (z < Math.max(1.2, ganz() * 1.5)) stufe(2, wo); else zeige(ganz(), unter(wo), wo);
  });
  svg.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button) return;
    beruehrt = true; maus = [e.clientX, e.clientY];
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', e => {
    if (!maus) return;
    rahmen.scrollLeft -= e.clientX - maus[0]; rahmen.scrollTop -= e.clientY - maus[1];
    maus = [e.clientX, e.clientY];
  });
  for (const ende of ['pointerup', 'pointercancel']) svg.addEventListener(ende, () => { maus = null; });

  // Passt der Plan fast lesbar hinein, dann ganz hinein - ein paar Punkte Scrollen nerven nur.
  // Zweimal, denn erst mit dem Plan darin bekommt das Fenster womoeglich einen Scrollbalken und der
  // Rahmen wird schmaler.
  let anfang;
  for (let i = 0; i < 2; i++) {
    anfang = ganz() * 1.15 >= LESBAR ? ganz() : LESBAR;
    const ecke = rahmen.getBoundingClientRect();
    if (start?.p) zeige(start.ganz ? ganz() : start.z ?? anfang, start.p);
    else zeige(anfang, { x: x0, y: y0 }, [ecke.left, ecke.top]);
  }
  return {
    stufe,
    stand: () => ({ z, ganz: z <= ganz() * 1.03, p: unter(mitte()) }),
    /** Zu einem Punkt springen, mindestens in lesbarer Groesse. */
    hin: p => zeige(Math.max(z, anfang), p),
    /** Dem Laeufer folgen, bis jemand selbst zoomt oder schiebt. */
    folge: p => {
      if (beruehrt) return;
      rahmen.scrollLeft = (p.x - x0) * z - rahmen.clientWidth / 2;
      rahmen.scrollTop = (p.y - y0) * z - rahmen.clientHeight / 2;
    },
  };
}

/** Die Knoepfe − und + zu einer Lupe; `hole` liefert die gerade gezeigte. */
const zoomKnoepfe = hole => h('div', { className: 'rp-zoom' }, ...[['−', 'Verkleinern', 1 / 1.5], ['+', 'Vergrößern', 1.5]]
  .map(([textContent, title, faktor]) => h('button', { type: 'button', textContent, title, onclick: () => hole()?.stufe(faktor) })));

/** Die Etappen als Karten untereinander: Etage, was zu tun ist, und der Ausschnitt des Plans. */
function etappenKarten(plan, pfad, zu) {
  const liste = etappen(plan, pfad), teile = ausschnitte(plan, liste), k = plan.kachel;
  return liste.map((e, i) => {
    const svg = svgElement(zeichnen(plan, e.etage, e.pfad, { zu })), a = teile[i];
    svg.setAttribute('viewBox', `${a.x * k} ${a.y * k} ${a.w * k} ${a.h * k}`);
    const bild = h('div', { className: 'rp-etappe-bild' }, svg), eintrag = { svg, bild, stueck: e.stueck };
    eintrag.karte = h('section', { className: 'rp-etappe' },
      h('div', { className: 'rp-etappe-kopf' }, h('span', { className: 'rp-nr', textContent: String(i + 1) }),
        h('div', {}, h('strong', { textContent: plan.etagen[e.etage].name }), ' ', h('span', { className: 'muted', textContent: e.text }),
          e.erlaubnis ? h('div', { className: 'rp-erlaubnis', textContent: '┅ Gestrichelt: nur mit Erlaubnis' }) : null),
        zoomKnoepfe(() => eintrag.lupe)),
      bild);
    return eintrag;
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
  const szenen = karten.map(({ karte, svg, stueck, lupe: blick }) => {
    const linien = [...svg.querySelectorAll('.rp-weg')].map(el => ({ el, von: Number(el.dataset.von), bis: Number(el.dataset.bis) }));
    svg.querySelector('.rp-laeufer')?.remove();
    const laeufer = document.createElementNS(ns, 'g');
    laeufer.setAttribute('class', 'rp-laeufer');
    for (const [klasse, r] of [['rp-hof', k * 1.1], ['rp-punkt', k * .55]]) {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('class', klasse); c.setAttribute('r', r); laeufer.append(c);
    }
    const stelle = t => {
      const s = t * (stueck.length - 1), i = Math.floor(s), a = stueck[i], b = stueck[i + 1] ?? a;
      const x = (a.x + (b.x - a.x) * (s - i) + .5) * k, y = (a.y + (b.y - a.y) * (s - i) + .5) * k;
      laeufer.setAttribute('transform', `translate(${x} ${y})`);
      // Jede Linie nur so weit, wie der Punkt schon ist - gestrichelte bleiben dabei gestrichelt.
      for (const { el, von, bis } of linien) {
        el.setAttribute('visibility', s > von ? 'visible' : 'hidden');
        const bisher = stueck.slice(von, Math.min(i, bis) + 1).map(p => `${(p.x + .5) * k},${(p.y + .5) * k}`);
        if (s < bis) bisher.push(`${x},${y}`);
        if (s > von) el.setAttribute('points', bisher.join(' '));
      }
      blick.folge({ x, y });
    };
    stelle(0);
    karte.classList.add('wartet');
    karte.classList.remove('steigt');
    return { karte, svg, laeufer, stelle, dauer: Math.max(400, stueck.length * jeKachel) };
  });
  let nr = 0, beginn = null;
  const bild = jetzt => {
    if (!lebt()) return;
    const s = szenen[nr], letzte = nr === szenen.length - 1;
    if (beginn === null) {
      beginn = jetzt;
      s.karte.classList.remove('wartet');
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

/** Gesperrt gemeldete WCs - ein Fehler hier (offline) darf den Plan nicht verhindern. */
const wcMeldungen = () => api('GET', '/api/wc').catch(() => []);

/** Der Weg vom Raum zum naechsten offenen WC. Beim ersten Mal fragt die App, welches gemeint ist. */
export async function naechstesWc(start) {
  if (!state.me.wc) {
    const wahl = await frageFenster(ende => [h('h2', { textContent: 'Welches WC suchst du?' }),
      h('p', { className: 'muted small', textContent: 'Die App merkt es sich. Ändern kannst du es im Profil unter Ansicht, sehen kannst nur du es.' }),
      h('div', { className: 'row' }, ...Object.entries({ damen: 'Damen', herren: 'Herren', egal: 'Ist mir egal' }).map(([wc, textContent]) =>
        h('button', { type: 'button', className: 'primary', textContent, onclick: () => ende(wc) })))]);
    if (!wahl) return;
    state.me = await api('PATCH', '/api/me', { wc: wahl });
  }
  await raumplanFenster({ start, ziel: 'WC' });
}

/**
 * Die Liste zum Melden: je WC, ob es offen ist, wer das wann gemeldet hat, und ein Knopf zum
 * Umschalten. Die eigenen zuerst, die der Lehrer zuletzt. `neu` bekommt nach jeder Aenderung die frische Liste.
 */
function wcListe(plan, meldungen, neu) {
  const rang = w => (w.art === 'lehrer' ? 2 : state.me.wc === 'egal' || [state.me.wc, 'egal'].includes(w.art) ? 0 : 1);
  const orte = wcOrte(plan).sort((a, b) => rang(a) - rang(b));
  if (!orte.length) return h('p', { className: 'muted small', textContent: 'Im Raumplan ist kein WC eingezeichnet.' });
  const senden = (methode, pfad, daten, text) => async e => {
    e.target.disabled = true;
    try { neu(await api(methode, pfad, daten)); toast(text, true); } catch (err) { oops(err); e.target.disabled = false; }
  };
  return h('ul', { className: 'list rp-wcs' }, ...orte.map(w => {
    const m = meldungen.find(x => x.ort === w.ort), zu = !!m?.gesperrt;
    const uhr = m && new Date(m.created_at.replace(' ', 'T') + 'Z').toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    return h('li', { className: zu ? 'zu' : '' },
      h('span', { className: 'grow' }, h('strong', { textContent: w.ort }), ` ${zu ? 'gesperrt' : 'offen'}`,
        m ? h('small', { className: 'muted', textContent: `gemeldet von ${m.von} um ${uhr} Uhr` }) : null),
      m && (m.user_id === state.me.id || state.me.is_admin) ? h('button', { type: 'button', className: 'tiny ghost', textContent: 'Zurückziehen',
        onclick: senden('DELETE', '/api/wc/' + encodeURIComponent(w.ort), undefined, 'Meldung zurückgezogen.') }) : null,
      h('button', { type: 'button', className: 'tiny ghost', textContent: zu ? 'Als offen melden' : 'Als gesperrt melden',
        onclick: senden('PUT', '/api/wc', { ort: w.ort, gesperrt: !zu }, zu ? 'Als offen gemeldet.' : 'Als gesperrt gemeldet.') }));
  }));
}

/**
 * Die Karte mit Etagen-Reitern, einer Raumsuche und - wahlweise - Start und Ziel. Aus der Stunde
 * heraus sind beide vorbelegt und der Weg steht schon; sonst sieht man einfach den Plan.
 */
export async function raumplanFenster({ start = '', ziel = '' } = {}) {
  const { plan } = await raumplanLaden();
  if (!plan) return toast('Kein Raumplan hinterlegt.');
  const dlg = $('#raumplanDlg');
  let meldungen = await wcMeldungen();
  const zu = () => new Set(meldungen.filter(m => m.gesperrt).map(m => m.ort));
  // "WC" meint die des eingestellten Geschlechts - und die ohne Angabe.
  const gesucht = text => (/^\s*(wc|toiletten?|klo)\s*$/i.test(text) && ['damen', 'herren'].includes(state.me.wc)
    ? f => [state.me.wc, 'egal'].includes(wcArt(f.name)) : text);
  const namen = raumNamen(plan);
  const liste = h('datalist', { id: 'rpRaeume' }, ...namen.map(n => h('option', { value: n })));
  const feld = (platzhalter, wert = '') => {
    const f = h('input', { placeholder: platzhalter, value: wert, autocomplete: 'off' });
    f.setAttribute('list', 'rpRaeume');
    return f;
  };
  const suche = feld('Raum suchen');
  suche.type = 'search';
  const von = feld('Start (Raum)', start), nach = feld('Ziel (Raum)', ziel);
  const tabs = h('div', { className: 'reiter rp-etagen' });
  const flaeche = h('div', { className: 'raumplan-flaeche lupe' });
  let blick = null;                                // die Lupe der gezeigten Etage
  const zoom = zoomKnoepfe(() => blick);
  const hinweis = h('p', { className: 'muted small' });
  const nochmal = h('button', { type: 'button', className: 'tiny ghost', textContent: '▶ Nochmal', onclick: () => male() });
  // WCs melden: die Liste klappt ueber dem Plan auf.
  const wcs = h('div', { className: 'rp-wc-liste', hidden: true });
  const maleWcs = () => wcs.replaceChildren(
    h('p', { className: 'muted small', textContent: 'Ist ein WC zu? Melde es, alle an deiner Schule sehen es mit deinem Namen. Über Nacht ist wieder alles offen.' }),
    wcListe(plan, meldungen, neu => { meldungen = neu; maleWcs(); rechne(false); }));
  const wcKnopf = h('button', { type: 'button', className: 'tiny ghost', textContent: 'WCs', hidden: !wcOrte(plan).length,
    onclick: () => { wcs.hidden = !wcs.hidden; if (!wcs.hidden) maleWcs(); } });
  // Grossansicht: nur noch Etagen und Plan, ueber den ganzen Bildschirm.
  dlg.classList.remove('vollbild');
  const gross = h('button', { type: 'button', className: 'tiny ghost', textContent: '⛶ Großansicht', onclick: () => {
    gross.textContent = dlg.classList.toggle('vollbild') ? '⛶ Verkleinern' : '⛶ Großansicht';
    male();
  } });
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
    zoom.hidden = etage === WEG;
    const vorher = blick?.stand(), k = plan.kachel;
    blick = null;
    flaeche.classList.toggle('etappen', etage === WEG);
    if (etage === WEG) {
      const karten = etappenKarten(plan, pfad, zu());
      flaeche.replaceChildren(...karten.map(x => x.karte));
      for (const x of karten) x.lupe = lupe(x.bild, x.svg, { p: { x: (x.stueck[0].x + .5) * k, y: (x.stueck[0].y + .5) * k } }, true);
      return ablaufen(karten, k, () => lauf === meiner && dlg.open);
    }
    const svg = svgElement(zeichnen(plan, etage, pfad, { start: gesucht(von.value), ziel: gesucht(nach.value), hervor: gesucht(suche.value), zu: zu() }));
    flaeche.replaceChildren(svg);
    // Beim Etagenwechsel bleibt der Ausschnitt; frisch geoeffnet beginnt er dort, wo der Weg ist.
    const hier = pfad?.find(p => p.etage === etage);
    blick = lupe(flaeche, svg, vorher ?? (hier ? { p: { x: (hier.x + .5) * k, y: (hier.y + .5) * k } } : null));
    const treffer = plan.etagen[etage].felder.find(f => gemeint(plan.etagen[etage], f, gesucht(suche.value)));
    if (treffer) blick.hin({ x: (treffer.x + treffer.w / 2) * k, y: (treffer.y + treffer.h / 2) * k });
  };
  // `springen`: danach den Weg zeigen. Aendert sich nur eine WC-Meldung, bleibt man auf seiner Etage.
  const rechne = (springen = true) => {
    if (von.value.trim() && nach.value.trim()) {
      pfad = weg(plan, gesucht(von.value), gesucht(nach.value), { zu: zu() });
      if (pfad) {
        const etagen = [...new Set(pfad.map(p => plan.etagen[p.etage]?.name))];
        hinweis.textContent = `${pfad.length} Schritte` + (etagen.length > 1 ? ` · über ${etagen.join(' → ')}` : '');
        if (springen) etage = WEG;
      } else hinweis.textContent = 'Kein Weg gefunden — sind beide Räume im Plan (Name wie im Stundenplan)?';
    } else { pfad = null; hinweis.textContent = ''; }
    if (!pfad && etage === WEG) etage = 0;
    male();
  };
  suche.oninput = () => {
    const wen = gesucht(suche.value), da = e => plan.etagen[e]?.felder.some(f => gemeint(plan.etagen[e], f, wen));
    if (!da(etage)) { const e = etageVon(plan, wen); if (e >= 0) etage = e; }   // ein WC gibt es oft auch hier
    male();
  };
  von.onchange = nach.onchange = () => rechne();

  dlg.replaceChildren(
    h('h2', { textContent: 'Raumplan' }),
    h('div', { className: 'row rp-felder' }, suche, von, nach,
      h('button', { type: 'button', className: 'primary', textContent: 'Weg zeigen', onclick: () => rechne() })),
    tabs, h('div', { className: 'row rp-hinweis' }, hinweis, nochmal, wcKnopf, gross), wcs,
    h('div', { className: 'rp-rahmen' }, flaeche, zoom), liste,
    h('div', { className: 'row end' },
      h('button', { className: 'ghost', textContent: 'Schließen', onclick: () => dlg.close() })));
  dlg.showModal();
  rechne();
}
