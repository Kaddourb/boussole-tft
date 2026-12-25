'use strict';
/* Boussole TFT 3 : le moteur. Aucun affichage ici, tout est testable seul.

   Principe : chaque compo reçoit des points.
     points = force (place attendue de MA compo) + indices (ce que tu as) + emblèmes
   Un indice répond à : « quand on voit cette unité (ou cet objet) en début de partie,
   de combien cette compo devient-elle plus probable que d'habitude ? ». C'est mesuré sur
   les plateaux réellement joués, pas réglé à la main. Une unité que tout le monde joue
   (Taric) dit peu de chose ; une unité typique d'une compo (Qiyana) en dit beaucoup.
   Une unité inutile à une compo ne la pénalise presque pas. Un emblème n'est pas un indice : il
   change vraiment la force de la compo, d'un nombre de places mesuré (voir « emblèmes »). */
(function (root) {
  root.MOTEUR = function (D, R, FO, EC) {
    const U = D.units, T = D.traits, IT = D.items, AG = D.augs, DB = D.debuts || {uix: [], cix: [], boards: [], force: {base: {}, w: {}}};
    const OR = window.ORDRE(IT);
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const K = {
      force: {2: 9, 3: 8.5, 4: 7},     // poids de la force : 0,1 point de note = 0,9 point au stage 2
      eps: .25,                        // part de « bruit » : une unité hors sujet ne coûte presque rien
      neg: .5,                         // un indice contraire pèse moitié moins qu'un indice favorable
      etoile: [0, 1, 1.35, 1.8],
      sat: {2: 5, 3: 6.5, 4: 8},       // les indices plafonnent : la force garde toujours son mot à dire
      objet: 1.5, fini: 1,
      hors: {2: .9, 3: 1.2, 4: 1.5},   // aucune de tes unités ne sert dans cette compo
      retard: {2: 0, 3: 3.5, 4: 5},    // reroll qu'on n'a plus le temps de finir : points perdus par chance de réussite perdue
    };
    const TIER = {S: .86, A: .82, B: .64, C: .46, X: .5};

    /* ------------------------------------------------ préparation des compos */
    const C = D.comps, ROLE_W = {main: 2.2, carry: 1.7, tank: 1.3, unit: 1};
    const cidx = new Map(DB.cix.map((c, i) => [c, i]));
    const actifs = tn => Object.entries(tn).map(([t, n]) => {       // traits actifs, du plus haut palier au plus bas
      const bps = T[t]?.bps || []; let lvl = -1; bps.forEach((b, i) => { if (n >= b) lvl = i; });
      return {t, n, lvl, sty: lvl >= 0 ? T[t].sty[lvl] : 0};
    }).filter(x => x.lvl >= 0).sort((a, b) => b.sty - a.sty || b.n - a.n);
    function preparer(c) {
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
      c.plan = c.plan || EC.planDe(c.final, main, c.final.filter(f => f[2].length).map(f => f[0]));
      c.style = c.plan.style; c.reroll = EC.coutReroll(c.plan);      // 0, ou le coût des unités qu'on monte 3 étoiles
      // niveau où l'on relance pour chaque unité cherchée
      c.cherche = new Map(c.plan.ou.flatMap(([L, , us]) => us.map(u => [u, L])));
      c.ci = c.cl != null ? cidx.get(c.cl) : undefined;
      // composants que réclament les objets réellement portés dans cette compo
      const k = {}; let z = 0;
      const src = c.its.length ? c.its.map(x => [x[0], x[1]]) : c.final.flatMap(f => f[2].map(i => [i, 1]));
      for (const [i, p] of src) for (const r of IT[i]?.rec || []) { k[r] = (k[r] || 0) + p; z += p; }
      c.kshare = {}; for (const r in k) c.kshare[r] = k[r] / z;
      c.irate = {}; for (const [i, p] of c.its) c.irate[i] = p;
      for (const f of c.final) for (const i of f[2]) c.irate[i] = Math.max(c.irate[i] || 0, .35);
      // composants qui comptent pour les porteurs principaux
      c.goodItems = new Set(c.final.flatMap(f => f[2]));
      c.h = FO.ui.get(c.mainU); c.ix = FO.ix([...c.F.keys()]); c.L = c.ix.length;
      return c;
    }
    C.forEach(preparer);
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
       c.y : place attendue, calculée par compos.py à partir des vraies parties de son noyau et de ce que
       mon plateau change. Pour un autre rang, on ajoute l'écart mesuré entre ce rang et Platine+. */
    const cache = {}, decal = {};
    function stats(c, rk) {
      const key = rk + '|' + c.id; if (key in cache) return cache[key];
      const p = c.stats?.[rk]; if (!p) return (cache[key] = null);
      const n = p.reduce((a, b) => a + b, 0), avg = p.reduce((s, x, i) => s + x * (i + 1), 0) / n, top4 = (p[0] + p[1] + p[2] + p[3]) / n, win = p[0] / n;
      return (cache[key] = {n, avg, top4, win, raw: {avg, top4, win}, og: null, pick: n / (D.meta.boards[rk] || n) * 100});
    }
    function ecartRang(rk) {           // écart habituel entre ce rang et Platine+, toutes compos confondues
      if (!(rk in decal)) { const l = C.map(c => [stats(c, rk), stats(c, 'platine')]).filter(x => x[0]?.n >= 300 && x[1]).map(x => x[0].avg - x[1].avg).sort((a, b) => a - b); decal[rk] = l.length ? l[l.length >> 1] : 0; }
      return decal[rk];
    }
    const Y0 = Math.min(3.6, ...C.map(c => c.y));
    const rangDe = y => y <= 3.68 ? 'S' : y <= 3.95 ? 'A' : y <= 4.2 ? 'B' : 'C';
    function place(c, rk = 'platine') {
      if (rk === 'platine' || c.mesure) return c.y;
      const s = stats(c, rk), p = stats(c, 'platine');
      return s && p ? c.y + clamp((s.avg - p.avg - ecartRang(rk)) * s.n / (s.n + 3000), -.5, .5) : c.y;
    }
    /* La place attendue est connue à 0,1 ou 0,15 près : entre deux compos S, l'écart est du bruit et ne doit
       pas décider. La note est donc presque plate au sommet, puis descend de 0,06 par dixième de place. */
    const G = {tau: .13, seuil: 3.7, pente: .62, haut: .08};
    function force(y) { const d = y - G.seuil; return clamp(.87 - G.pente * G.tau * Math.log(1 + Math.exp(d / G.tau)) - G.haut * Math.min(0, d + .1), .08, .95); }
    const note = (c, rk = 'platine') => ({note: force(place(c, rk)), s: stats(c, rk), tier: c.tier});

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
      guide: .35,                      // poids de mon plateau face aux plateaux réels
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
    function finsDe(c) {               // plateaux de fin : [{L, p, d, us}], le mien compris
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
    // palier du trait qu'atteint le plateau de la compo avec cet emblème, et part de ses joueurs qui s'y arrêtent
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
    // mesures faites sur des parties jouées avec emblème : elles complètent la note de la forge
    function valeurV2(b, lots) {
      if (!VA) return 0;
      const n = {}, w = {}; let v = 0;
      for (const i of b) { const u = FO.UL[i]; v += VA.u[u] || 0; for (const t of U[u].traits) { n[t] = (n[t] || 0) + 1; w[t] = (w[t] || 0) + (VA.w[u] || 0); } }
      for (const [i, k] of lots) { const t = EMB[i]; n[t] = (n[t] || 0) + Math.min(k, b.length - (n[t] || 0)); }
      for (const t in n) { let p = null; for (const x of VA.t[t] || []) if (n[t] >= x[0]) p = x; if (p) v += p[1] + p[2] * Math.min(1, w[t] || 0); }
      return v;
    }
    /* À force presque égale, on préfère le plateau où chaque emblème fait passer un palier. S'il est déjà
       atteint sans lui, l'emblème sert encore un peu : celui qui le porte gagne le trait. */
    function gache(b, lots) {
      let v = 0;
      for (const [i, k] of lots) { const t = EMB[i]; let n = 0; for (const u of b) if (U[FO.UL[u]].traits.includes(t)) n++; const s = seuilDe(t, n); if (seuilDe(t, Math.min(b.length, n + k)) === s) v += s ? .06 : .14; }
      return v;
    }
    const seuilDe = (t, n) => { let s = 0; for (const x of T[t].bps) if (n >= x) s = x; return s; };
    const RIEN = {own: []};
    const cleMain = (c, S) => S.own.map(o => o.u + o.s).sort().join();
    /* Adapte la compo à ta main : emblèmes d'abord, puis tes unités si elles font aussi bien l'affaire.
       On ne touche ni au carry, ni aux porteurs d'objets, ni aux unités montées 3 étoiles ; 3 changements
       au plus avec un emblème, 2 sinon : au-delà, ce n'est plus la même compo. */
    function construire(c, lots, S = RIEN) {
      const cle = c.id + '|' + lots.join(';') + '|' + cleMain(c, S); if (memoP.has(cle)) return memoP.get(cle);
      const ref = c.ix, L = clamp(ref.length, 7, 10), h = c.h, nl = lots.length;
      let us = [...c.F.keys()], v = 0;
      if (h != null && FO.porteurSur(h) && ref.length === L) {
        const emb = FO.emb(lots.map(([i, k]) => [EMB[i], k])), fixes = new Set([...c.F.values()].filter(f => f.role !== 'unit' || f.t >= 3).map(f => FO.ui.get(f.u)));
        const own = new Map(S.own.map(o => [FO.ui.get(o.u), o.s])), l = CX ? listeDe(lots) : [], eq = l.length ? carrysDe(c).map(u => equipiers(u, l)).filter(Boolean) : [];
        const qui = i => eq.length ? moyenne(eq.map(m => m.get(FO.UL[i]) || 0)) : 0;
        // une unité que tu as déjà vaut un petit avantage, plus grand si elle est montée
        const bonus = i => { const s = own.get(i), k = FO.cost[i]; return (s ? (s >= 3 ? .3 : s === 2 ? .1 + .02 * k : .03 + .01 * k) : 0) + (nl ? .3 * Math.max(0, qui(i) - .08) : 0); };
        const r = FO.monte(L, h, ref, {emb, ref: new Set(ref), fixes, max: nl ? 3 : 2, cout: .07, seuil: .03, bonus, prud: nl ? .5 : 1, extra: b => (nl ? .8 * valeurV2(b, lots) + gache(b, lots) : 0) + .5 * dur(b, own)});
        if (r) { const n = new Set(r.b); v = r.v - FO.score(L, h, ref, emb); us = [...ref.filter(i => n.has(i)), ...r.b.filter(i => !ref.includes(i)).sort((a, z) => FO.cost[a] - FO.cost[z])].map(i => FO.UL[i]); }
      }
      const o = {us, v}; if (memoP.size > 4000) memoP.clear();
      memoP.set(cle, o); return o;
    }
    // comment jouer ces emblèmes dans la compo : plateau, porteur de chaque emblème, carry à mettre au centre
    const memoQ = new Map();
    function planEmblemes(c, lots, S = RIEN) {
      const cle = c.id + '|' + lots.join(';') + '|' + cleMain(c, S); if (memoQ.has(cle)) return memoQ.get(cle);
      const ref = [...c.F.keys()], l = CX ? listeDe(lots) : [], pris = [];
      const compte = (us, t) => us.reduce((s, u) => s + (!lie(u, t) ? 0 : T[t].stars ? etoileDe(c, u) : 1), 0), seuil = (t, n) => Math.max(0, ...EM.paliers[t].map(p => p[0]).filter(s => s <= n));
      let us = construire(c, lots, S).us, y = gainPlateau(c, us, lots);
      if (lots.length && !y.det.some(e => e.s)) { us = construire(c, [], S).us; y = gainPlateau(c, us, lots); }       // aucun emblème ne sert : le plateau de la compo reste le bon
      const tn = {}; for (const u of us) for (const t of U[u].traits) tn[t] = (tn[t] || 0) + (T[t].stars ? etoileDe(c, u) : 1);
      const det = y.det.map(e => ({...e, ref: seuil(e.t, compte(ref, e.t)), deja: e.s ? 0 : seuil(e.t, e.n)}));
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
        utiles: det.filter(e => e.s).length, servis: det.filter(e => e.s || e.deja).length, autour: !c.emb?.dons && car[0] && car[0].g <= -.12 ? car[0] : null};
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
    const texteAug = a => (AG[a].desc || []).map(s => s[1] || '').join('');
    const XP = new Set(Object.keys(AG).filter(a => AG[a].tags.includes('econ') && /\bXP\b/.test(texteAug(a)))), RELANCE = new Set(Object.keys(AG).filter(a => AG[a].tags.includes('econ') && !XP.has(a) && /relance/i.test(texteAug(a))));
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
      } else if (x.tags.includes('econ')) v += c.reroll ? RELANCE.has(a) ? .5 : XP.has(a) ? -.3 : .1 : XP.has(a) ? .45 : .15;     // relances pour un reroll, XP pour monter vite
      return Math.min(v, 2.4);
    }

    /* ------------------------------------------------------- le plan de la compo */
    // unité qui ne se débloque qu'au stage 2 (Séraphine) : ensuite c'est trop tard
    const TOTSEUL = new Set(Object.keys(U).filter(u => /phase 2/.test(U[u].unlock || '') && !U[u].unlockLvl)), PORTE = new Set(['main', 'carry', 'tank']);
    const possede = (S, u) => S.own.find(o => o.u === u)?.s || 0;
    // les objectifs du plan et la chance de les atteindre à partir de ce que tu as
    function buts(c, S) {
      return c.plan.buts.map(([u, t, p, n]) => { const s = possede(S, u), v = U[u].unlock && !s ? null : EC.atteindre(c.plan, u, t, s, S.stage, clamp(p, .05, .97)); return {u, t, s, p, n, v: s >= t ? 1 : v}; });
    }
    function retard(c, S) {            // points perdus quand il est trop tard pour lancer ce plan
      let v = 0; const pourquoi = [];
      if (S.stage > 2) for (const f of c.F.values()) if (TOTSEUL.has(f.u) && PORTE.has(f.role) && !possede(S, f.u)) { v += f.role === 'main' ? 4 : 2; pourquoi.push(f.u); }
      if (c.reroll && K.retard[S.stage]) {
        const l = buts(c, S).filter(b => b.t === 3 && b.v != null), z = l.reduce((s, b) => s + (b.u === c.mainU ? 2 : 1), 0) || 1;
        v += K.retard[S.stage] * l.reduce((s, b) => s + (b.u === c.mainU ? 2 : 1) / z * Math.max(0, b.p - b.v), 0);
      }
      return {v, pourquoi};
    }
    // niveau qu'a cette compo pendant ce stage (au moment de l'augment, puis à la fin du stage)
    const niveau = (c, stage, fin) => { const t = c.plan.time, r = EC.rang({2: fin ? '2-6' : '2-2', 3: fin ? '3-7' : '3-2', 4: fin ? '4-7' : '4-2'}[stage]); let L = 4; for (const l in t) if (EC.rang(t[l]) <= r) L = Math.max(L, +l); return L; };
    // étoiles à viser pour une unité à ce niveau : les 3 étoiles n'arrivent qu'au niveau où l'on relance pour elles
    const HAB = root.BOUSSOLE_CALCULS?.combat?.eto || {};
    function etoileA(c, u, L) {
      const f = c.F.get(u), but = f ? f.t : U[u].cost >= 5 ? 1 : 2, ou = c.cherche.get(u);
      if (but >= 3 && L >= (ou || U[u].cost + 4)) return 3;
      if (but >= 2 && c.reroll === 0 && ou && L >= ou) return 2;
      const h = HAB[Math.min(7, L)]?.[U[u].cost - 1];
      return Math.min(but, 2, L >= 8 ? 2 : h ? (h >= 1.5 ? 2 : 1) : 1);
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
    const sertA = (c, u) => { const l = c._sert || (c._sert = new Set([...c.F.keys(), ...Object.values(c.prog?.moi || {}).flatMap(x => x[0]), ...Object.keys(c.pres || {}).filter(x => c.pres[x] >= .25)])); return l.has(u); };
    const sat = (x, m) => x > 0 ? m * Math.tanh(x / m) : x;
    function evaluer(c, S) {
      const st = S.stage, m = note(c, S.rank);
      const parts = [];
      for (const o of S.own) parts.push({k: 'u', id: o.u, s: o.s, v: ptsUnite(c, o, st)});
      for (const [k, n] of Object.entries(S.comp || {})) if (n) parts.push({k: 'c', id: k, n, v: ptsComposant(c, k, S) * (n > 1 ? 1 + .6 * (n - 1) : 1)});
      for (const [i, n] of Object.entries(S.done || {})) if (n && !EMB[i]) parts.push({k: 'i', id: i, n, v: ptsObjet(c, i)});
      for (const a of S.augs || []) parts.push({k: 'a', id: a, v: ptsAugment(c, a, S)});
      const brut = parts.reduce((s, p) => s + p.v, 0);
      // une compo où aucune de tes unités ne sert passe après celles qui en utilisent
      const hors = S.own.length && !S.own.some(o => sertA(c, o.u)) ? K.hors[st] * Math.min(1, .55 + .2 * S.own.length) : 0;
      const tire = sat(brut, K.sat[st]) * confiance(S) - hors, tard = retard(c, S);
      const f = K.force[st] * (m.note - .6);
      const lots = lotsDe(S), pe = ptsEmblemes(c, S, lots); let emb = pe.reduce((s, p) => s + p.v, 0);
      // on ne force pas une compo faible au seul motif que l'emblème y entre
      // (sauf si elle vit de cet emblème : sa moyenne compte alors les parties jouées sans lui)
      if (lots.length) emb -= Math.min(Math.max(0, emb), KE.viable * Math.max(0, -1.2 - f) * (1 - Math.min(1, 4 * Math.max(...lots.map(([i]) => c.emb?.act?.[i] || 0)))));
      // colle : à quel point ce que tu as mène à cette compo, emblèmes compris
      return {c, m, hors, force: f, tire, emb, colle: tire + Math.min(2.2, .6 * Math.max(0, pe.reduce((s, p) => s + (p.sert ? p.v : 0), 0))), parts: [...parts, ...pe], tard, score: f + tire + emb - tard.v};
    }
    const visible = (c, S) => !c.cond || (c.need && (S.augs || []).includes(c.need)) || (c.needItem && !!(S.done || {})[c.needItem]);
    function classer(S, tout) {
      return C.filter(c => tout || visible(c, S)).map(c => evaluer(c, S)).sort((a, b) => b.score - a.score);
    }

    /* ------------------------------------------------------- compos sur mesure
       Avec des emblèmes, la meilleure idée n'est pas toujours dans ma bibliothèque : on repart de zéro
       autour des carrys qui en profitent le plus, avec tes unités comme petit avantage. */
    const nomU = u => U[u].name.split(' (')[0];
    const traitsDe = us => { const n = {}; for (const u of us) for (const t of U[u].traits) n[t] = (n[t] || 0) + 1; return n; };
    function titre(h, us) {
      const n = traitsDe(us); let top = null;
      for (const t in n) { const x = T[t]; if (!x || x.unique) continue; const p = [...x.bps].filter(b => n[t] >= b).pop(); if (!p || x.stars && n[t] < 3) continue; const s = (x.sty[x.bps.lastIndexOf(p)] || 1) * 2 + p + (U[h].traits.includes(t) ? 1.5 : 0); if ((p >= 3 || s > 6) && (!top || s > top[0])) top = [s, t]; }
      return (top ? T[top[1]].name + ' ' : '') + nomU(h);
    }
    /* Étoiles d'une compo sur mesure : 3 seulement pour des unités à 1, 2 ou 3 PO que les joueurs de ce porteur
       montent vraiment, et seulement si le porteur en fait partie : on ne relance pas pour un tank seul. */
    function etoilesDe(h, b, L, tenus) {
      const s = i => (tenus.has(i) ? FO.tenu(L, h) : FO.ste(L, h))[i], cib = b.filter(i => FO.cost[i] <= 3 && s(i) >= 2.45), ok = cib.includes(h);
      return i => ok && cib.includes(i) ? 3 : s(i) >= 1.5 ? 2 : 1;
    }
    const CONF = FO.F.conf || .3, memoS = new Map();
    // la compo de ma bibliothèque qui sert de repère à un carry : sa place réelle, son début, ses habitudes
    const repere = h => { const u = FO.UL[h]; return C.filter(c => !c.mesure && (c.mainU === u || c.q === u || c.aussi?.includes(u) || c.F.get(u)?.role === 'carry')).sort((a, b) => (b.mainU === u) - (a.mainU === u) || a.y - b.y)[0]; };
    function compose(h, b, L, emb) {   // un plateau -> une compo complète, utilisable partout dans la page
      const u = FO.UL[h], ref = repere(h), d = FO.score(L, h, b, emb, true), us = FO.ids(b), tenus = new Set(d.o.map(x => x[0]));
      const s0 = FO.score(L, h, b), r0 = ref && ref.L === L && ref.ix.includes(h) ? FO.score(L, h, ref.ix) : FO.F.m[L] / 100 + .1;
      const y = clamp((ref ? place(ref) + (ref.mainU === u ? 0 : .15) : 4.45) + CONF * (s0 - r0), 3.4, 6);
      const its = i => (D.trios?.[FO.UL[i]]?.[0]?.[0] || U[FO.UL[i]].best || []).slice(0, 3);
      const et = etoilesDe(h, b, L, tenus), final = b.map(i => [FO.UL[i], et(i), tenus.has(i) ? its(i) : []]), plan = EC.planDe(final, u, FO.ids([...tenus]), ref?.plan);
      const c = {id: 'x-' + b.slice().sort((a, z) => a - z).join('.') + '-' + h, src: 'mesure', mesure: true, title: titre(u, us), style: plan.style, plan, main: u, y: Math.round(y * 100) / 100,
        tier: rangDe(y), trend: 0, final,
        early: ref?.early || [], e45: ref?.e45, e67: ref?.e67, pres: Object.fromEntries(us.map(x => [x, .8])), its: ref?.its || [], emb: ref ? {...ref.emb, act: {}} : null, pos: {}, cid: null, cl: null, jpp: ref?.jpp ?? null, ref: ref?.id, vars: [], prog: ref?.prog ? {...ref.prog, moi: null, final: {}} : null, carousel: ref?.carousel || [], alt: [],
        ord: OR.adapte(ref, us, FO.ids([...tenus]), C)};
      preparer(c); profil(c); return c;
    }
    /* Chemin d'une compo sur mesure, de la fin vers le début : à chaque niveau on enlève une unité, on
       remplace celles qu'on ne peut pas encore avoir, et on garde ce qui sert à la fin et ce que tu as déjà. */
    // unités à 4, 5 et 3 PO, au plus, selon le plan : ce que montrent les vraies parties
    const CHER = {0: {7: [2, 0, 3], 6: [0, 0, 2], 5: [0, 0, 1], 4: [0, 0, 0]}, 3: {7: [1, 0, 5], 6: [0, 0, 3], 5: [0, 0, 2], 4: [0, 0, 1]}, 1: {7: [1, 0, 3], 6: [0, 0, 2], 5: [0, 0, 1], 4: [0, 0, 0]}}; CHER[2] = CHER[1];
    // à quel point i peut porter les objets de h en attendant : même type de dégâts d'abord, jamais un tank
    const role = i => U[FO.UL[i]].role || '', attend = (h, i) => FO.tank[i] ? 0 : (/magique/.test(role(i)) === /magique/.test(role(h)) ? 1 : 0) + (role(i).split(' ')[0] === role(h).split(' ')[0] ? .5 : 0) + .1 * Math.min(3, FO.cost[i]) + (FO.port[i] < 9 ? .5 : 0);
    /* Les objets ne changent de mains que si leur porteur quitte le plateau : pour les récupérer, il faut le vendre. */
    function garderPorteur(c) {
      if (!c.por || !c.prog?.moi) return; let p = null;
      for (let L = 4; L <= 8; L++) { const b = c.prog.moi[L]?.[0]; if (!b) continue; const q = c.por[L] || c.mainU;
        if (q !== c.mainU && p && p !== q && b.includes(p) && attend(c.h, FO.ui.get(p)) >= 1) c.por[L] = p;
        p = c.por[L] || q; }
    }
    // combien d'unités il manque sur ce plateau pour débloquer celles qu'il contient et que tu n'as pas
    const dur = (b, own, tot) => FO.bloquees(b, tot).reduce((s, x) => s + (own.has(x[0]) ? 0 : x[2]), 0);
    function chemin(c, S = RIEN, lots = []) {
      const fin = new Set(c.ix), own = new Set(S.own.map(o => FO.ui.get(o.u))), emb = lots.length ? FO.emb(lots.map(([i, k]) => [EMB[i], k])) : null, k = FO.cost, max = CHER[c.reroll];
      // unités qu'on relance : sur le plateau dès le niveau où on les cherche
      const vise = L => new Set([...c.cherche].filter(([u, l]) => c.reroll && L >= l).map(x => FO.ui.get(x[0])));
      const trop = (b, L) => { const [n4, n5, n3] = max[L], v = vise(L), l = [...b].filter(u => !own.has(u)).sort((x, y) => v.has(y) - v.has(x) || k[y] - k[x]), a = l.filter(u => k[u] >= 5).slice(n5), d = l.filter(u => k[u] === 4).slice(n4), e = l.filter(u => k[u] === 3).slice(n3); return [...a, ...d, ...e]; };
      const pool = FO.UL.map((u, i) => i).filter(i => k[i] <= 3 && !FO.interdit.has(i) && (!U[FO.UL[i]].unlock || FO.F.tot.some(x => x[0] === i))), libre = (b, L) => { const n3 = b.filter(u => k[u] === 3).length; return pool.filter(u => !b.includes(u) && (k[u] < 3 || n3 < max[L][2] || own.has(u))); };
      const val = (b, L) => FO.combats(L, b, emb) + b.reduce((s, u) => s + (fin.has(u) ? {7: .07, 6: .035, 5: .02, 4: .015}[L] : 0) + (own.has(u) ? .025 : 0) + (k[u] <= 2 && c.cherche.has(FO.UL[u]) ? .04 : 0), 0) + (b.includes(c.h) ? 0 : .04 * Math.min(1.8, Math.max(...b.map(u => attend(c.h, u)))) - (b.some(u => !FO.tank[u] && /magique/.test(role(u)) === /magique/.test(role(c.h))) ? 0 : .06));      // plus on approche de la fin, plus on garde les unités finales ; et on joue les 1 et 2 PO qu'on monte 3 étoiles
      const met = (b, L) => { let m = null, v = -9; for (const u of libre(b, L)) { if (!own.has(u) && FO.manque(u, b, L <= 6)) continue; const x = val([...b, u], L) - .3 * dur([...b, u], own, L <= 6); if (x > v) { v = x; m = u; } } return m == null ? null : [...b, m]; };
      let lit = [{b: c.ix.slice(0, 8), s: 0, l: {}}];
      for (const L of [7, 6, 5, 4]) {
        const next = new Map(), tenir = vise(L);
        for (const e of lit) {
          const h = trop(e.b, L), base = e.b.filter(u => !h.includes(u)), essais = h.length ? [base] : e.b.filter(x => !tenir.has(x)).map(x => e.b.filter(u => u !== x));
          // une unité qui n'est là que grâce à une autre (Tibbers sans Annie) part avec elle
          for (let b of essais) { b = b.filter(u => own.has(u) || tenir.has(u) || !FO.manque(u, b, L <= 6)); while (b && b.length < L) b = met(b, L); if (!b) continue; if (b.length > L) b = b.slice().sort((x, y) => tenir.has(y) - tenir.has(x) || val(b.filter(u => u !== y), L) - val(b.filter(u => u !== x), L)).slice(0, L);
            for (const x of [null, ...b.filter(x => !tenir.has(x))]) { const z = x == null ? b : met(b.filter(u => u !== x), L); if (!z) continue; const neuf = z.filter(u => !e.b.includes(u)).length, s = e.s + val(z, L) - .02 * neuf - .3 * dur(z, own, L <= 6), q = z.slice().sort((p, r) => p - r).join(); if (!next.has(q) || next.get(q).s < s) next.set(q, {b: z, s, l: {...e.l, [L]: z}}); } }
        }
        lit = [...next.values()].sort((a, b) => b.s - a.s).slice(0, 8); if (!lit.length) return null;
      }
      const l = {...lit[0].l, 8: c.ix}, moi = {}, por = {};
      for (const L in l) { const b = l[L]; moi[L] = [FO.ids(b), L <= 6 ? clamp(FO.combats(+L, b, emb), .1, .95) : c.yE || c.y]; por[L] = b.includes(c.h) ? c.mainU : FO.UL[b.filter(u => !FO.tank[u]).sort((x, y) => attend(c.h, y) - attend(c.h, x))[0]]; }
      return {moi, por};
    }
    // avec tes emblèmes, une compo sur mesure vaut mieux que sa place « à nu » : c'est cette place-là qu'on affiche
    function avecEmblemes(c, lots) {
      if (!c.mesure) return c; const y = clamp(c.y + (lots.length ? .7 * Math.min(0, impact(c, lots)) : 0), 3.3, 6);
      c.yE = Math.round(y * 100) / 100; c.tier = rangDe(y); return c;
    }
    function surMesure(S, n = 2) {
      const lots = lotsDe(S), l = CX ? listeDe(lots) : []; if (!l.length) return [];
      const cle = lots.join(';') + '|' + cleMain(null, S); if (memoS.has(cle)) return memoS.get(cle);
      const emb = FO.emb(lots.map(([i, k]) => [EMB[i], k])), own = new Map(S.own.map(o => [FO.ui.get(o.u), o.s])), ts = new Set(lots.map(([i]) => EMB[i]));
      const bonus = i => { const s = own.get(i), k = FO.cost[i]; return s ? (s >= 3 ? .3 : s === 2 ? .1 + .02 * k : .03 + .01 * k) : 0; };
      const cand = FO.F.car.map(h => { const u = FO.UL[h], ref = repere(h); return {h, u, s: (ref ? place(ref) : 4.5) + .8 * gainPorteur(u, l) - .3 * Math.log(attrait(u, l)) - (own.has(h) ? .2 : 0) - (U[u].traits.some(t => ts.has(t)) ? .1 : 0)}; })
        .filter(x => U[x.u].cost <= 4).sort((a, b) => a.s - b.s).slice(0, 4), out = [];
      for (const x of cand) {
        const r = FO.cherche(8, x.h, {emb, bonus, prud: .7, extra: b => .8 * valeurV2(b, lots) + gache(b, lots) + .4 * dur(b, own), tours: 5, traits: new Set([...ts, ...U[x.u].traits].map(t => FO.ti.get(t)))})[0];
        if (!r || dur(r.b, own)) continue;           // une unité qu'on ne pourrait jamais débloquer : pas de compo
        const c = compose(x.h, r.b, 8, emb);         // un porteur à 1, 2 ou 3 PO qu'on ne monte pas 3 étoiles ne porte pas une fin de partie
        if (FO.cost[x.h] > 3 || c.F.get(x.u).t === 3) out.push(avecEmblemes(c, lots));
      }
      if (memoS.size > 200) memoS.clear();
      memoS.set(cle, out); return out;
    }

    /* ------------------------------------------ options : 3 plans vraiment différents */
    const jac = (a, b) => { let i = 0; for (const u of a.F.keys()) if (b.F.has(u)) i++; return i / (a.F.size + b.F.size - i); };
    const memeFamille = (a, b) => (a.cid != null && a.cid === b.cid) || jac(a, b) >= .5 || (a.mainU === b.mainU && jac(a, b) >= .3);
    // une compo de la bibliothèque, ou une compo sur mesure reconstruite d'après son identifiant
    const connues = new Map();
    function trouver(id) {
      const c = C.find(x => x.id === id); if (c) return c;
      if (connues.has(id)) return connues.get(id);
      const m = /^x-([\d.]+)-(\d+)$/.exec(id || ''); if (!m) return null;
      const b = m[1].split('.').map(Number), h = +m[2]; if (b.some(i => !FO.UL[i]) || !b.includes(h) || !FO.porteurSur(h) || new Set(b).size !== b.length || b.length < 7 || b.length > 10) return null;
      const x = compose(h, b, b.length); connues.set(id, x); return x;
    }
    // un rang C (ou sans rang) n'entre dans les options que s'il est nettement devant ; le rang se juge avec les emblèmes en main
    const faible = (c, lots, rk) => !c.tier || avec(c, lots, rk).tier === 'C' ? 1 : 0;
    // place et rang d'une compo avec les emblèmes en main (70 % de l'effet mesuré, par prudence, comme pour les compos sur mesure)
    function avec(c, lots, rk) {
      if (c.mesure) return {y: c.yE || c.y, tier: c.tier, sans: c.y};
      const y0 = place(c, rk), g = lots.length && c.tier ? .7 * Math.min(0, impact(c, lots)) : 0; if (g > -.03) return {y: y0, tier: c.tier, sans: y0};
      const y = Math.round(100 * Math.min(y0, Math.max(3.3, y0 + g))) / 100; return {y, tier: rangDe(y), sans: y0};
    }
    function options(S, n = 3, list = classer(S)) {
      const out = [];
      const lotsE = lotsDe(S), pen = x => faible(x.c, lotsE, S.rank);
      const perso = S.sansMesure ? [] : surMesure(S).map(c => evaluer(c, S)).map(x => ({...x, score: x.score - .4}));      // à force égale, une compo déjà vue l'emporte
      list = [...list, ...perso].sort((a, b) => (b.score - pen(b)) - (a.score - pen(a)));
      // compo choisie par le joueur (« je pars là-dessus ») : toujours en option 1
      const fixe = S.pin && trouver(S.pin); if (fixe) avecEmblemes(fixe, lotsDe(S));
      if (fixe) list = [list.find(x => x.c === fixe) || evaluer(fixe, S), ...list.filter(x => x.c !== fixe)];
      for (const x of list) {
        const o = out.find(y => memeFamille(y.c, x.c) || (lotsE.length && y.c.mainU === x.c.mainU));      // avec un emblème, deux plateaux autour du même porteur finissent pareils
        if (o) { if (o.var.length < 3 && out.length <= n) o.var.push(x); continue; }
        if (out.length < n) out.push({...x, var: []});
        else if (x.score < out[n - 1].score - 3) break;
      }
      const top = Math.max(...out.map(o => o.score)), w = out.map(o => Math.exp((o.score - top) / 2));
      if (fixe && w.length) w[0] = Math.max(w[0], 2 * w.slice(1).reduce((a, b) => a + b, 0));   // le plan choisi domine les conseils
      const z = w.reduce((a, b) => a + b, 0) || 1;
      const lots = lotsE;
      out.forEach((o, i) => { o.w = w[i] / z; o.rang = i + 1; o.av = avec(o.c, lots, S.rank); o.plan = S.sansMesure ? null : planEmblemes(o.c, lots, S);
        if (o.c.mesure && !S.sansMesure) { const x = chemin(o.c, S, lots); if (x) { o.c.prog = {...(o.c.prog || {time: {}, rolls: {}, final: {}}), moi: x.moi}; o.c.por = x.por; garderPorteur(o.c); } } });
      return out;
    }
    // où en est-on sur ce plan ? (uniquement d'après ce que tu as)
    function etat(x) { return x.colle >= 2.6 ? 3 : x.colle >= 1.3 ? 2 : x.colle >= .35 ? 1 : 0; }

    /* ------------------------------------------------------------ plateau à jouer */
    const FB = D.debuts.moy || {4: .55, 5: .64, 6: .63}, ET = D.etoiles || {};
    // taux de victoire en combat attendu (étoiles et objets habituels), mesuré sur les vrais débuts de partie
    function victoires(us, lots) {
      const b = FO.ix(us); if (!b.length) return .2;
      const emb = lots && lots.length ? FO.emb(lots.map(([i, k]) => [EMB[i], k])) : null;
      if (b.length < 4) return clamp(FO.combats(4, b, emb) - .1 * (4 - b.length), .15, .9);
      return clamp(FO.combats(b.length, b, emb), .15, .93);
    }
    // effet des étoiles : mesuré par le simulateur de combats, unité par unité
    const bonusEtoile = o => (o.s === 3 ? (ET[o.u]?.[1] ?? .13) : o.s === 2 ? (ET[o.u]?.[0] ?? .055) : 0) + (o.eq ? .03 : 0) + .006 * Math.min(4, U[o.u].cost);
    // taille du plateau à poser : celle du plan de l'option la plus probable (un reroll 2 PO est encore niveau 6 à 4-2)
    const taille = (stage, opts) => stage === 2 ? [4, 5] : [niveau(opts[0]?.c || C[0], stage)];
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
      const lots = lotsDe(S), [a, b] = taille(S.stage, opts), m = meilleur(S.own, a, plan, lots); if (!m) return null;
      const board = m.us.map(o => o.u); let plus = null, v2 = null, autre = null;
      if (b) { const m2 = meilleur(S.own, b, plan, lots); if (m2 && m2.us.length > m.us.length) { const e = m2.us.find(o => !board.includes(o.u)); if (e && m2.us.filter(o => board.includes(o.u)).length === m.us.length) { plus = e.u; v2 = m2.v; } else { autre = m2.us.map(o => o.u); v2 = m2.v; } } }
      const reste = S.own.filter(o => !board.includes(o.u) && o.u !== plus && !autre?.includes(o.u)).map(o => {
        const pour = opts.filter(x => indiceUnite(x.c, o.u, S.stage) > .3).map(x => x.rang);
        // ce qui ne sert aucune option bloque de l'or : on ne garde qu'une unité 2 étoiles tant que le cap n'est pas choisi
        return {u: o.u, s: o.s, pour, garder: pour.length > 0 || o.s >= 2 && (S.stage === 2 || S.stage === 3 && U[o.u].cost >= 3)};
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
      return {board, plus, autre, emb, niv: b ? `${a}-${b}` : String(a), v: m.v, v2, garder: reste.filter(x => x.garder), vendre: reste.filter(x => !x.garder)};
    }

    /* ------------------------------------------------- shop : quoi ramasser */
    // chance de voir l'unité au moins une fois d'ici la prochaine grande décision, en suivant le plan de l'option
    // (un shop par manche, plus les relances prévues à ce moment-là)
    const chanceDans = (c, u, stage) => EC.trouver(U[u].cost, 1, EC.boutiques(c.plan, EC.DEBUT[stage], EC.rang(R.jusqua[stage])));
    const TYPE = {plan: EC.type('fast8')};
    function chance(u, stage, opts) {
      if (!opts?.length) return chanceDans(TYPE, u, stage);
      const z = opts.reduce((s, y) => s + (y.w ?? 1), 0) || 1; return opts.reduce((s, y) => s + (y.w ?? 1) / z * chanceDans(y.c, u, stage), 0);
    }
    const COUT_MAX = {2: 3, 3: 4, 4: 5};
    // options que cette unité sert vraiment, à ce stage
    const sert = (u, opts, stage) => opts.filter(y => (P[stage].get(y.c)[u] || 0) >= .12 && (indiceUnite(y.c, u, stage) >= .15 || y.c.F.has(u) && (P[stage].get(y.c)[u] || 0) >= .4)).map(y => y.rang);
    function achats(S, opts, n = 8, sansTempo = false) {
      const own = new Map(S.own.map(o => [o.u, o])), lots = lotsDe(S), out = [];
      for (const u of ALLU) {
        const x = U[u]; const o = own.get(u); if (x.cost > COUT_MAX[S.stage] || x.unlock && !o) continue;
        if (o && o.s >= 3) continue;
        const p = chance(u, S.stage, opts); if (p < .05) continue;
        let g = 0, but = 0; const pour = [];
        for (const y of opts) {
          let i = indiceUnite(y.c, u, S.stage), pr = P[S.stage].get(y.c)[u] || 0; const f = y.c.F.get(u);
          if (y.plan && S.stage > 2) { if (y.plan.plus.includes(u)) { i = Math.max(i, .7); pr = Math.max(pr, .6); } else if (y.plan.moins.includes(u)) pr *= .4; }   // plateau adapté aux emblèmes
          if (i < .15 || pr < .12) continue;
          // étoiles utiles dans cette option : au-delà, un exemplaire de plus ne sert à rien
          const vise = f ? f.t : 2; if (o && o.s >= vise) continue;
          let v = i * Math.sqrt(pr) * (f && f.role !== 'unit' ? 1.25 : 1);
          if (o) v *= f && f.t >= 3 ? .8 : .55;          // déjà possédée : on cherche les étoiles
          g += v * (.35 + y.w); if (v > .12) { pour.push(y.rang); but = Math.max(but, vise); }
        }
        let tempo = 0;
        if (!sansTempo && !o && S.own.length >= 3 && S.stage === 2) { const m = meilleur([...S.own, {u, s: 1}], Math.min(5, S.own.length + 1), null, lots); const r = meilleur(S.own, Math.min(5, S.own.length), null, lots); if (m && r && m.us.some(z => z.u === u)) tempo = Math.max(0, victoires(m.us.map(z => z.u), lots) - victoires(r.us.map(z => z.u), lots) - ((FB[5] || 0) - (FB[4] || 0)) * (m.us.length > r.us.length ? 1 : 0)); }
        const s = (g + 2.2 * tempo) * Math.pow(p, .35);
        if (s > .08) out.push({u, s, p, pour, but, tempo: tempo > .035, double: !!o});
      }
      return out.sort((a, b) => b.s - a.s).slice(0, n);
    }

    /* ---------------------------------------- unités à débloquer pour les options */
    const nrm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    function deblocages(x, S) {
      const own = new Set(S.own.map(o => o.u)), c = x.c, out = [];
      for (const u of ALLU) {
        const y = U[u]; if (!y.unlock || own.has(u) || S.stage > 2 && TOTSEUL.has(u)) continue;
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
    // le porteur n'est pas encore là : l'unité du plateau qui se sert le mieux de ses objets (jamais un tank pour des dégâts, ni l'inverse)
    function releve(i, fin, us) {
      const role = u => U[u].role || '', tank = u => role(u).startsWith('Tank'), l = fin ? us.filter(u => tank(u) === tank(fin)).map(u => [affRole(role(fin), role(u)), u, convient(i, u)]).filter(x => x[0] >= .3 && x[2] >= .2) : [];
      return l.sort((a, b) => b[0] + b[2] - a[0] - a[2])[0]?.[1] || null;
    }
    function valeurObjet(i, opts, lots, S) {
      let s = 0; const pour = [];
      for (const x of opts) {
        const vs = D.objets?.[x.c.mainU]?.[i], st = vs ? clamp(-vs[0] / 100 * 1.2, -.35, .45) * vs[1] / (vs[1] + 15) : 0;     // résultat réel de cet objet sur ce carry
        const v = x.c.ord && !EMB[i] ? OR.valeur(x.c, i, S) + .5 * st : EMB[i] ? Math.min(2, 3.2 * Math.max(0, impact(x.c, lots) - impact(x.c, ajoute(lots, i)))) : Math.min(1.6, (x.c.irate[i] || 0) * 1.4) + (x.c.goodItems.has(i) ? .5 : 0) + st;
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
        const l = options({...S2, sansMesure: true}, 2);      // sans compos sur mesure : ~80 mains à essayer
        for (const [i, o] of l.entries()) if (!deja.has(o.c.id) && !opts.some(y => memeFamille(y.c, o.c))) {
          const e = by.get(o.c.id) || {c: o.c, m: o.m, par: [], s: 0};
          e.par.push({...cle, rang: i + 1}); e.s += p * (i === 0 ? 1 : .5); by.set(o.c.id, e);
        }
      };
      const own = new Set(S.own.map(o => o.u));
      for (const u of ALLU) {
        const x = U[u]; if (own.has(u) || x.cost > COUT_MAX[S.stage]) continue;
        essai({...S, own: [...S.own, {u, s: S.stage === 2 && x.cost <= 2 ? 2 : 1}]}, {k: 'u', id: u, s: S.stage === 2 && x.cost <= 2 ? 2 : 1}, x.unlock ? .15 : chance(u, S.stage, opts));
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
    const rangEmb = (c, S, lots) => evaluer(c, {...S, own: [], comp: {}, augs: S.augs.filter(a => a === c.need), done: Object.fromEntries(lots)}).score - faible(c, lots, S.rank);
    const tient = (c, S) => note(c, S.rank).note >= .4;       // compo assez forte pour être conseillée au nom d'un emblème
    // ma bibliothèque, plus les compos construites exprès pour ces emblèmes (sans regarder la main : une seule fois par lot)
    const tousServis = (p, lots) => p.utiles >= 1 && p.servis >= lots.length;
    const bassin = (S, lots) => [...C.filter(c => visible(c, S)), ...surMesure({own: [], done: Object.fromEntries(lots)}).filter(c => tousServis(planEmblemes(c, lots), lots))].filter(c => tient(c, S));
    const uniques = l => l.filter((x, i) => !l.slice(0, i).some(y => y.c.title === x.c.title || (x.c.mesure || y.c.mesure) && y.c.mainU === x.c.mainU));
    function profitent(i, S, n = 5) {
      const l = [[i, (lotsDe(S).find(x => x[0] === i) || [i, 1])[1]]];
      return uniques(bassin(S, l).map(c => ({c, d: impact(c, l)})).filter(x => x.d <= -.12).map(x => ({...x, v: rangEmb(x.c, S, l), av: avec(x.c, l, S.rank)})).sort((a, b) => b.v - a.v)).slice(0, n);
    }
    // les compos qui tirent parti de plusieurs emblèmes différents à la fois
    function ensemble(S, n = 5) {
      const lots = lotsDe(S); if (lots.length < 2) return [];
      return uniques(bassin(S, lots).map(c => ({c, d: impact(c, lots)})).filter(x => x.d <= -.12 && tousServis(planEmblemes(x.c, lots), lots))
        .map(x => ({...x, v: rangEmb(x.c, S, lots), av: avec(x.c, lots, S.rank)})).sort((a, b) => b.v - a.v)).slice(0, n);
    }

    C.forEach(garderPorteur);
    return {chemin, avec, avecEmblemes, G, force, sertA, trouver, compose, surMesure, repere, titre, place, construire, valeurV2, Y0, K, KE, EMB, EM, OUTILS, structure, construire, equipiers, gainPorteur, attrait, vus, listeDe, carrysDe, lotsDe, ajoute, impact, planEmblemes, profitent, ensemble, porteurs, buts, retard, niveau, etoileA, TOTSEUL, EC, C, BASE, P, Q, note, stats, evaluer, classer, options, etat, visible, memeFamille, plateau, victoires, meilleur, achats, chance,
      deblocages, objets, porteur, releve, pivots, ouvertures, preuve, sert, confiance, augment, indiceUnite, ptsAugment, ROLE_W, COMPOSANTS, MOMENT, COUT_MAX, O,
      _profil(cid, e45) { for (const c of C) if (c.cid === cid) { c.e45 = e45; profil(c); } }};
  };
})(typeof window !== 'undefined' ? window : globalThis);
