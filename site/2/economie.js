'use strict';
/* Boussole TFT : l'économie du jeu. Tout ce qui dit « relance », « monte de niveau » ou « vise 3 étoiles »
   passe par ici (versions 2 et 3), pour que chaque conseil soit faisable avec l'or et le shop qu'on a vraiment.
   Les chances du shop viennent de regles.js, les relances et les moments des vraies parties (economie.py). */
(function (root) {
  root.ECONOMIE = function (D, R) {
    const U = D.units, PL = D.plans || {k: 1.15, nb: {}, types: {}}, NB = {...{1: 14, 2: 13, 3: 14, 4: 13, 5: 8}, ...PL.nb};
    const COPIES = {0: 0, 1: 1, 2: 3, 3: 9}, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const rang = t => { const [a, b] = t.split('-').map(Number); return (a - 2) * 7 + b - 1; }, date = n => `${2 + Math.floor(n / 7)}-${n % 7 + 1}`;
    // manches couvertes par chaque bouton « Stage » : jusqu'à la prochaine grande décision
    const DEBUT = {2: 0, 3: rang('3-2'), 4: rang('4-1')}, FIN = rang('6-1');
    const lgt = p => Math.log(p / (1 - p)), sig = x => 1 / (1 + Math.exp(-x)), borne = p => clamp(p, .01, .99);

    /* ------------------------------------------------------------- le plan
       plan = {style, time: {niveau: moment}, rolls: {niveau: relances}, ou: [[niveau, relances, unités cherchées]], buts} */
    const coutReroll = p => /^reroll/.test(p.style) ? +p.style.slice(6) : 0;
    function type(style) { return PL.types[style] || PL.types.fast8 || {time: {5: '2-5', 6: '3-2', 7: '3-5', 8: '4-2', 9: '5-3'}, rolls: {8: 20, 9: 11}, fin: {}}; }
    // plan d'une compo sur mesure, d'après les unités qu'on y monte 3 étoiles
    function planDe(final, main, porteurs, modele) {
      const cib = final.filter(f => f[1] >= 3).map(f => f[0]), c = Math.max(0, ...cib.map(u => U[u].cost)), style = c ? 'reroll' + c : modele && !coutReroll(modele) ? modele.style : 'fast8';
      const t = modele && modele.style === style ? modele : type(style), rolls = t.rolls, niv = clamp(4 + c, 5, 7);
      const quatre = final.filter(f => U[f[0]].cost === 4 && f[1] >= 2).map(f => f[0]).sort((a, b) => (b === main) - (a === main) || porteurs.includes(b) - porteurs.includes(a)).slice(0, 3), cinq = final.filter(f => U[f[0]].cost === 5).map(f => f[0]);
      let ou = [];
      if (c) {
        const l = modele && modele.style === style ? modele.ou.map(o => o[0]) : [niv], pour = {};
        for (const u of cib) { const L = l.find(x => x >= U[u].cost + 4) ?? l[l.length - 1]; (pour[L] = pour[L] || []).push(u); }
        ou = Object.keys(pour).map(Number).sort((a, b) => a - b).map(L => [L, Math.round(rolls[L] || 30), pour[L]]);
      } else ou = [8, 9].filter(L => rolls[L] >= 5).map(L => [L, Math.round(rolls[L]), L === 8 ? quatre : cinq.length ? cinq : quatre]);
      const p = {style, time: t.time, rolls, ou, fin: t.fin || {}}, but = (u, s) => [u, s, clamp(trouver(U[u].cost, COPIES[s], boutiques(p, 0, FIN)), .05, .95), 0];
      p.buts = c ? cib.map(u => but(u, 3)) : final.filter(f => U[f[0]].cost >= 4 && porteurs.includes(f[0])).map(f => but(f[0], f[1]));
      return p;
    }

    /* -------------------------------------------------------------- le shop */
    // shops vus à chaque niveau entre deux moments : un par manche, plus les relances du plan
    function boutiques(p, de, a, relances = true) {
      const t = {4: '2-1', ...p.time}, lv = Object.keys(t).map(Number).sort((x, y) => x - y), out = {};
      lv.forEach((L, i) => {
        const r0 = rang(t[L]), r1 = i + 1 < lv.length ? rang(t[lv[i + 1]]) : 99, n = Math.max(0, Math.min(r1, a) - Math.max(r0, de)); if (!n) return;
        // dès le niveau 8 on vide son or en arrivant ; avant, on relance peu à peu avec ce qui dépasse 50 PO
        const fin = L >= 8 ? Math.min(r1, r0 + 3) : Math.min(r1, FIN), part = clamp((Math.min(fin, a) - Math.max(r0, de)) / Math.max(1, fin - r0), 0, 1);
        out[L] = n + (relances ? (p.rolls[L] || 0) * part : 0);
      });
      return out;
    }
    const memo = new Map();
    // nombre d'exemplaires trouvés dans ces shops : [chance d'en avoir 0, 1, … , « faut » ou plus] (la réserve se vide)
    function loi(cout, faut, shops) {
      const cle = cout + '|' + faut + '|' + Object.entries(shops).map(([L, n]) => L + ':' + Math.round(5 * n)).join(); if (memo.has(cle)) return memo.get(cle);
      const p = new Float64Array(faut + 1), q = R.pool[cout], nb = NB[cout]; p[0] = 1;
      for (const L in shops) { const o = (R.odds[L]?.[cout - 1] || 0) / 100 * PL.k; if (o) for (let i = Math.round(5 * shops[L]); i > 0; i--) for (let j = faut - 1; j >= 0; j--) { const t = p[j] * o * (q - j) / (q * nb - j); p[j] -= t; p[j + 1] += t; } }
      if (memo.size > 5000) memo.clear();
      memo.set(cle, p); return p;
    }
    // chance de trouver « faut » exemplaires d'une unité de ce coût
    const trouver = (cout, faut, shops) => faut <= 0 ? 1 : cout > 5 ? 0 : loi(cout, faut, shops)[faut];
    // chance de finir l'unité à « t » étoiles en partant de « s » étoiles au début de ce stage, en suivant le plan
    function atteindre(p, u, t, s, stage, reel) {
      const c = U[u].cost; if (s >= t) return 1; if (c > 5) return 0;
      // 2 étoiles, c'est de 3 à 8 exemplaires : on compte les doubles qu'on a d'habitude à ce moment de la partie
      const suite = boutiques(p, DEBUT[stage], FIN), max = COPIES[s + 1] - 1, avant = s && loi(c, max, boutiques(p, 0, Math.max(DEBUT[stage], 4)));
      let m = 0, z = 0;
      if (!s) m = trouver(c, COPIES[t], suite); else { for (let k = COPIES[s]; k <= max; k++) { z += avant[k] + 1e-9; m += (avant[k] + 1e-9) * trouver(c, COPIES[t] - k, suite); } m /= z; }
      if (!reel) return m;
      // calé sur la part des vraies parties qui y arrivent en partant de rien
      return sig(lgt(borne(m)) + lgt(borne(reel)) - lgt(borne(trouver(c, COPIES[t], boutiques(p, 0, FIN)))));
    }
    // relances et or qu'il faut en moyenne pour passer de s à t étoiles en restant au niveau L
    function prix(u, s, t, L) {
      const c = U[u].cost, k = COPIES[t] - COPIES[s], o = (R.odds[L]?.[c - 1] || 0) / 100 * PL.k; if (!o || c > 5) return null;
      let n = 0; const q = R.pool[c]; for (let j = COPIES[s]; j < COPIES[t]; j++) n += (q * NB[c] - j) / (5 * o * (q - j));
      return {relances: n, or: 2 * n + k * c};
    }
    return {R, NB, COPIES, DEBUT, FIN, rang, date, coutReroll, type, planDe, boutiques, trouver, atteindre, prix, types: PL.types};
  };
})(typeof window !== 'undefined' ? window : globalThis);
