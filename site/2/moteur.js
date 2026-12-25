'use strict';
/* Boussole TFT 2 : le moteur. Aucun affichage ici, tout est testable seul.

   Principe : chaque compo reçoit des points.
     points = force (stats + experts) + indices (ce que tu as) + emblèmes
   Un indice répond à : « quand on voit cette unité (ou cet objet) en début de partie,
   de combien cette compo devient-elle plus probable que d'habitude ? ». C'est mesuré sur
   les plateaux réellement joués, pas réglé à la main. Une unité que tout le monde joue
   (Taric) dit peu de chose ; une unité typique d'une compo (Qiyana) en dit beaucoup.
   Une unité inutile à une compo ne la pénalise presque pas. Un emblème n'est pas un indice : il
   change vraiment la force de la compo, d'un nombre de places mesuré (voir « emblèmes »). */
(function (root) {
  root.MOTEUR = function (D, R) {
    const U = D.units, T = D.traits, IT = D.items, AG = D.augs, DB = D.debuts || {uix: [], cix: [], boards: [], force: {base: {}, w: {}}};
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const K = {
      force: {2: 9, 3: 8.5, 4: 7},     // poids de la force : 0,1 point de note = 0,9 point au stage 2
      eps: .25,                        // part de « bruit » : une unité hors sujet ne coûte presque rien
      neg: .5,                         // un indice contraire pèse moitié moins qu'un indice favorable
      etoile: [0, 1, 1.35, 1.8],
      sat: {2: 5, 3: 6.5, 4: 8},       // les indices plafonnent : la force garde toujours son mot à dire
      objet: 1.5, fini: 1,
    };
    const TIER = {S: .86, A: .82, B: .64, C: .46, X: .5};

    /* ------------------------------------------------ préparation des compos */
    const C = D.comps, ROLE_W = {main: 2.2, carry: 1.7, tank: 1.3, unit: 1};
    const cidx = new Map(DB.cix.map((c, i) => [c, i]));
    const actifs = tn => Object.entries(tn).map(([t, n]) => {       // traits actifs, du plus haut palier au plus bas
      const bps = T[t]?.bps || []; let lvl = -1; bps.forEach((b, i) => { if (n >= b) lvl = i; });
      return {t, n, lvl, sty: lvl >= 0 ? T[t].sty[lvl] : 0};
    }).filter(x => x.lvl >= 0).sort((a, b) => b.sty - a.sty || b.n - a.n);
    for (const c of C) {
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
      c.allTraits = new Set(Object.keys(cnt));
      c.core = new Set(Object.keys(cnt).filter(t => T[t]?.bps?.length && T[t].bps[0] >= 2 && cnt[t] >= T[t].bps[0]));
      c.major = new Set([...c.core].filter(t => cnt[t] >= Math.min(4, T[t].bps[1] ?? T[t].bps[0]) && cnt[t] >= 3));
      const tn = {};
      for (const f of c.F.values()) for (const t of U[f.u]?.traits || []) tn[t] = (tn[t] || 0) + (T[t]?.stars ? clamp(f.t, 1, 3) : 1);
      c.tlist = actifs(tn);
      c.pres = c.pres || {}; c.vars = c.vars || []; c.alt = c.alt || []; c.its = c.its || []; c.pos = c.pos || {};
      c.lvl9 = c.lvl9 || []; c.caps = c.caps || []; c.augs = c.augs || []; c.augTier = c.augTier || [];
      c.cond = c.tier === 'X';                 // compo situationnelle : cachée tant que son augment (ou objet) n'est pas là
      c.reroll = /^reroll/.test(c.style) || [...c.F.values()].filter(f => f.t >= 3).length >= 2;
      c.ci = c.cid != null ? cidx.get(c.cid) : undefined;
      // composants que réclament les objets réellement portés dans cette compo
      const k = {}; let z = 0;
      const src = c.its.length ? c.its.map(x => [x[0], x[1]]) : c.final.flatMap(f => f[2].map(i => [i, 1]));
      for (const [i, p] of src) for (const r of IT[i]?.rec || []) { k[r] = (k[r] || 0) + p; z += p; }
      c.kshare = {}; for (const r in k) c.kshare[r] = k[r] / z;
      c.irate = {}; for (const [i, p] of c.its) c.irate[i] = p;
      for (const f of c.final) for (const i of f[2]) c.irate[i] = Math.max(c.irate[i] || 0, .35);
      // composants qui comptent pour les porteurs principaux
      c.goodItems = new Set(c.final.flatMap(f => f[2]));
    }
    const BASE = C.filter(c => !c.cond);

    /* ---------------------- présence attendue de chaque unité, selon le stage */
    const P = {2: new Map(), 3: new Map(), 4: new Map()}, Q = {2: {}, 3: {}, 4: {}};
    const ALLU = Object.keys(U);
    function profil(c) {
      const early = new Set(c.early || []), e45 = c.e45 || {}, e67 = c.e67 || {}, has = Object.keys(e45).length > 0;
      const cap = new Set([...c.lvl9, ...c.caps.map(x => x[1])]);
      const p2 = {}, p3 = {}, p4 = {};
      for (const u of ALLU) {
        const fin = c.F.has(u) ? Math.max(.5, c.pres[u] ?? .6) : Math.max(.8 * (c.pres[u] || 0), cap.has(u) ? .2 : 0);
        const ta = early.has(u) ? 1 : 0, a = has ? e45[u] || 0 : .8 * ta, b = has ? e67[u] || 0 : .8 * fin;
        const x2 = early.size && has ? .65 * a + .2 * ta + .15 * fin : .82 * a + .18 * fin;
        const x3 = .15 * a + .55 * b + .3 * fin, x4 = .2 * b + .8 * fin;
        if (x2 > .005) p2[u] = x2; if (x3 > .005) p3[u] = x3; if (x4 > .005) p4[u] = x4;
      }
      P[2].set(c, p2); P[3].set(c, p3); P[4].set(c, p4);
    }
    function moyennes() {
      for (const st of [2, 3, 4]) {
        const q = Q[st] = {};
        for (const c of BASE) { const p = P[st].get(c); for (const u in p) q[u] = (q[u] || 0) + p[u] / BASE.length; }
      }
    }
    C.forEach(profil); moyennes();
    const QK = {}, QI = {};
    for (const c of BASE) {
      for (const k in c.kshare) QK[k] = (QK[k] || 0) + c.kshare[k] / BASE.length;
      for (const i in c.irate) QI[i] = (QI[i] || 0) + c.irate[i] / BASE.length;
    }

    /* -------------------------------------------------- force d'une compo (0 à 1)
       60 % stats, 40 % experts. Les stats mêlent MetaTFT et OP.GG à parts égales : MetaTFT classe
       les parties d'après le plateau final, donc les rerolls ratés disparaissent et ces compos
       paraissent meilleures qu'elles ne sont. OP.GG les compte. */
    const cache = {};
    function stats(c, rk) {
      const key = rk + '|' + c.id; if (key in cache) return cache[key];
      const p = c.stats?.[rk], o = c.og;
      if (!p && !o) return (cache[key] = null);
      let n, avg, top4, win, raw = null;
      if (p) {
        n = p.reduce((a, b) => a + b, 0); const k = 400, q = p.map(x => (x + k / 8) / (n + k));
        avg = q.reduce((s, x, i) => s + x * (i + 1), 0); top4 = q[0] + q[1] + q[2] + q[3]; win = q[0];
        raw = {avg: p.reduce((s, x, i) => s + x * (i + 1), 0) / n, top4: (p[0] + p[1] + p[2] + p[3]) / n, win: p[0] / n};
      }
      if (o) {
        const pl = c.stats?.platine;
        if (p && pl) {          // écart OP.GG - MetaTFT mesuré en Platine+, appliqué au rang choisi
          const N = pl.reduce((a, b) => a + b, 0), w = .5;
          avg += w * (o[0] - pl.reduce((s, x, i) => s + x * (i + 1), 0) / N);
          top4 += w * (o[1] - (pl[0] + pl[1] + pl[2] + pl[3]) / N); win += w * (o[2] - pl[0] / N);
        } else { n = o[3]; [avg, top4, win] = o; }
      }
      const s = .5 * clamp((4.75 - avg) / .75, 0, 1) + .3 * clamp((top4 - .44) / .18, 0, 1) + .2 * clamp((win - .08) / .1, 0, 1);
      return (cache[key] = {n, avg, top4, win, raw, og: o ? {avg: o[0], top4: o[1], win: o[2], n: o[3]} : null,
        pick: p ? n / (D.meta.boards[rk] || n) * 100 : null, stat: s});
    }
    function note(c, rk = 'platine') {
      const s = stats(c, rk);
      const jf = c.og ? 1 : c.j == null ? 1 : clamp(.4 + 2 * (c.j - .4), .4, 1);
      const wS = s ? .6 * Math.min(1, s.n / 3000) * jf : 0, wT = c.tier ? .4 : 0;
      const tier = c.tier ? clamp(TIER[c.tier] + .04 * (c.trend || 0), 0, 1) : 0;
      // sans tier d'expert, on reste prudent : la note est tirée vers une compo moyenne
      if (!wT) return {note: s ? .85 * s.stat + .15 * .4 : .4, s, tier, wS, wT};
      return {note: (wS * (s ? s.stat : 0) + wT * tier) / (wS + wT), s, tier, wS, wT};
    }

    /* ---------------------------------------------------------------- emblèmes
       Le raisonnement d'un bon joueur : « quelle compo viable tire le plus de MES emblèmes ? »
       1. Qui en profite : dans les vraies parties jouées avec ces emblèmes (seuls, par paires, en
          double), quel porteur finit mieux que d'habitude, et vers qui vont les joueurs (D.choix).
       2. Dans la compo : le palier gagné sur ses vrais plateaux, et ce qu'on y observe déjà.
       3. Le plateau : on le reconstruit autour du porteur. Un emblème remplace une unité posée
          seulement pour son trait, et la place libérée va à une unité plus utile (D.valeurs).
       Réglé sur le Platine+, vérifié sur 8 millions d'autres parties (Or et Argent) : avec deux
       emblèmes, la première option finit 3,97 en moyenne, contre 4,25 avec les seuls paliers. */
    const EM = D.emblemes || {paliers: {}, plateaux: {}};
    const KE = {
      tau: .35,                        // souplesse : en places, ce qu'il faut gagner pour changer de plateau
      suite: [1, .75, .6],             // plusieurs emblèmes différents : 0,53 place mesurée au lieu de 0,61
      copie: .45,                      // le même en double : 0,23 mesuré au lieu de 0,58
      note: .9,                        // poids d'une place gagnée ; de 0,7 à 1,1 les conseils se valent sur les résultats réels
      guide: .35,                      // poids du plateau du guide face aux plateaux réels
      main: .51, carry: .39, palier: .36,   // parts du porteur principal, des autres carrys et du palier
      atteint: .5,                     // poids du palier atteint dans le gain du porteur
      attrait: .8,                     // points quand les joueurs vont vraiment vers ce porteur avec ces emblèmes
      avec: .8, vu: .15, unite: 1,     // plateau : équipiers vus avec l'emblème et le carry, unités souvent jouées, valeur propre
      viable: 1,                       // frein des compos faibles qui ne remontent que grâce aux emblèmes
      lache: .3,                       // coût d'un plateau qui renonce au palier offert par l'emblème
      inutile: .4,                     // part gardée quand l'emblème n'active rien dans cette compo
      utile: .8,                       // points par emblème qui débloque un palier dans la compo
      manque: {2: 0, 3: .4, 4: .8},    // sans l'emblème dont la compo vit : au stage 2, on peut encore l'avoir
    };
    const EMB = {}, EMBDE = {};        // emblème -> trait, trait -> emblème
    for (const i in IT) { const t = IT[i].kind === 'emblem' && IT[i].traits[0]; if (t && EM.paliers[t]) { EMB[i] = t; EMBDE[t] = i; } }
    const lie = (u, t) => U[u].traits.includes(t);
    const lotsDe = S => Object.entries(S.done || {}).filter(([i, n]) => n && EMB[i]).sort((x, y) => x[0] < y[0] ? -1 : 1);
    const ajoute = (lots, i) => (lots.some(l => l[0] === i) ? lots.map(l => l[0] === i ? [i, l[1] + 1] : l) : [...lots, [i, 1]]).sort((x, y) => x[0] < y[0] ? -1 : 1);
    const etoileDe = (c, u) => c.F.get(u)?.t || (c.emb?.s3?.includes(u) ? 3 : c.emb?.s1?.includes(u) ? 1 : 2);
    const effet = (c, t, s, v) => c.emb?.loc?.[t + '|' + s]?.[0] ?? v;

    // ce que ces emblèmes apportent à ce plateau précis
    function gainPlateau(c, us, lots) {
      const det = lots.map(([i, k]) => {
        const t = EMB[i], st = T[t].stars, libres = []; let n = 0;
        for (const u of us) if (lie(u, t)) n += st ? etoileDe(c, u) : 1; else libres.push(st ? etoileDe(c, u) : 1);
        if (st) libres.sort((x, y) => y - x);         // K/DA : on le met sur l'unité qui a le plus d'étoiles
        let m = n, g = 0, s1 = 0;
        for (let j = 0; j < Math.min(k, libres.length); j++) {
          const m2 = m + libres[j];
          for (const [s, v] of EM.paliers[t]) if (s > m && s <= m2) { g += effet(c, t, s, v) * (j ? KE.copie : 1); s1 = s; }
          m = m2;
        }
        return {i, t, k, n, m, s: s1, g: Math.min(0, g)};
      });
      const o = det.map(d => d.g).sort((x, y) => x - y);
      return {g: o.reduce((s, g, j) => s + g * KE.suite[Math.min(j, 2)], 0), det};
    }
    function finsDe(c) {               // plateaux de fin : [{L, p, d, us}], celui du guide compris
      if (c._fins) return c._fins;
      const g = [...c.F.keys()], l = (EM.plateaux[c.cid] || []).map(([L, p, d, us]) => ({L, p, d, us: us.map(i => DB.uix[i])}));
      const w = !l.length ? 1 : c.src !== 'ta' ? 0 : c.j < .7 ? .6 : KE.guide;
      if (w) { for (const x of l) x.p *= 1 - w; l.push({L: g.length, p: w, d: 0, us: g}); }
      const by = {}; for (const x of l) (by[x.L] = by[x.L] || []).push(x);
      c._niv = Object.values(by).map(xs => { const z = xs.reduce((s, x) => s + x.p, 0); return {xs, z, b: xs.reduce((s, x) => s + x.p / z * Math.exp(-x.d / KE.tau), 0)}; }).filter(n => n.z > 0);
      return (c._fins = l);
    }
    const memoE = new Map();
    function structure(c, lots) {      // effet des seuls paliers, en places (négatif = mieux classé)
      if (!lots.length) return 0;
      const cle = c.id + '|' + lots.join(';'); if (memoE.has(cle)) return memoE.get(cle);
      finsDe(c);
      let r = 0;
      for (const {xs, z, b} of c._niv) r += z * KE.tau * (Math.log(b) - Math.log(xs.reduce((s, x) => s + x.p / z * Math.exp(-(x.d + gainPlateau(c, x.us, lots).g) / KE.tau), 0)));
      if (memoE.size > 60000) memoE.clear();
      memoE.set(cle, r); return r;
    }
    function porteurs(c, i, us, k = 1, pris = []) {      // qui le porte sur ce plateau (jamais une unité qui a déjà le trait)
      const t = EMB[i], habit = c?.emb?.port?.[i] || [], st = T[t].stars;
      const val = u => { const h = habit.indexOf(u), f = c?.F.get(u); return (h >= 0 ? 6 - h : 0) + (st && c ? 4 * etoileDe(c, u) : 0) + (f && f.role !== 'unit' ? -.6 : .4) + (pris.includes(u) ? -2.5 : 0) + .05 * U[u].cost; };
      const l = us.filter(u => !lie(u, t)), auto = habit.some(u => l.includes(u)) ? null : porteur(i, l);
      return l.sort((x, y) => (y === auto) - (x === auto) || val(y) - val(x)).slice(0, k);
    }
    /* ---- 1. ce que montrent les parties jouées avec ces emblèmes */
    const CX = D.choix, CXI = new Map((CX?.emb || []).map((i, k) => [i, k])), memoV = new Map();
    const listeDe = lots => lots.flatMap(([i, k]) => Array(Math.min(k, 2)).fill(i)).filter(i => CXI.has(i));
    function vus(l) {                  // parties avec un ou deux emblèmes : {n, d: porteur -> {g, n, a}}
      const cle = l.map(i => CXI.get(i)).sort((a, b) => a - b).join();
      if (!memoV.has(cle)) {
        const x = CX.vus[cle], d = new Map();
        if (x) for (let i = 2; i < x.length; i += 4) d.set(DB.uix[x[i]], {g: x[i + 1] / 100, n: x[i + 2], a: x[i + 3] / 100});
        memoV.set(cle, x ? {n: x[0], m: x[1] / 100, d} : null);
      }
      return memoV.get(cle);
    }
    // parmi ceux qui jouent ce porteur avec un de ces emblèmes : part des plateaux où l'on voit chaque unité
    function equipiers(u, l) {
      const o = new Map(), xs = [...new Set(l)].map(i => CX.avec?.[CXI.get(i)]?.[DB.uix.indexOf(u)]).filter(Boolean);
      for (const x of xs) for (let k = 0; k < x.length; k += 2) { const a = DB.uix[x[k]]; o.set(a, (o.get(a) || 0) + x[k + 1] / 100 / xs.length); }
      return o.size ? o : null;
    }
    const paires = l => l.flatMap((a, i) => l.slice(i + 1).map(b => [a, b]));
    const moyenne = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
    function gainPorteur(u, l) {       // gain de place de ce porteur avec ces emblèmes, par rapport à une compo sans rapport
      if (!l.length) return 0;
      if (l.length === 1) return vus(l)?.d.get(u)?.g || 0;
      if (l.length === 2) return vus(l)?.d.get(u)?.g ?? .57 * (gainPorteur(u, [l[0]]) + gainPorteur(u, [l[1]]));
      return moyenne(paires(l).map(p => gainPorteur(u, p))) * (1 + .5 * Math.min(2, l.length - 2));
    }
    function attrait(u, l) {           // combien de fois plus joué que d'habitude quand on a ces emblèmes
      const b = CX?.base[DB.uix.indexOf(u)]; if (!b || !l.length) return 1;
      if (l.length > 2) return Math.exp(moyenne(paires(l).map(p => Math.log(attrait(u, p)))));
      const v = vus(l); if (!v) return 1;
      return clamp((v.d.get(u)?.n || 12) / v.n / (b[0] / CX.n), .2, 12);
    }
    // le gain d'un porteur suppose le palier que visent ses joueurs : bonus si la compo l'atteint, malus sinon
    function selonPalier(u, i, s) {
      const x = CX.pal?.[CXI.get(i)]?.[DB.uix.indexOf(u)]; if (!x) return 0;
      let n = 0, a = 0, b = null;
      for (let k = 0; k < x.length; k += 3) { n += x[k + 1]; a += x[k + 1] * x[k + 2]; if (x[k] <= s && x[k + 1] >= 30) b = [x[k + 1], x[k + 2]]; }
      if (!b) return n ? .3 : 0;
      return clamp(KE.atteint * b[0] / (b[0] + 150) * (b[1] - a / n) / 100, -.3, .5);
    }
    // palier du trait qu'atteint le plateau du guide avec cet emblème, et part de ses joueurs qui s'y arrêtent
    function palierGuide(c, i, k) {
      const t = EMB[i], st = T[t].stars; let n = 0, h = 0;
      for (const f of c.F.values()) { const e = st ? etoileDe(c, f.u) : 1; if (lie(f.u, t)) n += e; else h = st ? Math.max(h, e) : h + 1; }
      return n + (st ? h : Math.min(k, h));
    }
    function partPalier(u, i, s) {
      const x = CX.pal?.[CXI.get(i)]?.[DB.uix.indexOf(u)]; if (!x) return 1;
      let m = 1, b = 0; for (let k = 0; k < x.length; k += 3) { m = Math.max(m, x[k + 1]); if (x[k] <= s) b = x[k + 1]; }
      return clamp(b / m, .12, 1);
    }
    const carrysDe = c => c._car || (c._car = [...c.F.values()].filter(f => f.role === 'carry' || f.role === 'main').map(f => f.u));
    /* ---- 2. dans cette compo */
    function impact(c, lots) {         // en places, négatif = mieux classé qu'une compo que ces emblèmes n'aident pas
      if (!lots.length) return 0;
      const cle = c.id + '||' + lots.join(';'); if (memoE.has(cle)) return memoE.get(cle);
      let r = structure(c, lots); const l = CX ? listeDe(lots) : [];
      if (l.length && !c.emb?.dons) {
        const prevu = l => { const m = gainPorteur(c.mainU, l), a = carrysDe(c).filter(u => u !== c.mainU).map(u => gainPorteur(u, l)); return a.length ? KE.main * m + KE.carry * moyenne(a) : .75 * m; };
        r = KE.palier * r + prevu(l);
        for (const [i, k] of lots) if (CXI.has(i)) {
          const s = palierGuide(c, i, k), a = carrysDe(c).filter(u => u !== c.mainU).map(u => selonPalier(u, i, s));
          r += (lots.length > 1 ? .7 : 1) * (KE.main * selonPalier(c.mainU, i, s) + (a.length ? KE.carry * moyenne(a) : 0));
        }
        // les stats de la compo elle-même corrigent un peu : seules, elles flattent les emblèmes reçus en fin de partie
        for (const [i] of lots) { const o = c.emb?.mes?.[i]; if (o && CXI.has(i)) r += clamp(.4 * o[1] / (o[1] + 400) * (.85 * o[0] - KE.palier * structure(c, [[i, 1]]) - prevu([i])), -.12, .12); }
      } else if (c.emb?.dons) r *= .6;    // compo qui reçoit ses emblèmes en récompense : on ne se fie qu'aux paliers
      if (memoE.size > 60000) memoE.clear();
      memoE.set(cle, r); return r;
    }
    function attraitCompo(c, lots) {   // idem pour la compo, en logarithme
      const l = CX ? listeDe(lots) : []; if (!l.length || c.emb?.dons) return 0;
      const a = carrysDe(c); let s = 0, z = 0;
      const ps = lots.filter(([i]) => CXI.has(i)).map(([i, k]) => [i, palierGuide(c, i, k)]);
      for (const u of a) { const w = u === c.mainU ? 2 : 1; s += w * (Math.log(attrait(u, l)) + moyenne(ps.map(([i, p]) => Math.log(partPalier(u, i, p))))); z += w; }
      return z ? s / z : 0;
    }
    /* ---- 3. le plateau reconstruit autour du porteur */
    const VA = D.valeurs, memoP = new Map();
    const etVA = u => T_ETO.has(u) ? Math.round(VA.e[u] || 2) : 1;        // ce que l'unité ajoute à un trait compté en étoiles
    const T_ETO = new Set(ALLU.filter(u => U[u].traits.some(t => T[t].stars)));
    function effetTrait(t, n, q, k, N) {   // n unités (ou étoiles) du trait, dont les membres portent q objets ; k emblèmes en plus
      const p = VA.t[t]; if (!p) return 0;
      if (k) n += T[t].stars ? 2 : Math.min(k, Math.max(0, N - n));
      let b = null; for (const x of p) if (n >= x[0]) b = x;
      return b ? b[1] + b[2] * Math.min(1, q) : 0;
    }
    const cher = us => us.reduce((s, u) => s + (U[u].cost === 5), 0);
    function construire(c, lots) {
      const cle = c.id + '|' + lots.join(';'); if (memoP.has(cle)) return memoP.get(cle);
      const ref = [...c.F.keys()], N = ref.length, R0 = new Set(ref);
      if (!VA) return {us: ref, v: 0};
      const car = carrysDe(c), w = {...VA.w}, kE = {}; for (const u of car) w[u] = Math.max(.9, w[u] || 0);
      for (const [i, k] of lots) kE[EMB[i]] = k;
      // on ne touche ni aux porteurs d'objets, ni aux unités montées 3 étoiles
      const fixes = new Set([...c.F.values()].filter(f => f.role !== 'unit' || f.t >= 3).map(f => f.u));
      const max5 = Math.max(cher(ref), N > 8 ? 2 : 1), tk = u => +/Tank/.test(U[u].role || ''), t0 = ref.reduce((s, u) => s + tk(u), 0);
      // unités qu'on s'autorise à faire entrer : celles qu'on voit vraiment dans la compo, ou avec ses
      // carrys et ces emblèmes ; un membre du trait jamais vu là coûte plus cher. Jamais une unité que les
      // autres montent 3 étoiles : sa valeur vient de là.
      const vusIci = new Map(); let z = 0; for (const x of finsDe(c)) if (x.us.length >= 8) { z += x.p; for (const u of x.us) vusIci.set(u, (vusIci.get(u) || 0) + x.p); }
      const ts = new Set(lots.map(([i]) => EMB[i])), l = CX ? listeDe(lots) : [], eq = CX && l.length ? car.map(u => ({m: equipiers(u, l), k: Math.log(Math.max(1, attrait(u, l))) + .2})).filter(x => x.m) : [];
      const zq = eq.reduce((s, x) => s + x.k, 0), qui = u => zq ? eq.reduce((s, x) => s + x.k * (car.includes(u) ? 1 : x.m.get(u) || 0), 0) / zq : 0;
      const cu = new Map(), pu = new Map();
      const part = u => { if (!pu.has(u)) { const p = (vusIci.get(u) || 0) / (z || 1); pu.set(u, zq ? KE.avec * qui(u) + (1 - KE.avec) * p : p); } return pu.get(u); };
      const cout = u => { if (!cu.has(u)) { const p = part(u); cu.set(u, KE.unite * (VA.u[u] || 0) - KE.vu * p + (R0.has(u) ? .04 * (p < .1) : p >= .25 ? 0 : p >= .12 ? .04 : p >= .06 ? .1 : .22)); } return cu.get(u); };
      const entrants = ALLU.filter(u => U[u].cost <= 5 && (part(u) >= .06 || !(U[u].cost <= 3 && VA.e[u] >= 2.45) && !U[u].unlock && U[u].traits.some(t => ts.has(t))));
      // le palier que l'emblème donne au plateau du guide ne se lâche pas pour une unité un peu meilleure
      const palier = (t, n) => { let b = 0; for (const x of EM.paliers[t] || []) if (x[0] <= n) b = Math.max(b, x[0]); return b; }, cible = {};
      for (const t in kE) if (!T[t].stars) { const n = ref.filter(u => U[u].traits.includes(t)).length, m = palier(t, Math.min(N, n + kE[t])); if (m > palier(t, n)) cible[t] = m; }
      const et = (t, n, q) => effetTrait(t, n, q, kE[t], N) + (cible[t] && palier(t, Math.min(N, n + kE[t])) < cible[t] ? KE.lache : 0);
      const f = (t, n, q) => et(t, n[t] || 0, q[t] || 0), des = d => .15 * Math.max(0, Math.abs(d) - 1);
      const compter = us => { const n = {}, q = {}; for (const u of us) for (const t of U[u].traits) { n[t] = (n[t] || 0) + (T[t].stars ? etVA(u) : 1); q[t] = (q[t] || 0) + (w[u] || 0); } for (const t in kE) { n[t] = n[t] || 0; q[t] = q[t] || 0; } return {n, q}; };
      const val = us => { const {n, q} = compter(us); let v = des(us.reduce((s, u) => s + tk(u), 0) - t0); for (const u of us) v += cout(u); for (const t in n) v += f(t, n, q); return v; };
      const loin = us => us.reduce((s, u) => s + !R0.has(u), 0);       // au-delà de 3 changements, ce n'est plus la même compo
      const ok = us => new Set(us).size === N && loin(us) <= 3 && cher(us) <= max5 && us.every(u => R0.has(u) || U[u].cost <= 5) && [...fixes].every(u => us.includes(u));
      const pool = (VA.pool || []).map(b => b.map(i => DB.uix[i])).filter(b => b.length === N && ok(b) && b.filter(u => R0.has(u)).length >= .5 * N);
      const departs = [...finsDe(c).filter(x => x.us.length === N && ok(x.us)).map(x => x.us), ...pool].map(us => ({us, v: val(us)})).sort((a, b) => a.v - b.v).slice(0, 2);
      departs.unshift({us: ref, v: val(ref)});
      let best = departs[0];
      for (const d of departs) {
        let cur = d;
        for (let tour = 0; tour < 3; tour++) {
          const {n, q} = compter(cur.us), nt = cur.us.reduce((s, u) => s + tk(u), 0) - t0, n5 = cher(cur.us), nl = loin(cur.us); let mieux = null;
          for (const x of cur.us) {
            if (fixes.has(x)) continue;
            // on retire x : seuls ses traits et ceux de l'entrante changent
            let v0 = cur.v - cout(x) - des(nt); const tx = U[x].traits, av = {};
            for (const t of tx) { v0 -= f(t, n, q); n[t] -= T[t].stars ? etVA(x) : 1; q[t] -= w[x] || 0; }
            for (const t of tx) { av[t] = f(t, n, q); v0 += av[t]; }
            for (const y of entrants) {
              if (cur.us.includes(y) || n5 - (U[x].cost === 5) + (U[y].cost === 5) > max5 || nl - !R0.has(x) + !R0.has(y) > 3) continue;
              let v = v0 + cout(y) + des(nt - tk(x) + tk(y));
              for (const t of U[y].traits) v += et(t, (n[t] || 0) + (T[t].stars ? etVA(y) : 1), (q[t] || 0) + (w[y] || 0)) - (av[t] ?? f(t, n, q));
              if (v < (mieux ? mieux.v : cur.v - .05)) mieux = {x, y, v};
            }
            for (const t of tx) { n[t] += T[t].stars ? etVA(x) : 1; q[t] += w[x] || 0; }
          }
          if (!mieux) break;
          const {x, y} = mieux; cur = {us: cur.us.map(u => u === x ? y : u)}; cur.v = val(cur.us);
        }
        if (cur.v < best.v - .02) best = cur;
      }
      // les unités du guide d'abord, dans leur ordre
      best = {v: best.v, us: [...ref.filter(u => best.us.includes(u)), ...best.us.filter(u => !R0.has(u)).sort((a, b) => U[a].cost - U[b].cost)]};
      if (memoP.size > 4000) memoP.clear();
      memoP.set(cle, best); return best;
    }
    // comment jouer ces emblèmes dans la compo : plateau, porteur de chaque emblème, carry à mettre au centre
    const memoQ = new Map();
    function planEmblemes(c, lots) {
      const cle = c.id + '|' + lots.join(';'); if (memoQ.has(cle)) return memoQ.get(cle);
      const ref = [...c.F.keys()], l = CX ? listeDe(lots) : [], pris = [];
      const compte = (us, t) => us.reduce((s, u) => s + (!lie(u, t) ? 0 : T[t].stars ? etoileDe(c, u) : 1), 0), seuil = (t, n) => Math.max(0, ...EM.paliers[t].map(p => p[0]).filter(s => s <= n));
      let us = construire(c, lots).us, y = gainPlateau(c, us, lots);
      if (!y.det.some(e => e.s)) { us = ref; y = gainPlateau(c, us, lots); }       // aucun emblème ne sert : le plateau du guide reste le bon
      const tn = {}; for (const u of us) for (const t of U[u].traits) tn[t] = (tn[t] || 0) + (T[t].stars ? etoileDe(c, u) : 1);
      const det = y.det.map(e => ({...e, ref: seuil(e.t, compte(ref, e.t))}));
      for (const e of det) { e.sur = porteurs(c, e.i, us, e.k, pris); if (e.s) pris.push(...e.sur); tn[e.t] = e.m; }
      // le carry que ces emblèmes servent le mieux, et ce qu'en font les vrais joueurs
      const v = l.length && l.length < 3 ? vus(l) : null;
      const rang = p => p.g - .4 * Math.log(p.x) - (p.u === c.mainU ? .12 : 0);
      const car = carrysDe(c).map(u => { const o = v?.d.get(u), b = CX?.base[DB.uix.indexOf(u)]; return {u, g: gainPorteur(u, l), x: attrait(u, l), part: o && v.n ? Math.min(1, o.n / v.n) : null, part0: b ? b[0] / CX.n : null, a: o ? o.a : null, a0: b ? b[1] / 100 : null}; }).sort((p, q) => rang(p) - rang(q));
      // palier où vont la plupart des joueurs de ce carry, s'il est au-dessus de celui de ce plateau
      const a0 = car[0]; if (a0) for (const e of det) {
        const x = CX?.pal?.[CXI.get(e.i)]?.[DB.uix.indexOf(a0.u)]; if (!x) continue;
        let n = 0, m = 0, top = 0; for (let k = 0; k < x.length; k += 3) { n += x[k + 1]; if (x[k + 1] > m) { m = x[k + 1]; top = x[k]; } }
        if (m >= .5 * n && top > Math.max(e.s, seuil(e.t, e.n))) a0.vise = {t: e.t, s: top};
      }
      const o = {us, L: ref.length, plus: us.filter(u => !c.F.has(u)), moins: ref.filter(u => !us.includes(u)), det, d: impact(c, lots), tl: actifs(tn),
        utiles: det.filter(e => e.s).length, autour: !c.emb?.dons && car[0] && car[0].g <= -.12 ? car[0] : null};
      if (memoQ.size > 4000) memoQ.clear();
      memoQ.set(cle, o); return o;
    }
    // points de classement : gain mesuré, choix des vrais joueurs, emblèmes réellement utilisés ; et une
    // compo qui vit d'un emblème (Pentakill, Fête à la piscine…) vaut moins que sa moyenne quand on ne l'a pas
    const memoU = new Map();
    function utiles(c, lots) { const k = c.id + '|' + lots.join(';'); if (!memoU.has(k)) { if (memoU.size > 20000) memoU.clear(); const vaut = note(c, 'platine').note >= .3 && (impact(c, lots) <= -.1 || attraitCompo(c, lots) >= .4); memoU.set(k, vaut ? gainPlateau(c, construire(c, lots).us, lots).det.map(e => e.s > 0) : lots.map(l => structure(c, [l]) <= -.06)); } return memoU.get(k); }
    function ptsEmblemes(c, S, lots) {
      const k = K.force[S.stage] * KE.note, tenus = new Set(lots.map(l => l[0])), act = c.emb?.act || {}, parts = [];
      if (lots.length) {
        const d = impact(c, lots), seuls = lots.map(l => impact(c, [l])), z = seuls.reduce((a, b) => a + Math.min(b, -.02), 0), sert = utiles(c, lots), at = KE.attrait * attraitCompo(c, lots);
        lots.forEach(([i, n], j) => { const p = Math.min(seuls[j], -.02) / z; parts.push({k: 'e', id: i, n, sert: sert[j], d: d * p, v: p * (at - k * d) * (sert[j] ? 1 : KE.inutile) + (sert[j] ? KE.utile : 0) + k * (act[i] || 0) * impact(c, [[i, 1]])}); });
      }
      for (const i in act) if (!tenus.has(i) && EMB[i]) { const d = act[i] * structure(c, [[i, 1]]); if (d <= -.03) parts.push({k: 'm', id: i, v: k * d * KE.manque[S.stage], d: -d}); }
      return parts;
    }

    /* ----------------------------------------------------------------- indices */
    const lr = (p, q, e, a, b) => Math.log((1 - e) * (p + a) / (q + b) + e);
    function indiceUnite(c, u, stage) { return lr(P[stage].get(c)[u] || 0, Q[stage][u] || 0, K.eps, .02, .03); }
    function ptsUnite(c, o, stage) {
      let v = indiceUnite(c, o.u, stage);
      if (v < 0) return v * K.neg;
      v *= K.etoile[o.s] || 1;
      const f = c.F.get(o.u);
      if (f && f.t >= 3 && o.s >= 2) v = v * (o.s === 3 ? 1.35 : 1.15) + (o.s === 3 ? .8 : .25);  // reroll déjà lancé
      return v;
    }
    // Spatule et Poêle à frire : elles valent le meilleur emblème qu'elles peuvent donner à la compo
    const OUTILS = new Set(Object.keys(IT).filter(k => IT[k].kind === 'comp' && Object.keys(EMB).filter(i => IT[i].rec.includes(k)).length >= 4));
    const memoO = new Map();
    function placesOutil(c, k, S) {
      let best = 0; const lots = lotsDe(S), d0 = impact(c, lots);      // en plus des emblèmes déjà en main
      for (const i in EMB) { const r = IT[i].rec; if (!r.includes(k)) continue; const p = r[0] === k ? r[1] : r[0]; best = Math.min(best, (impact(c, ajoute(lots, i)) - d0) * (S.comp?.[p] && p !== k ? .8 : .3)); }
      return best;
    }
    function ptsOutil(c, k, S) {
      if (memoO.size > 500) memoO.clear();
      const cle = [k, Object.keys(S.comp || {}).filter(x => S.comp[x]).sort(), lotsDe(S)].join('|');
      if (!memoO.has(cle)) memoO.set(cle, BASE.reduce((s, x) => s + placesOutil(x, k, S), 0) / BASE.length);
      return -K.force[S.stage] * KE.note * (placesOutil(c, k, S) - memoO.get(cle));
    }
    const ptsComposant = (c, k, S) => { if (S && OUTILS.has(k)) return ptsOutil(c, k, S); const v = K.objet * lr(c.kshare[k] || 0, QK[k] || 0, .3, .004, .004); return v < 0 ? v * .7 : v; };
    function ptsObjet(c, i) {
      const it = IT[i]; if (!it) return 0;
      const v = K.fini * lr(c.irate[i] || 0, QI[i] || 0, .3, .03, .04);
      return v < 0 ? v * .7 : v;
    }
    const donneEmbleme = {};           // augments qui donnent l'emblème d'un trait précis (Couronne, Diadème…)
    for (const a in AG) { const x = AG[a]; if (x.traits.length === 1 && EMBDE[x.traits[0]] && x.desc?.some(s => /embl[eè]me/i.test(s[1] || ''))) donneEmbleme[a] = EMBDE[x.traits[0]]; }
    function ptsAugment(c, a, S) {
      if (c.need === a) return c.cond ? 4 : 2.6;
      const x = AG[a]; if (!x) return 0;
      let v = 0;
      if (c.augs.includes(a)) v += .6;
      const pro = c.augTier.find(y => y[0] === a); if (pro) v += pro[1] === 'S' ? .6 : .35;
      const e = donneEmbleme[a];
      if (e) {                         // l'emblème, plus les unités du trait offertes avec
        if (x.traits.some(t => c.core.has(t))) v += .4;
        if (!S?.done?.[e]) v -= K.force[S?.stage || 2] * KE.note * impact(c, [[e, 1]]) * (1 - (c.emb?.act?.[e] || 0));
        return Math.min(v, 3.4);
      }
      if (x.traits.length) {
        if (x.traits.some(t => c.major.has(t))) v += 1.6;
        else if (x.traits.some(t => c.core.has(t))) v += .6;
        else if (!x.traits.some(t => c.allTraits.has(t))) v -= .4;
      } else if (x.tags.includes('econ') && /fast/.test(c.style)) v += .15;
      return Math.min(v, 2.4);
    }

    /* --------------------------------------------------------- évaluer une compo */
    // une seule unité ne dessine pas un plan : les indices pèsent plein pot à partir de 3
    function confiance(S) {
      let n = 0;
      for (const o of S.own) n += [0, 1, 1.5, 3][o.s] || 1;
      for (const k of Object.values(S.comp || {})) n += .25 * k;
      for (const [i, k] of Object.entries(S.done || {})) if (!EMB[i]) n += .7 * k;
      n += 2 * (S.augs || []).length;
      return n >= 3 ? 1 : n >= 2 ? .8 + .2 * (n - 2) : .55 + .25 * Math.max(0, n - 1);
    }
    const sat = (x, m) => x > 0 ? m * Math.tanh(x / m) : x;
    function evaluer(c, S) {
      const st = S.stage, m = note(c, S.rank);
      const parts = [];
      for (const o of S.own) parts.push({k: 'u', id: o.u, s: o.s, v: ptsUnite(c, o, st)});
      for (const [k, n] of Object.entries(S.comp || {})) if (n) parts.push({k: 'c', id: k, n, v: ptsComposant(c, k, S) * (n > 1 ? 1 + .6 * (n - 1) : 1)});
      for (const [i, n] of Object.entries(S.done || {})) if (n && !EMB[i]) parts.push({k: 'i', id: i, n, v: ptsObjet(c, i)});
      for (const a of S.augs || []) parts.push({k: 'a', id: a, v: ptsAugment(c, a, S)});
      const brut = parts.reduce((s, p) => s + p.v, 0);
      const tire = sat(brut, K.sat[st]) * confiance(S);
      const f = K.force[st] * (m.note - .6);
      const lots = lotsDe(S), pe = ptsEmblemes(c, S, lots); let emb = pe.reduce((s, p) => s + p.v, 0);
      // on ne force pas une compo faible au seul motif que l'emblème y entre
      // (sauf si elle vit de cet emblème : sa moyenne compte alors les parties jouées sans lui)
      if (lots.length) emb -= Math.min(Math.max(0, emb), KE.viable * Math.max(0, -1.2 - f) * (1 - Math.min(1, 4 * Math.max(...lots.map(([i]) => c.emb?.act?.[i] || 0)))));
      // colle : à quel point ce que tu as mène à cette compo, emblèmes compris
      return {c, m, force: f, tire, emb, colle: tire + Math.min(2.2, .6 * Math.max(0, pe.reduce((s, p) => s + (p.sert ? p.v : 0), 0))), parts: [...parts, ...pe], score: f + tire + emb};
    }
    const visible = (c, S) => !c.cond || (c.need && (S.augs || []).includes(c.need)) || (c.needItem && !!(S.done || {})[c.needItem]);
    function classer(S, tout) {
      return C.filter(c => tout || visible(c, S)).map(c => evaluer(c, S)).sort((a, b) => b.score - a.score);
    }

    /* ------------------------------------------ options : 3 plans vraiment différents */
    const jac = (a, b) => { let i = 0; for (const u of a.F.keys()) if (b.F.has(u)) i++; return i / (a.F.size + b.F.size - i); };
    const memeFamille = (a, b) => (a.cid != null && a.cid === b.cid) || jac(a, b) >= .5 || (a.mainU === b.mainU && jac(a, b) >= .3);
    function options(S, n = 3, list = classer(S)) {
      const out = [];
      // un rang C (ou sans rang) n'entre dans les options que s'il est nettement devant
      const pen = x => x.c.tier === 'C' || !x.c.tier ? 1 : 0;
      list = list.slice().sort((a, b) => (b.score - pen(b)) - (a.score - pen(a)));
      // compo choisie par le joueur (« je pars là-dessus ») : toujours en option 1
      const fixe = S.pin && C.find(c => c.id === S.pin);
      if (fixe) list = [list.find(x => x.c === fixe) || evaluer(fixe, S), ...list.filter(x => x.c !== fixe)];
      for (const x of list) {
        const o = out.find(y => memeFamille(y.c, x.c));
        if (o) { if (o.var.length < 3 && out.length <= n) o.var.push(x); continue; }
        if (out.length < n) out.push({...x, var: []});
        else if (x.score < out[n - 1].score - 3) break;
      }
      const top = Math.max(...out.map(o => o.score)), w = out.map(o => Math.exp((o.score - top) / 2));
      if (fixe && w.length) w[0] = Math.max(w[0], 2 * w.slice(1).reduce((a, b) => a + b, 0));   // le plan choisi domine les conseils
      const z = w.reduce((a, b) => a + b, 0) || 1;
      const lots = lotsDe(S);
      out.forEach((o, i) => { o.w = w[i] / z; o.rang = i + 1; o.plan = lots.length ? planEmblemes(o.c, lots) : null; });
      return out;
    }
    // où en est-on sur ce plan ? (uniquement d'après ce que tu as)
    function etat(x) { return x.colle >= 2.6 ? 3 : x.colle >= 1.3 ? 2 : x.colle >= .35 ? 1 : 0; }

    /* ------------------------------------------------------------ plateau à jouer */
    const FW = DB.force.w || {}, FB = DB.force.base || {};
    function traitsDe(us) {
      const n = {}; for (const u of us) for (const t of U[u].traits) n[t] = (n[t] || 0) + 1;
      return n;
    }
    function victoires(us, lots) {   // taux de victoire en combat attendu pour ces unités (étoiles moyennes)
      const n = traitsDe(us); let v = FB[clamp(us.length, 4, 5)] ?? .55;
      if (us.length < 4) v -= .06 * (4 - us.length);
      if (lots) for (const [i, k] of lots) { const t = EMB[i], h = us.length - (n[t] || 0); if (h > 0) n[t] = (n[t] || 0) + Math.min(k, h); }
      for (const u of us) v += FW[u] || 0;
      for (const t in n) { const x = T[t]; if (!x || x.unique || x.stars) continue; const p = x.bps.filter(b => n[t] >= b).length; if (p) v += FW[t + '|' + p] || 0; }
      return clamp(v, .2, .9);
    }
    const bonusEtoile = o => (o.s === 3 ? .13 : o.s === 2 ? .055 : 0) + (o.eq ? .03 : 0) + .006 * Math.min(4, U[o.u].cost);
    const TAILLE = {2: [4, 5], 3: [6], 4: [8]};
    function meilleur(own, taille, plan, lots) {
      const val = o => bonusEtoile(o) + (plan ? plan(o.u) : 0);
      const pool = own.length > 13 ? own.slice().sort((a, b) => val(b) - val(a)).slice(0, 13) : own;
      if (pool.length <= taille) return pool.length ? {us: pool, v: victoires(pool.map(o => o.u), lots)} : null;
      let best = null; const cur = [];
      (function rec(i) {
        if (cur.length === taille) {
          const us = cur.map(o => o.u), v = victoires(us, lots), s = v + cur.reduce((a, o) => a + val(o), 0);
          if (!best || s > best.s) best = {us: cur.slice(), v, s};
          return;
        }
        if (pool.length - i < taille - cur.length) return;
        cur.push(pool[i]); rec(i + 1); cur.pop(); rec(i + 1);
      })(0);
      return best;
    }
    function plateau(S, opts) {
      if (!S.own.length) return null;
      // le modèle de combat n'est fiable qu'aux niveaux 4-5 : dès le stage 3, ce sont les plateaux
      // réellement joués dans tes options qui décident (un peu aussi au stage 2, à valeur égale)
      const pp = {2: .04, 3: .5, 4: .5}[S.stage], plan = u => pp * opts.reduce((s, x) => s + x.w * (P[S.stage].get(x.c)[u] || 0), 0);
      const lots = lotsDe(S), [a, b] = TAILLE[S.stage], m = meilleur(S.own, a, plan, lots); if (!m) return null;
      const board = m.us.map(o => o.u); let plus = null, v2 = null, autre = null;
      if (b) { const m2 = meilleur(S.own, b, plan, lots); if (m2 && m2.us.length > m.us.length) { const e = m2.us.find(o => !board.includes(o.u)); if (e && m2.us.filter(o => board.includes(o.u)).length === m.us.length) { plus = e.u; v2 = m2.v; } else { autre = m2.us.map(o => o.u); v2 = m2.v; } } }
      const reste = S.own.filter(o => !board.includes(o.u) && o.u !== plus && !autre?.includes(o.u)).map(o => {
        const pour = opts.filter(x => indiceUnite(x.c, o.u, S.stage) > .3).map(x => x.rang);
        return {u: o.u, s: o.s, pour, garder: pour.length > 0 || o.s >= 2};
      });
      // où poser ses emblèmes tout de suite, et ce qu'ils activent (ils se récupèrent en vendant l'unité)
      const tout = [...board, ...(plus ? [plus] : [])], pris = [], emb = lots.map(([i, k]) => {
        const t = EMB[i], c = opts[0]?.c, n = board.filter(u => lie(u, t)).length, sur = T[t].stars ? porteurs(c, i, board, k, pris).sort((x, y) => (S.own.find(o => o.u === y)?.s || 1) - (S.own.find(o => o.u === x)?.s || 1)) : porteurs(c, i, board, k, pris); pris.push(...sur);
        const et = us => us.reduce((s, u) => s + (T[t].stars ? S.own.find(o => o.u === u)?.s || 1 : 1), 0), av = et(board.filter(u => lie(u, t))), ap = av + et(sur);
        const s = Math.max(0, ...EM.paliers[t].map(p => p[0]).filter(x => x > av && x <= ap)), n5 = tout.filter(u => lie(u, t)).length;
        const s5 = !s && plus && !T[t].stars ? Math.max(0, ...EM.paliers[t].map(p => p[0]).filter(x => x > n5 && x <= n5 + k)) : 0;
        // toutes tes unités ont déjà le trait : palier atteint dès qu'une autre unité le porte
        const autre = !sur.length && !T[t].stars ? Math.max(0, ...EM.paliers[t].map(p => p[0]).filter(x => x > av && x <= av + k)) : 0;
        return {i, t, k, n, sur, s, s5, autre, manque: (z => Math.min(...EM.paliers[t].map(p => p[0]).filter(x => x > z)) - z)(sur.length ? ap : av + k)};
      });
      return {board, plus, autre, emb, v: m.v, v2, garder: reste.filter(x => x.garder), vendre: reste.filter(x => !x.garder)};
    }

    /* ------------------------------------------------- shop : quoi ramasser */
    const NB = {}; for (const u of ALLU) if (!U[u].unlock) NB[U[u].cost] = (NB[U[u].cost] || 0) + 1;
    function chance(u, stage) {      // chance de voir l'unité au moins une fois, sans relancer
      const c = U[u].cost; let p = 1;
      for (const [L, n] of R.boutiques[stage]) p *= Math.pow(1 - (R.odds[L][c - 1] || 0) / 100 / (NB[c] || 12), 5 * n);
      return 1 - p;
    }
    const COUT_MAX = {2: 3, 3: 4, 4: 5};
    // options que cette unité sert vraiment, à ce stage
    const sert = (u, opts, stage) => opts.filter(y => (P[stage].get(y.c)[u] || 0) >= .12 && (indiceUnite(y.c, u, stage) >= .15 || y.c.F.has(u) && (P[stage].get(y.c)[u] || 0) >= .4)).map(y => y.rang);
    function achats(S, opts, n = 8, sansTempo = false) {
      const own = new Map(S.own.map(o => [o.u, o])), lots = lotsDe(S), out = [];
      for (const u of ALLU) {
        const x = U[u]; if (x.cost > COUT_MAX[S.stage] || x.unlock) continue;
        const o = own.get(u); if (o && o.s >= 3) continue;
        const p = chance(u, S.stage); if (p < .04) continue;
        let g = 0; const pour = [];
        for (const y of opts) {
          let i = indiceUnite(y.c, u, S.stage), pr = P[S.stage].get(y.c)[u] || 0; const f = y.c.F.get(u);
          if (y.plan && S.stage > 2) { if (y.plan.plus.includes(u)) { i = Math.max(i, .7); pr = Math.max(pr, .6); } else if (y.plan.moins.includes(u)) pr *= .4; }   // plateau adapté aux emblèmes
          if (i < .15 || pr < .12) continue;
          let v = i * Math.sqrt(pr) * (f && f.role !== 'unit' ? 1.25 : 1);
          if (o) v *= f && f.t >= 3 ? .8 : .55;          // déjà possédée : on cherche les étoiles
          g += v * (.35 + y.w); if (v > .12) pour.push(y.rang);
        }
        let tempo = 0;
        if (!sansTempo && !o && S.own.length >= 3 && S.stage === 2) { const m = meilleur([...S.own, {u, s: 1}], Math.min(5, S.own.length + 1), null, lots); const r = meilleur(S.own, Math.min(5, S.own.length), null, lots); if (m && r && m.us.some(z => z.u === u)) tempo = Math.max(0, victoires(m.us.map(z => z.u), lots) - victoires(r.us.map(z => z.u), lots) - ((FB[5] || 0) - (FB[4] || 0)) * (m.us.length > r.us.length ? 1 : 0)); }
        const s = (g + 2.2 * tempo) * Math.pow(p, .35);
        if (s > .08) out.push({u, s, p, pour, tempo: tempo > .035, double: !!o});
      }
      return out.sort((a, b) => b.s - a.s).slice(0, n);
    }

    /* ---------------------------------------- unités à débloquer pour les options */
    const nrm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    function deblocages(x, S) {
      const own = new Set(S.own.map(o => o.u)), c = x.c, out = [];
      for (const u of ALLU) {
        const y = U[u]; if (!y.unlock || own.has(u)) continue;
        const f = c.F.get(u), pr = P[S.stage].get(c)[u] || 0;
        if (!f && pr < .2) continue;
        const txt = nrm(y.unlock);
        const aide = S.own.filter(o => txt.includes(nrm(U[o.u].name)) || U[o.u].traits.some(t => T[t] && !T[t].unique && txt.includes(nrm(T[t].name)))).map(o => o.u);
        const tot = !y.unlockLvl && y.cost <= 3;
        out.push({u, txt: y.unlock, lvl: y.unlockLvl, aide, tot, imp: (f ? ROLE_W[f.role] : .6) + pr + (tot ? 1 : 0)});
      }
      return out.sort((a, b) => b.imp - a.imp);
    }

    /* --------------------------------------------- objets : poser, garder, carrousel */
    const COMPOSANTS = Object.keys(IT).filter(i => IT[i].kind === 'comp' && /Component/.test(i));
    const FAB = Object.keys(IT).filter(i => (IT[i].kind === 'craft' || IT[i].kind === 'emblem') && IT[i].rec.length === 2);
    const ROLES = {};                // rôles des porteurs habituels de chaque objet
    for (const c of C) for (const [i, p, , u] of c.its) if (u && U[u]) { const r = ROLES[i] = ROLES[i] || {}; r[U[u].role] = (r[U[u].role] || 0) + p; }
    const affRole = (a, b) => { if (a === b) return 1; const [x, y] = a.split(' '), [z, w] = b.split(' '); return (x !== z ? 0 : y === w || x === 'Tank' ? .65 : .2) + (y === w ? .3 : 0); };      // un objet physique n'aide pas un mage
    // à quel point cet objet va d'habitude à ce genre d'unité, de 0 à 1
    const convient = (i, u) => { const r = ROLES[i] || {}, z = Object.values(r).reduce((a, b) => a + b, 0) || 1; return Object.entries(r).reduce((a, [k, v]) => a + v / z * affRole(k, U[u].role || ''), 0); };
    function porteur(i, us) {
      const l = us.map(u => [convient(i, u), u]).sort((a, b) => b[0] - a[0]);
      return l.length && l[0][0] >= .3 ? l[0][1] : null;
    }
    const OR = window.ORDRE(IT);
    // le porteur n'est pas encore là : l'unité du plateau qui se sert le mieux de ses objets (jamais un tank pour des dégâts, ni l'inverse)
    function releve(i, fin, us) {
      const role = u => U[u].role || '', tank = u => role(u).startsWith('Tank'), l = fin ? us.filter(u => tank(u) === tank(fin)).map(u => [affRole(role(fin), role(u)), u, convient(i, u)]).filter(x => x[0] >= .3 && x[2] >= .2) : [];
      return l.sort((a, b) => b[0] + b[2] - a[0] - a[2])[0]?.[1] || null;
    }
    function valeurObjet(i, opts, lots, S) {
      let s = 0; const pour = [];
      for (const x of opts) {
        const v = x.c.ord && !EMB[i] ? OR.valeur(x.c, i, S) : EMB[i] ? Math.min(2, 3.2 * Math.max(0, impact(x.c, lots) - impact(x.c, ajoute(lots, i)))) : Math.min(1.6, (x.c.irate[i] || 0) * 1.4) + (x.c.goodItems.has(i) ? .5 : 0);
        s += v * (.25 + x.w); if (v >= (x.c.ord && !EMB[i] ? .7 : .45)) pour.push(x.rang);
      }
      const t = {S: .35, A: .2, B: 0, C: -.15}[D.itemTier?.[i]] || 0;
      return {i, s: s + t, pour};
    }
    function objets(S, opts, board) {
      const lots = lotsDe(S), n = {...S.comp}, tot = Object.values(n).reduce((a, b) => a + b, 0);
      const peut = i => { const [a, b] = IT[i].rec; return a === b ? (n[a] || 0) >= 2 : (n[a] || 0) >= 1 && (n[b] || 0) >= 1; };
      const poser = FAB.filter(peut).map(i => valeurObjet(i, opts, lots, S)).sort((a, b) => b.s - a.s).slice(0, 3).map(x => {
        if (EMB[x.i]) return {...x, sur: board?.length ? porteurs(opts[0]?.c, x.i, board)[0] : null};
        const o = opts.find(y => y.rang === x.pour[0]) || opts[0], q = o?.c.ord ? OR.pose(o.c, x.i, board || [], S) : null;      // l'ordre de la compo dit pour qui
        return {...x, sur: q?.sur || releve(x.i, q?.fin, board || []) || porteur(x.i, board || []), fin: q?.fin, rang: q?.rang, de: o?.rang, non: !!o?.c.ord && !(o.c.ord.val[x.i]?.[0] > 0)};
      }).filter((x, _, l) => !x.non || l.every(y => y.non));      // un objet à éviter ne se montre que s'il n'y a rien d'autre
      const base = poser[0]?.s || 0;
      const manques = new Map(opts.filter(x => x.c.ord).map(x => [x.c, OR.manque(x.c, S)]));
      const carrousel = COMPOSANTS.map(k => {
        let best = null;
        const m = {...n, [k]: (n[k] || 0) + 1}, ok = i => { const [a, b] = IT[i].rec; return (a === k || b === k) && (a === b ? (m[a] || 0) >= 2 : (m[a] || 0) >= 1 && (m[b] || 0) >= 1); };
        if (tot) for (const i of FAB) if (ok(i)) { const v = valeurObjet(i, opts, lots, S); if (!best || v.s > best.s) best = v; }
        const part = x => (x.c.ord ? manques.get(x.c)[k] : x.c.kshare[k]) || 0;
        const dem = opts.reduce((s, x) => s + (.25 + x.w) * (OUTILS.has(k) ? -3.2 * placesOutil(x.c, k, S) : part(x) * 6), 0);
        return {k, s: dem + (best ? .6 * best.s : 0), fait: best && best.s > .5 ? best.i : null, pour: opts.filter(x => part(x) > (x.c.ord ? .14 : (QK[k] || 0) * 1.08)).map(x => x.rang)};
      }).sort((a, b) => b.s - a.s).slice(0, 3);
      return {poser, carrousel, base};
    }

    /* -------------------------------- ce qui te ferait changer d'avis */
    function pivots(S, opts) {
      const deja = new Set(opts.flatMap(o => [o.c.id, ...o.var.map(v => v.c.id)])), by = new Map();
      const essai = (S2, cle, p) => {
        const l = options(S2, 2);
        for (const [i, o] of l.entries()) if (!deja.has(o.c.id) && !opts.some(y => memeFamille(y.c, o.c))) {
          const e = by.get(o.c.id) || {c: o.c, m: o.m, par: [], s: 0};
          e.par.push({...cle, rang: i + 1}); e.s += p * (i === 0 ? 1 : .5); by.set(o.c.id, e);
        }
      };
      const own = new Set(S.own.map(o => o.u));
      for (const u of ALLU) {
        const x = U[u]; if (own.has(u) || x.cost > COUT_MAX[S.stage]) continue;
        essai({...S, own: [...S.own, {u, s: S.stage === 2 && x.cost <= 2 ? 2 : 1}]}, {k: 'u', id: u, s: S.stage === 2 && x.cost <= 2 ? 2 : 1}, x.unlock ? .15 : chance(u, S.stage));
      }
      for (const k of COMPOSANTS) essai({...S, comp: {...S.comp, [k]: (S.comp[k] || 0) + 1}}, {k: 'c', id: k}, .3);
      return [...by.values()].map(e => ({...e, par: e.par.sort((a, b) => a.rang - b.rang).slice(0, 4)})).sort((a, b) => b.s * (b.m.note + .2) - a.s * (a.m.note + .2)).slice(0, 4);
    }

    /* ------------------------------------------------------------- ouvertures */
    const O = D.openers || [], of = {};
    for (const f of O) for (const [u, p] of f.units) of[u] = (of[u] || 0) + p * f.part;
    const cs = {};
    for (const c of C) if (c.cid != null) { const a = cs[c.cid]; if (!a || (a.cond && !c.cond) || (a.cond === c.cond && note(c).note > note(a).note)) cs[c.cid] = c; }
    for (const f of O) {
      const d = new Map();
      for (const [cid, part, avg, n] of f.dest) { const c = cs[cid]; if (!c) continue; d.set(c, {c, part, avg, n}); }
      f.vers = [...d.values()].sort((a, b) => b.part - a.part);
      const z = f.vers.reduce((s, x) => s + x.part, 0) || 1;
      f.souple = Math.exp(-f.vers.reduce((s, x) => s + x.part / z * Math.log(x.part / z), 0));   // nb de directions réelles
    }
    const idf = u => Math.log(1 / ((of[u] || 0) + .03));
    // l'emblème sur les plateaux 4, 5 et 6 d'une ouverture : palier gagné, porteur, combats en plus
    function embOuverture(f, lots) {
      const niv = {}; let gain = 0;
      for (const [lv, us] of f.prog || []) {
        const l = lots.map(([i, k]) => { const t = EMB[i], n = us.filter(u => lie(u, t)).length, m = n + Math.min(k, us.length - n), s = T[t].stars ? 0 : Math.max(0, ...EM.paliers[t].map(p => p[0]).filter(x => x > n && x <= m)); return {i, t, s, sur: porteurs(f.vers[0]?.c, i, us, k)}; }).filter(x => x.s);
        if (l.length) niv[lv] = l;
        if (lv < 6) gain = Math.max(gain, victoires(us, lots) - victoires(us));
      }
      return {niv, gain};
    }
    function ouvertures(own, lots = []) {
      const cl = l => { if (lots.length) for (const x of l) x.emb = embOuverture(x.f, lots); const v = x => x.m + (x.emb ? Math.min(.4, 4 * Math.max(0, x.emb.gain)) + .05 * Object.keys(x.emb.niv).length : 0); return l.sort((a, b) => v(b) - v(a) || b.f.part - a.f.part); };
      if (!own.length) return cl(O.map(f => ({f, m: 0, ont: []})));
      return cl(O.map(f => {
        const p = new Map(f.units), top = f.units.slice(0, 5).reduce((s, [u, q]) => s + q * idf(u), 0);
        const ont = own.filter(o => (p.get(o.u) || 0) >= .1).map(o => o.u);
        return {f, ont, m: Math.min(1, ont.reduce((s, u) => s + p.get(u) * idf(u), 0) / Math.max(.8 * top, .1))};
      }));
    }

    /* ---------------------- preuve : joueurs réels partis d'un plateau comme le tien */
    const ui = new Map(DB.uix.map((u, i) => [u, i]));
    function preuve(c, S) {
      if (c.ci == null || S.own.length < 2 || S.stage > 3) return null;
      const g = S.stage === 2 ? 5 : 7, mine = new Set(S.own.map(o => ui.get(o.u))), need = Math.min(3, S.own.length);
      let n = 0, s = 0;
      for (const [G, us, , dest] of DB.boards) {
        if (G !== g) continue; let k = 0; for (const u of us) if (mine.has(u)) k++;
        if (k < need) continue;
        const d = dest.find(x => x[0] === c.ci); if (d) { n += d[1]; s += d[1] * d[2]; }
      }
      return n >= 150 ? {n, avg: s / n, need} : null;
    }

    /* ------------------------------------------------------------- augments */
    const MOMENT = {2: '2-1', 3: '3-2', 4: '4-2'}, TV = {S: 3, A: 2.2, B: 1.2, C: .3};
    function augment(a, S, opts, moment = MOMENT[S.stage]) {
      const t = D.augStage?.[moment]?.[a] || null, pour = []; let s = t ? TV[t] : .9;
      for (const x of opts) { const v = ptsAugment(x.c, a, S); s += v * (.3 + x.w); if (v >= .5) pour.push(x.rang); }
      const ouvre = C.filter(c => c.cond && c.need === a);
      if (ouvre.length) s += 3 * Math.max(...ouvre.map(c => note(c, S.rank).note));
      return {a, s, t, pour, ouvre};
    }

    // les compos où aller avec ces emblèmes seulement, sans tenir compte du reste
    const rangEmb = (c, S, lots) => evaluer(c, {...S, own: [], comp: {}, augs: S.augs.filter(a => a === c.need), done: Object.fromEntries(lots)}).score - (c.tier === 'C' || !c.tier ? 1 : 0);
    const tient = (c, S) => note(c, S.rank).note >= .4;       // compo assez forte pour être conseillée au nom d'un emblème
    function profitent(i, S, n = 5) {
      const l = [[i, (lotsDe(S).find(x => x[0] === i) || [i, 1])[1]]];
      return C.filter(c => visible(c, S) && tient(c, S)).map(c => ({c, d: impact(c, l)})).filter(x => x.d <= -.12).map(x => ({...x, v: rangEmb(x.c, S, l)})).sort((a, b) => b.v - a.v).slice(0, n);
    }
    // les compos qui tirent parti de plusieurs emblèmes différents à la fois
    function ensemble(S, n = 5) {
      const lots = lotsDe(S); if (lots.length < 2) return [];
      return C.filter(c => visible(c, S) && tient(c, S)).map(c => ({c, d: impact(c, lots)})).filter(x => x.d <= -.12 && planEmblemes(x.c, lots).utiles >= 2)
        .map(x => ({...x, v: rangEmb(x.c, S, lots)})).sort((a, b) => b.v - a.v).slice(0, n);
    }

    return {K, KE, EMB, EM, OUTILS, structure, construire, equipiers, gainPorteur, attrait, vus, listeDe, carrysDe, lotsDe, ajoute, impact, planEmblemes, profitent, ensemble, porteurs, C, BASE, P, Q, note, stats, evaluer, classer, options, etat, visible, memeFamille, plateau, victoires, meilleur, achats, chance,
      deblocages, objets, porteur, releve, pivots, ouvertures, preuve, sert, confiance, augment, indiceUnite, ptsAugment, ROLE_W, COMPOSANTS, MOMENT, COUT_MAX, O,
      _profil(cid, e45) { for (const c of C) if (c.cid === cid) { c.e45 = e45; profil(c); } }};
  };
})(typeof window !== 'undefined' ? window : globalThis);
