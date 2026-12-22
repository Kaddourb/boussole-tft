"""Boussole TFT 2 : analyses faites pendant la mise à jour des données.

Bibliothèque standard uniquement. Utilisé par mettre_a_jour.py :
  - lire_opgg      : deuxième avis sur la force des compos (OP.GG)
  - Debuts         : ce que disent les vraies parties sur les niveaux 4 à 7
      .profils()   : quelles unités on voit en début de partie, par compo
      .force()     : ce que chaque unité et chaque trait apporte au taux de victoire en combat
      .ouvertures(): débuts de partie regroupés en familles, avec les compos où elles mènent
"""
import json
import math
import re
from collections import defaultdict

LEVELS = (4, 5, 6, 7)


# --------------------------------------------------------------------- OP.GG

def lire_opgg(html):
    """Compos de la page publique d'OP.GG (données intégrées à la page)."""
    chunks = re.findall(r'self\.__next_f\.push\(\[1,"(.*?)"\]\)</script>', html, re.S)
    text = "".join(json.loads('"' + c + '"') for c in chunks)
    start = text.find('{"tables":')
    if start < 0:
        raise ValueError("structure de la page inconnue")
    root, _ = json.JSONDecoder().raw_decode(text[start:])
    champs = [c["key"] for c in root["tables"]["champions"]]
    out = []
    for d in root["value"]["comps"]:
        us = {champs[u["champion"]]: u for u in d["units"]}
        st = d["stats"]
        out.append({
            "name": d["name"], "avg": st["avgPlacement"], "top4": st["top4Rate"], "win": st["winRate"],
            "n": st["count"], "units": list(us),
            "core": {k for k, u in us.items() if u.get("isCore")},
            "carry": {k for k, u in us.items() if u.get("role") == "carry"},
        })
    if not out:
        raise ValueError("aucune compo dans la page")
    return out


def ressemblance_opgg(comp, o):
    """0 à 1 : même compo ? Les porteurs d'objets comptent davantage."""
    F = {f[0]: 2.5 if f[0] == comp["main"] else 1.6 if len(f[2]) >= 2 else 1 for f in comp["final"]}
    G = {u: (1.6 if u in o["core"] else 1) + (.9 if u in o["carry"] else 0) for u in o["units"]}
    num = sum(min(F[u], G[u]) for u in F if u in G)
    den = sum(max(F.get(u, 0), G.get(u, 0)) for u in set(F) | set(G))
    return num / den if den else 0


# ------------------------------------------------------------ débuts de partie

def resoudre(a, b):
    """Résout a·x = b (matrice symétrique définie positive), élimination de Gauss."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for i in range(n):
        p = m[i][i]
        for j in range(i + 1, n):
            f = m[j][i] / p
            if f:
                ri, rj = m[i], m[j]
                for k in range(i, n + 1):
                    rj[k] -= f * ri[k]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        x[i] = (m[i][n] - sum(m[i][k] * x[k] for k in range(i + 1, n))) / m[i][i]
    return x


class Debuts:
    def __init__(self, details, units, traits):
        self.U, self.T = units, traits
        self.rows = []      # (cid, niveau, frozenset, manches, place, victoires)
        cache = {}

        def racine(u):
            return re.sub(r"\d+.*$", "", u)

        def alias(u):       # unités évoluées en jeu (Séraphine étoile montante…) -> unité de base
            if u not in cache:
                c = [v for v in units if len(racine(v)) > 5 and u.startswith(racine(v))]
                cache[u] = u if u in units else c[0] if len(c) == 1 else None
            return cache[u]

        for cid, d in details.items():
            for L in LEVELS:
                for x in (d.get("early_options") or {}).get(str(L)) or []:
                    b = frozenset(v for v in (alias(u) for u in (x.get("unit_list") or "").split("&") if u) if v)
                    if len(b) >= 3 and x.get("count"):
                        self.rows.append((cid, L, b, x["count"], x.get("avg") or 4.5, x.get("win") or .5))

    # ---- profils : fréquence de chaque unité par compo
    def profils(self, levels):
        out = {}
        by = defaultdict(lambda: defaultdict(list))
        for r in self.rows:
            if r[1] in levels:
                by[r[0]][r[1]].append(r)
        for cid, per in by.items():
            p = defaultdict(float)
            for rows in per.values():
                w = [r[3] ** .75 for r in rows]
                tot = sum(w)
                for r, x in zip(rows, w):
                    for u in r[2]:
                        p[u] += x / tot / len(per)
            out[cid] = {u: round(v, 3) for u, v in p.items() if v >= .03}
        return out

    # ---- force d'un plateau : régression ridge du taux de victoire en combat
    def traits_de(self, board):
        n = defaultdict(int)
        for u in board:
            for t in self.U[u]["traits"]:
                n[t] += 1
        out = []
        for t, k in n.items():
            tr = self.T.get(t)
            if tr and not tr["unique"] and not tr["stars"]:
                p = sum(1 for b in tr["bps"] if k >= b)
                if p:
                    out.append(f"{t}|{p}")
        return out

    def plateaux(self, levels):
        agg = {}
        for cid, L, b, n, avg, win in self.rows:
            if L in levels:
                a = agg.setdefault(b, [0, 0.0, 0.0])
                a[0] += n
                a[1] += n * win
                a[2] += n * avg
        return agg

    def force(self, lam=.4, garder=None, levels=(4, 5)):
        agg = self.plateaux(levels)
        items = [(b, a[1] / a[0], min(a[0], 4000) ** .5) for b, a in agg.items() if garder is None or garder(b)]
        base = {}
        for size in sorted({min(6, max(4, len(b))) for b, _, _ in items}):
            xs = [(y, w) for b, y, w in items if min(6, max(4, len(b))) == size]
            base[size] = sum(y * w for y, w in xs) / sum(w for _, w in xs)
        seen = defaultdict(int)
        feats = []
        for b, y, w in items:
            f = list(b) + self.traits_de(b)
            feats.append(f)
            for k in f:
                seen[k] += 1
        keys = sorted(k for k, n in seen.items() if n >= 3)
        idx = {k: i for i, k in enumerate(keys)}
        n = len(keys)
        A = [[0.0] * n for _ in range(n)]
        B = [0.0] * n
        for (b, y, w), f in zip(items, feats):
            r = y - base[min(6, max(4, len(b)))]
            ii = [idx[k] for k in f if k in idx]
            for i in ii:
                B[i] += w * r
                for j in ii:
                    A[i][j] += w
        for i in range(n):
            A[i][i] += lam * 10
        x = resoudre(A, B)
        return {"base": {str(k): round(v, 4) for k, v in base.items()},
                "w": {k: round(x[i], 4) for k, i in idx.items() if abs(x[i]) >= .0005}}

    # ---- familles d'ouvertures : regroupement hiérarchique (lien moyen)
    def ouvertures(self, seuil=.42, part_min=.004):
        B = {}
        for cid, L, b, n, avg, win in self.rows:
            if L in (4, 5):
                m = n ** .75        # évite qu'une seule compo très jouée écrase tout
                e = B.setdefault(b, [0.0, 0.0, 0.0, defaultdict(lambda: [0, 0.0])])
                e[0] += m
                e[1] += m * win
                e[2] += m * avg
                e[3][cid][0] += n
                e[3][cid][1] += n * avg
        if not B:
            return []
        boards = sorted(B, key=lambda b: (-B[b][0], sorted(b)))
        total = sum(B[b][0] for b in boards)
        df = defaultdict(float)
        for b in boards:
            for u in b:
                df[u] += B[b][0] / total
        idf = {u: math.log(1 / (min(.97, df[u]) + .02)) for u in df}
        poids = {b: sum(idf[u] for u in b) for b in boards}

        def sim(a, b):
            i = sum(idf[u] for u in a & b)
            return i / (.5 * min(poids[a], poids[b]) + .5 * (poids[a] + poids[b] - i)) if i else 0

        # on regroupe les plateaux principaux, puis on rattache les plus rares
        head, acc = [], 0
        for b in boards:
            if acc > .97 * total and len(head) >= 40:
                break
            head.append(b)
            acc += B[b][0]
        head = head[:420]
        n = len(head)
        S = [[sim(a, b) if a is not b else -1 for b in head] for a in head]
        W = [B[b][0] for b in head]
        G = {i: [head[i]] for i in range(n)}
        best = {i: max(range(n), key=lambda j: S[i][j]) for i in range(n)}
        while len(G) > 1:
            i = max(G, key=lambda k: S[k][best[k]])
            j = best[i]
            if S[i][j] < seuil:
                break
            for k in G:
                if k not in (i, j):
                    S[i][k] = S[k][i] = (W[i] * S[i][k] + W[j] * S[j][k]) / (W[i] + W[j])
            W[i] += W[j]
            G[i] += G.pop(j)
            del best[j]
            for k in G:
                S[k][j] = -1
            for k in G:
                if k == i or best[k] in (i, j):
                    best[k] = max((q for q in G if q != k), key=lambda q: S[k][q], default=k)
                elif S[k][i] > S[k][best[k]]:
                    best[k] = i
            if len(G) == 1:
                break
        fams = [g[:] for g in G.values()]
        for b in boards[len(head):]:
            sc = [sum(B[x][0] * sim(b, x) for x in g) / sum(B[x][0] for x in g) for g in fams]
            k = max(range(len(fams)), key=lambda q: sc[q])
            if sc[k] >= seuil * .8:
                fams[k].append(b)

        out = []
        for g in fams:
            N = sum(B[b][0] for b in g)
            if N / total < part_min or len(g) < 2:
                continue
            pu, dest = defaultdict(float), defaultdict(lambda: [0, 0.0])
            for b in g:
                for u in b:
                    pu[u] += B[b][0] / N
                for cid, (k, s) in B[b][3].items():
                    dest[cid][0] += k
                    dest[cid][1] += s
            tot = sum(k for k, _ in dest.values())
            best_boards = sorted((b for b in g if B[b][0] >= .01 * N), key=lambda b: -B[b][1] / B[b][0])[:3]
            out.append({
                "part": round(N / total, 4),
                "win": round(sum(B[b][1] for b in g) / N, 3),
                "avg": round(sum(B[b][2] for b in g) / N, 2),
                "n": tot,
                "units": [[u, round(v, 2)] for u, v in sorted(pu.items(), key=lambda x: (-x[1], x[0])) if v >= .1][:12],
                "dest": [[cid, round(k / tot, 3), round(s / k, 2), k] for cid, (k, s) in
                         sorted(dest.items(), key=lambda x: -x[1][0]) if k / tot >= .01],
                "top": [[sorted(b, key=lambda u: (self.U[u]["cost"], u)), round(B[b][1] / B[b][0], 2)] for b in best_boards],
            })
        out.sort(key=lambda f: -f["part"])
        self._nommer(out)
        return out

    def _nommer(self, fams):
        """Nom lisible : le ou les traits que l'ouverture active, plus son unité la plus typique."""
        freq = defaultdict(float)
        for f in fams:
            for u, p in f["units"]:
                freq[u] += p
        pris = set()
        for f in fams:
            noyau = [u for u, p in f["units"] if p >= .5] or [u for u, _ in f["units"][:4]]
            n = defaultdict(int)
            for u in noyau:
                for t in self.U[u]["traits"]:
                    if not self.T[t]["unique"]:
                        n[t] += 1
            ordre = lambda t: (-n[t], -len(self.T[t]["bps"]), t)
            actifs = sorted((t for t in n if self.T[t]["bps"] and n[t] >= max(2, self.T[t]["bps"][0])), key=ordre)
            # puis les traits sans palier (Fête à la piscine) ou presque actifs, à partir de 2 unités
            actifs += sorted((t for t in n if t not in actifs and n[t] >= 2), key=ordre)
            typ = sorted(noyau, key=lambda u: (-dict(f["units"])[u] ** 3 / (freq[u] + .3), u))
            f["key"] = typ[0]
            f["traits"] = actifs[:3]
            nom = " ".join([self.T[actifs[0]]["name"] if actifs else "Ouverture", self.U[typ[0]]["name"].split(" (")[0]])
            if nom in pris and len(typ) > 1:
                nom += " " + self.U[typ[1]]["name"].split(" (")[0]
            pris.add(nom)
            f["name"] = nom
            f["id"] = "-".join(sorted(u.replace("DA_", "").rstrip("0123456789") for u in noyau)).lower()

    # ---- plateaux bruts, pour montrer « ce que font les joueurs partis comme toi »
    def bruts(self, uidx, cidx, mini=40):
        agg = {}
        for cid, L, b, n, avg, win in self.rows:
            if cid in cidx:
                e = agg.setdefault((5 if L <= 5 else 7, b), [0, 0.0, {}])
                e[0] += n
                e[1] += n * win
                p = e[2].setdefault(cidx[cid], [0, 0.0])
                p[0] += n
                p[1] += n * avg
        out = []
        for (g, b), (n, w, d) in sorted(agg.items(), key=lambda x: (-x[1][0], sorted(x[0][1]))):
            if n >= mini:
                out.append([g, sorted(uidx[u] for u in b), round(w / n, 3),
                            [[c, k, round(s / k, 2)] for c, (k, s) in sorted(d.items(), key=lambda x: -x[1][0])]])
        return out
