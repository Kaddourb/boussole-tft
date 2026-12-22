'use strict';
/* Boussole TFT 2 : le moteur. Aucun affichage ici, tout est testable seul.

   Principe : chaque compo reçoit des points.
     points = force (stats + experts) + indices (ce que tu as)
   Un indice répond à : « quand on voit cette unité (ou cet objet) en début de partie,
   de combien cette compo devient-elle plus probable que d'habitude ? ». C'est mesuré sur
   les plateaux réellement joués, pas réglé à la main. Une unité que tout le monde joue
   (Taric) dit peu de chose ; une unité typique d'une compo (Qiyana) en dit beaucoup.
   Une unité inutile à une compo ne la pénalise presque pas. */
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
      c.tlist = Object.entries(tn).map(([t, n]) => {
        const bps = T[t]?.bps || []; let lvl = -1; bps.forEach((b, i) => { if (n >= b) lvl = i; });
        return {t, n, lvl, sty: lvl >= 0 ? T[t].sty[lvl] : 0};
      }).filter(x => x.lvl >= 0).sort((a, b) => b.sty - a.sty || b.n - a.n);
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
    const ptsComposant = (c, k) => { const v = K.objet * lr(c.kshare[k] || 0, QK[k] || 0, .3, .004, .004); return v < 0 ? v * .7 : v; };
    function ptsObjet(c, i) {
      const it = IT[i]; if (!it) return 0;
      if (it.kind === 'emblem') { const t = it.traits[0]; return c.needItem === i ? 1.9 : c.major.has(t) ? 1.6 : c.core.has(t) ? .6 : c.allTraits.has(t) ? .1 : -.4; }
      const v = K.fini * lr(c.irate[i] || 0, QI[i] || 0, .3, .03, .04);
      return v < 0 ? v * .7 : v;
    }
    function ptsAugment(c, a) {
      if (c.need === a) return c.cond ? 4 : 2.6;
      const x = AG[a]; if (!x) return 0;
      let v = 0;
      if (c.augs.includes(a)) v += .6;
      const pro = c.augTier.find(y => y[0] === a); if (pro) v += pro[1] === 'S' ? .6 : .35;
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
      for (const k of Object.values(S.done || {})) n += .7 * k;
      n += 2 * (S.augs || []).length;
      return n >= 3 ? 1 : n >= 2 ? .8 + .2 * (n - 2) : .55 + .25 * Math.max(0, n - 1);
    }
    const sat = (x, m) => x > 0 ? m * Math.tanh(x / m) : x;
    function evaluer(c, S) {
      const st = S.stage, m = note(c, S.rank);
      const parts = [];
      for (const o of S.own) parts.push({k: 'u', id: o.u, s: o.s, v: ptsUnite(c, o, st)});
      for (const [k, n] of Object.entries(S.comp || {})) if (n) parts.push({k: 'c', id: k, n, v: ptsComposant(c, k) * (n > 1 ? 1 + .6 * (n - 1) : 1)});
      for (const [i, n] of Object.entries(S.done || {})) if (n) parts.push({k: 'i', id: i, n, v: ptsObjet(c, i)});
      for (const a of S.augs || []) parts.push({k: 'a', id: a, v: ptsAugment(c, a)});
      const brut = parts.reduce((s, p) => s + p.v, 0);
      const tire = sat(brut, K.sat[st]) * confiance(S);
      const f = K.force[st] * (m.note - .6);
      return {c, m, force: f, tire, parts, score: f + tire};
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
      out.forEach((o, i) => { o.w = w[i] / z; o.rang = i + 1; });
      return out;
    }
    // où en est-on sur ce plan ? (uniquement d'après ce que tu as)
    function etat(x) { return x.tire >= 2.6 ? 3 : x.tire >= 1.3 ? 2 : x.tire >= .35 ? 1 : 0; }

    /* ------------------------------------------------------------ plateau à jouer */
    const FW = DB.force.w || {}, FB = DB.force.base || {};
    function traitsDe(us) {
      const n = {}; for (const u of us) for (const t of U[u].traits) n[t] = (n[t] || 0) + 1;
      return n;
    }
    function victoires(us) {         // taux de victoire en combat attendu pour ces unités (étoiles moyennes)
      const n = traitsDe(us); let v = FB[clamp(us.length, 4, 5)] ?? .55;
      if (us.length < 4) v -= .06 * (4 - us.length);
      for (const u of us) v += FW[u] || 0;
      for (const t in n) { const x = T[t]; if (!x || x.unique || x.stars) continue; const p = x.bps.filter(b => n[t] >= b).length; if (p) v += FW[t + '|' + p] || 0; }
      return clamp(v, .2, .9);
    }
    const bonusEtoile = o => (o.s === 3 ? .13 : o.s === 2 ? .055 : 0) + (o.eq ? .03 : 0) + .006 * Math.min(4, U[o.u].cost);
    const TAILLE = {2: [4, 5], 3: [6], 4: [8]};
    function meilleur(own, taille, plan) {
      const val = o => bonusEtoile(o) + (plan ? plan(o.u) : 0);
      const pool = own.length > 13 ? own.slice().sort((a, b) => val(b) - val(a)).slice(0, 13) : own;
      if (pool.length <= taille) return pool.length ? {us: pool, v: victoires(pool.map(o => o.u))} : null;
      let best = null; const cur = [];
      (function rec(i) {
        if (cur.length === taille) {
          const us = cur.map(o => o.u), v = victoires(us), s = v + cur.reduce((a, o) => a + val(o), 0);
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
      const [a, b] = TAILLE[S.stage], m = meilleur(S.own, a, plan); if (!m) return null;
      const board = m.us.map(o => o.u); let plus = null, v2 = null, autre = null;
      if (b) { const m2 = meilleur(S.own, b, plan); if (m2 && m2.us.length > m.us.length) { const e = m2.us.find(o => !board.includes(o.u)); if (e && m2.us.filter(o => board.includes(o.u)).length === m.us.length) { plus = e.u; v2 = m2.v; } else { autre = m2.us.map(o => o.u); v2 = m2.v; } } }
      const reste = S.own.filter(o => !board.includes(o.u) && o.u !== plus && !autre?.includes(o.u)).map(o => {
        const pour = opts.filter(x => indiceUnite(x.c, o.u, S.stage) > .3).map(x => x.rang);
        return {u: o.u, s: o.s, pour, garder: pour.length > 0 || o.s >= 2};
      });
      return {board, plus, autre, v: m.v, v2, garder: reste.filter(x => x.garder), vendre: reste.filter(x => !x.garder)};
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
      const own = new Map(S.own.map(o => [o.u, o])), pl = plateau(S, opts), v0 = pl ? pl.v : 0, out = [];
      for (const u of ALLU) {
        const x = U[u]; if (x.cost > COUT_MAX[S.stage] || x.unlock) continue;
        const o = own.get(u); if (o && o.s >= 3) continue;
        const p = chance(u, S.stage); if (p < .04) continue;
        let g = 0; const pour = [];
        for (const y of opts) {
          const i = indiceUnite(y.c, u, S.stage), pr = P[S.stage].get(y.c)[u] || 0, f = y.c.F.get(u);
          if (i < .15 || pr < .12) continue;
          let v = i * Math.sqrt(pr) * (f && f.role !== 'unit' ? 1.25 : 1);
          if (o) v *= f && f.t >= 3 ? .8 : .55;          // déjà possédée : on cherche les étoiles
          g += v * (.35 + y.w); if (v > .12) pour.push(y.rang);
        }
        let tempo = 0;
        if (!sansTempo && !o && S.own.length >= 3 && S.stage === 2) { const m = meilleur([...S.own, {u, s: 1}], Math.min(5, S.own.length + 1)); const r = meilleur(S.own, Math.min(5, S.own.length)); if (m && r && m.us.some(z => z.u === u)) tempo = Math.max(0, victoires(m.us.map(z => z.u)) - victoires(r.us.map(z => z.u)) - ((FB[5] || 0) - (FB[4] || 0)) * (m.us.length > r.us.length ? 1 : 0)); }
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
    const affRole = (a, b) => { if (a === b) return 1; const [x, y] = a.split(' '), [z, w] = b.split(' '); return (x === z ? .65 : 0) + (y === w ? .3 : 0); };
    function porteur(i, us) {
      const r = ROLES[i]; if (!r || !us.length) return null;
      const z = Object.values(r).reduce((a, b) => a + b, 0) || 1; let best = null;
      for (const u of us) { const s = Object.entries(r).reduce((a, [k, v]) => a + v / z * affRole(k, U[u].role || ''), 0); if (!best || s > best.s) best = {u, s}; }
      return best && best.s >= .3 ? best.u : null;
    }
    function valeurObjet(i, opts) {
      let s = 0; const pour = [];
      for (const x of opts) {
        const v = IT[i].kind === 'emblem' ? Math.max(0, ptsObjet(x.c, i)) : Math.min(1.6, (x.c.irate[i] || 0) * 1.4) + (x.c.goodItems.has(i) ? .5 : 0);
        s += v * (.25 + x.w); if (v >= .45) pour.push(x.rang);
      }
      const t = {S: .35, A: .2, B: 0, C: -.15}[D.itemTier?.[i]] || 0;
      return {i, s: s + t, pour};
    }
    function objets(S, opts, board) {
      const n = {...S.comp}, tot = Object.values(n).reduce((a, b) => a + b, 0);
      const peut = i => { const [a, b] = IT[i].rec; return a === b ? (n[a] || 0) >= 2 : (n[a] || 0) >= 1 && (n[b] || 0) >= 1; };
      const poser = FAB.filter(peut).map(i => valeurObjet(i, opts)).sort((a, b) => b.s - a.s).slice(0, 3).map(x => ({...x, sur: porteur(x.i, board || [])}));
      const base = poser[0]?.s || 0;
      const carrousel = COMPOSANTS.map(k => {
        let best = null;
        const m = {...n, [k]: (n[k] || 0) + 1}, ok = i => { const [a, b] = IT[i].rec; return (a === k || b === k) && (a === b ? (m[a] || 0) >= 2 : (m[a] || 0) >= 1 && (m[b] || 0) >= 1); };
        if (tot) for (const i of FAB) if (ok(i)) { const v = valeurObjet(i, opts); if (!best || v.s > best.s) best = v; }
        const dem = opts.reduce((s, x) => s + (.25 + x.w) * (x.c.kshare[k] || 0) * 6, 0);
        return {k, s: dem + (best ? .6 * best.s : 0), fait: best && best.s > .5 ? best.i : null, pour: opts.filter(x => (x.c.kshare[k] || 0) > (QK[k] || 0) * 1.08).map(x => x.rang)};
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
    function ouvertures(own) {
      if (!own.length) return O.map(f => ({f, m: 0, ont: []}));
      return O.map(f => {
        const p = new Map(f.units), top = f.units.slice(0, 5).reduce((s, [u, q]) => s + q * idf(u), 0);
        const ont = own.filter(o => (p.get(o.u) || 0) >= .1).map(o => o.u);
        return {f, ont, m: Math.min(1, ont.reduce((s, u) => s + p.get(u) * idf(u), 0) / Math.max(.8 * top, .1))};
      }).sort((a, b) => b.m - a.m || b.f.part - a.f.part);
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
      for (const x of opts) { const v = ptsAugment(x.c, a); s += v * (.3 + x.w); if (v >= .5) pour.push(x.rang); }
      const ouvre = C.filter(c => c.cond && c.need === a);
      if (ouvre.length) s += 3 * Math.max(...ouvre.map(c => note(c, S.rank).note));
      return {a, s, t, pour, ouvre};
    }

    return {K, C, BASE, P, Q, note, stats, evaluer, classer, options, etat, visible, memeFamille, plateau, victoires, meilleur, achats, chance,
      deblocages, objets, porteur, pivots, ouvertures, preuve, sert, confiance, augment, indiceUnite, ptsAugment, ROLE_W, COMPOSANTS, MOMENT, COUT_MAX, O,
      _profil(cid, e45) { for (const c of C) if (c.cid === cid) { c.e45 = e45; profil(c); } }};
  };
})(typeof window !== 'undefined' ? window : globalThis);
