'use strict';
/* Boussole TFT : logique de la page.
   Données : window.BOUSSOLE (data/data.js), window.BOUSSOLE_IMG (data/images.js),
   écrites par mettre_a_jour.py. */
(function () {
  const D = window.BOUSSOLE;
  const $ = s => document.querySelector(s);
  if (!D || !D.comps) { $('#err').hidden = false; $('#main').hidden = true; return; }

  /* ------------------------------------------------------------ outils */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nf = (x, d = 1) => Number(x).toLocaleString('fr-FR', {minimumFractionDigits: d, maximumFractionDigits: d});
  const clamp01 = x => Math.max(0, Math.min(1, x));
  const U = D.units, T = D.traits, IT = D.items, AG = D.augs;
  const IMG = new Set(window.BOUSSOLE_IMG || []);
  const KEY = 'boussole-tft-v2';
  const STYLE = {reroll1: 'Reroll 1 PO', reroll2: 'Reroll 2 PO', reroll3: 'Reroll 3 PO', fast8: 'Fast 8', fast9: 'Fast 9', std: 'Standard'};
  const DIFF = {EASY: 'facile', MEDIUM: 'moyenne', HARD: 'difficile'};
  const RANKN = {tous: 'tous rangs', platine: 'Platine+', diamant: 'Diamant+', master: 'Master+'};
  const LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 7V5a4 4 0 0 1 8 0v2h1v8H3V7zm2 0h4V5a2 2 0 0 0-4 0z"/></svg>';
  const CHEV = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  const src = p => IMG.has(p) ? 'img/' + p : '';
  const uname = u => U[u]?.name || u;
  // nom court sous les vignettes : sans précision entre parenthèses, premier mot si trop long
  const shortName = u => { const n = uname(u).replace(/\s*\(.*\)$/, ''); return n.length > 12 ? n.split(' ')[0] : n; };
  const iname = i => IT[i]?.name || i;
  const stars = n => n >= 2 ? '★'.repeat(n) : '';

  /* Vignette d'unité : le cadre garde la couleur du coût, même grisée. */
  function tile(u, o = {}) {
    const x = U[u]; if (!x) return '';
    const cls = ['uc', 'k' + x.cost, o.have ? 'have' : '', o.miss ? 'miss' : '', o.cls || ''].join(' ');
    return `<span class="${cls}" data-tu="${esc(u)}">${o.st >= 2 ? `<span class="st s${o.st}">${stars(o.st)}</span>` : ''}<img src="${esc(src('u/' + u + '.webp'))}" alt="${esc(o.alt ?? x.name)}" loading="lazy">${o.lock && x.unlock ? `<span class="lk"${x.unlockLvl ? ` title="Niveau ${esc(x.unlockLvl)} requis"` : ''}>${x.unlockLvl ? `<small>${esc(x.unlockLvl)}</small>` : LOCK}</span>` : ''}</span>`;
  }
  const iimg = (i, cls = '') => `<img class="${cls}" src="${esc(src('i/' + i + '.webp'))}" alt="${esc(iname(i))}" data-ti="${esc(i)}" loading="lazy">`;
  document.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.classList.add('noimg'); }, true);

  /* ---------------------------------------------------------- état */
  let S = {own: [], comp: {}, done: {}, augs: [], stage: 2, hp: 'mid', rank: 'platine', sort: 'best', style: '', minT: '', showx: false, q: '', open: [], view: 'comps'};
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  S.own = (S.own || []).filter(o => U[o.u]);
  if (typeof S.hp !== 'number') S.hp = null;   // ancien réglage Hauts / Moyens / Bas
  if (!D.meta.boards[S.rank]) S.rank = 'platine';
  const hist = [];
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
  const hasInput = () => S.own.length > 0 || Object.keys(S.comp).length > 0 || Object.keys(S.done).length > 0 || S.augs.length > 0;
  const snap = () => { hist.push(JSON.stringify({own: S.own, comp: S.comp, done: S.done, augs: S.augs})); if (hist.length > 60) hist.shift(); $('#undo').disabled = false; };

  /* ------------------------------------------------ préparation des compos */
  const ROLE_R = {main: 1, carry: .9, tank: .8, unit: .55};     // pertinence d'une unité possédée selon son rôle
  const ROLE_W = {main: 2.2, carry: 1.7, tank: 1.3, unit: 1};    // poids dans l'avancement du board
  for (const c of D.comps) {
    c.F = new Map();
    const main = c.main || (c.final.find(f => f[2].length >= 2) || [])[0];
    for (const [u, t, its] of c.final) {
      let role = 'unit';
      if (u === main) role = 'main';
      else if (its.length >= 2) role = /Tank/i.test(U[u]?.role || '') ? 'tank' : 'carry';
      c.F.set(u, {u, t: t || 2, its, role});
    }
    c.mainU = main;
    const cnt = {};
    for (const u of c.F.keys()) for (const t of U[u]?.traits || []) if (!T[t]?.unique) cnt[t] = (cnt[t] || 0) + 1;
    c.cnt = cnt;
    c.core = new Set(Object.keys(cnt).filter(t => T[t]?.bps?.length && T[t].bps[0] >= 2 && cnt[t] >= T[t].bps[0]));
    // trait majeur : au-delà du premier palier (ex. 4 Arcanistes, pas juste 2)
    c.major = new Set([...c.core].filter(t => cnt[t] >= Math.min(4, T[t].bps[1] ?? T[t].bps[0]) && cnt[t] >= 3));
    c.allTraits = new Set(Object.keys(cnt));
    c.extra = new Set([...(c.lvl9 || []), ...(c.caps || []).map(x => x[1])]);
    c.goodItems = new Set(c.final.flatMap(f => f[2]));
    c.pres = c.pres || {};
    // traits actifs du board final (K/DA & co se comptent en niveaux d'étoiles)
    const tn = {};
    for (const f of c.F.values()) for (const t of U[f.u]?.traits || []) tn[t] = (tn[t] || 0) + (T[t]?.stars ? Math.max(1, Math.min(3, f.t)) : 1);
    c.tlist = Object.entries(tn).map(([t, n]) => {
      const bps = T[t]?.bps || [];
      let lvl = -1; bps.forEach((b, i) => { if (n >= b) lvl = i; });
      return {t, n, lvl, sty: lvl >= 0 ? T[t].sty[lvl] : 0};
    }).filter(x => x.lvl >= 0).sort((a, b) => b.sty - a.sty || b.n - a.n);
    c.vars = c.vars || []; c.alt = c.alt || [];
  }
  const traitBadges = c => c.tlist.map(x => `<span class="trb s${x.sty}" data-tt="${esc(x.t)}" data-tn="${x.n}"><i><img src="${esc(src('t/' + x.t + '.webp'))}" alt="${esc(T[x.t]?.name || '')}"></i><b>${x.n}</b></span>`).join('');

  /* ---------------------------------------------- note méta (0 à 1)
     Stats MetaTFT lissées (moins de boards = plus tirées vers la moyenne),
     puis mélange 60/40 avec le tier des experts TFTAcademy. */
  // Un S ne vaut qu'un peu plus qu'un A : les stats départagent (sinon la compo S passait 1re quoi qu'on entre).
  const TIER = {S: .86, A: .82, B: .64, C: .46, X: .35};
  const statCache = {};
  function stats(c, rk) {
    const key = rk + c.id;
    if (key in statCache) return statCache[key];
    const p = c.stats?.[rk];
    if (!p) return (statCache[key] = null);
    const n = p.reduce((a, b) => a + b, 0), k = 400;
    const q = p.map(x => (x + k / 8) / (n + k));
    const avg = q.reduce((s, x, i) => s + x * (i + 1), 0);
    const top4 = q[0] + q[1] + q[2] + q[3], win = q[0];
    const raw = {avg: p.reduce((s, x, i) => s + x * (i + 1), 0) / n, top4: (p[0] + p[1] + p[2] + p[3]) / n, win: p[0] / n};
    const sAvg = clamp01((4.75 - avg) / .75), sTop = clamp01((top4 - .44) / .18), sWin = clamp01((win - .08) / .10);
    const stat = .5 * sAvg + .3 * sTop + .2 * sWin;
    return (statCache[key] = {n, avg: raw.avg, top4: raw.top4, win: raw.win, pick: n / (D.meta.boards[rk] || n) * 100, stat});
  }
  function metaNote(c) {
    const s = stats(c, S.rank);
    // stats d'une compo approchante (guide TFTAcademy ≠ compo MetaTFT) : comptées un peu moins,
    // progressivement (ressemblance 0,4 → 40 %, 0,7 et plus → 100 %), sans effet de seuil
    const jf = c.j == null ? 1 : Math.max(.4, Math.min(1, .4 + 2 * (c.j - .4)));
    const conf = s ? Math.min(1, s.n / 3000) * jf : 0;
    const wS = .6 * conf, wT = c.tier ? .4 : 0;
    const tier = c.tier ? clamp01(TIER[c.tier] + .04 * (c.trend || 0)) : 0;
    if (!wS && !wT) return {note: .5, s, tier, wS, wT};
    return {note: (wS * (s ? s.stat : 0) + wT * tier) / (wS + wT), s, tier, wS, wT};
  }

  /* ---------------------------------------------- adéquation à MA partie
     Chaque unité possédée a un « poids de signal » (coût × étoiles × objets) ;
     chaque compo lui donne une « pertinence » (carry, unité finale, transition…).
     Couverture = ce que la compo trouve d'utile dans mon board, en valeur absolue :
     les unités qui ne lui servent pas ne la diluent pas (3 unités utiles valent
     autant que j'en aie entré 3 ou 7). */
  const SIG = {1: [.6, .9, 1.6], 2: [.7, 1.05, 1.9], 3: [.8, 1.25, 2.3], 4: [1, 1.9, 3.2], 5: [1.1, 2.2, 3.6], 7: [1.2, 2.4, 3.8]};
  const EARLY_W = {2: .85, 3: .6, 4: .2}, TRAIT_W = {2: .15, 3: .1, 4: .04};
  // une unité bon marché sert surtout de transition : elle compte presque autant dans la
  // progression que dans le board final ; une 4-5 PO compte surtout si elle est dans le board final
  const EARLY_COST = {1: 1.15, 2: 1, 3: .85, 4: .65, 5: .5, 7: .4};
  const EARLY_LV = {2: ['4', '5'], 3: ['5', '6', '7'], 4: ['7']};
  /* Classement = force^γ × (base + adéquation).
     γ élevé = la force domine : une compo B doit coller bien mieux à ta partie
     qu'une S ou une A pour passer devant. La base est faible : une compo qui n'utilise
     aucune de tes unités passe derrière celles qui en utilisent, dès que ton board compte. */
  const REF = {2: 2.6, 3: 4.5, 4: 6.5};               // poids d'un board « normal » à ce stage
  const REL_FULL = .4;   // pertinence à partir de laquelle une unité compte pleinement comme « utile »
  // pU : courbe de confiance des unités utiles (une unité seule pèse un peu, trois comptent vraiment) ;
  // kB, pB : la base fond vite avec la taille de tout ton board (presque nulle vers 3-4 unités au stage 2)
  const TUNE = {pU: 1.75, kB: .9, pB: 1};
  const MIX = {2: [.75, .25], 3: [.6, .4], 4: [.45, .55]}; // unités / board construit
  const BON = {2: {it: .35, aug: .6}, 3: {it: .25, aug: .45}, 4: {it: .15, aug: .2}};
  const GAMMA = {2: 3, 3: 2.5, 4: 1.6}, BASE = {2: .25, 3: .2, 4: .12};

  // Repères de PV par stage : [critique, bas, normal, confortable] (partie classée typique)
  const HP_REF = {2: [45, 62, 75, 92], 3: [30, 45, 60, 78], 4: [18, 30, 45, 65]};
  function hpLevel() {
    if (S.hp == null || S.hp === '' || isNaN(+S.hp)) return 0;
    const [cr, lo, no, co] = HP_REF[S.stage];
    const pts = [[0, -1], [cr, -1], [lo, -.45], [no, 0], [co, .6], [100, 1]];
    const x = +S.hp;
    for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
    return 1;   // -1 (critique) … 0 (normal pour le stage) … +1 (très confortable)
  }
  function hpHint() {
    const el = $('#hph'); if (!el) return;
    if (S.hp == null || S.hp === '') { el.textContent = 'Optionnel'; el.className = 'hph'; return; }
    const h = hpLevel();
    const [t, c] = h >= .3 ? ['Confortable pour le stage', 'ok'] : h > -.25 ? ['Normal pour le stage', ''] : h > -.8 ? ['Bas : joue ce que tu as', 'lo'] : ['Critique : stabilise', 'cr'];
    el.textContent = t; el.className = 'hph ' + c;
  }

  function signal(o) {
    let v = (SIG[U[o.u].cost] || SIG[5])[o.s - 1];
    if (o.s === 3 && S.stage <= 3) v *= 1.15;   // un 3★ tôt dans la partie est un signal fort
    return v * (o.eq ? 1.35 : 1);
  }
  function earlyFreq(c, u) {
    let f = 0;
    for (const L of EARLY_LV[S.stage]) f = Math.max(f, c.prog?.freq?.[L]?.[u] || 0);
    if (c.early.includes(u)) f = Math.max(f, .7);
    return f;
  }
  function relevance(o, c) {
    const f = c.F.get(o.u);
    if (f) {
      let r = ROLE_R[f.role];
      if (f.role === 'unit') r += .25 * (c.pres[o.u] ?? .6);
      if (f.t >= 3) r *= [1, 1.1, 1.25][o.s - 1];
      else if (o.s >= 2) r *= 1.05;
      if (o.eq) r *= f.role === 'unit' ? .85 : 1.1;
      // 3★ déjà obtenu sur le carry visé en 3★ (reroll) : la compo est quasiment lancée
      const cap = o.s === 3 && f.t >= 3 && f.role !== 'unit' ? 1.45 : 1.3;
      return [Math.min(r * (cap > 1.3 ? 1.15 : 1), cap), f.role === 'main' ? 'carry' : f.role === 'unit' ? 'final' : f.role];
    }
    // transition : seulement si l'unité est vraiment fréquente dans les boards de début
    const ef = earlyFreq(c, o.u);
    if (ef >= .25) return [Math.min(.95, EARLY_W[S.stage] * (EARLY_COST[U[o.u].cost] || .5) * ef), 'early'];
    if (c.extra.has(o.u)) return [.35, 'cap'];
    const p = c.pres[o.u] || 0;
    if (p >= .15) return [.3 + .3 * p, 'flex'];
    const t = (U[o.u].traits || []).find(t => c.major.has(t));
    if (t) return [TRAIT_W[S.stage], 'trait', t];
    return [0, ''];
  }
  const PROG = {3: [.35, .7, 1], 2: [.6, 1, 1], 1: [1, 1, 1]};

  function itemFit(c) {
    const pool = [];
    for (const [k, n] of Object.entries(S.comp)) for (let i = 0; i < n; i++) pool.push(k);
    const has = (a, b) => { const i = pool.indexOf(a); if (i < 0) return false; const j = pool.indexOf(b, a === b ? i + 1 : 0); return j >= 0; };
    const take = k => { const i = pool.indexOf(k); if (i >= 0) pool.splice(i, 1); };
    const holders = [...c.F.values()].filter(f => f.its.length).sort((a, b) => ROLE_W[b.role] - ROLE_W[a.role]);
    const wants = holders.flatMap(f => f.its.map(i => ({i, f, ok: false})));
    let raw = 0;
    const notes = [], okItems = new Set();
    for (const [i, n] of Object.entries(S.done)) for (let k = 0; k < n; k++) {
      const it = IT[i]; if (!it) continue;
      if (it.kind === 'emblem') {
        const t = it.traits[0];
        if (c.major.has(t)) { raw += 1.5; notes.push(`${iname(i)} : trait majeur de la compo`); }
        else if (c.core.has(t)) { raw += .7; notes.push(`${iname(i)} : trait actif de la compo`); }
        else if (c.allTraits.has(t)) raw += .3;
        continue;
      }
      const w = wants.find(x => x.i === i && !x.ok);
      if (w) { w.ok = true; okItems.add(i); raw += w.f.role === 'main' ? 1 : .8; notes.push(`${iname(i)} pour ${uname(w.f.u)}`); }
      else if (c.goodItems.has(i)) raw += .3;
    }
    for (const w of wants) {
      if (w.ok) continue;
      const r = IT[w.i]?.rec; if (!r || r.length !== 2) continue;
      if (has(r[0], r[1])) { take(r[0]); take(r[1]); w.ok = true; okItems.add(w.i); raw += w.f.role === 'main' ? .8 : .7; notes.push(`tes composants font ${iname(w.i)} pour ${uname(w.f.u)}`); }
    }
    for (const w of wants) {
      if (w.ok) continue;
      const r = IT[w.i]?.rec; if (!r) continue;
      const k = r.find(x => pool.includes(x));
      if (k) { take(k); raw += .25; w.part = k; }
    }
    return {v: clamp01(raw / 2.5), notes, okItems};
  }

  /* Un augment de trait (couronne, diadème…) qui active un trait clé de la compo
     est quasi décisif ; un augment générique conseillé ne pèse qu'un peu. */
  function augFit(c) {
    let raw = 0; const ok = new Set();
    for (const a of S.augs) {
      const x = AG[a]; if (!x) continue;
      if (x.traits.length) {
        if (x.traits.some(t => c.major.has(t))) { raw += 2; ok.add(a); }
        else if (c.augs.includes(a)) { raw += 1.2; ok.add(a); }
        else if (x.traits.some(t => c.core.has(t))) { raw += .6; ok.add(a); }
        else if (x.traits.some(t => c.allTraits.has(t))) raw += .3;
        continue;
      }
      if (c.augs.includes(a)) { raw += .6; ok.add(a); continue; }
      if (x.tags.includes('econ') && /fast/.test(c.style)) raw += .25;
      else if (x.tags.includes('items') && c.augTypes[0] === 'ITEMS') raw += .15;
    }
    return {v: clamp01(raw / 2), ok};
  }

  function rate(c) {
    const m = metaNote(c);
    const own = new Map(S.own.map(o => [o.u, o]));
    let sig = 0, cov = 0, sigU = 0;
    const used = [];
    for (const o of S.own) {
      const g = signal(o);
      const [r, tag, tr] = relevance(o, c);
      sig += g; cov += g * r;
      sigU += g * Math.min(1, r / REL_FULL);   // poids des unités qui servent vraiment cette compo
      if (tag) used.push({o, tag, tr, r});
    }
    // Pertinence moyenne des unités utiles × confiance. La confiance ne dépend que des unités
    // utiles à la compo et monte vite (au carré) : une unité 1★ seule reste un signal faible,
    // trois unités utiles comptent vraiment, même si tu en as entré d'autres à côté.
    const confU = Math.min(1, sigU / REF[S.stage]) ** TUNE.pU;
    const coverage = sigU ? clamp01(cov / sigU) * confU : 0;
    // taille de tout ton board : sert seulement à réduire la base, donc à faire reculer
    // les compos qui n'utilisent aucune de tes unités
    const conf = Math.min(1, sig / REF[S.stage]) ** TUNE.pB;
    let num = 0, den = 0;
    for (const f of c.F.values()) {
      const w = ROLE_W[f.role] * (f.role === 'unit' ? .5 + .5 * (c.pres[f.u] ?? .7) : 1);
      den += w;
      const o = own.get(f.u);
      if (o) num += w * PROG[Math.min(3, f.t)][o.s - 1];
    }
    const completion = den ? num / den : 0;
    const hasU = S.own.length > 0, hasI = Object.keys(S.comp).length + Object.keys(S.done).length > 0, hasA = S.augs.length > 0;
    const it = hasI ? itemFit(c) : {v: 0, notes: [], okItems: new Set()};
    const ag = hasA ? augFit(c) : {v: 0, ok: new Set()};
    const [wc, wp] = MIX[S.stage], b = BON[S.stage];
    // Adéquation : ce que tu as déjà pour cette compo (unités, board, objets, augments).
    const fit = (hasU ? wc * coverage + wp * completion : 0) + (hasI ? b.it * it.v : 0) + (hasA ? b.aug * ag.v : 0);
    // PV comparés à ce qui est normal à ce stage : au-dessus, on peut viser plus fort (γ ↑) ;
    // en dessous, on joue ce qu'on a (γ ↓) et les compos gourmandes en niveaux sont pénalisées.
    const h = hpLevel();
    const g = Math.max(1.2, GAMMA[S.stage] + (h > 0 ? .5 * h : .7 * h));
    let malus = 0;
    if (h < -.25 && S.stage >= 3) malus = (c.style === 'fast9' ? .14 : c.style === 'fast8' ? .07 : 0) * Math.min(1, -h);
    // plus ton board est fourni, moins une compo qui ne l'utilise pas reçoit de points d'office
    const base = BASE[S.stage] * (1 - TUNE.kB * conf);
    const score = Math.pow(m.note, g) * (base + fit) * (1 - malus);
    const parts = [
      {k: 'cov', label: 'Tes unités', v: coverage, on: hasU},
      {k: 'comp', label: 'Board déjà construit', v: completion, on: hasU},
      {k: 'it', label: 'Tes objets', v: it.v, on: hasI},
      {k: 'aug', label: 'Tes augments', v: ag.v, on: hasA},
    ];
    return {score, fit, g, base, parts, malus, m, used, coverage, completion, it, ag, own};
  }

  /* ------------------------------------- directions : quoi prendre dans le shop
     Pour chaque compo, les unités pas encore à toi qui la font le plus avancer
     (gain d'adéquation × force de la compo), pondéré par la facilité à les trouver :
     une 1-2 PO se trouve facilement mais engage peu, une 3-4 PO engage plus mais se trouve moins. */
  // chances du shop par coût au niveau habituel du stage (≈ niv. 4-5, 6-7, 8) ; coût absent = pas conseillé
  const SHOP = {2: {1: .5, 2: .32, 3: .17}, 3: {1: .25, 2: .35, 3: .32, 4: .07}, 4: {1: .18, 2: .25, 3: .32, 4: .22, 5: .03}};
  const DIR_LV = {2: ['4', '5', '6'], 3: ['6', '7', '8'], 4: ['8', '9']};
  function withUnits(extra, fn) { const keep = S.own; S.own = [...keep, ...extra]; try { return fn(); } finally { S.own = keep; } }
  function easeOf(cost) {
    const sh = SHOP[S.stage], e = (sh[cost] || 0) / Math.max(...Object.values(sh));
    return e >= .6 ? ['facile', 'e1'] : e >= .3 ? ['moins courant', 'e2'] : ['rare', 'e3'];
  }
  function buyOptions(c, r0) {
    const sh = SHOP[S.stage], have = new Set(S.own.map(o => o.u)), best = Math.max(...Object.values(sh));
    const cand = new Set(c.early);
    for (const L of DIR_LV[S.stage]) for (const [u, f] of Object.entries(c.prog?.freq?.[L] || {})) if (f >= .3) cand.add(u);
    for (const u of c.F.keys()) cand.add(u);
    const pw = Math.pow(r0.m.note, r0.g), out = [];
    for (const u of cand) {
      const x = U[u];
      if (!x || have.has(u) || !sh[x.cost]) continue;
      const gain = pw * (withUnits([{u, s: 1}], () => rate(c)).fit - r0.fit);
      if (gain <= 1e-4) continue;
      const f = c.F.get(u);
      const role = !f ? 'early' : f.role === 'main' || f.role === 'carry' ? 'carry' : f.role === 'tank' ? 'tank' : 'final';
      // une unité à débloquer demande une condition en plus : un peu moins prioritaire
      out.push({u, gain, role, pri: gain * (sh[x.cost] / best) * (x.unlock ? .8 : 1)});
    }
    return out.sort((a, b) => b.pri - a.pri);
  }
  // Directions classées par potentiel : force × adéquation si tu prends les 2 premiers achats.
  // Une compo où tu as déjà des unités passe donc devant une compo à peine plus forte où tu n'as rien.
  function directions(list) {
    const dirs = [];
    for (const {c, r} of list) {
      const buys = buyOptions(c, r).slice(0, 3);
      if (!buys.length) continue;
      const r2 = withUnits(buys.slice(0, 2).map(b => ({u: b.u, s: 1})), () => rate(c));
      dirs.push({c, r, buys, pot: Math.pow(r.m.note, r.g) * r2.fit});
    }
    return dirs.sort((a, b) => b.pot - a.pot);
  }
  function dirHTML(d) {
    const {c, r} = d;
    const mine = r.used.filter(x => x.tag !== 'trait').sort((a, b) => b.r - a.r);
    const have = mine.length ? mine.map(x => `<span class="tag">${tile(x.o.u, {alt: ''})}${esc(uname(x.o.u))}${x.o.s > 1 ? ' ' + stars(x.o.s) : ''} <em class="${x.tag}">${TAGN[x.tag]}</em></span>`).join('')
      : '<span class="sp">rien encore</span>';
    const buys = d.buys.map((b, i) => {
      const x = U[b.u], [el, ec] = easeOf(x.cost);
      const ez = x.unlock ? `<em class="ez e3" title="${esc('À débloquer : ' + x.unlock)}">à débloquer</em>` : `<em class="ez ${ec}">${el}</em>`;
      return `<span class="tag${i === 0 ? ' b1' : ''}">${tile(b.u, {alt: '', lock: true})}${esc(uname(b.u))} <em class="${b.role}">${b.role === 'tank' ? 'tank' : TAGN[b.role]}</em>${ez}</span>`;
    }).join('<span class="or">ou</span>');
    return `<article class="dir">
      <div class="dh"><span class="tier t${esc(c.tier || 'M')}">${esc(c.tier || 'M')}</span><strong>${esc(c.title)}</strong><span class="sp">note ${Math.round(r.m.note * 100)}${STYLE[c.style] ? ' · ' + STYLE[c.style] : ''}</span><button type="button" class="go" data-goto="${esc(c.id)}">voir la compo</button></div>
      <div class="sr"><span class="sl">Tu as</span>${have}</div>
      <div class="sr"><span class="sl">Prends</span>${buys}</div>
    </article>`;
  }
  function renderDirs(list) {
    const dirs = directions(list).slice(0, 6);
    // achats qui servent plusieurs directions : à prendre sans hésiter s'ils passent dans le shop
    const multi = new Map();
    for (const d of dirs) for (const b of d.buys) multi.set(b.u, [...(multi.get(b.u) || []), d.c.title]);
    const poly = [...multi].filter(([, t]) => t.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 5);
    const polyHTML = poly.length ? `<div class="poly sr"><span class="sl">Achats polyvalents</span>${poly.map(([u, t]) => `<span class="tag">${tile(u, {alt: ''})}${esc(uname(u))} <em class="ez ${easeOf(U[u].cost)[1]}">${t.length} directions</em></span>`).join('')}<span class="sp">utiles pour plusieurs directions ci-dessous</span></div>` : '';
    $('#list').innerHTML = dirs.length ? polyHTML + dirs.map(dirHTML).join('') : '<div class="empty">Aucune direction pour ce filtre.</div>';
    $('#rt').textContent = S.own.length ? 'Où aller à partir de ton board' : 'Comment ouvrir ta partie';
    $('#rl').textContent = ({
      2: 'Stage 2 : unités jusqu\'à 3 PO. Une 1-2 PO se trouve facilement mais engage peu vers la compo ; une 3 PO engage plus mais se trouve moins. Pour chaque direction, prends en priorité la première unité (encadrée), sinon les suivantes.',
      3: 'Stage 3 : unités jusqu\'à 4 PO (les 4 PO restent rares au niveau 6-7). Pour chaque direction, prends en priorité la première unité (encadrée), sinon les suivantes.',
      4: 'Stage 4+ : toutes les unités. Ce que tu as déjà compte beaucoup : vise une direction où tu as déjà des unités.',
    })[S.stage];
  }

  /* ---------------------------------------------------------- rendu : gauche */
  const COSTS = [...new Set(Object.values(U).map(u => u.cost))].sort((a, b) => a - b);
  const UNITS = Object.entries(U).map(([id, u]) => ({id, ...u, key: norm(u.name + ' ' + u.traits.map(t => T[t]?.name || '').join(' '))}))
    .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'fr'));

  function renderUnits() {
    const q = norm(S.q.trim());
    const own = new Map(S.own.map(o => [o.u, o]));
    $('#units').innerHTML = COSTS.map(k => {
      const us = UNITS.filter(u => u.cost === k && (!q || u.key.includes(q)));
      if (!us.length) return '';
      return `<div class="grp k${k}"><i></i>${k === 7 ? 'Spéciaux (7 PO)' : k + ' PO'}</div><div class="grid">${us.map(u => {
        const o = own.get(u.id);
        return `<button type="button" class="u${o ? ' on' : ''}" data-add="${esc(u.id)}" aria-label="${esc(u.name)}${o ? ', ' + o.s + ' étoile(s)' : ''}">${tile(u.id, {st: o?.s, have: !!o, lock: true, alt: ''})}<b>${esc(u.name)}</b></button>`;
      }).join('')}</div>`;
    }).join('') || '<p class="hint">Aucun champion ne correspond.</p>';
  }

  function renderMine() {
    $('#mine').innerHTML = S.own.length ? S.own.map(o => `
      <div class="chip">
        <button type="button" class="eqb" data-eq="${esc(o.u)}" aria-pressed="${!!o.eq}" title="${o.eq ? 'Porte des objets (clic pour enlever)' : 'Clic : porte des objets'}" style="border:0;background:none;padding:0;width:100%">${tile(o.u, {st: o.s, have: false})}</button>
        ${o.eq ? '<span class="eq">obj.</span>' : ''}
        <button type="button" class="x" data-del="${esc(o.u)}" aria-label="Retirer ${esc(uname(o.u))}">×</button>
      </div>`).join('') : '<span class="ph">Aucune unité. Clique les champions plus bas.</span>';
    // traits actifs de mon board
    const cnt = {};
    for (const o of S.own) for (const t of U[o.u].traits) if (!T[t]?.unique) cnt[t] = (cnt[t] || 0) + 1;
    $('#traits').innerHTML = Object.entries(cnt).map(([t, n]) => {
      const bps = T[t]?.bps || [];
      let lvl = -1; bps.forEach((b, i) => { if (n >= b) lvl = i; });
      const next = bps.find(b => b > n);
      return {t, n, lvl, next, sty: lvl >= 0 ? T[t].sty[lvl] : 0};
    }).sort((a, b) => b.lvl - a.lvl || b.n - a.n).map(x => `<span class="tr ${x.lvl >= 0 ? 'on s' + x.sty : ''}" title="${esc(T[x.t].name)} : paliers ${esc((T[x.t].bps || []).join(' / '))}"><i><img src="${esc(src('t/' + x.t + '.webp'))}" alt=""></i><b>${x.n}</b>${x.next ? '/' + x.next : ''} ${esc(T[x.t].name)}</span>`).join('');
  }

  const COMPS_ORDER = Object.keys(IT).filter(i => IT[i].kind === 'comp' && /^DA_Component_|Component/.test(i));
  const DONE_LIST = Object.keys(IT).filter(i => IT[i].kind === 'craft' || IT[i].kind === 'emblem')
    .filter(i => IMG.has('i/' + i + '.webp'))
    .sort((a, b) => (IT[a].kind === 'emblem') - (IT[b].kind === 'emblem') || iname(a).localeCompare(iname(b), 'fr'));
  function renderItems() {
    $('#cmp').innerHTML = COMPS_ORDER.map(k => `<button type="button" data-c="${esc(k)}" data-n="${S.comp[k] || 0}" aria-label="${esc(iname(k))} : ${S.comp[k] || 0}">${iimg(k)}</button>`).join('');
    $('#done').innerHTML = DONE_LIST.map(k => `<button type="button" class="${IT[k].kind === 'emblem' ? 'em' : ''}" data-d="${esc(k)}" data-n="${S.done[k] || 0}" aria-label="${esc(iname(k))} : ${S.done[k] || 0}">${iimg(k)}</button>`).join('');
    const nd = Object.values(S.done).reduce((a, b) => a + b, 0);
    $('#donecount').textContent = nd ? `(${nd})` : '';
  }

  function renderAugs() {
    $('#augchips').innerHTML = S.augs.map(a => `<button type="button" data-ra="${esc(a)}" data-ta="${esc(a)}" aria-label="Retirer ${esc(AG[a]?.name)}">${esc(AG[a]?.name || a)}</button>`).join('');
    const q = norm($('#augq').value.trim());
    if (q.length < 2) { $('#augsug').innerHTML = ''; return; }
    const res = Object.entries(AG).filter(([id, a]) => !S.augs.includes(id) && norm(a.name).includes(q)).slice(0, 8);
    $('#augsug').innerHTML = res.map(([id, a]) => `<button type="button" role="option" data-aa="${esc(id)}" data-ta="${esc(id)}"><img src="${esc(src('g/' + id + '.webp'))}" alt="">${esc(a.name)} <small>${['', 'Argent', 'Or', 'Prismatique'][a.tier] || ''}</small></button>`).join('');
  }

  /* ---------------------------------------------------------- rendu : droite */
  const TAGN = {carry: 'carry', tank: 'tank à objets', final: 'board final', early: 'transition', cap: 'cap max', flex: 'flex', trait: 'trait'};
  let lastList = [];
  const tabOf = {};   // onglet ouvert dans chaque compo dépliée
  const TABS = [['lv', 'Par niveau'], ['var', 'Variantes'], ['aug', 'Augments']];

  /* Variantes du board final : boards réellement joués aux niveaux 8, 9 et 10 (MetaTFT),
     unités absentes du board de référence en pointillé, plus les objets alternatifs TFTAcademy. */
  function varsHTML(c, r) {
    if (!c.vars.length && !c.alt.length) return '<p class="sn">Pas de variante assez jouée pour cette compo.</p>';
    const base = new Set(c.F.keys());
    return `<div class="vars">
      ${c.vars.map(([L, us, cnt, avg]) => {
        const added = us.filter(u => !base.has(u)), gone = [...base].filter(u => !us.includes(u));
        return `<div class="var"><div class="lv"><b>Niv. ${L}</b><span>place moy. ${nf(avg, 2)}</span><span>${cnt.toLocaleString('fr-FR')} parties</span></div>
          <div><div class="bd">${us.slice().sort((a, b) => U[a].cost - U[b].cost).map(u => tile(u, {have: r.own.has(u), cls: base.has(u) ? '' : 'new', st: c.F.get(u)?.t || 0, alt: uname(u)})).join('')}${CODE.bouton(D, us, `${c.title}, variante niveau ${L}`)}</div>
          ${added.length || gone.length ? `<p class="sn">${added.length ? '+ ' + esc(added.map(uname).join(', ')) : ''}${added.length && gone.length ? ' · ' : ''}${gone.length ? '− ' + esc(gone.map(uname).join(', ')) : ''}</p>` : '<p class="sn">Identique au board de référence.</p>'}</div></div>`;
      }).join('')}
      ${c.alt.length ? `<div class="var"><div class="lv"><b>Objets</b><span>alternatifs (TFTAcademy)</span></div><div class="kit">${c.alt.map(([u, its]) => `<div class="kr">${tile(u, {have: r.own.has(u), alt: uname(u)})}<div class="its">${its.map(i => iimg(i)).join('')}</div></div>`).join('')}</div></div>` : ''}
      <p class="sn">Contour pointillé : unité absente du board de référence. Variantes tirées des parties MetaTFT de ce patch (boards aux mêmes unités regroupés, emblèmes ignorés).</p>
    </div>`;
  }

  // étiquettes « carry 1 », « carry 2 », « tank 1 »… dans l'ordre de priorité des objets
  function roleLabels(c) {
    const lab = new Map();
    let nc = 0, nt = 0;
    for (const f of [...c.F.values()].sort((a, b) => ROLE_W[b.role] - ROLE_W[a.role] || b.its.length - a.its.length)) {
      if (f.role === 'main' || f.role === 'carry') lab.set(f.u, ['carry', 'carry ' + (++nc)]);
      else if (f.role === 'tank') lab.set(f.u, ['tank', 'tank ' + (++nt)]);
    }
    return lab;
  }

  function rowHTML(c, r, idx) {
    const s = r.m.s, open = S.open.includes(c.id);
    const anyIn = hasInput();
    const note = Math.round(r.m.note * 100), fitP = Math.min(100, Math.round(r.fit * 100));
    const lvl = STYLE[c.style] || c.lvlText || '';
    const lab = roleLabels(c);
    // board final trié par coût : rôle au-dessus, nom puis objets dessous
    const mini = [...c.F.values()].sort((a, b) => U[a.u].cost - U[b.u].cost || ROLE_W[b.role] - ROLE_W[a.role]).map(f => {
      const l = lab.get(f.u), have = r.own.has(f.u);
      return `<span class="cu${have ? ' have' : ''}"><span class="rl ${l ? l[0] : ''}">${l ? l[1] : ''}</span>${tile(f.u, {have, st: f.t, alt: ''})}<span class="un" data-tu="${esc(f.u)}">${esc(shortName(f.u))}</span><span class="ci">${f.its.slice(0, 3).map(i => iimg(i)).join('')}</span></span>`;
    }).join('');
    const link = c.slug ? `<a class="lnk" href="https://tftacademy.com/tierlist/comps/${encodeURIComponent(c.slug)}" target="_blank" rel="noopener">Guide TFTAcademy ↗</a>`
      : `<a class="lnk" href="https://www.metatft.com/comps" target="_blank" rel="noopener">MetaTFT ↗</a>`;
    const ap = c.j < .7 ? '≈' : '';
    const st = s ? `<span class="ps" title="Stats MetaTFT, ${esc(RANKN[S.rank])}, ${D.meta.days} derniers jours${ap ? ' (compo approchante)' : ''}">
        <span>Place moy.</span><b class="pm">${ap}${nf(s.avg, 2)}</b>
        <span>Top 4</span><b>${nf(s.top4 * 100)} %</b>
        <span>Victoire</span><b>${nf(s.win * 100)} %</b>
        <span>Jouée</span><b>${nf(s.pick, 1)} %</b></span>` : '';
    return `<article class="row${open ? ' open' : ''}${idx === 0 && S.own.length ? ' first' : ''}" data-id="${esc(c.id)}">
      <div class="rb" role="button" tabindex="0" data-open="${esc(c.id)}" aria-expanded="${open}">
        <span class="sc t${esc(c.tier || 'M')}" title="Note méta : force de la compo sur 100${anyIn ? ` · adéquation à ta partie : ${fitP} %` : ''}">${note}${anyIn ? `<span class="fm"><i style="width:${fitP}%"></i></span>` : ''}</span>
        <span class="mid">
          <span class="tt">${c.tier ? `<span class="tier t${esc(c.tier)}" title="Tier TFTAcademy">${esc(c.tier)}</span>` : '<span class="tier tM" title="Compo MetaTFT sans guide">M</span>'}<strong>${esc(c.title)}</strong>${c.trend > 0 ? '<span class="trend up" title="En hausse selon TFTAcademy">▲</span>' : c.trend < 0 ? '<span class="trend down" title="En baisse selon TFTAcademy">▼</span>' : ''}<span class="trs">${traitBadges(c)}</span></span>
          <span class="ml">${esc([anyIn ? `adéquation ${fitP} %` : '', S.own.length ? `${r.used.filter(x => x.tag !== 'trait').length} de tes ${S.own.length} unités` : '', lvl, c.diff ? 'difficulté ' + DIFF[c.diff] : ''].filter(Boolean).join(' · '))}</span>
          <span class="mini">${mini}</span>
        </span>
        <span class="pl">${st}${link}${CODE.bouton(D, [...c.F.keys()], c.title, 'Copier le code')}</span>
        <span class="chev">${CHEV}</span>
      </div>
      ${open ? detHTML(c, r) : ''}
    </article>`;
  }

  function detHTML(c, r) {
    const s = r.m.s;
    // Résumé compact au-dessus des onglets : jauges sur une ligne, unités en petites pastilles.
    const pct = v => Math.min(100, Math.round(v * 100));
    const meter = (label, v, cls) => `<span class="sm ${cls}">${label} <b>${pct(v)}</b><i class="mb"><i style="width:${pct(v)}%"></i></i></span>`;
    const SHORTP = {cov: 'unités', comp: 'board', it: 'objets', aug: 'augments'};
    const mt = r.m;
    const parts = r.parts.filter(p => p.on).map(p => `${SHORTP[p.k]} ${pct(p.v)}`).join(' · ');
    const whyNote = `Note méta ${Math.round(mt.note * 100)} = ${mt.wS ? `stats MetaTFT ${Math.round((s?.stat || 0) * 100)}/100${c.j < .7 ? ' (compo approchante)' : ''}` : 'pas de stats'}${mt.wT ? ` et tier TFTAcademy ${esc(c.tier)}${c.trend ? (c.trend > 0 ? ' en hausse' : ' en baisse') : ''}` : ''}. `
      + (hasInput() ? `Rang = force puissance ${nf(r.g, 1)} × (${nf(r.base, 2)} + adéquation) : la force pèse lourd, mais une compo qui n'utilise rien de ton board perd vite du terrain quand ton board grandit.` : 'Sans unité ni objet choisi, le classement suit la note méta.')
      + (r.malus ? ' Malus PV bas : compo trop gourmande en niveaux.' : '');
    const whyRow = `<div class="sr"><span class="sl">Pourquoi ce rang</span>${meter('Force', mt.note, 'meta')}${hasInput()
      ? meter('Adéquation', r.fit, 'tot') + (parts ? `<span class="sp">(${parts})</span>` : '')
      : '<span class="sp">entre tes unités pour voir l\'adéquation</span>'}<details class="wnd"><summary>détail du calcul</summary><p class="wn">${whyNote}</p></details></div>`;
    const used = r.used.length ? `<div class="sr"><span class="sl">Tes unités</span>${r.used.sort((a, b) => b.r - a.r).map(x => `<span class="tag">${tile(x.o.u, {alt: ''})}${esc(uname(x.o.u))}${x.o.s > 1 ? ' ' + stars(x.o.s) : ''} <em class="${x.tag}">${x.tag === 'trait' ? esc(T[x.tr]?.name || 'trait') : TAGN[x.tag]}</em></span>`).join('')}</div>` : '';
    const miss = [...c.F.values()].filter(f => !r.own.has(f.u) || r.own.get(f.u).s < Math.min(f.t, 3))
      .sort((a, b) => ROLE_W[b.role] - ROLE_W[a.role] || U[a.u].cost - U[b.u].cost).slice(0, 5);
    const find = miss.length && S.own.length ? `<div class="sr"><span class="sl">À chercher</span>${miss.map(f => {
      const o = r.own.get(f.u);
      const what = (o ? `passer ${stars(Math.min(3, o.s + 1))}` : f.role === 'unit' ? '' : f.role === 'tank' ? 'tank' : 'carry')
        + (!o && U[f.u].unlock ? (U[f.u].unlockLvl ? ` · à débloquer, niv. ${U[f.u].unlockLvl}` : ' · à débloquer') : '');
      return `<span class="tag">${tile(f.u, {alt: '', lock: true})}${esc(uname(f.u))} <em class="${f.role === 'unit' ? 'final' : f.role === 'main' ? 'carry' : f.role}">${esc(what || U[f.u].cost + ' PO')}</em></span>`;
    }).join('')}</div>` : '';
    const tab = tabOf[c.id] || 'lv';
    const count = {var: c.vars.length + (c.alt.length ? 1 : 0), aug: augList(c).length, pro: c.tips.length + c.pro.length};
    const tabs = `<div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" class="tab" data-tab="${k}" data-cid="${esc(c.id)}" aria-selected="${tab === k}">${l}${k in count ? ` <span>${count[k]}</span>` : ''}</button>`).join('')}</div>`;
    const body = tab === 'var' ? varsHTML(c, r) : tab === 'aug' ? augTab(c, r) : tab === 'pro' ? proTab(c)
      : progHTML(c, r) + `<div class="two">${kitHTML(c, r)}${statsHTML(c)}</div>`;
    return `<div class="det">
      <div class="sum">${whyRow}${used || find ? `<div class="srs">${used}${find}</div>` : ''}</div>
      <div>${tabs}<div class="tabb" role="tabpanel">${body}</div></div>
    </div>`;
  }

  function progHTML(c, r) {
    const P = c.prog;
    const rows = [];
    if (c.early.length) rows.push({lv: 'Ouverture', sub: 'conseil TFTAcademy', board: c.early.map(u => [u, 0])});
    let rollL = null, rollMax = 0;
    for (const [L, v] of Object.entries(P?.rolls || {})) if (+L >= 4 && +L <= 9 && v > rollMax) { rollMax = v; rollL = L; }
    let prev = new Set(c.early);
    for (const L of ['4', '5', '6', '7', '8', '9']) {
      const b = P?.boards?.[L]?.[0];
      if (!b) continue;
      const t = P.time?.[L];
      const sub = [t ? 'vers ' + t : L === '4' ? 'stage 2' : '', P.rolls?.[L] >= 2 ? `≈ ${nf(P.rolls[L], 0)} rolls à ce niveau` : ''].filter(Boolean).join(' · ');
      const bySort = [...b[0]].sort((x, y) => U[x].cost - U[y].cost);
      rows.push({lv: 'Niveau ' + L, sub, roll: L === rollL, board: bySort.map(u => [u, prev.size && !prev.has(u) ? 1 : 0]), note: L === '8' || L === '9' ? `place moy. ${nf(b[2], 2)}` : ''});
      prev = new Set(b[0]);
    }
    const capU = [...(c.lvl9 || []), ...(c.caps || []).map(x => x[1])].filter(u => U[u]);
    if (capU.length) rows.push({lv: 'Cap max', sub: 'niveau 9-10', board: capU.map(u => [u, 1]), note: (c.caps || []).filter(x => x[0] && U[x[0]]).map(x => `${uname(x[1])} remplace ${uname(x[0])}`).join(' · ')});
    if (!rows.length) return '<p class="sn">Pas de progression disponible pour cette compo.</p>';
    const fl = P?.final || {};
    const finals = ['7', '8', '9'].filter(L => fl[L] && fl[L][0] > 200).map(L => `niv. ${L} → ${nf(fl[L][1], 2)}`).join(' · ');
    return `<div><p class="sn" style="margin:0 0 8px">Boards les plus joués sur MetaTFT à chaque niveau${rollL ? ' ; en rose, le niveau où l\'on rolle le plus' : ''}.</p>
      <div class="steps">${rows.map(x => `<div class="step${x.roll ? ' roll' : ''}">
        <div class="lv"><b>${esc(x.lv)}</b><span>${esc(x.sub || '')}</span>${x.roll ? '<em>Roll ici</em>' : ''}</div>
        <div><div class="bd">${x.board.map(([u, isNew]) => tile(u, {have: r.own.has(u), cls: isNew ? 'new' : '', st: c.F.get(u)?.t || 0, alt: uname(u)})).join('')}${x.lv === 'Cap max' ? '' : CODE.bouton(D, x.board.map(b => b[0]), `${c.title}, ${x.lv.toLowerCase()}`)}</div>${x.note ? `<p class="sn">${esc(x.note)}</p>` : ''}</div>
      </div>`).join('')}</div>
      <p class="sn">Contour pointillé : unité qui arrive à ce niveau. ${finals ? 'Place moyenne selon le niveau final atteint : ' + esc(finals) + '.' : ''}</p></div>`;
  }

  function kitHTML(c, r) {
    const holders = [...c.F.values()].filter(f => f.its.length).sort((a, b) => ROLE_W[b.role] - ROLE_W[a.role]);
    if (!holders.length) return '<div></div>';
    const ok = r.it.okItems || new Set();
    const lab = roleLabels(c);
    return `<div><h4>Objets des porteurs</h4><div class="kit">${holders.map(f => `<div class="kr">${tile(f.u, {have: r.own.has(f.u), alt: uname(f.u)})}<div class="its">${f.its.map(i => iimg(i, ok.has(i) ? 'ok' : '')).join('')}</div><span class="rl ${lab.get(f.u)?.[0] || ''}">${esc(lab.get(f.u)?.[1] || 'utilitaire')}</span></div>`).join('')}</div>
      ${c.carousel.length ? `<p class="sn">Priorité au carrousel :</p><div class="its">${c.carousel.map(i => iimg(i)).join('')}</div>` : ''}
      ${r.it.notes.length ? `<p class="craft">${r.it.notes.map(n => '<b>✓</b> ' + esc(n)).join('<br>')}</p>` : ''}</div>`;
  }

  // augments conseillés : TFTAcademy + notes de joueurs pros (MetaTFT), sans doublon
  function augList(c) {
    const m = new Map();
    for (const a of c.augs) if (AG[a]) m.set(a, {id: a, ta: true, pro: ''});
    for (const [a, t] of c.augTier || []) if (AG[a]) { const x = m.get(a) || {id: a, ta: false, pro: ''}; x.pro = t; m.set(a, x); }
    return [...m.values()].sort((a, b) => (b.pro === 'S') - (a.pro === 'S') || (b.ta && !!b.pro) - (a.ta && !!a.pro));
  }
  function augTab(c, r) {
    const L = augList(c);
    if (!L.length) return '<p class="sn">Pas d\'augment conseillé pour cette compo.</p>';
    const ok = r.ag.ok || new Set();
    const groups = [[3, 'Prismatiques'], [2, 'Or'], [1, 'Argent'], [0, 'Autres']];
    return `${c.augTypes.length ? `<p class="sn" style="margin:0 0 8px">Priorité TFTAcademy : ${esc(c.augTypes.map(t => ({ITEMS: 'objets', ECON: 'économie', COMBAT: 'combat'}[t] || t)).join(' > '))}.</p>` : ''}
      <div class="aggs">${groups.map(([t, name]) => {
        const xs = L.filter(x => (AG[x.id]?.tier || 0) === t);
        return xs.length ? `<div class="agg"><h5 class="r${t}">${name}</h5><div class="augl">${xs.map(x => `<span class="ag${ok.has(x.id) || S.augs.includes(x.id) ? ' ok' : ''}" data-ta="${esc(x.id)}"><img src="${esc(src('g/' + x.id + '.webp'))}" alt="">${esc(AG[x.id].name)}${x.pro ? `<em class="pt">pro ${esc(x.pro)}</em>` : ''}${x.ta ? '<em class="tt2">TFTA</em>' : ''}</span>`).join('')}</div></div>` : '';
      }).join('')}</div>
      <p class="sn">« TFTA » : conseillé par le guide TFTAcademy. « pro S / A » : noté par un joueur pro sur MetaTFT. Survole un augment pour sa description.</p>`;
  }
  function proTab(c) {
    if (!c.tips.length && !c.pro.length) return '<p class="sn">Pas de conseil disponible pour cette compo.</p>';
    return `${c.tips.length ? `<div class="tipg"><h5>Guide TFTAcademy <span>(texte original, en anglais)</span></h5>
        ${c.tips.map(([st, tx]) => `<div class="tipr"><b>${esc(st)}</b><p>${esc(tx)}</p></div>`).join('')}
        ${c.slug ? `<a href="https://tftacademy.com/tierlist/comps/${encodeURIComponent(c.slug)}" target="_blank" rel="noopener">Lire le guide complet ↗</a>` : ''}</div>` : ''}
      ${c.pro.length ? `<div class="tipg"><h5>Notes de joueurs pros <span>(plans d'équipe publics sur MetaTFT, proches de cette compo)</span></h5>
        ${c.pro.map(p => `<div class="tipr"><b>${esc(p.by || 'Joueur pro')}</b>${p.title ? `<span class="pt2">${esc(p.title)}</span>` : ''}<p class="pre">${esc(p.notes)}</p></div>`).join('')}</div>` : ''}`;
  }

  function statsHTML(c) {
    const s = stats(c, S.rank);
    if (!s) return '<div></div>';
    const rows = ['tous', 'platine', 'diamant', 'master'].map(k => [k, stats(c, k)]).filter(([, x]) => x && x.n > 300);
    return `<div><h4>Selon le rang (MetaTFT, ${D.meta.days} derniers jours)${c.j < .7 ? ' : compo approchante' : ''}</h4>
      <div class="rk">${rows.map(([k, x]) => `<span class="${k === S.rank ? 'on' : ''}">${esc(RANKN[k])}</span><b>${nf(x.avg, 2)}</b><b>${nf(x.top4 * 100, 0)} %</b><b>${nf(x.win * 100, 0)} %</b><em>${x.n.toLocaleString('fr-FR')}</em>`).join('')}</div>
      <p class="sn">Colonnes : place moyenne, top 4, victoire, nombre de parties.</p></div>`;
  }

  // Force minimale : par tier TFTAcademy, ou par note méta pour les compos sans guide.
  const TIER_OK = {B: ['S', 'A', 'B'], A: ['S', 'A']}, NOTE_MIN = {B: .55, A: .68};
  function strongEnough(c, r) {
    if (!S.minT) return true;
    return c.tier ? TIER_OK[S.minT].includes(c.tier) : r.m.note >= NOTE_MIN[S.minT];
  }

  function renderList() {
    const anyIn = hasInput();
    const all = D.comps.filter(c => (S.showx || c.tier !== 'X') && (!S.style || c.style === S.style)).map(c => ({c, r: rate(c)}));
    let list = all.filter(x => strongEnough(x.c, x.r));
    if (S.view === 'dirs') { lastList = []; return renderDirs(list); }
    const by = S.sort === 'best' && !anyIn ? 'meta' : S.sort;
    const avg = x => x.r.m.s ? x.r.m.s.avg : 9, t4 = x => x.r.m.s ? x.r.m.s.top4 : 0;
    list.sort((a, b) => by === 'meta' ? b.r.m.note - a.r.m.note
      : by === 'avg' ? avg(a) - avg(b)
      : by === 'top4' ? t4(b) - t4(a)
      : by === 'fit' ? b.r.fit - a.r.fit || b.r.m.note - a.r.m.note
      : b.r.score - a.r.score);
    lastList = list;
    $('#list').innerHTML = list.length ? list.map((x, i) => rowHTML(x.c, x.r, i)).join('') : '<div class="empty">Aucune compo pour ce filtre.</div>';
    const top = list[0];
    if (!anyIn) {
      $('#rt').textContent = 'Les compos les plus solides du patch';
      $('#rl').textContent = 'Classées par note méta. Ajoute tes unités, objets ou augments pour un classement adapté à ta partie.';
    } else if (top) {
      $('#rt').textContent = 'Ton meilleur cap : ' + top.c.title;
      const second = list[1];
      const close = second && second.r.score > top.r.score * .93 ? ` ${second.c.title} est presque à égalité : garde les deux options ouvertes.` : '';
      // la compo qui colle le mieux, si elle n'est pas celle conseillée (souvent car plus faible)
      const bf = [...all].sort((a, b) => b.r.fit - a.r.fit)[0];
      const nUsed = x => x.r.used.filter(u => u.tag !== 'trait').length;
      const bfT = bf?.c.tier ? ' (tier ' + bf.c.tier + ')' : '';
      let weak = '';
      if (bf && bf.c.id !== top.c.id && bf.r.m.note < top.r.m.note) {
        // aucune compo S ou A n'utilise tes unités : on montre les plus solides, en le disant
        if (S.own.length && nUsed(bf) && !all.some(x => ['S', 'A'].includes(x.c.tier) && nUsed(x)))
          weak = ` Aucune compo S ou A n'utilise tes unités : voici les plus solides. Tes unités servent surtout à ${bf.c.title}${bfT}, plus faible : garde-les comme transition.`;
        else if (bf.r.fit > top.r.fit + .12)
          weak = ` Ton board colle surtout à ${bf.c.title}${bfT}, mais elle est nettement moins forte : garde ces unités comme transition plutôt que d'y aller.`;
      }
      $('#rl').textContent = ({2: 'Stage 2 : tes unités servent surtout de transition, vise une compo forte.', 3: 'Stage 3 : c\'est le moment de choisir une direction.', 4: 'Stage 4+ : ce que tu as déjà construit pèse plus, pivoter coûte cher.'})[S.stage] + close + weak;
    }
  }

  function render() {
    for (const b of document.querySelectorAll('#stage button')) b.setAttribute('aria-pressed', b.dataset.v == S.stage);
    if (document.activeElement !== $('#hp')) $('#hp').value = S.hp ?? '';
    hpHint();
    for (const b of document.querySelectorAll('#vt [data-view]')) b.setAttribute('aria-selected', b.dataset.view === S.view);
    $('#sort').hidden = S.view === 'dirs'; $('#legend').hidden = S.view === 'dirs';
    $('#sort').value = S.sort; $('#rank').value = S.rank; $('#style').value = S.style; $('#mint').value = S.minT || ''; $('#showx').checked = S.showx;
    renderMine(); renderUnits(); renderItems(); renderAugs(); renderList(); save();
  }

  /* ---------------------------------------------------------- fiche champion */
  const tip = $('#tip');
  let tipT = null, tipFor = null;
  function segs(a) {
    return (a || []).map(g => g[0] === 'n' ? '<br>' : g[0] === 'v' ? `<span class="v ${esc(g[2])}">${esc(g[1])}</span>` : `<span class="${g[0]}">${esc(g[1])}</span>`).join('');
  }
  function sheet(u) {
    const x = U[u]; if (!x) return '';
    const ab = x.ab || {};
    const inC = D.comps.filter(c => c.F.has(u) && c.tier !== 'X').map(c => ({c, role: c.F.get(u).role, m: metaNote(c).note}))
      .sort((a, b) => (a.role === 'unit') - (b.role === 'unit') || b.m - a.m).slice(0, 3);
    const st = x.st || {};
    return `<div class="hdr k${x.cost}" style="background-image:url('${esc(src('s/' + u + '.webp'))}')">
        <div class="hi"><span class="nm">${esc(x.name)}</span><span class="rl">${esc(x.role || '')}</span>
          <span class="ts">${x.traits.filter(t => !T[t]?.unique).map(t => `<span><img src="${esc(src('t/' + t + '.webp'))}" alt="">${esc(T[t]?.name || t)}</span>`).join('')}</span></div>
        <span class="cost">${x.cost} PO</span></div>
      <div class="bd2">
        <div class="abh"><img src="${esc(src('a/' + u + '.webp'))}" alt=""><b>${esc(ab.name || '')}</b><span class="mana">${ab.mana?.[1] ? `${ab.mana[0] ?? 0}/${ab.mana[1]} mana` : ''}</span></div>
        <p class="ds">${segs(ab.desc)}</p>
        ${ab.foot?.length ? `<div class="ft">${ab.foot.map(f => `<span>${segs(f)}</span>`).join('')}</div>` : ''}
        <div class="sts"><span>PV <b>${st.hp ?? '?'}</b></span><span>Dégâts <b>${st.ad ?? '?'}</b></span><span>Vit. att. <b>${st.as != null ? nf(st.as, 2) : '?'}</b></span><span>Armure <b>${st.ar ?? '?'}</b></span><span>RM <b>${st.mr ?? '?'}</b></span><span>Portée <b>${st.rg ?? '?'}</b></span></div>
        ${x.unlock ? `<div class="ul"><b>À débloquer${x.unlockLvl ? ` (niveau ${esc(x.unlockLvl)} minimum)` : ''} :</b> ${esc(x.unlock)}</div>` : ''}
        ${x.best?.length ? `<div class="bi">Meilleurs objets ${x.best.map(i => `<img src="${esc(src('i/' + i + '.webp'))}" alt="${esc(iname(i))}" title="${esc(iname(i))}">`).join('')}</div>` : ''}
        ${inC.length ? `<div class="inc">${inC.map(y => `<b>${esc(y.c.title)}</b> (${y.role === 'unit' ? 'board' : y.role === 'tank' ? 'tank' : 'carry'})`).join(' · ')}</div>` : ''}
      </div>`;
  }
  function itemSheet(i) {
    const x = IT[i]; if (!x) return '';
    return `<b>${esc(x.name)}</b>${x.rec.length === 2 ? `<div class="rc">${x.rec.map(r => `<img src="${esc(src('i/' + r + '.webp'))}" alt="">`).join(' + ')} ${esc(x.rec.map(iname).join(' + '))}</div>` : ''}`;
  }
  function place(el) {
    const r = el.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = r.right + 10, y = r.top - 10;
    if (x + tw > innerWidth - 8) x = r.left - tw - 10;
    if (x < 8) x = Math.max(8, Math.min(innerWidth - tw - 8, r.left));
    if (x === Math.max(8, Math.min(innerWidth - tw - 8, r.left))) y = r.bottom + 8;
    if (y + th > innerHeight - 8) y = Math.max(8, innerHeight - th - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  /* fiche de trait : description, paliers (celui atteint par la compo en surbrillance), champions */
  function traitSheet(t, n) {
    const x = T[t]; if (!x) return '';
    let lvl = -1; (x.bps || []).forEach((b, i) => { if (n >= b) lvl = i; });
    return `<div class="th"><span class="trb s${lvl >= 0 ? x.sty[lvl] : 0}"><i><img src="${esc(src('t/' + t + '.webp'))}" alt=""></i></span><b>${esc(x.name)}</b>${n ? `<span class="tc">${n}${x.stars ? ' ★' : ''} dans la compo</span>` : ''}</div>
      <div class="bd2">
        ${x.desc?.length ? `<p class="ds">${segs(x.desc)}</p>` : ''}
        ${(x.bps || []).length ? `<div class="bps">${x.bps.map((b, i) => `<div class="bp${i === lvl ? ' on' : ''}"><span class="bn s${x.sty[i]}">${b}${x.stars ? '★' : ''}</span><span class="ds">${segs(x.eff?.[i])}</span></div>`).join('')}</div>` : ''}
        ${(x.units || []).length ? `<div class="tu">${x.units.slice().sort((a, b) => U[a].cost - U[b].cost).map(u => tile(u, {alt: uname(u)})).join('')}</div>` : ''}
      </div>`;
  }
  const RAR = ['', 'Argent', 'Or', 'Prismatique'];
  function augSheet(a) {
    const x = AG[a]; if (!x) return '';
    return `<div class="th"><img class="agi" src="${esc(src('g/' + a + '.webp'))}" alt=""><b>${esc(x.name)}</b><span class="tc r${x.tier}">${esc(RAR[x.tier] || '')}</span></div>
      <div class="bd2">${x.desc?.length ? `<p class="ds">${segs(x.desc)}</p>` : '<p class="ds">Pas de description.</p>'}
      ${x.traits?.length ? `<div class="inc">Lié à : <b>${esc(x.traits.map(t => T[t]?.name || t).join(', '))}</b></div>` : ''}</div>`;
  }
  function showTip(el) {
    const u = el.dataset.tu, i = el.dataset.ti, t = el.dataset.tt, a = el.dataset.ta;
    tip.className = 'tip' + (i ? ' it' : t ? ' trt' : a ? ' agt' : '');
    tip.innerHTML = u ? sheet(u) : t ? traitSheet(t, +el.dataset.tn || 0) : a ? augSheet(a) : itemSheet(i);
    tip.hidden = false; tipFor = el; place(el);
  }
  function hideTip() { clearTimeout(tipT); tip.hidden = true; tipFor = null; }
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    if (e.target.closest('#tip')) return;
    const el = e.target.closest('[data-tu],[data-ti],[data-tt],[data-ta]');
    if (!el) { if (tipFor) hideTip(); return; }
    if (el === tipFor) return;
    clearTimeout(tipT); tipT = setTimeout(() => showTip(el), 180);
  });
  document.addEventListener('scroll', hideTip, true);
  // tactile : appui long = fiche
  let lp = null, lpFired = false;
  document.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    const el = e.target.closest('[data-tu],[data-ti],[data-tt],[data-ta]'); if (!el) { hideTip(); return; }
    lpFired = false; lp = setTimeout(() => { lpFired = true; showTip(el); }, 450);
  });
  document.addEventListener('pointerup', () => clearTimeout(lp));
  document.addEventListener('click', e => { if (lpFired) { e.preventDefault(); e.stopPropagation(); lpFired = false; } }, true);

  /* ---------------------------------------------------------- évènements */
  $('#units').addEventListener('click', e => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    snap();
    const u = b.dataset.add, o = S.own.find(x => x.u === u);
    if (!o) S.own = [...S.own, {u, s: 1, eq: false}];
    else if (o.s < 3) S.own = S.own.map(x => x.u === u ? {...x, s: x.s + 1} : x);
    else S.own = S.own.filter(x => x.u !== u);
    hideTip(); render();
  });
  $('#units').addEventListener('contextmenu', e => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    e.preventDefault();
    if (!S.own.some(x => x.u === b.dataset.add)) return;
    snap(); S.own = S.own.filter(x => x.u !== b.dataset.add); hideTip(); render();
  });
  $('#mine').addEventListener('click', e => {
    const d = e.target.closest('[data-del]'), q = e.target.closest('[data-eq]');
    if (d) { snap(); S.own = S.own.filter(x => x.u !== d.dataset.del); }
    else if (q) { snap(); S.own = S.own.map(x => x.u === q.dataset.eq ? {...x, eq: !x.eq} : x); }
    else return;
    hideTip(); render();
  });
  $('#cmp').addEventListener('click', e => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    snap(); const k = b.dataset.c, v = ((S.comp[k] || 0) + 1) % 4;
    S.comp = {...S.comp}; if (v) S.comp[k] = v; else delete S.comp[k]; render();
  });
  for (const [id, key, attr] of [['#cmp', 'comp', 'c'], ['#done', 'done', 'd']]) $(id).addEventListener('contextmenu', e => {
    const b = e.target.closest(`[data-${attr}]`); if (!b) return;
    e.preventDefault();
    const k = b.dataset[attr], v = (S[key][k] || 0) - 1;
    if (v < 0) return;
    snap(); S[key] = {...S[key]}; if (v) S[key][k] = v; else delete S[key][k]; render();
  });
  $('#done').addEventListener('click', e => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    snap(); const k = b.dataset.d, v = ((S.done[k] || 0) + 1) % 3;
    S.done = {...S.done}; if (v) S.done[k] = v; else delete S.done[k]; render();
  });
  $('#augq').addEventListener('input', renderAugs);
  $('#augsug').addEventListener('click', e => {
    const b = e.target.closest('[data-aa]'); if (!b) return;
    snap(); S.augs = [...S.augs, b.dataset.aa].slice(-4); $('#augq').value = ''; render(); $('#augq').focus();
  });
  $('#augq').addEventListener('keydown', e => { if (e.key === 'Enter') { const b = $('#augsug button'); if (b) b.click(); } });
  $('#augchips').addEventListener('click', e => {
    const b = e.target.closest('[data-ra]'); if (!b) return;
    snap(); S.augs = S.augs.filter(a => a !== b.dataset.ra); render();
  });
  $('#stage').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; S.stage = +b.dataset.v; render(); });
  $('#hp').addEventListener('input', e => {
    const v = e.target.value.trim();
    S.hp = v === '' ? null : Math.max(0, Math.min(100, Math.round(+v)));
    renderList(); hpHint(); save();
  });
  $('#undo').addEventListener('click', () => { const h = hist.pop(); if (!h) return; Object.assign(S, JSON.parse(h)); $('#undo').disabled = !hist.length; render(); });
  $('#clear').addEventListener('click', () => {
    if (!S.own.length && !Object.keys(S.comp).length && !Object.keys(S.done).length && !S.augs.length) return;
    snap(); S.own = []; S.comp = {}; S.done = {}; S.augs = []; S.open = []; render();
  });
  $('#q').value = S.q;
  $('#q').addEventListener('input', e => { S.q = e.target.value; renderUnits(); save(); });
  for (const [id, k] of [['#sort', 'sort'], ['#rank', 'rank'], ['#style', 'style'], ['#mint', 'minT']]) $(id).addEventListener('change', e => { S[k] = e.target.value; render(); });
  $('#showx').addEventListener('change', e => { S.showx = e.target.checked; render(); });
  const redrawRow = id => {
    const row = document.querySelector(`#list .row[data-id="${CSS.escape(id)}"]`), x = lastList.find(y => y.c.id === id);
    if (row && x) row.outerHTML = rowHTML(x.c, x.r, lastList.indexOf(x));
  };
  const toggleRow = id => { S.open = S.open.includes(id) ? S.open.filter(x => x !== id) : [...S.open, id]; redrawRow(id); save(); };
  $('#vt').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (!b) return; S.view = b.dataset.view; hideTip(); render(); });
  $('#list').addEventListener('click', e => {
    if (e.target.closest('a')) return;                 // lien guide : ne pas déplier
    const go = e.target.closest('[data-goto]');
    if (go) {                                          // direction → compo dépliée dans l'onglet Compos
      const id = go.dataset.goto; S.view = 'comps'; if (!S.open.includes(id)) S.open = [...S.open, id];
      hideTip(); render();
      document.querySelector(`#list .row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({block: 'start'});
      return;
    }
    const tb = e.target.closest('[data-tab]');
    if (tb) { tabOf[tb.dataset.cid] = tb.dataset.tab; hideTip(); redrawRow(tb.dataset.cid); return; }
    if (e.target.closest('.det')) return;              // clic dans le détail : ne pas replier
    const b = e.target.closest('[data-open]'); if (!b) return;
    toggleRow(b.dataset.open);
  });
  $('#list').addEventListener('keydown', e => {
    const b = e.target.closest('.rb[data-open]');
    if (!b || e.target !== b || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); const id = b.dataset.open; toggleRow(id);
    document.querySelector(`#list .row[data-id="${CSS.escape(id)}"] .rb`)?.focus();
  });

  /* ---------------------------------------------------------- textes fixes */
  const m = D.meta;
  const dt = new Date(m.date + 'T12:00').toLocaleDateString('fr-FR', {day: 'numeric', month: 'long', year: 'numeric'});
  $('#sub').textContent = `Set ${m.setNum} · patch ${m.patch} · données du ${dt}. Entre ce que tu as : la page classe les compos vers lesquelles t'orienter.`;
  // âge des données : rappel de mise à jour au bout d'une semaine
  const ageDays = Math.floor((Date.now() - new Date(m.date + 'T12:00').getTime()) / 864e5);
  if (ageDays >= 7) { $('#age').hidden = false; $('#age').textContent = `Données vieilles de ${ageDays} jours.`; }
  $('#src').innerHTML = `Sources : <a href="https://www.metatft.com/comps" target="_blank" rel="noopener">MetaTFT</a> (statistiques, boards niveau par niveau, timings, meilleurs objets, textes du jeu en français) et <a href="https://tftacademy.com/tierlist/comps" target="_blank" rel="noopener">TFTAcademy</a> (tiers, unités d'ouverture, objets et augments conseillés, cap max). ${D.comps.length} compos, ${(m.boards.platine || 0).toLocaleString('fr-FR')} boards Platine+ sur ${m.days} jours.`;
  $('#howto').innerHTML = `
    <p><b>Note méta (sur 100)</b> : la force de la compo, indépendamment de ta partie.</p>
    <ul>
      <li>60 % viennent des stats MetaTFT du rang choisi : placement moyen (50 %), top 4 (30 %) et 1re place (20 %). Les compos peu jouées sont tirées vers la moyenne, pour qu'un petit échantillon chanceux ne passe pas devant.</li>
      <li>40 % viennent du tier des experts TFTAcademy (S, A, B, C, X), corrigé par leur tendance (en hausse ou en baisse). Un S ne compte qu'un peu plus qu'un A : entre les deux, ce sont surtout les stats qui départagent. Le tier capte ce que les stats ratent : une compo forte mais difficile, ou trop contestée.</li>
      <li>D'où un S au placement moyen un peu moins bon qui peut passer devant un A : le tri « Placement moyen » est là si tu veux les stats brutes.</li>
    </ul>
    <p><b>Adéquation à ta partie</b> (jauge verte sous la note) : ce que tu as déjà pour cette compo.</p>
    <ul>
      <li><b>Tes unités</b> : chaque unité a un poids selon son coût, ses étoiles et ses objets (une 4 PO 2★ pèse plus qu'une 1 PO 3★). On compte ce poids selon le rôle de l'unité dans la compo : carry, board final, transition (si elle est fréquente dans les boards réels MetaTFT des niveaux 4 à 7 ; une 1-2 PO y compte presque autant que dans le board final, une 4-5 PO beaucoup moins), cap max, trait majeur. Seules les unités utiles à la compo comptent : celles qui ne lui servent pas ne la pénalisent pas (3 unités utiles valent autant, que tu en aies entré 3 ou 7). Une unité 1★ seule reste un signal faible, trois unités utiles comptent vraiment.</li>
      <li><b>Board déjà construit</b> : la part du board final que tu as, carrys comptés double, étoiles prises en compte (une cible 3★ n'est complète qu'en 3★).</li>
      <li><b>Tes objets</b> : objets terminés et composants qui font les objets des carrys, emblèmes qui activent un trait majeur.</li>
      <li><b>Tes augments</b> : un augment de trait est presque décisif si le trait est majeur dans la compo ; les augments génériques conseillés pèsent peu.</li>
    </ul>
    <p><b>Classement « Meilleur choix »</b> = force<sup>γ</sup> × (base + adéquation). La force est élevée à une puissance (3 au stage 2, 2,5 au stage 3, 1,6 au stage 4+) : une compo plus faible doit coller nettement mieux à ta partie pour passer devant. La base (part donnée à toute compo forte) fond vite à mesure que tu entres des unités : dès 3 ou 4 unités, une S qui n'en utilise aucune passe derrière les compos qui les utilisent. <b>PV</b> (optionnel) : comparés à ce qui est normal pour le stage (ex. 62 PV, c'est bas au stage 2 mais confortable au stage 4). Au-dessus de la normale, la force compte encore plus ; en dessous, on joue ce qu'on a et Fast 8 / Fast 9 sont pénalisées. C'est un réglage d'appoint, l'effet reste modéré.</p>
    <p>Le filtre « Force minimale » retire carrément les compos trop faibles, et le tri « Adéquation à ma partie » montre celles qui collent le mieux, quelle que soit leur force.</p>
    <p><b>Onglet Directions</b> : pour les compos les plus prometteuses, ce que tu as déjà et les unités à prendre dans le shop. Chaque unité possible est notée selon ce qu'elle apporte à la compo (une carry ou une unité finale engage plus qu'une unité de transition, une 3-4 PO plus qu'une 1-2 PO) et selon la facilité à la trouver au stage (chances du shop au niveau habituel : jusqu'à 3 PO au stage 2, 4 PO au stage 3). Étiquettes : « facile », « moins courant », « rare », « à débloquer » (condition au survol). Les directions sont classées par force × où tu en serais après les 2 premiers achats : une compo où tu as déjà des unités passe devant une compo à peine plus forte où tu n'as rien. « Achats polyvalents » : unités utiles à plusieurs directions.</p>`;

  if (location.hash === "#debug") window.BDEBUG = {rate, metaNote, S, D, W: {REF, MIX, GAMMA, BASE, EARLY_W, TUNE, TIER}};
  render();
})();
