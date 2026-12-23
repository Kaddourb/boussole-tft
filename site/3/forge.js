'use strict';
/* Boussole TFT 3 : la forge. Les mêmes calculs que fabrique.py, mais en direct dans la page.
   Les tables viennent des vraies fins de partie (data/forge.js) ; ici on s'en sert pour noter un
   plateau quelconque, expliquer sa note, et chercher une meilleure unité, avec ou sans emblèmes.
   Une place plus basse est meilleure. */
(function (root) {
  root.FORGE = function (F, D) {
    const U = D.units, T = D.traits, UL = F.u, TL = F.t, n = UL.length, k = TL.length;
    const ui = new Map(UL.map((u, i) => [u, i])), ti = new Map(TL.map((t, i) => [t, i]));
    const cost = UL.map(u => U[u]?.cost || 9), TR = UL.map(u => (U[u]?.traits || []).filter(t => ti.has(t)).map(t => ti.get(t)));
    const c = a => a.map(v => v / 100), plein = (l, r = 14) => { const M = Array.from({length: k}, () => null); for (const [i, v] of l) M[i] = v.map(x => x / 100); return M; };
    const carre = (l, d = 100) => { const M = Array.from({length: n}, () => new Float32Array(n)); l.forEach((r, i) => r.forEach((v, j) => { M[i][j] = M[j][i] = v / d; })); return M; };
    const LV = F.niv, V = {}, G = {}, HO = {}, ST = {}, TE = {}, RARE = {}, DP = carre(F.DP), CO = carre(F.co), et = F.et.map(c), port = c(F.port), PT = {}, seul = {}, manie = {}, base = {};
    for (const L of LV) { V[L] = c(F.V[L]); G[L] = plein(F.G[L]); HO[L] = c(F.hold[L]); base[L] = F.base[L] / 100; ST[L] = {}; for (const h in F.ste[L]) ST[L][h] = c(F.ste[L][h]); TE[L] = {}; for (const h in F.tenu[L]) TE[L][h] = c(F.tenu[L][h]); }
    for (const h in F.rare) RARE[h] = new Set(F.rare[h]);
    for (const h in F.PT) PT[h] = plein(F.PT[h]);
    for (const h in F.seul) { seul[h] = c(F.seul[h]); manie[h] = c(F.manie[h]); }
    const tank = F.tank, front = F.front, interdit = new Set(F.interdit), CAR = new Set(F.car);
    const at = (M, t, x) => { const r = M && M[t]; return r ? r[Math.min(x, 13)] : 0; };
    const ste = (L, h) => ST[L][h] || HO[L].map(() => 1.9);
    const tenu = (L, h) => TE[L][h] || HO[L];      // étoiles des porteurs d'objets à côté de h : Draven est 3 étoiles avec Kai'Sa, jamais avec Twisted Fate
    const porteurSur = h => CAR.has(h);
    /* Unités à débloquer que ce plateau ne permet pas d'avoir : [unité, ce qui compte, combien il en manque].
       La condition vient du texte du jeu, le nombre des vraies parties ; « tot » : en début de partie. */
    const cles = l => { const m = new Map(); for (const [i, q, x] of l || []) { if (!m.has(i)) m.set(i, []); m.get(i).push([new Set(q), x]); } return m; }, CLES = cles(F.cles), TOT = cles(F.tot);
    function bloquees(b, tot) {
      const out = [], M = tot ? TOT : CLES;
      for (const i of b) { const l = M.get(i); if (l) for (const [q, m] of l) { let a = 0; for (const j of b) if (q.has(j)) a++; if (a < m) out.push([i, q, m - a]); } }
      return out;
    }

    // nombre d'unités de chaque trait ; un emblème ne compte que s'il reste quelqu'un pour le porter
    function compte(b, emb) {
      const x = new Uint8Array(k);
      for (const i of b) for (const t of TR[i]) x[t]++;
      if (emb) for (const [t, m] of emb) x[t] = Math.min(13, x[t] + Math.min(m, Math.max(0, b.length - x[t])));
      return x;
    }
    /* Place prévue d'un plateau b (indices) au niveau L, objets sur h. detail : la note en morceaux.
       prud : méfiance envers les associations rares. Entière pour imaginer un plateau ; réduite avec un
       emblème, où les vraies parties montrent qu'elle se trompe (corrélation 0,42 au lieu de 0,23). */
    const PAIRE = F.paire || .2;
    function score(L, h, b, emb, detail, prud = 1) {
      const x = compte(b, emb), s = ste(L, h), H = tenu(L, h), g = G[L], P = PT[h];
      let corps = 0, traits = 0, paires = 0, solo = 0;
      for (let i = 0; i < b.length; i++) { const u = b[i]; corps += V[L][u] + (s[u] - 2) * et[u][0]; solo += prud * seul[h][u]; for (let j = 0; j < i; j++) paires += DP[u][b[j]] - (1 - prud) * PAIRE * CO[u][b[j]]; }
      for (let t = 0; t < k; t++) if (x[t]) traits += at(g, t, x[t]);
      const dev = b.map(u => {
        if (port[u] >= 9 || cost[u] === 5 && cost[h] <= 3) return 9;      // un reroll donne ses objets tôt : pas à un 5 PO qu'on verra peut-être
        let v = port[u] + (H[u] - 2) * et[u][1] - (s[u] - 2) * et[u][0] + (u === h ? 0 : manie[h][u]);
        const p = PT[u]; if (p) for (let t = 0; t < k; t++) if (x[t] && p[t]) v += p[t][Math.min(x[t], 13)];
        return v;
      });
      const ih = b.indexOf(h); if (dev[ih] > 5) dev[ih] = .3;
      let obj = dev[ih]; const o = [[h, 1]], r = b.map((_, i) => i).filter(i => i !== ih && dev[i] < 9).sort((a, z) => dev[a] - dev[z]);
      const a = r.find(i => tank[b[i]] !== tank[h]); if (a == null) obj += .25; else { o.push([b[a], .8]); obj += .8 * Math.min(dev[a], .15); }
      const z = r.find(i => i !== a); if (z != null) { o.push([b[z], .5]); obj += .5 * Math.min(dev[z], 0); }
      let impossible = 0; for (const x of bloquees(b)) impossible += (F.bloque || .25) * x[2];
      const v = base[L] + corps + traits + paires + solo + obj + impossible;
      return detail ? {v, corps, traits, paires, solo, obj, o, x, impossible} : v;
    }
    function gain(L, h, b, emb, prud = 1) {        // ce que change l'arrivée de chaque unité
      const x = compte(b, emb), g = G[L], P = PT[h], s = ste(L, h), d = new Float32Array(k), out = new Float32Array(n);
      for (let t = 0; t < k; t++) d[t] = at(g, t, x[t] + 1) - at(g, t, x[t]) + at(P, t, x[t] + 1) - at(P, t, x[t]);
      for (let u = 0; u < n; u++) { let v = V[L][u] + (s[u] - 2) * et[u][0] + prud * seul[h][u]; for (const i of b) v += DP[u][i] - (1 - prud) * PAIRE * CO[u][i]; for (const t of TR[u]) v += d[t]; out[u] = v; }
      return out;
    }
    function permis(L, h, b, plus) {     // unités qu'on peut ajouter sans sortir d'une partie réaliste
      const [m5, n4, t0, t1, f0, or] = F.lim[L][h] || [2, 5, 2, 5, 3, 999], n5 = Math.min(m5, {7: 0, 8: 1}[L] ?? 9), s = ste(L, h), N = L - b.length, m = new Uint8Array(n), og = u => cost[u] * 3 ** (s[u] - 1);
      let c5 = 0, c4 = 0, nt = 0, nf = 0, g = 0; for (const u of b) { c5 += cost[u] === 5; c4 += cost[u] >= 4; nt += tank[u]; nf += front[u]; g += u === h ? cost[h] * 3 ** (tenu(L, h)[h] - 1) : og(u); }
      const bloque = new Set(b); for (const d of F.doubles) if (d.some(x => bloque.has(x))) d.forEach(x => bloque.add(x));
      const rare = RARE[h], bt = N <= Math.max(2, t0) - nt, bf = !bt && N <= f0 - nf;
      for (let u = 0; u < n; u++) {
        if (bloque.has(u) || (interdit.has(u) || rare?.has(u)) && !plus?.has(u)) continue;
        if (cost[u] === 5 && c5 >= n5 && !plus?.has(u) || cost[u] >= 4 && c4 >= n4 && !plus?.has(u) || bt && !tank[u] || bf && !front[u] || tank[u] && nt >= t1) continue;
        if (g + og(u) > or * 1.03 && !plus?.has(u)) continue;
        m[u] = 1;
      }
      return m;
    }
    /* Améliore b en échangeant une unité à la fois. o : {emb, fixes, ref, max, cout, bonus, plus}
       bonus(u) : avantage (en places) d'une unité que tu as déjà. cout : ce que coûte un changement. */
    function monte(L, h, b, o = {}) {
      b = b.slice(); const fixes = o.fixes || new Set(), ref = o.ref || null, bon = o.bonus || (() => 0), cout = o.cout || 0, prud = o.prud ?? 1, extra = o.extra || (() => 0), larg = o.extra ? 6 : 3;
      const loin = l => ref ? l.reduce((s, u) => s + !ref.has(u), 0) : 0, val = l => score(L, h, l, o.emb, false, prud) + extra(l) - l.reduce((s, u) => s + bon(u), 0) + cout * loin(l);
      while (b.length < L) {
        const a = gain(L, h, b, o.emb, prud), p = permis(L, h, b, o.plus); let m = -1, best = 9;
        for (let u = 0; u < n; u++) if (p[u] && a[u] - bon(u) < best) { best = a[u] - bon(u); m = u; }
        if (m < 0) return null; b.push(m);
      }
      let cur = val(b);
      for (let tour = 0; tour < (o.tours || 8); tour++) {
        let top = cur - (o.seuil || .01), nb = null;
        for (const x of b) {
          if (x === h || fixes.has(x)) continue;
          const R = b.filter(y => y !== x), a = gain(L, h, R, o.emb, prud), p = permis(L, h, R, o.plus), nl = loin(R), c3 = [];
          for (let u = 0; u < n; u++) if (p[u] && u !== x && !(o.max != null && ref && !ref.has(u) && nl >= o.max)) { const v = a[u] - bon(u); if (c3.length < larg || v < c3[larg - 1][0]) { c3.push([v, u]); c3.sort((q, z) => q[0] - z[0]); if (c3.length > larg) c3.pop(); } }
          for (const [, u] of c3) { const l = [...R, u], v = val(l); if (v < top) { top = v; nb = l; } }
        }
        if (!nb) break; b = nb; cur = val(b);
      }
      return {b, v: score(L, h, b, o.emb), s: cur};
    }
    // plateau de niveau L à partir de zéro autour d'un porteur : plusieurs départs, un par trait utile
    function cherche(L, h, o = {}) {
      const v = Array.from(gain(L, h, [h], o.emb)), e = new Map(o.emb || []), out = new Map(), gr = [[h]];
      for (let t = 0; t < k; t++) {
        if (o.traits && !o.traits.has(t)) continue;
        const mem = []; for (let u = 0; u < n; u++) if (u !== h && TR[u].includes(t) && !interdit.has(u) && !RARE[h]?.has(u) && (cost[u] < 5 || L > 8)) mem.push(u); mem.sort((a, z) => v[a] - (o.bonus?.(a) || 0) - v[z] + (o.bonus?.(z) || 0));
        const n0 = TR[h].includes(t) ? 1 : 0;
        for (const s of [...new Set(T[TL[t]].bps)].slice(0, 4)) { const q = s - n0 - (e.get(t) || 0); if (q > 0 && q <= Math.min(L - 1, mem.length) && (n0 || e.has(t) || s <= 4)) gr.push([h, ...mem.slice(0, q)]); }
      }
      for (const g of gr) { const r = monte(L, h, g, o); if (r) out.set(r.b.slice().sort((a, z) => a - z).join(), r); }
      return [...out.values()].sort((a, z) => a.s - z.s);
    }
    // de niveau en niveau : le meilleur plateau de taille L en gardant l'essentiel de b
    function suite(L, h, b, emb, sorties = 1) {
      let best = null; const lib = b.filter(x => x !== h), ens = [[], ...(sorties ? lib.map(x => [x]) : [])];
      for (const S of ens) {
        const R = b.filter(x => !S.includes(x)); let ok = true;
        while (R.length < L) { const a = gain(L, h, R, emb), p = permis(L, h, R); let m = -1, v = 9; for (let u = 0; u < n; u++) if (p[u] && !S.includes(u) && a[u] < v) { v = a[u]; m = u; } if (m < 0) { ok = false; break; } R.push(m); }
        if (ok && R.length === L) { const s = score(L, h, R, emb) + .05 * S.length; if (!best || s < best.s) best = {s, b: R}; }
      }
      return best && best.b;
    }
    /* Pourquoi cette unité : ce qu'on perd si on la retire, en morceaux. Positif = elle rapporte */
    function apport(L, h, b, u, emb) {
      const R = b.filter(x => x !== u), x = compte(b, emb), y = compte(R, emb), g = G[L], P = PT[h], s = ste(L, h);
      let tr = 0; const det = [];
      for (const t of TR[u]) { const d = -(at(g, t, x[t]) - at(g, t, y[t]) + at(P, t, x[t]) - at(P, t, y[t])); if (Math.abs(d) >= .01) det.push([TL[t], x[t], d]); tr += d; }
      let p = 0; for (const i of R) p -= DP[u][i];
      const corps = -(V[L][u] + (s[u] - 2) * et[u][0]);
      return {u, corps, traits: tr, det, paires: p, tot: corps + tr + p - seul[h][u]};
    }
    /* ------------------------------------------------------------- début de partie */
    const E = F.deb, EV = {}, EG = {}, ED = carre(E.DP, 1000), EB = {}, EVU = {};
    for (const L in E.V) { EV[L] = E.V[L].map(v => v / 1000); EG[L] = Array.from({length: k}, () => null); for (const [i, v] of E.G[L]) EG[L][i] = v.map(x => x / 1000); EB[L] = E.base[L] / 1000; EVU[L] = E.vu[L].map(v => v / 1000); }
    function combats(L, b, emb) {        // part des combats gagnés, étoiles et objets habituels
      const M = clampL(L), x = compte(b, emb); let v = EB[M];
      for (let i = 0; i < b.length; i++) { v += EV[M][b[i]]; for (let j = 0; j < i; j++) v += ED[b[i]][b[j]]; }
      for (let t = 0; t < k; t++) if (x[t]) v += at(EG[M], t, x[t]);
      return v;
    }
    const clampL = L => Math.max(4, Math.min(7, L));
    const manque = (u, b, tot = true) => (tot ? TOT : CLES).has(u) && bloquees(b.includes(u) ? b : [...b, u], tot).some(x => x[0] === u);     // Tibbers sans Annie
    return {F, UL, TL, ui, ti, cost, TR, LV, score, gain, permis, monte, cherche, suite, apport, compte, combats, porteurSur, manque, bloquees, tenu, tank, front, DP, CO, port, PT, G, V, EV, EVU, HO, ste, interdit, min: E.min,
      ids: b => b.map(i => UL[i]), ix: us => us.map(u => ui.get(u)).filter(i => i != null),
      emb: lots => lots.map(([t, m]) => [ti.get(t), m]).filter(x => x[0] != null)};
  };
})(typeof window !== 'undefined' ? window : globalThis);
