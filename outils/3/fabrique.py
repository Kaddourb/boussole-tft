"""Boussole TFT 3 : la fabrique de compos.

Aucune compo de site n'entre ici. On part des fins de partie brutes (plateau exact, étoiles,
porteurs d'objets, place) et on procède comme un joueur qui réfléchit :

  Modele   ce que vaut chaque élément, toutes choses égales par ailleurs : unité posée, unité
           équipée, étoiles, palier de trait, trait pour CE porteur, paire d'unités, or dépensé.
  Atelier  cherche les meilleurs plateaux autour d'un porteur, dans un cadre jouable : or, étoiles
           et coûts réalistes, ligne avant, et prudence envers les mélanges que personne ne joue.
  Debut    ce qui gagne les combats aux niveaux 4 à 7 (vrais taux de victoire).
  Chemins  relie les niveaux 4 à 10 en changeant le moins d'unités possible.
  boucle   propose, va vérifier dans les vraies parties, se corrige, recommence.

Une place moyenne plus basse est meilleure : un effet négatif est donc une bonne nouvelle.
"""
import collections
import itertools
import math
import multiprocessing
import os
import pickle
import re
import tempfile
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np

NIVEAUX = (7, 8, 9, 10)


def moy(p):
    n = sum(p)
    return n, sum(x * (i + 1) for i, x in enumerate(p)) / n if n else 0.0


def completer(traits, seuils):
    """Paliers absents des fichiers du jeu (Fête à la piscine) : on prend ceux observés"""
    for t, x in traits.items():
        if not x["unique"] and not x["bps"] and len(seuils.get(t) or {}) >= 2:
            x["bps"] = [s for _, s in sorted(seuils[t].items())]
            x["sty"] = [1, 3, 4, 5][:len(x["bps"])]


class Jeu:
    """Unités et traits, avec les raccourcis dont tout le monde a besoin"""
    def __init__(self, units, traits, items, seuils=None):
        """seuils : trait -> {palier: nombre d'unités}, retrouvés dans les vraies parties (analyse.Emblemes)"""
        self.U, self.T, self.I = units, traits, items
        self.seuils = seuils or {}
        completer(traits, self.seuils)
        self.solo = {t for t, x in traits.items() if x["unique"]}
        self.UL = sorted(units)
        self.ui = {u: i for i, u in enumerate(self.UL)}
        self.TL = sorted(t for t in traits if t not in self.solo)
        self.ti = {t: i for i, t in enumerate(self.TL)}
        self.cost = np.array([units[u]["cost"] for u in self.UL])
        role = [units[u]["role"] for u in self.UL]
        self.tank = np.array(["Tank" in r for r in role])
        self.front = np.array(["Tank" in r or "Combattant" in r for r in role])
        self.M = np.zeros((len(self.UL), len(self.TL)), int)
        for u in self.UL:
            for t in units[u]["traits"]:
                if t in self.ti:
                    self.M[self.ui[u], self.ti[t]] = 1
        # paliers comptés en étoiles ou à variantes : le nombre d'unités ne suffit pas à les connaître
        self.flou = {t for t in self.TL if traits[t]["stars"] or len(set(traits[t]["bps"])) < len(traits[t]["bps"])}
        noms = collections.defaultdict(list)
        for u in self.UL:
            noms[units[u]["name"].split(" (")[0]].append(self.ui[u])
        self.doubles = [v for v in noms.values() if len(v) > 1]      # deux versions du même champion : une seule à la fois

        self.cles, self.tot = {}, {}   # unité à débloquer -> [(unités qui comptent, combien il en faut)], en fin et en début de partie

    def compte(self, us):
        return collections.Counter(t for u in us for t in self.U[u]["traits"] if t not in self.solo)

    def deblocages(self, plateaux, mini=1500):
        """Ce qu'il faut avoir joué pour débloquer une unité : la condition cite des champions ou des traits,
        les vrais plateaux où elle apparaît disent combien il en faut. Wukong n'est jamais vu sans Xayah."""
        nom = lambda i: self.U[self.UL[i]]["name"].split(" (")[0]
        mot = lambda n, s: re.search(r"(?<!\w)" + re.escape(n) + r"s?(?!\w)", s)
        cite, out = {}, {}
        for i, u in enumerate(self.UL):
            s = self.U[u].get("unlock")
            if not s:
                continue
            noms = frozenset(j for j in range(len(self.UL)) if nom(j) != nom(i) and mot(nom(j), s))
            s = re.sub(r"sans (avoir )?.*$", "", s)              # « … sans avoir débloqué True Damage Akali »
            traits = [k for k, t in enumerate(self.TL) if mot(self.T[t]["name"], s)]
            trait = frozenset(int(j) for j in np.flatnonzero(self.M[:, traits].any(1)) if j != i) if traits else frozenset()
            g = [q for q in (noms, trait) if q]
            if g:
                cite[i] = [(q, collections.Counter()) for q in g]
        for us, n in plateaux:
            b = {self.ui[u] for u in us}
            for i in b & cite.keys():
                for q, c in cite[i]:
                    c[len(q & b)] += n
        for i, l in cite.items():
            r = []
            for q, c in l:
                z, a, m = sum(c.values()), 0, 0
                for v in sorted(c):
                    a += c[v]
                    if a > .06 * z:
                        m = v
                        break
                if z >= mini and m:
                    r.append((q, m))
            if r:
                out[i] = r
        return out

    def bloquees(self, b, tot=False):
        """Unités du plateau qu'on n'a pas pu débloquer avec les autres : [(unité, ce qui compte, combien il en manque)]"""
        b, cles = {int(x) for x in b}, self.tot if tot else self.cles
        return [(i, q, m - len(q & b)) for i in b & cles.keys() for q, m in cles[i] if len(q & b) < m]


# -------------------------------------------------------------------- récolte

def lignes(J, demander, h, L, avec=()):
    """Plateaux exacts où h porte trois objets au niveau L (et contient ces autres unités)"""
    f = f"&unit_tier_numitems_unique={h}-1_.*_3&level={L}" + "".join(f"&unit_unique={u}-1" for u in avec if u != h)
    out = []
    for r in demander("exact_units_traits2", f):
        a, _, b = r["units_traits"].partition("|")
        us = a.split("&")
        if len(set(us)) != len(us) or any(u not in J.U for u in us) or not 4 <= len(us) <= 12:
            continue
        st = tuple(r[f"avg_unit_{i + 1}_tier"] for i in range(len(us)))
        if min(st) < 1:
            continue
        tr = {}
        for x in b.split("&"):
            t, _, k = x.rpartition("_")
            if t in J.ti and k.isdigit():
                tr[t] = int(k)
        n, av = moy(r["placement_count"])
        out.append((L, h, tuple(us), st, tr, n, av))
    return out


def plateaux(rows):
    """Regroupe par plateau, avec la part des parties où chaque unité a trois objets"""
    B = {}
    for L, h, us, st, tr, n, av in rows:
        e = B.setdefault((L, us, tuple(sorted(tr.items()))), [{}, np.zeros(len(us)), 0, 0.0])
        if h in e[0]:
            continue
        e[0][h] = n
        e[1] += np.array(st) * n
        e[2] += n
        e[3] += n * av
    return [(L, us, tuple(s / z), dict(tr), {u: x / max(h.values()) for u, x in h.items()}, max(h.values()), a / z)
            for (L, us, tr), (h, s, z, a) in B.items()]


# --------------------------------------------------------------------- modèle

class Modele:
    """Régression ridge : place = niveau + or + unités + étoiles + paliers + affinités.

    Chaque famille d'effets est rappelée vers zéro (ou vers la dernière mise à jour, « avant ») avec
    une force différente : un effet rare ne s'écarte que si beaucoup de parties le disent.
    """
    LAM = dict(niv=.01, or_=.01, u=3, uL=40, et=20, tr=6, trL=80, port=6, pt=30, duo=30, emb=10)
    BLOC = {"niv", "or_", "u", "et", "tr", "emb", "port"}

    def __init__(self, J, B, avant=None, tours=30, mini=6, tau=.03):
        self.J = J
        F = [self.traits(b) for b in B]
        vus = collections.Counter(k for f in F for k, _ in f)
        self.ix = {k: i for i, k in enumerate(sorted((k for k, n in vus.items() if n >= mini), key=str))}
        lam = np.array([self.LAM[k[0]] for k in self.ix], float)
        I, C, V = [], [], []
        for i, f in enumerate(F):
            for k, v in f:
                j = self.ix.get(k)
                if j is not None:
                    I.append(i), C.append(j), V.append(v)
        I, C, V = np.array(I), np.array(C), np.array(V, float)
        N, M = len(B), len(self.ix)
        w = .1 / (tau + 4.5 / np.array([b[5] for b in B], float))
        y = np.array([b[6] for b in B])
        x0 = np.zeros(M)
        if avant:
            for k, i in self.ix.items():
                if k[0] not in ("niv", "or_"):
                    x0[i] = .8 * avant.get(k, 0.0)
        X = lambda x: np.bincount(I, V * x[C], N)
        Xt = lambda z: np.bincount(C, V * z[I], M)
        b = Xt(w * (y - X(x0)))
        diag = np.bincount(C, V * V * w[I], M) + lam
        # gradient conjugué, préconditionné par la solution exacte des effets principaux
        P = np.array([i for k, i in self.ix.items() if k[0] in self.BLOC])
        pos = -np.ones(M, int)
        pos[P] = np.arange(len(P))
        G = np.zeros((len(P), len(P)))
        g = pos[C] >= 0
        Ig, Cg, Vg = I[g], pos[C[g]], V[g]
        o = np.argsort(Ig, kind="stable")
        Ig, Cg, Vg = Ig[o], Cg[o], Vg[o]
        for z in range(0, N, 4000):
            a, c = np.searchsorted(Ig, (z, z + 4000))
            D = np.zeros((min(4000, N - z), len(P)))
            D[Ig[a:c] - z, Cg[a:c]] = Vg[a:c]
            G += D.T @ (D * w[z:z + 4000, None])
        G[np.diag_indices(len(P))] += lam[P]
        Gi = np.linalg.inv(G)

        def pre(r):
            z = r / diag
            z[P] = Gi @ r[P]
            return z
        x, r = np.zeros(M), b.copy()
        z = pre(r)
        p, rz = z.copy(), r @ z
        r0 = rz or 1
        for _ in range(tours):
            q = Xt(w * X(p)) + lam * p
            a = rz / (p @ q)
            x += a * p
            r -= a * q
            z = pre(r)
            r2 = r @ z
            if r2 < 1e-8 * r0:
                break
            p = z + r2 / rz * p
            rz = r2
        self.x = x + x0
        self.reste = y - X(self.x)            # ce que chaque plateau réel fait de mieux ou de moins bien que prévu

    def traits(self, b):
        U, T = self.J.U, self.J.T
        L, us, st, tr, ho, n, _ = b
        g = math.log(sum(U[u]["cost"] * 3 ** (x - 1) for u, x in zip(us, st)) / 75)
        f = [(("niv", L, len(us)), 1), (("or_", L), g), (("or_", "2", L), g * g)]
        for u, x in zip(us, st):
            q, c = ho.get(u, 0), U[u]["cost"]
            f += [(("u", u), 1), (("uL", u, L), 1), (("et", u), x - 2), (("et", "c", c), (x - 2) * (1 - q)), (("et", "p", c), (x - 2) * q)]
            if q:
                f.append((("port", u), q))
        c = self.J.compte(us)
        for t, k in tr.items():
            for j in range(1, k + 1):
                f += [(("tr", t, j), 1), (("trL", t, j, L), 1)]
                f += [(("pt", u, t, j), q) for u, q in ho.items() if q > .15]
            if not T[t]["stars"] and k > sum(c[t] >= z for z in T[t]["bps"]):
                f.append((("emb", t), 1))
        for i, u in enumerate(us):
            f += [(("duo", min(u, v), max(u, v)), 1) for v in us[i + 1:]]
        return f

    def get(self, *k):
        i = self.ix.get(k)
        return float(self.x[i]) if i is not None else 0.0

    def predit(self, b):
        return sum(self.x[self.ix[k]] * v for k, v in self.traits(b) if k in self.ix)

    def sauver(self):
        return {"|".join(map(str, k)): round(float(self.x[i]), 3) for k, i in self.ix.items() if abs(self.x[i]) >= .002}

    @staticmethod
    def charger(d):
        return {tuple(int(x) if x.isdigit() and i else x for i, x in enumerate(k.split("|"))): v for k, v in (d or {}).items()}


# -------------------------------------------------------------------- atelier

def quantile(cn, p):
    z, a = sum(cn.values()), 0
    for v, w in sorted(cn.items()):
        a += w
        if a >= p * z:
            return v
    return 0


class Atelier:
    PAIRE = .2      # prudence, en places : coût d'une paire d'unités que les joueurs n'associent pas (réglé
                    # pour que les plateaux proposés ne soient pas surestimés face aux vraies parties)
    BLOQUE = .25    # par unité manquante pour débloquer quelqu'un du plateau
    LIFT = .35      # une paire est « normale » si on la voit au moins 0,35 fois ce que le hasard donnerait

    def __init__(self, J, B, m, niveaux=NIVEAUX):
        self.J, self.LV = J, niveaux
        n, k, U, T = len(J.UL), len(J.TL), J.U, J.T
        self.n, self.k, self.K = n, k, np.arange(k)
        self.et = np.array([[m.get("et", u) + m.get("et", "c", U[u]["cost"]), m.get("et", u) + m.get("et", "p", U[u]["cost"])] for u in J.UL])
        st = collections.defaultdict(lambda: [0, 0.0])
        self.hol, self.nh, self.nu = np.zeros((n, n)), np.zeros(n), np.zeros(n)
        por, poru, co, tot = np.zeros((n, n)), np.zeros(n), np.zeros((n, n)), 0
        flou = collections.defaultdict(collections.Counter)
        C = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
        self.reel = collections.defaultdict(list)            # (niveau, porteur) -> plateaux réels (unités, parties, place, écart au modèle)
        for (L, us, s, tr, ho, N, av), reste in zip(B, m.reste):
            ii = [J.ui[u] for u in us]
            cs = J.cost[ii]
            self.nu[ii] += N
            if L in (7, 8, 9):
                co[np.ix_(ii, ii)] += N
                tot += N
            q_ = dict(n5=int((cs == 5).sum()), n4=int((cs >= 4).sum()), tank=int(J.tank[ii].sum()), front=int(J.front[ii].sum()),
                      gold=int(sum(c * 3 ** (x - 1) for c, x in zip(cs, s))))
            for i, u, x in zip(ii, us, s):
                e = ho.get(u, 0) >= .5
                for key in ((L, i, e), (L, "c", int(J.cost[i]), e)):
                    st[key][0] += N
                    st[key][1] += N * x
            for h, q in ho.items():
                j = J.ui[h]
                poru[j] += N * q
                if q < .5:
                    continue
                self.hol[j, ii] += N
                self.nh[j] += N
                self.reel[L, j].append((tuple(sorted(ii)), N, av, float(reste)))
                for i, u, x in zip(ii, us, s):
                    por[j, i] += N * ho.get(u, 0)
                    if i != j:
                        key = (L, j, i) if ho.get(u, 0) < .3 else (L, j, i, "o")
                        st[key][0] += N
                        st[key][1] += N * x
                for a, v in q_.items():
                    C[L, j][a][v] += N
            for a, v in q_.items():
                C[L][a][v] += N
            for t, c in J.compte(us).items():
                if t in J.flou:
                    flou[t, min(c, 11)][tr.get(t, 0)] += N
        # ---- limites jouables, étoiles habituelles
        self.lim = {}
        for L in niveaux:
            G = {a: (quantile(c, .08), quantile(c, .85)) for a, c in C[L].items()}
            for j in range(n):
                c = C.get((L, j))
                z = sum(c["gold"].values()) if c else 0
                self.lim[L, j] = {a: (quantile(c[a], .08), quantile(c[a], .85)) if z > 4000 else G.get(a, (0, 99)) for a in q_}

        # chance normale : la compo proposée ne doit pas supposer une pluie de 4 et 5 PO
        for L in niveaux:
            for j in range(n):
                c = C.get((L, j)) or {}
                if self.lim[L, j] and sum((c.get("n5") or {}).values()) > 4000:
                    self.lim[L, j]["n5"] = (0, quantile(c["n5"], .6))
                    self.lim[L, j]["n4"] = (self.lim[L, j]["n4"][0], quantile(c["n4"], .75))
                self.lim[L, j]["n5"] = (0, max(1 if J.cost[j] == 5 else 0, min(self.lim[L, j]["n5"][1], {7: 0, 8: 1, 9: 2, 10: 4}[L])))

        def m_(key, mu, k0):
            e = st.get(key) or (0, 0.0)
            return (e[1] + k0 * mu) / (e[0] + k0)
        self.etoile = {}
        for L in niveaux:
            corps = [m_((L, "c", int(c), False), 1.8, 50) for c in J.cost]
            body = np.array([m_((L, i, False), corps[i], 300) for i in range(n)])
            hold = np.array([m_((L, i, True), m_((L, "c", int(J.cost[i]), True), 2, 50), 300) for i in range(n)])
            # étoiles d'une unité À CÔTÉ de ce porteur : Draven est 3 étoiles avec Kai'Sa, jamais avec Twisted Fate
            cote = {j: np.array([m_((L, j, i), min(body[i], corps[i] + .15), 800) for i in range(n)]) for j in np.flatnonzero(self.nh > 0)}
            port = {j: np.array([hold[i] if i == j else m_((L, j, i, "o"), min(hold[i], max(s[i], corps[i]) + .1), 400) for i in range(n)]) for j, s in cote.items()}
            self.etoile[L] = (body, hold, cote, port)
        # ---- paliers : chance d'atteindre le palier j avec c unités
        W = np.zeros((k, 14, 9))
        for t in J.TL:
            bp, last = T[t]["bps"], [0.0] * 8
            for c in range(1, 14):
                if t in J.flou:
                    s = {} if T[t]["stars"] else J.seuils.get(t) or {}
                    d = {q: v for q, v in (flou.get((t, c)) or {}).items() if s.get(q, 0) <= c}       # au-delà : c'était un emblème
                    z = sum(d.values()) if d else 0
                    w = [sum(v for q, v in d.items() if q >= j) / z for j in range(1, 9)] if z > 400 else last
                else:
                    w = [1.0 if j <= sum(c >= b for b in bp) else 0.0 for j in range(1, 9)]
                W[J.ti[t], c, 1:] = w
                last = w
        self.V, self.G, self.base = {}, {}, {}
        for L in niveaux:
            self.V[L] = np.array([m.get("u", u) + m.get("uL", u, L) for u in J.UL])
            self.G[L] = np.einsum("tcj,tj->tc", W, np.array([[0] + [m.get("tr", t, j) + m.get("trL", t, j, L) for j in range(1, 9)] for t in J.TL]))
            z = [(b[5], math.log(sum(U[u]["cost"] * 3 ** (x - 1) for u, x in zip(b[1], b[2])) / 75)) for b in B if b[0] == L and len(b[1]) == L]
            s = sum(a for a, _ in z) or 1
            self.base[L] = m.get("niv", L, L) + sum(a * (m.get("or_", L) * g + m.get("or_", "2", L) * g * g) for a, g in z) / s
        # ---- affinités et prudence
        D = np.zeros((n, n))
        for key, i in m.ix.items():
            if key[0] == "duo":
                a, b = J.ui[key[1]], J.ui[key[2]]
                D[a, b] = D[b, a] = m.x[i]
        e = np.outer(co.diagonal(), co.diagonal()) / max(1, tot)
        rare = np.clip(-np.log((co + 150) / (e + 150) / self.LIFT), 0, 3.5)
        rare[np.diag_indices(n)] = 0
        self.D, self.rp = D, rare
        self.DP = D + self.PAIRE * rare
        ph = (self.hol + 100 * (self.nu / max(1, tot))[None, :]) / (self.nh[:, None] + 100)
        self.seul = 2 * self.PAIRE * np.clip(-np.log(np.maximum(ph, 1e-4) / .01), 0, 3.5)
        self.seul[np.diag_indices(n)] = 0
        hb = (poru + 30) / (self.nu + 300)
        self.hab = (por + 800 * hb[None, :]) / (self.hol + 800)      # qui porte les objets, d'habitude, avec ce porteur
        self.manie = .12 * np.clip(-np.log(np.maximum(self.hab, .01) / .35), 0, 3.5)
        self.port = np.array([m.get("port", u) for u in J.UL])
        self.porte = np.array([("port", u) in m.ix for u in J.UL])
        self.PT = np.zeros((n, k, 14))
        for i, u in enumerate(J.UL):
            if self.porte[i]:
                self.PT[i] = np.einsum("tcj,tj->tc", W, np.array([[0] + [m.get("pt", u, t, j) for j in range(1, 9)] for t in J.TL]))
        self.interdit = (J.cost > 5) | (self.nu < 3000)
        # 5 PO et unités à débloquer que ce porteur ne croise presque jamais : les supposer là serait compter sur un miracle
        part, bloc = self.hol / np.maximum(self.nh, 1)[:, None], np.array([bool(U[u].get("unlock")) for u in J.UL])
        lent = J.cost <= 3
        self.rare = {j: (J.cost == 5) & (part[j] < (.25 if lent[j] else .04)) | bloc & (part[j] < .03) for j in range(n)}

    def ste(self, L, h):
        """Étoiles habituelles des équipiers de h"""
        return self.etoile[L][2].get(h, self.etoile[L][0])

    def tenu(self, L, h):
        """Idem quand ils portent trois objets à côté de h (et celles de h lui-même)"""
        return self.etoile[L][3].get(h, self.etoile[L][1])

    def score(self, L, h, b, emb=0, plus=False):
        """Place prévue du plateau b au niveau L, porté par h"""
        b = np.asarray(b)
        c = np.minimum(self.J.M[b].sum(0) + emb, 13)
        s, H = self.ste(L, h)[b], self.tenu(L, h)[b]
        v = (self.base[L] + self.V[L][b].sum() + self.G[L][self.K, c].sum() + self.DP[np.ix_(b, b)].sum() / 2
             + ((s - 2) * self.et[b, 0]).sum() + self.seul[h][b].sum())
        dev = self.port[b] + self.PT[b][:, self.K, c].sum(1) + (H - 2) * self.et[b, 1] - (s - 2) * self.et[b, 0] + self.manie[h][b]
        ih = int(np.flatnonzero(b == h)[0])
        dev[ih] -= self.manie[h][h]
        dev[~self.porte[b]] = 9
        if self.J.cost[h] <= 3:                # un reroll donne ses objets tôt : pas à un 5 PO qu'on verra peut-être
            dev[self.J.cost[b] == 5] = 9
        if dev[ih] > 5:                        # unité dont on n'a jamais vu ce que valent ses objets
            dev[ih] = .3
        v += dev[ih] + self.BLOQUE * sum(m for _, _, m in self.J.bloquees(b))
        o = [(h, 1.0)]
        r = [i for i in np.argsort(dev) if i != ih and dev[i] < 9]
        want = self.J.tank[b] != self.J.tank[h]
        a = next((i for i in r if want[i]), None)          # un tank si le carry fait les dégâts, et l'inverse
        if a is None:
            v += .25
        else:
            o.append((int(b[a]), .8))
            v += .8 * min(dev[a], .15)
        z = next((i for i in r if i != a), None)
        if z is not None:
            o.append((int(b[z]), .5))
            v += .5 * min(dev[z], 0)
        return (v, o) if plus else v

    def permis(self, L, h, B):
        """Unités qu'on peut ajouter à B sans sortir d'une partie réaliste"""
        J, lim, m = self.J, self.lim[L, h], ~self.interdit & ~self.rare[h]
        B = np.asarray(B)
        m[B] = False
        N, cs, or_ = L - len(B), J.cost[B], J.cost * 3 ** (self.ste(L, h) - 1)
        go = or_[B].sum() - or_[h] + J.cost[h] * 3 ** (self.tenu(L, h)[h] - 1)
        nt, nf = J.tank[B].sum(), J.front[B].sum()
        if (cs == 5).sum() >= lim["n5"][1]:
            m &= J.cost != 5
        if (cs >= 4).sum() >= lim["n4"][1]:
            m &= J.cost < 4
        if N <= max(2, lim["tank"][0]) - nt:
            m &= J.tank
        elif N <= lim["front"][0] - nf:
            m &= J.front
        if nt >= lim["tank"][1]:
            m &= ~J.tank
        m &= go + or_ <= lim["gold"][1] * 1.03
        for g in J.doubles:
            if any(x in B for x in g):
                m[g] = False
        return m

    def gain(self, L, h, B, emb=0):
        """Ce que change l'ajout de chaque unité au plateau B"""
        c = np.minimum(self.J.M[B].sum(0) + emb, 12)
        P, G, K = self.PT[h], self.G[L], self.K
        d = G[K, c + 1] - G[K, c] + P[K, c + 1] - P[K, c]
        return self.V[L] + (self.ste(L, h) - 2) * self.et[:, 0] + self.DP[:, B].sum(1) + self.J.M @ d + self.seul[h]

    def monte(self, L, h, B, emb=0, garde=(), pas=12):
        """Complète B, puis échange une unité à la fois tant que ça améliore"""
        B = list(B)
        while len(B) < L:
            a = self.gain(L, h, B, emb)
            a[~self.permis(L, h, B)] = 9
            i = int(a.argmin())
            if a[i] >= 9:
                return None
            B.append(i)
        cur = self.score(L, h, B, emb)
        for _ in range(pas):
            top = (cur - 1e-4, None)
            for x in B:
                if x == h or x in garde:
                    continue
                R = [y for y in B if y != x]
                a, p = self.gain(L, h, R, emb), self.permis(L, h, R)
                p[x] = False
                a[~p] = 9
                for i in np.argpartition(a, 3)[:3]:
                    if a[i] < 9:
                        s = self.score(L, h, R + [int(i)], emb)
                        if s < top[0]:
                            top = (s, R + [int(i)])
            if top[1] is None:
                break
            cur, B = top
        return cur, tuple(sorted(B))

    def cherche(self, L, h, emb=0, secousses=5):
        """Plusieurs départs (un par trait et par palier), puis des secousses autour des meilleurs"""
        J, rng, O = self.J, np.random.default_rng(h * 100 + L), {}
        v, e, graines = self.V[L] + self.seul[h] + self.DP[h], np.zeros(self.k, int) + emb, [[h]]
        for t in range(self.k):
            mem = [int(i) for i in np.argsort(v) if J.M[i, t] and i != h and not self.interdit[i] and not self.rare[h][i] and (J.cost[i] < 5 or L > 8)]
            for b in J.T[J.TL[t]]["bps"][:4]:
                q = b - J.M[h, t] - e[t]
                if 0 < q <= min(L - 1, len(mem)):
                    graines.append([h] + mem[:q])
        for g in graines:
            r = self.monte(L, h, g, emb)
            if r:
                O[r[1]] = r[0]
        for _ in range(secousses):
            if not O:
                break
            l = sorted(O, key=O.get)[:8]
            b = list(l[rng.integers(len(l))])
            lib = [x for x in b if x != h]
            out = set(rng.choice(lib, size=min(3, len(lib)), replace=False))
            r = self.monte(L, h, [x for x in b if x not in out], emb)
            if r:
                O[r[1]] = r[0]
        return sorted((v, b) for b, v in O.items())

    def suite(self, L, h, B, sorties=2, garde=(), cinq=True):
        """Meilleur plateau de niveau L à partir de B, en sortant le moins d'unités possible (jamais celles de
        « garde »). cinq=False : sans ajouter d'unité à 5 PO"""
        best = None
        lib = [x for x in B if x != h and x not in garde]
        ens = [()] + [(x,) for x in lib] + ([(x, y) for i, x in enumerate(lib) for y in lib[i + 1:]] if sorties > 1 else [])
        for S in ens:
            R = [x for x in B if x not in S]
            ok = True
            while len(R) < L:
                a, p = self.gain(L, h, R), self.permis(L, h, R)
                p[list(S)] = False
                if not cinq:
                    p &= self.J.cost < 5
                a[~p] = 9
                i = int(a.argmin())
                if a[i] >= 9:
                    ok = False
                    break
                R.append(i)
            if ok:
                s = self.score(L, h, R) + .05 * len(S)
                if best is None or s < best[0]:
                    best = (s, tuple(sorted(R)))
        return best[1] if best else None


# ---------------------------------------------------------------- début de partie

class Debut:
    """Ce qui gagne les combats des niveaux 4 à 7 : régression sur les vrais taux de victoire.
    Vérifié sur des plateaux inconnus : corrélation 0,85 aux niveaux 4 et 5, 0,72 au 6, 0,63 au 7."""
    LAM = dict(n=.001, u=2, uL=8, t=3, ts=3, tL=12, c=.5, d=12)
    LV = (4, 5, 6, 7)

    def __init__(self, J, details):
        self.J = J
        rac, al, A = lambda u: re.sub(r"\d+.*$", "", u), {}, {}

        def alias(u):            # unité transformée en jeu -> unité de base
            if u not in al:
                c = [v for v in J.U if len(rac(v)) > 5 and u.startswith(rac(v))]
                al[u] = u if u in J.U else c[0] if len(c) == 1 else None
            return al[u]
        self.par = collections.defaultdict(collections.Counter)     # groupe de parties -> (niveau, plateau)
        for cid, d in details.items():
            for L, xs in ((d or {}).get("early_options") or {}).items():
                for x in xs:
                    b = frozenset(v for v in (alias(u) for u in (x.get("unit_list") or "").split("&") if u) if v)
                    if len(b) >= 3 and x.get("count"):
                        a = A.setdefault((int(L), b), [0, 0.0])
                        a[0] += x["count"]
                        a[1] += x["count"] * (x.get("win") or .5)
                        self.par[cid][int(L), b] += x["count"]
        K = [(L, b, n, w / n) for (L, b), (n, w) in A.items() if n >= 30 and L - 1 <= len(b) <= L + 1 and L in self.LV]
        if len(K) < 200:
            raise ValueError("trop peu de débuts de partie")
        F = [self.traits(L, b) for L, b, *_ in K]
        vus = collections.Counter(k for f in F for k in f)
        ix = {k: i for i, k in enumerate(k for k, v in vus.items() if v >= 3)}
        X = np.zeros((len(K), len(ix)))
        for i, f in enumerate(F):
            for k in f:
                if k in ix:
                    X[i, ix[k]] += 1
        w = np.array([1 / (.0009 + .25 / k[2]) for k in K])
        w /= w.mean()
        x = np.linalg.solve(X.T @ (X * w[:, None]) + np.diag([self.LAM[k[0]] for k in ix]), X.T @ (w * np.array([k[3] for k in K])))
        self._verif = X, w, np.array([k[3] for k in K]), np.array([k[0] for k in K]), np.diag([self.LAM[k[0]] for k in ix])
        get = lambda *k: float(x[ix[k]]) if k in ix else 0.0
        n, U, T = len(J.UL), J.U, J.T
        self.V, self.G, self.vu, self.base = {}, {}, {}, {}
        co, N = np.zeros((n, n)), 0
        for L, b, c, _ in K:
            ii = [J.ui[u] for u in b]
            z = c ** .75
            co[np.ix_(ii, ii)] += z
            N += z
        for L in self.LV:
            self.V[L] = np.array([get("u", u) + get("uL", u, L) + get("c", L, U[u]["cost"]) for u in J.UL])
            g = np.zeros((len(J.TL), 14))
            for t in J.TL:
                for c in range(1, 14):
                    g[J.ti[t], c] = get("ts", t, min(c, 4)) if T[t]["stars"] else \
                        sum(get("t", t, j) + get("tL", t, j, L) for j, z in enumerate(T[t]["bps"], 1) if c >= z)
            self.G[L] = g
            p, z = np.zeros(n), 0
            for l, b, c, _ in K:
                if l == L:
                    p[[J.ui[u] for u in b]] += c ** .75
                    z += c ** .75
            self.vu[L] = p / max(z, 1)
            self.base[L] = get("n", L, L)
        self.D = np.zeros((n, n))
        for k, i in ix.items():
            if k[0] == "d":
                a, b = J.ui[k[1]], J.ui[k[2]]
                self.D[a, b] = self.D[b, a] = x[i]
        e = np.outer(co.diagonal(), co.diagonal()) / N
        a = .0015 * N                 # prudence : paires et unités qu'on ne voit pas à ces niveaux
        self.rp = np.clip(-np.log((co + a) / (e + a) / .3), 0, 3)
        self.rp[np.diag_indices(n)] = 0
        self.DP = self.D - .012 * self.rp
        for L in self.LV:
            self.V[L] = self.V[L] - .015 * np.clip(-np.log((self.vu[L] + 1e-4) / .03), 0, 4)
        self.n, self.K = sum(k[2] for k in K), np.arange(len(J.TL))
        J.tot = J.deblocages([(b, n) for L, b, n, _ in K if L <= 6], 300)

    def fiabilite(self, graine=5):
        """Corrélation, par niveau, sur un quart des plateaux que le modèle n'a pas vus"""
        X, w, y, N, lam = self._verif
        te = np.random.default_rng(graine).random(len(y)) < .25
        x = np.linalg.solve(X[~te].T @ (X[~te] * w[~te, None]) + lam, X[~te].T @ (w[~te] * y[~te]))
        out = {}
        for L in self.LV:
            k = te & (N == L)
            if k.sum() > 20:
                a, b, v = y[k], X[k] @ x, w[k]
                a, b = a - (a * v).sum() / v.sum(), b - (b * v).sum() / v.sum()
                out[L] = float((v * a * b).sum() / np.sqrt((v * a * a).sum() * (v * b * b).sum()))
        return out

    def traits(self, L, b):
        T, s = self.J.T, sorted(b)
        f = [("n", L, len(b))] + [("u", u) for u in s] + [("uL", u, L) for u in s] + [("c", L, self.J.U[u]["cost"]) for u in s]
        for t, k in self.J.compte(s).items():
            if T[t]["stars"]:
                f.append(("ts", t, min(k, 4)))
            else:
                for j, z in enumerate(T[t]["bps"], 1):
                    if k >= z:
                        f += [("t", t, j), ("tL", t, j, L)]
        return f + [("d", a, v) for i, a in enumerate(s) for v in s[i + 1:]]

    def score(self, L, b):
        """Taux de victoire attendu"""
        b = np.asarray(b)
        c = np.minimum(self.J.M[b].sum(0), 13)
        return self.base[L] + self.V[L][b].sum() + self.G[L][self.K, c].sum() + self.DP[np.ix_(b, b)].sum() / 2

    def gain(self, L, B):
        c = np.minimum(self.J.M[B].sum(0), 12)
        return self.V[L] + self.DP[:, B].sum(1) + self.J.M @ (self.G[L][self.K, c + 1] - self.G[L][self.K, c])


# --------------------------------------------------------------------- chemins

class Chemins:
    """Redescend du plateau de fin jusqu'au niveau 4. À chaque niveau on garde ce qui sert plus tard,
    et les bouche-trous sont choisis pour gagner des combats tout de suite."""
    # unités à 3 PO qu'on a vraiment à chaque niveau (mesuré), dans un reroll 3 PO et dans les autres plans
    TROIS = {3: {4: 1, 5: 2, 6: 3, 7: 5}, 0: {4: 0, 5: 1, 6: 2, 7: 3}}
    CHANGE = .022                          # coût d'une unité posée puis revendue, en taux de victoire

    def __init__(self, A, E):
        self.A, self.E, self.J = A, E, A.J
        U = self.J.U
        self.min = np.array([U[u].get("unlockLvl") or 0 for u in self.J.UL])
        role = [self.J.U[u]["role"] for u in self.J.UL]
        self.magie = np.array(["magique" in r for r in role])
        self.classe = [r.split(" ")[0] for r in role]

    def dispo(self, L, B, quatre, trois):
        J, B = self.J, list(B)
        m = (J.cost <= (4 if L >= 7 else 3)) & (self.min <= L) & ~self.A.interdit
        c = J.cost[B]
        if (c == 3).sum() >= trois:
            m &= J.cost != 3
        if (c == 4).sum() >= quatre:
            m &= J.cost != 4
        m[B] = False
        for g in J.doubles:
            if any(x in B for x in g):
                m[g] = False
        # une unité à débloquer ne vient que si le plateau peut encore réunir ce qu'elle demande
        b, reste = set(B), L - len(B) - 1
        for i, l in (J.tot if L <= 6 else J.cles).items():
            if any(len(q & b) + reste < k for q, k in l):
                m[i] = False
        return m

    def tient(self, h, i):
        """À quel point i peut porter les objets de h en attendant"""
        return (0 if self.J.tank[i] else 1) * (1.0 * (self.magie[i] == self.magie[h]) + .5 * (self.classe[i] == self.classe[h]) + .1 * min(3, self.J.cost[i]))

    def valeur(self, L, h, b, cibles=()):
        J, v = self.J, self.E.score(L, b)
        t = J.tank[list(b)].sum()
        if t < 1 + (L >= 6):
            v -= .05
        v -= .3 * sum(k for _, _, k in J.bloquees(b, L <= 6))      # Lulu sans Hyperpop : elle n'est même pas au shop
        v += .015 * len(cibles & set(b))   # une unité à monter 3 étoiles se ramasse dès qu'elle passe
        if h in b:
            v += .03
        else:
            t = max((self.tient(h, i) for i in b), default=0)      # quelqu'un doit porter ses objets en attendant, du même type de dégâts
            v += .06 * min(1.3, t) - .08 * (t < 1)
        if L == 7:
            q = h if h in b else max(b, key=lambda i: self.tient(h, i))
            if self.A.nh[q] > 3000:
                v = .5 * v + .5 * (.5 - .12 * (self.A.score(7, q, b) - 5.6))
        return v

    def descend(self, L, h, N, faisceau=10, cibles=frozenset(), c=0, relance=8):
        """cibles : unités à monter 3 étoiles ; c : leur coût le plus haut ; relance : niveau où on les cherche.
        À partir de ce niveau elles sont toutes sur le plateau : on ne relance pas pour une unité absente."""
        J, N, out = self.J, list(N), {}
        quatre, trois = (1 if c else 2) if L == 7 else 0, self.TROIS[3 if c == 3 else 0][L]
        fixes = {x for x in cibles if L >= relance or L >= 6 and J.cost[x] <= 2}
        hors = [x for x in N if J.cost[x] > (4 if L >= 7 else 3) or self.min[x] > L]
        q4 = [x for x in N if J.cost[x] == 4 and x not in hors]
        q3 = [x for x in N if J.cost[x] == 3 and x not in hors]
        bases = [hors + [y for y in q4 if y not in g] for g in itertools.combinations(q4, quatre)] if len(q4) > quatre else [hors]
        trois = max(trois, len(fixes & set(q3)))
        if len(q3) > trois:
            tri = sorted(q3, key=lambda x: (x in fixes, x == h, x in cibles, self.E.V[L][x]))
            bases = [b + tri[:len(q3) - trois] for b in bases]
        for F in bases:
            lib = [x for x in N if x not in F and x != h and x not in fixes]
            ens = [()] + [(x,) for x in lib] + [(x, y) for i, x in enumerate(lib) for y in lib[i + 1:]] * (len(F) < 2)
            for S in ens:
                R = [x for x in N if x not in F and x not in S]
                if len(R) > L or len(R) < 1:
                    continue
                etats = [R]
                while etats and len(etats[0]) < L:
                    suiv = {}
                    for e in etats:
                        a = self.E.gain(L, e)
                        p = self.dispo(L, e, quatre, trois)
                        p[list(S)] = False
                        a[~p] = -9
                        for i in np.argsort(-a)[:3]:
                            if a[i] > -9:
                                suiv[tuple(sorted(e + [int(i)]))] = a[i]
                    etats = [list(x) for x in sorted(suiv, key=lambda x: -self.E.score(L, x))[:4]]
                for e in etats:
                    b = tuple(sorted(e))
                    v = self.valeur(L, h, b, cibles) - self.CHANGE * len(set(b) - set(N))
                    if v > out.get(b, -9):
                        out[b] = v
        # de ce niveau au suivant, deux unités sortent au plus : on fait évoluer un plateau, on n'en change pas
        doux = {b: v for b, v in out.items() if len(set(b) - set(N)) <= 2}
        return sorted((doux or out).items(), key=lambda x: -x[1])[:faisceau]

    def trace(self, L0, h, B, cibles=frozenset(), c=0, relance=8, faisceau=8):
        """Chemins complets du niveau L0 - 1 au niveau 4 : [(valeur, {niveau: plateau})], meilleurs d'abord"""
        ch = [(0.0, {L0: tuple(B)})]
        for L in range(L0 - 1, 3, -1):
            n = {}
            for v, d in ch:
                for b, s in self.descend(L, h, d[L + 1], faisceau, cibles, c, relance):
                    if v + s > n.get(b, (-9,))[0]:
                        n[b] = (v + s, {**d, L: b})
            ch = sorted(n.values(), key=lambda x: -x[0])[:faisceau]
        return ch


# ---------------------------------------------------------------------- boucle

_A = None


def _init(p):
    global _A
    with open(p, "rb") as f:
        _A = pickle.load(f)


def _cherche(a):
    L, j, s = a
    return (L, j), _A.cherche(L, j, secousses=s)[:12]


def _chemin(a):
    k, *reste = a
    return k, _A.trace(*reste)


def en_parallele(objet, f, js):
    """Répartit le calcul sur les cœurs de la machine, sans la saturer"""
    n = max(1, min(10, os.cpu_count() or 2))
    if n == 1:
        global _A
        _A = objet
        return [f(j) for j in js]
    d = tempfile.mkdtemp()
    p = os.path.join(d, "o.pkl")
    try:
        with open(p, "wb") as z:
            pickle.dump(objet, z)
        with ProcessPoolExecutor(n, mp_context=multiprocessing.get_context("spawn"), initializer=_init, initargs=(p,)) as ex:
            return list(ex.map(f, js))
    finally:
        os.remove(p)
        os.rmdir(d)


def divers(o, k, d=3, marge=9):
    """Les k meilleurs plateaux vraiment différents (au moins d unités d'écart)"""
    out = []
    for v, b in o:
        if v <= o[0][0] + marge and all(len(set(b) - set(x)) >= d for _, x in out):
            out.append((v, b))
        if len(out) >= k:
            break
    return out


def boucle(J, demander, porteurs, avant=None, tours=3, fils=6, log=print):
    """Récolte, modèle, propositions, vérification dans les vraies parties, correction"""
    js = [(u, L) for u in porteurs for L in NIVEAUX]
    with ThreadPoolExecutor(fils) as ex:
        rows = [r for l in ex.map(lambda j: lignes(J, demander, *j), js) for r in l]
    vu = {(r[0], r[1], r[2], tuple(sorted(r[4].items()))) for r in rows}
    bilan = []
    for tour in range(tours + 1):
        B = plateaux(rows)
        J.cles = J.deblocages([(us, n) for _, us, _, _, _, n, _ in B])
        m = Modele(J, B, avant)
        A = Atelier(J, B, m)
        carrys = [u for u in porteurs if not J.tank[J.ui[u]] and J.U[u]["cost"] <= 5 and A.nh[J.ui[u]] > 8000]
        O = dict(en_parallele(A, _cherche, [(L, J.ui[u], 5) for u in carrys for L in (7, 8, 9) if L > 7 or J.U[u]["cost"] <= 3]))
        if tour == tours:
            break
        Q = []
        for (L, j), o in O.items():
            for v, b in divers(o, 2):
                # noyau vérifié : les unités les plus inattendues de la proposition
                x = sorted((i for i in b if i != j), key=lambda i: -A.seul[j, i] - A.rp[i][list(b)].sum())[:3]
                Q.append((L, j, v, set(b), [J.UL[i] for i in x]))
        with ThreadPoolExecutor(fils) as ex:
            R = list(ex.map(lambda q: lignes(J, demander, J.UL[q[1]], q[0], q[4]), Q))
        err, neuf = [], 0
        for (L, j, v, b, _), l in zip(Q, R):
            pr = [(r[5], r[6]) for r in l if len({J.ui[u] for u in r[2]} ^ b) <= 2]
            if pr:
                n = sum(x for x, _ in pr)
                err.append((sum(x * y for x, y in pr) / n - v, min(n, 500)))
            for r in l:
                k = (r[0], r[1], r[2], tuple(sorted(r[4].items())))
                if k not in vu:
                    vu.add(k)
                    rows.append(r)
                    neuf += 1
        e = sum(a * n for a, n in err) / max(1, sum(n for _, n in err))
        bilan.append({"prop": len(Q), "vues": len(err), "ecart": round(e, 2), "neuf": neuf})
        log(f"     tour {tour + 1} : {len(Q)} plateaux imaginés, {len(err)} retrouvés dans de vraies parties, écart moyen {e:+.2f} place")
    return A, m, B, O, carrys, bilan
