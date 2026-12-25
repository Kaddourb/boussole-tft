"""Boussole TFT 3 : simulateur de combats.

Des centaines de combats joués en même temps (numpy) avec les vraies fiches du jeu : PV, armure, vitesse,
mana, dégâts des sorts selon l'étoile, statistiques et effets des objets. Ce que les fiches ne disent pas
(contrôles, sauts, effets de traits) est rattrapé par un coefficient par unité et par palier de trait,
réglé pour retrouver les vrais taux de victoire des niveaux 4 à 7, puis vérifié sur des plateaux mis de côté.
combat.js rejoue exactement les mêmes règles dans la page.
"""
import collections
import math
import re

import numpy as np

DT, FIN = .25, 32.0                                   # pas de temps, durée maximale d'un combat (secondes)
OBJ = ["hp", "ad", "ap", "as", "ar", "mr", "crit", "regen", "amp", "vamp", "dura", "hpm", "m0", "mpa", "asps", "apps", "adpa", "bou", "red", "brise", "feu", "prec", "adm", "apm"]
OI = {k: i for i, k in enumerate(OBJ)}
ICONE = {"ad": "ad", "ap": "ap", "as": "as", "armor": "ar", "mr": "mr", "health": "hp", "critchance": "crit", "manaregen": "regen", "damageamp": "amp", "omnivamp": "vamp"}
# effets écrits dans les fiches d'objets : ligne -> (statistique, transformation)
EFFET = {"HealthMaxMultiplier": ("hpm", lambda v: v - 1), "MaxHealthMultiplier": ("hpm", lambda v: v - 1), "MaxHPFullStacks": ("hpm", lambda v: .6 * (v - 1)),
         "StartingMana": ("m0", float), "ManaPerAttack": ("mpa", float), "ASCounter": ("asps", lambda v: v / 100), "StacksToAtkSpd": ("asps", lambda v: (v - 1) / 2),
         "ADCounter": ("adpa", lambda v: v / 100), "ShieldMaxHealthRatio": ("bou", float), "ProcShield%MaxHealth": ("bou", float), "MaxHealthShieldPercent": ("bou", lambda v: v / 100),
         "SunderPercent": ("brise", lambda v: v / 100), "ShredPercent": ("red", lambda v: v / 100 if v > 1 else v), "BurnPercent": ("feu", lambda v: v / 100), "Burn": ("feu", lambda v: v / 100),
         "ADMultiplier": ("adm", lambda v: v - 1), "APMultiplier": ("apm", lambda v: v - 1), "AdditionalOmnivamp": ("vamp", lambda v: .5 * v), "OmnivampBase": ("vamp", float),
         "ADBase": ("ad", lambda v: 1.3 * v), "APBase": ("ap", lambda v: 1.3 * v), "AmpRatioAgainstTanks": ("amp", lambda v: .6 * v), "DABuff": ("amp", lambda v: 2.5 * v),
         "HighHealthIncomingDmgMod": ("dura", lambda v: .7 * v / 100), "ArmorPerTargetingEnemy": ("ar", lambda v: 2.5 * v), "MRPerTargetingEnemy": ("mr", lambda v: 2.5 * v),
         "PercentHealthHeal": ("bou", lambda v: 5 * v), "MissingHPHeal": ("bou", lambda v: .8 * v), "DamageToHealRatio": ("vamp", lambda v: .5 * v)}


def fiche_objet(x):
    """Objet -> vecteur de statistiques"""
    v = np.zeros(len(OBJ), np.float32)
    c = {k: (a[0][1] if a else None) for k, a in (x.get("curveValues") or {}).items()}
    pris = set()
    for r, i in re.findall(r'row="([^"]+)"[^>]*?icon="[Ii]con\.([A-Za-z]+)"', x.get("statLine") or ""):
        k, a = ICONE.get(i.lower()), c.get(r)
        pris.add(r)
        if i.lower() == "dura" and a:
            v[OI["dura"]] += 1 - a if a < 1 else a / 100
        if k and a is not None:
            v[OI[k]] += a - 1 if k == "as" and a > 1 else a
    for r, a in c.items():
        if r in EFFET and r not in pris and a is not None:
            k, f = EFFET[r]
            v[OI[k]] += f(a)
    if "ADAPPerStack" in c:
        v[OI["ad"]] += .6 * c["ADAPPerStack"] * c.get("MaxStacks", 25)
        v[OI["ap"]] += .6 * c["ADAPPerStack"] * c.get("MaxStacks", 25)
    if "APStack" in c:
        v[OI["apps"]] += c["APStack"] / 100 / (c.get("Period") or 5)
    if "Précision" in (x.get("desc") or ""):
        v[OI["prec"]] = 1
    return v


def _parts(calcs, nom, prof=0):
    """Valeur d'un calcul de sort par étoile, séparée en part dégâts d'attaque, puissance, fixe"""
    out = np.zeros((3, 3))
    for t in (calcs.get(nom) or {}).get("terms") or []:
        if t.get("type") == "flat":
            out[2] += np.array((t.get("values") or [0] * 3)[:3], float)
            continue
        s, c = t.get("scaling") or "", np.array((t.get("coefficient") or [0] * 3)[:3], float)
        if s == "AttackDamage":
            out[0] += c
        elif s == "AbilityPower":
            out[1] += c
        elif prof < 3:
            out += c * _parts(calcs, "TFTCalculationAttributes." + s, prof + 1)
    return out


ROLE = {"Tank": 0, "Combattant": 1, "Assassin": 2, "Compétence": 3, "Tireur": 4, "Spécialiste": 5}


def fiche_unite(x, role):
    """Unité -> statistiques, et ce que fait son sort en un lancer (dégâts, soin ou bouclier, cibles)"""
    s, ab = x.get("stats") or {}, x.get("ability") or {}
    calcs, desc = ab.get("attributeCalcs") or {}, ab.get("desc") or ""
    curve = ab.get("curveValues") or x.get("curveValues") or ab.get("curveTable") or x.get("curveTable") or {}
    duree = next((a[0][1] for k, a in curve.items() if "Duration" in k and a and 0 < a[0][1] < 12), 4)
    dg, sn, cib, vus = np.zeros((3, 3)), np.zeros((3, 3)), 1.0, set()
    typ = 0.0
    for m in re.finditer(r'attributeID="TFTCalculationAttributes\.(\w+)"', desc):
        nom = m.group(1)
        if nom in vus:
            continue
        vus.add(nom)
        p, suite = _parts(calcs, "TFTCalculationAttributes." + nom), desc[m.end():m.end() + 130]
        if "par seconde" in suite[:70] or "chaque seconde" in suite[:70]:
            p = p * min(duree, 5)
        if re.match(r"(Physical|Magic|True|Adaptive)?Damage", nom):
            k = 1.0
            if re.search(r"(aux|les|des) ennemis|ennemis (adjacents|proches|touchés|à proximité)|cibles", suite) and "réparti" not in suite:
                k = 2.2
            if re.search(r"attaque|à l'impact", suite[:40]):
                p = p * 3
            cib = max(cib, k)
            dg += p
            typ += p.sum() * (1 if nom.startswith("Physical") else -1 if nom.startswith("Magic") else 0)
        elif re.match(r"(Shield|Heal)", nom):
            sn += p
    ad = (list(s.get("damageByStar") or []) + [0] * 3)[:3]
    ad = [v or (s.get("damage") or 50) * 1.5 ** i for i, v in enumerate(ad)]
    return {"hp": s.get("hp") or 700, "ad": ad, "as": s.get("attackSpeed") or .7, "ar": s.get("armor") or 30, "mr": s.get("magicResist") or 30, "rg": s.get("range") or 1,
            "m0": s.get("initialMana") or 0, "m": s.get("mana") or 0, "role": next((v for k, v in ROLE.items() if role.startswith(k)), 5), "phys": 1 if typ > 0 else 0,
            "dg": dg.round(1).tolist(), "sn": sn.round(1).tolist(), "cib": cib}


class Arene:
    """Unités -> tableaux, puis combats en parallèle"""
    def __init__(self, J, lk):
        self.J = J
        F = {u["apiName"]: u for u in lk["units"]}
        self.f = [fiche_unite(F[u], J.U[u]["role"]) for u in J.UL]
        a = lambda k: np.array([x[k] for x in self.f], np.float32)
        self.hp, self.asp, self.ar, self.mr, self.rg, self.m0, self.m, self.role, self.phys, self.cib = map(a, ("hp", "as", "ar", "mr", "rg", "m0", "m", "role", "phys", "cib"))
        self.ad, self.dg, self.sn = a("ad"), a("dg"), a("sn")
        self.obj = {i["apiName"]: fiche_objet(i) for i in lk["items"] if i["apiName"] in J.I}
        n = len(J.UL)
        self.th = np.zeros(n)                          # puissance non écrite dans la fiche
        self.ph = np.zeros((len(J.TL), 8))             # effet de chaque palier sur les membres du trait
        self.W = np.zeros((len(J.TL), 14), int)
        for t in J.TL:
            bp = sorted(set(J.T[t]["bps"]))
            for c in range(14):
                self.W[J.ti[t], c] = min(7, sum((c * (2 if J.T[t]["stars"] else 1)) >= b for b in bp))
        self.rang = self.rg <= 1
        self.pos = np.array([[r // 7, r % 7] for r in range(28)])

    def equipe(self, b, st=None, obj=None, emb=None):
        """Prépare un plateau : unités, étoiles, objets (vecteur sommé par unité), bonus de traits"""
        J, b = self.J, list(b)
        c = J.M[b].sum(0)
        for t, k in (emb or {}).items():
            c[t] = min(13, c[t] + k)
        pal = self.W[np.arange(len(J.TL)), np.minimum(c, 13)]
        bonus = (J.M[b] * self.ph[np.arange(len(J.TL)), pal]).sum(1)
        O = np.zeros((len(b), len(OBJ)), np.float32)
        for k, i in enumerate(b):
            for x in (obj or {}).get(i, ()):
                if x in self.obj:
                    O[k] += self.obj[x]
        s = np.array([2 if st is None else st[i] if isinstance(st, dict) else st[k] for k, i in enumerate(b)], float)
        return np.array(b), s, O, self.th[b] + bonus

    def place(self, b):
        """Mêlée devant, distance au fond, réparties sur la largeur"""
        x, y = np.zeros(len(b)), np.zeros(len(b))
        for g, r in ((self.rang[b], 0), (~self.rang[b], 3)):
            k = np.flatnonzero(g)
            if len(k):
                x[k] = 3 + (np.arange(len(k)) - (len(k) - 1) / 2) * min(1.6, 6 / max(1, len(k)))
                y[k] = r + .5
        return x, y

    def joue(self, E1, E2, graine=0, bruit=.22, detail=False, bloc=0):
        """E1[i] contre E2[i], pour tout i en même temps. Renvoie la marge : +1 = E1 écrase, -1 = E2 écrase.
        bloc : le même hasard revient tous les `bloc` combats, pour comparer deux plateaux à chance égale"""
        N, M = len(E1), max(len(e[0]) for e in list(E1) + list(E2))
        S, rng = 2 * M, np.random.default_rng(graine)
        idx = np.zeros((N, S), int)
        st, th = np.full((N, S), 1.0), np.zeros((N, S))
        O = np.zeros((N, S, len(OBJ)), np.float32)
        x, y, la = np.zeros((N, S), np.float32), np.zeros((N, S), np.float32), np.zeros((N, S), bool)
        for i in range(N):
            for c, e in enumerate((E1[i], E2[i])):
                b, s, o, t = e[:4]
                k = slice(c * M, c * M + len(b))
                idx[i, k], st[i, k], O[i, k], th[i, k], la[i, k] = b, s, o, t, True
                px, py = e[4] if len(e) > 4 else self.place(b)
                x[i, k], y[i, k] = (px, -py) if c else (px, py)
        hasard = lambda e: np.tile(rng.normal(0, e, (bloc or N, S)), (N // (bloc or N), 1))
        x += hasard(.25)
        o = lambda k: O[..., OI[k]]
        si = np.clip(np.floor(st).astype(int) - 1, 0, 2)
        fr = np.clip(st - 1 - si, 0, 1)                                # étoiles moyennes : entre deux niveaux
        inter = lambda T: T[idx, si] * (1 - fr) + T[idx, np.minimum(si + 1, 2)] * fr
        pui = np.exp(th + hasard(bruit)).astype(np.float32)
        hpm = (self.hp[idx] * 1.8 ** (st - 1) + o("hp")) * (1 + o("hpm")) * pui * (1 + .85 * o("bou"))
        hp = np.where(la, hpm, 0).astype(np.float32)
        ad0 = inter(self.ad)
        ar, mr = self.ar[idx] + o("ar"), self.mr[idx] + o("mr")
        crit = np.minimum(1, .25 + o("crit"))
        cr = 1 + crit * .4
        crs = np.where(o("prec") > 0, 1 + crit * .5, 1)
        role = self.role[idx]
        ass = self.asp[idx]
        asb = o("as") + np.where(role == 1, .12, 0)
        mpa = np.where(role == 0, 5, np.where(role == 3, 7, 10)) + o("mpa")
        reg = o("regen") + np.where(role == 3, 2, 0)
        mm, ma = self.m[idx], self.m0[idx] + o("m0")
        dg = np.stack([self.dg[idx, k, si] * (1 - fr) + self.dg[idx, k, np.minimum(si + 1, 2)] * fr for k in range(3)], 0)
        sn = np.stack([self.sn[idx, k, si] * (1 - fr) + self.sn[idx, k, np.minimum(si + 1, 2)] * fr for k in range(3)], 0)
        cib, ph, rg = self.cib[idx], self.phys[idx], self.rg[idx]
        cote = np.arange(S) < M
        # brise-armure et réduction de résistance : l'effet touche l'équipe d'en face
        def aura(k):
            a = np.where(la, o(k), 0)
            g, d = a[:, :M].max(1, keepdims=True), a[:, M:].max(1, keepdims=True)
            return np.where(cote, d, g)
        ar_, mr_ = ar * (1 - .8 * aura("brise")), mr * (1 - .8 * aura("red"))
        feu = aura("feu")
        da, dm = 100 / (100 + ar_), 100 / (100 + mr_)
        cible = np.full((N, S), -1)
        att = np.zeros((N, S))
        I = np.arange(N)[:, None]
        enn = cote[:, None] != cote[None, :]
        fait = np.zeros((N, S))
        t = 0.0
        viv = hp > 0
        while t < FIN:
            tv = np.where(cible >= 0, viv[I, np.maximum(cible, 0)], False)
            if (viv & ~tv).any():
                d = np.hypot(x[:, :, None] - x[:, None, :], y[:, :, None] - y[:, None, :])
                d = np.where(enn[None] & viv[:, None, :], d, 99)
                if t == 0:
                    ass_ = role == 2                                       # les assassins filent sur l'arrière
                    d = np.where(ass_[:, :, None] & (d < 99), 30 - d, d)
                cible = np.where(viv & ~tv, d.argmin(2), cible)
            tx, ty = x[I, cible], y[I, cible]
            dist = np.hypot(tx - x, ty - y)
            port = dist <= rg + .6
            pas = np.minimum(3.2 * DT, np.maximum(0, dist - rg - .3)) / np.maximum(dist, .01)
            va = viv & ~port
            x, y = np.where(va, x + (tx - x) * pas, x), np.where(va, y + (ty - y) * pas, y)
            tir = viv & port
            nb = np.where(tir, DT * np.minimum(5, ass * (1 + asb + o("asps") * t)), 0)      # attaques pendant ce pas
            att += nb
            adb = (1 + o("ad") + np.minimum(.5, o("adpa") * att)) * (1 + o("adm"))
            apb = (1 + o("ap") + o("apps") * t) * (1 + o("apm"))
            amp = (1 + o("amp")) * pui * (1 + max(0, t - 25) * .15)
            base = nb * ad0 * adb * cr * amp
            ma = ma + np.where(viv, nb * mpa + reg * DT, 0)
            lance = tir & (mm > 0) & (ma >= mm)
            sp = np.where(lance, (dg[0] * adb + dg[1] * apb + dg[2]) * crs * amp, 0)
            soin = np.where(lance, (sn[0] * adb + sn[1] * apb + sn[2]) * np.sqrt(pui), 0)
            ma = np.where(lance, ma - mm, ma)
            # dégâts sur la cible, puis ce qui éclabousse les autres
            degat = np.zeros((N, S))
            m1, m2 = base * da[I, cible], sp * np.where(ph > 0, da[I, cible], dm[I, cible])
            tot = np.where(tir, m1 + m2, 0)
            np.add.at(degat, (np.broadcast_to(I, cible.shape), np.maximum(cible, 0)), tot)
            nv = np.where(cote, viv[:, M:].sum(1, keepdims=True), viv[:, :M].sum(1, keepdims=True))
            ecl = m2 * np.minimum(cib - 1, nv - 1)
            e1, e2 = ecl[:, :M].sum(1, keepdims=True), ecl[:, M:].sum(1, keepdims=True)
            n1, n2 = np.maximum(1, viv[:, :M].sum(1, keepdims=True)), np.maximum(1, viv[:, M:].sum(1, keepdims=True))
            degat += np.where(cote, e2 / n1, e1 / n2) * viv
            degat = degat * (1 - np.minimum(.6, o("dura"))) + np.where(viv, feu * hpm * DT, 0)
            fait += tot + ecl
            ma = ma + np.where((role == 0) & viv, np.minimum(12, 100 * degat / np.maximum(hpm, 1) * .5), 0)
            hp = np.minimum(hpm, np.where(viv, hp - degat + soin + o("vamp") * tot * .8 * np.where(feu > 0, .67, 1), 0))
            viv = hp > 0
            hp = np.where(viv, hp, 0)
            t += DT
            if not (viv[:, :M].any(1) & viv[:, M:].any(1)).any():
                break
        p1, p2 = (hp[:, :M] / np.maximum(hpm[:, :M], 1)).sum(1), (hp[:, M:] / np.maximum(hpm[:, M:], 1)).sum(1)
        marge = np.where(p1 > p2, p1 / np.maximum(1, la[:, :M].sum(1)), -p2 / np.maximum(1, la[:, M:].sum(1)))
        return (marge, fait, hp, t) if detail else marge


# ------------------------------------------------------------------- réglage

ETO = {4: (1.75, 1.45, 1.05, 1), 5: (1.9, 1.6, 1.15, 1), 6: (2.05, 1.8, 1.35, 1.05), 7: (2.2, 2.0, 1.6, 1.15)}      # étoiles habituelles, coût 1 à 4


def debuts(J, details, mini=150):
    """Vrais plateaux des niveaux 4 à 7 : (niveau, unités, combats, taux de victoire)"""
    A = {}
    rac = {re.sub(r"\d+.*$", "", u): u for u in J.U}
    for d in details.values():
        for L, xs in ((d or {}).get("early_options") or {}).items():
            for x in xs or []:
                b = frozenset(u if u in J.U else rac.get(re.sub(r"\d+.*$", "", u)) for u in (x.get("unit_list") or "").split("&") if u)
                if None in b or not int(L) - 1 <= len(b) <= int(L) or not x.get("count") or int(L) not in ETO:
                    continue
                a = A.setdefault((int(L), b), [0, 0.0])
                a[0] += x["count"]
                a[1] += x["count"] * (x.get("win") or .5)
    return [(L, tuple(sorted(J.ui[u] for u in b)), n, w / n) for (L, b), (n, w) in A.items() if n >= mini]


class Reglage:
    """Ajuste th et ph pour retrouver les vrais taux de victoire, en gardant un quart des plateaux pour vérifier"""
    def __init__(self, A, D, graine=1, lam=(6.0, 12.0), garde=1500):
        self.A, J, self.lam = A, A.J, lam
        rng = np.random.default_rng(graine)
        D = sorted(D, key=lambda x: -x[2])[:garde]
        self.D, self.test = D, rng.random(len(D)) < .25
        self.L = np.array([d[0] for d in D])
        self.y = np.log(np.clip([d[3] for d in D], .05, .95)) - np.log(1 - np.clip([d[3] for d in D], .05, .95))
        self.w = np.array([1 / (.02 + 4 / d[2]) for d in D])
        self.w /= self.w.mean()
        nt = len(J.TL)
        X = np.zeros((len(D), len(J.UL) + nt * 8))
        for i, (L, b, *_) in enumerate(D):
            b = list(b)
            X[i, b] = 1
            c = np.minimum(J.M[b].sum(0), 13)
            p = A.W[np.arange(nt), c]
            for t in np.flatnonzero(p):
                X[i, len(J.UL) + t * 8 + p[t]] = c[t] / 2
        self.X = X
# les mêmes adversaires pour tous : la chance du tirage ne départage plus les plateaux
        self.adv = {}
        for L in ETO:
            k = np.flatnonzero(self.L == L)
            if len(k):
                n = np.array([D[i][2] for i in k], float) ** .5
                self.adv[L] = rng.choice(k, size=min(ADV, len(k)), replace=False, p=n / n.sum())

    def eto(self, L, b):
        return [ETO[L][min(4, int(self.A.J.cost[i])) - 1] for i in b]

    def simule(self, qui, k=5, graine=0):
        E = [self.A.equipe(d[1], self.eto(d[0], d[1])) for d in self.D]
        a, b = [], []
        for i in qui:
            l = self.adv[self.L[i]]
            for j in np.roll(l, -graine * k)[:k]:
                a.append(E[i])
                b.append(E[j])
        m = np.concatenate([self.A.joue(a[z:z + 800], b[z:z + 800], graine * 100 + z) for z in range(0, len(a), 800)])
        return (.5 + .5 * np.tanh(3 * m)).reshape(len(qui), -1).mean(1)

    def ecart(self, qui, p):
        s = np.log(np.clip(p, .03, .97) / (1 - np.clip(p, .03, .97)))
        r = np.zeros(len(qui))
        for L in ETO:
            k = self.L[qui] == L
            if k.any():
                w = self.w[qui][k]
                g = self.y[qui][k] - PENTE * s[k]
                r[k] = g - (g * w).sum() / w.sum()
        return r

    def regle(self, tours=9, log=None):
        tr = np.flatnonzero(~self.test)
        n = len(self.A.J.UL)
        X, w = self.X[tr], self.w[tr]
        lam = np.r_[np.full(n, self.lam[0]), np.full(X.shape[1] - n, self.lam[1])]
        S = np.linalg.inv(X.T @ (X * w[:, None]) + np.diag(lam)) @ (X.T * w)
        for t in range(tours):
            r = self.ecart(tr, self.simule(tr, 6, t))
            d = S @ r * (.55 if t < 5 else .3)
            self.A.th += d[:n]
            self.A.ph += d[n:].reshape(-1, 8)
            self.A.th = np.clip(self.A.th, -1.2, 1.2)
            if log:
                log(t, round(float(np.sqrt((w * r * r).mean())), 3))

    def controle(self):
        """Corrélation sur les plateaux jamais vus, par niveau"""
        te = np.flatnonzero(self.test)
        p = self.simule(te, ADV, 0)
        out = {}
        for L in ETO:
            k = self.L[te] == L
            if k.sum() > 15:
                w = self.w[te][k]
                a, b = self.y[te][k], np.log(np.clip(p[k], .03, .97) / (1 - np.clip(p[k], .03, .97)))
                a, b = a - (a * w).sum() / w.sum(), b - (b * w).sum() / w.sum()
                out[L] = (round(float((w * a * b).sum() / np.sqrt((w * a * a).sum() * (w * b * b).sum())), 2), int(k.sum()), round(float((w * a * b).sum() / (w * b * b).sum()), 2))
        return out


ADV = 32              # adversaires types par niveau
PENTE = .5            # un combat simulé est plus tranché qu'une vraie série de combats


class Essais:
    """Ce que changent les objets, sur le chemin de chaque compo : un objet seul aux niveaux 4 et 5, puis combien en
    donner au tank jusqu'au niveau 7. Contre les plateaux les plus joués de chaque niveau, équipés du même nombre d'objets."""
    NIV = {2: 5, 3: 6, 4: 6, 5: 7}                    # nombre d'objets -> niveau où on les a

    def __init__(self, A, R, rep=3):
        self.A, self.rep, self.memo = A, rep, {}
        self.adv = {L: sorted((R.D[i] for i in l), key=lambda d: -d[2])[:20] for L, l in R.adv.items()}
        J = A.J
        self.best = [[x for x in J.U[u].get("best") or [] if J.I.get(x, {}).get("kind") == "craft"][:3] for u in J.UL]

    def eto(self, L, b):
        return [ETO[L][min(4, int(self.A.J.cost[i])) - 1] for i in b]

    def porteur(self, b, tank, voulus=(), sauf=None):
        """Celui de la compo s'il est là, sinon l'unité la plus chère du bon rôle"""
        J = self.A.J
        for u in voulus:
            if u and J.ui[u] in b:
                return J.ui[u]
        l = [i for i in b if i != sauf and bool(J.tank[i]) == tank] or [i for i in b if i != sauf]
        return max(l, key=lambda i: J.cost[i])

    def rivaux(self, L, nb):
        if (L, nb) not in self.memo:
            P = []
            for _, b, *_ in self.adv[L]:
                d = self.porteur(b, False)
                t = self.porteur(b, True, sauf=d)
                for k in {(nb + 1) // 2, nb // 2}:        # un coup l'objet en plus aux dégâts, un coup au tank
                    k = min(3, max(k, nb - 3))
                    P.append(self.A.equipe(b, self.eto(L, b), {d: self.best[d][:k], t: self.best[t][:nb - k]}))
            self.memo[L, nb] = P
        return self.memo[L, nb]

    def victoires(self, L, b, objs, nb):
        P, st = self.rivaux(L, nb), self.eto(L, b)
        n, E = len(P) * self.rep, [self.A.equipe(b, st, o) for o in objs]
        out = []
        for z in range(0, len(E), 8):
            e = E[z:z + 8]
            m = self.A.joue([x for x in e for _ in range(n)], (P * self.rep) * len(e), 7, bloc=n)
            out += list((.5 + .5 * np.tanh(3 * m)).reshape(len(e), n).mean(1))
        return out

    def __call__(self, jobs):
        """{compo: seul (porteur, objet) -> combats gagnés en plus ; part nb d'objets -> {(dégâts, tank): combats gagnés} ;
        tank nombre d'objets à partir duquel le tank en mérite un}"""
        J, out, W = self.A.J, {}, {}
        for j in jobs:
            moi, H, seul, w = j["c"]["prog"]["moi"], j["H"], collections.defaultdict(list), {}
            qui = {}
            for L in (4, 5, 6, 7):
                if str(L) in moi:
                    b = [J.ui[u] for u in moi[str(L)][0]]
                    q = {"c": self.porteur(b, False, (H["c"], j["tmp"].get("c")))}
                    for r in "td":
                        if r in H:
                            q[r] = self.porteur(b, r == "t", (H[r], j["tmp"].get(r)), sauf=q["c"])
                    qui[L] = b, q
            for L in (4, 5):
                if L in qui:
                    b, q = qui[L]
                    ess = [(r, i) for r, l in j["essais"].items() for i in l]
                    v = self.victoires(L, b, [{}] + [{q[r]: [i]} for r, i in ess], 1)
                    for k, x in zip(ess, v[1:]):
                        seul[k].append(float(x - v[0]))
            seul = {k: sum(x) / len(x) for k, x in seul.items()}
            if "t" in H:
                c, t = j["cles"]["c"], j["cles"]["t"]
                w[1] = {(1, 0): seul.get(("c", c[0]), 0), (0, 1): seul.get(("t", t[0]), 0)} if seul and c and t else {}
                for n, L in self.NIV.items():
                    s = [(a, n - a) for a in range(4) if n - a <= len(t) and a <= len(c) and n - a >= 0]
                    if L in qui and len(s) > 1:
                        b, q = qui[L]
                        w[n] = dict(zip(s, map(float, self.victoires(L, b, [{q["c"]: c[:x], q["t"]: t[:y]} for x, y in s], n))))
            out[j["c"]["id"]], W[j["c"]["id"]] = {"seul": seul}, w
        # une compo seule est bruitée : à moitié ce qu'elle dit, à moitié ce que disent toutes les autres
        obj = collections.defaultdict(list)
        for x in out.values():
            for (r, i), v in x["seul"].items():
                obj[r == "t", i].append(v)
        for x in out.values():
            x["seul"] = {(r, i): (v + sum(obj[r == "t", i]) / len(obj[r == "t", i])) / 2 for (r, i), v in x["seul"].items()}
        ec = lambda w: {s: v - sum(w.values()) / len(w) for s, v in w.items()}
        for n in range(1, 6):
            tous = [ec(w[n]) for w in W.values() if w.get(n)]
            moy = {s: float(np.mean([x[s] for x in tous if s in x])) for x in tous for s in x}
            for k, w in W.items():
                if w.get(n):
                    e, m = ec(w[n]), sum(w[n].values()) / len(w[n])
                    e = {s: .5 * v + .5 * moy[s] for s, v in e.items()}
                    h, p = max(e, key=e.get), min(e, key=e.get)
                    if h[1] and "tank" not in out[k]:
                        out[k]["tank"] = n
                    if n > 1 and e[h] - e[p] >= .05:
                        out[k].setdefault("part", {})[n] = {s: m + v for s, v in e.items()}
        return out


def etoiles(A, D, graine=3):
    """Gain de combats gagnés de chaque unité en 2 puis 3 étoiles, au niveau 5 : {unité: [2 étoiles, 3 étoiles]}"""
    J, R = A.J, Reglage(A, D, garde=900)
    P = [A.equipe(R.D[i][1], R.eto(5, R.D[i][1])) for i in R.adv[5][:10]]
    a, b, cle = [], [], []
    for u in range(len(J.UL)):
        if J.cost[u] > 4:
            continue
        l = [d for d in R.D if d[0] in (5, 6) and u in d[1]][:4]
        for d in l:
            for s in (1, 2, 3):
                e = R.eto(5, d[1])
                e[list(d[1]).index(u)] = s
                E = A.equipe(d[1], e)
                a += [E] * len(P)
                b += P
                cle += [(u, s)] * len(P)
    m = np.concatenate([A.joue(a[z:z + 800], b[z:z + 800], graine + z // (3 * len(P))) for z in range(0, len(a), 800)])
    S = collections.defaultdict(list)
    for k, x in zip(cle, .5 + .5 * np.tanh(3 * m)):
        S[k].append(x)
    f = lambda x: math.log(min(.97, max(.03, x)) / (1 - min(.97, max(.03, x))))
    g = {}
    for u in {k[0] for k in S}:
        s = [f(float(np.mean(S[u, k]))) for k in (1, 2, 3)]
        g[u] = (PENTE * (s[1] - s[0]) * .24, PENTE * (s[2] - s[0]) * .24)          # .24 : pente d'une victoire autour de 60 %
    moy = {c: np.mean([v for u, v in g.items() if J.cost[u] == c], axis=0) for c in {int(J.cost[u]) for u in g}}
    # adouci vers la moyenne des unités du même coût : une fiche mal lue ne doit pas décider seule
    return {J.UL[u]: [round(float(np.clip(.5 * v[k] + .5 * moy[int(J.cost[u])][k], (.02, .05)[k], (.14, .28)[k])), 3) for k in (0, 1)] for u, v in g.items()}


def exporter(A, R, fiab=None):
    """Fiches et réglages pour combat.js, avec les plateaux adverses les plus courants de chaque niveau"""
    J, r = A.J, lambda v: [round(float(x), 2) for x in v]
    return {"u": [[x["hp"], r(x["ad"]), x["as"], x["ar"], x["mr"], x["rg"], x["m0"], x["m"], x["role"], x["phys"], x["dg"], x["sn"], x["cib"], round(float(t), 2)] for x, t in zip(A.f, A.th)],
            "ph": [r(p) for p in A.ph], "W": A.W.tolist(), "o": OBJ, "obj": {i: {OBJ[k]: round(float(v[k]), 3) for k in np.flatnonzero(v)} for i, v in A.obj.items() if v.any()},
            "eto": {L: list(e) for L, e in ETO.items()}, "pente": PENTE, "fiab": fiab or {},
            "adv": {L: sorted(([list(map(int, R.D[i][1])), int(R.D[i][2]), round(float(R.D[i][3]), 3)] for i in l), key=lambda x: -x[1])[:20] for L, l in R.adv.items()}}
