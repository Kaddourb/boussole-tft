"""Boussole TFT : dans quel ordre fabriquer les objets de chaque compo.

Les parties publiées ne montrent que le plateau final : l'ordre ne se lit pas directement. Deux pièges, vérifiés :
  - la place moyenne : un objet fabriqué tôt se retrouve chez ceux qui meurent tôt, donc il a l'air mauvais ;
  - ce que porte un carry à un seul objet : souvent un reste, pas le premier fabriqué.
Ce qui marche : l'objet dont presque aucun bon joueur ne se passe sur ce porteur est celui à faire d'abord. Sans lire les
guides, cette règle retrouve leur premier objet 48 fois sur 66 (25/12/2026), contre 22 au hasard. On y ajoute :
  1. quel porteur est complet pendant que les autres ne le sont pas encore (carry, tank ou second carry) ;
  2. ce que l'objet change vraiment : nombre de sorts, vitesse, armure enlevée, d'après les fiches du jeu ;
  3. en v3, des combats simulés aux niveaux 4 à 7 : la force d'un objet seul, et combien d'objets donner au tank. Ils ne
     savent pas prévoir le premier objet (26 fois sur 70, à peine mieux que le hasard) : ils ne font que départager ;
  4. la vie d'une partie : le carry n'est pas là au début, les composants sont ceux qu'on reçoit, un composant
     dépensé dans un objet manque à un autre, un seul objet de brûlure suffit.
Sans bibliothèque externe. Le même fichier sert à la v2 (avec l'avis des guides) et à la v3 (sans).
"""
import collections
import math
import re
from concurrent.futures import ThreadPoolExecutor

C = "DA_Component_"
EPEE, ARC, BAG, LARME, GANT, COTTE, NEGA, CEINT = (C + x for x in ("BFSword", "RecurveBow", "NeedlesslyLargeRod", "TearOfTheGoddess", "SparringGloves", "ChainVest", "NegatronCloak", "GiantsBelt"))
X = lambda *n: {"DA_" + x for x in n}
MANA = X("SpearOfShojin", "BlueBuff", "AdaptiveHelm", "NashorsTooth")
VITESSE = X("GuinsoosRageblade", "RedBuff", "KrakensFury", "Quicksilver")
PUISSANCE = X("RabadonsDeathcap", "JeweledGauntlet", "ArchangelsStaff", "VoidStaff", "HextechGunblade")
ATTAQUE = X("Deathblade", "InfinityEdge", "GiantSlayer", "LastWhisper")
SURVIE = X("Bloodthirster", "EdgeOfNight", "SteraksGage", "TitansResolve", "HandOfJustice", "Quicksilver")
CRITIQUE = X("InfinityEdge", "JeweledGauntlet")
BRULE = X("Morellonomicon", "RedBuff", "SunfireCape")
ARMURE, RESMAG = X("LastWhisper", "Evenshroud"), X("VoidStaff", "IonicSpark")
TANK = X("WarmogsArmor", "GargoyleStoneplate", "SunfireCape", "BrambleVest", "DragonsClaw", "Crownguard", "ProtectorsVow", "SpiritVisage", "SteadfastHeart", "Evenshroud", "IonicSpark")
# Force d'un objet posé seul dès le stage 2, de 0 à 3 (combats simulés des niveaux 4 et 5, arrondis)
DEBUT = {**{i: 3 for i in X("SunfireCape", "WarmogsArmor", "GuinsoosRageblade", "RedBuff", "Morellonomicon", "BlueBuff", "SpearOfShojin")},
         **{i: 2 for i in X("LastWhisper", "Deathblade", "GiantSlayer", "SteraksGage", "TitansResolve", "HandOfJustice", "GargoyleStoneplate", "HextechGunblade", "NashorsTooth", "ArchangelsStaff", "KrakensFury", "InfinityEdge", "VoidStaff", "SpiritVisage", "Bloodthirster")},
         **{i: 1 for i in X("Crownguard", "BrambleVest", "ProtectorsVow", "EdgeOfNight", "JeweledGauntlet", "RabadonsDeathcap", "AdaptiveHelm", "IonicSpark", "Evenshroud", "SteadfastHeart", "DragonsClaw")}}
PHASE = (2, 2, 3, 3, 4, 4, 4, 5, 5, 5)          # stage où l'on fabrique son n-ième objet, en gros
DUREE = 20                                       # secondes d'un combat ordinaire
POIDS = (1.0, .8, .7)                            # importance du carry, du tank, du second carry
nb = lambda v, k=0: f"{v:.{k}f}".replace(".", ",")
pc = lambda v: f"{100 * v:.0f} %"


def moyenne(p):
    n = sum(p)
    return n, sum((i + 1) * v for i, v in enumerate(p)) / n if n else 0


# ------------------------------------------------------------------------ fiches du jeu

ICONE = {"ad": "ad", "ap": "ap", "as": "as", "health": "hp", "critchance": "crit", "manaregen": "regen"}
EFFET = {"StartingMana": ("m0", 1), "ManaPerAttack": ("mpa", 1), "ASCounter": ("asps", .01), "ADBase": ("ad", 1.3), "APBase": ("ap", 1.3),
         "ManaRegen": ("regen", 1), "ManaRegenBase": ("regen", 1), "Base_ManaPerSecond": ("regen", 1), "ManaPerSecond": ("regen", 1), "BaseManaRegen": ("regen", 1)}


class Fiches:
    """Ce que les fiches du jeu disent des objets et des unités : sert aux explications, pas au classement"""
    def __init__(self, lk):
        self.I = {x["apiName"]: x for x in lk["items"] if x.get("apiName")}
        self.U = {x["apiName"]: x for x in lk["units"] if x.get("apiName")}
        self.memo = {}

    def val(self, i, *lignes, defaut=0.0):
        c = (self.I.get(i) or {}).get("curveValues") or {}
        for k in lignes:
            if c.get(k):
                return float(c[k][0][1])
        return defaut

    def objet(self, i):
        if i not in self.memo:
            x, v, pris = self.I.get(i) or {}, collections.defaultdict(float), set()
            c = {k: (a[0][1] if a else None) for k, a in (x.get("curveValues") or {}).items()}
            for r, ic in re.findall(r'row="([^"]+)"[^>]*?icon="[Ii]con\.([A-Za-z]+)"', x.get("statLine") or ""):
                k, a = ICONE.get(ic.lower()), c.get(r)
                pris.add(r)
                if k and a is not None:
                    v[k] += a - 1 if k == "as" and a > 1 else a
            for r, (k, f) in EFFET.items():
                if r not in pris and c.get(r) is not None:
                    v[k] += f * c[r]
            if i == "DA_NashorsTooth":
                v["mpa"] += 4
            self.memo[i] = v
        return self.memo[i]

    def combat(self, u, objets, role, T=DUREE):
        """Attaques et sorts lancés en T secondes par un porteur qui tape sans arrêt"""
        s = (self.U.get(u) or {}).get("stats") or {}
        v = collections.Counter()
        for i in objets:
            v.update(self.objet(i))
        m, mm = (s.get("initialMana") or 0) + v["m0"], s.get("mana") or 0
        lanceur = role.startswith("Compétence")
        mpa, reg = (5 if role.startswith("Tank") else 7 if lanceur else 10) + v["mpa"], v["regen"] + (2 if lanceur else 0)
        if "DA_AdaptiveHelm" in objets:
            mpa, reg = mpa * 1.15, reg * 1.15
        t = att = 0.0
        while t < T:
            n = min(5, (s.get("attackSpeed") or .75) * (1 + v["as"] + v["asps"] * t)) * .1
            att, m, t = att + n, m + n * mpa + reg * .1, t + .1
        return att, m / mm if mm > 12 else 0          # sorts : en fraction, pour comparer sans à-coups

    def gain(self, u, i, role, phys):
        """Dégâts des sorts en plus grâce à un seul objet : cadence, force, critique (approché, mais comparable)"""
        v = self.objet(i)
        a, b = self.combat(u, [], role)[1], self.combat(u, [i], role)[1]
        crit = 1 + .4 * min(1, .25 + v["crit"]) if i in CRITIQUE else 1
        amp = 1 + self.val(i, "Base_DamageAmp") + self.val(i, "ADMultiplier", "APMultiplier", defaut=1) - 1
        return b / max(.1, a) * (1 + v["ad" if phys else "ap"]) * crit * amp - 1

    def cadence(self, u, objets, role):
        """Secondes entre deux sorts"""
        return DUREE / max(.1, self.combat(u, objets, role)[1])


# ------------------------------------------------------------------------ mesures

def plus_vite(a, b):
    """De a à b secondes entre deux sorts, en clair ; en part quand le combat finit avant le deuxième sort"""
    return f"un sort toutes les {nb(b, 1)} s au lieu de {nb(a, 1)}" if a <= 10 else f"le mana monte {100 * (a / b - 1):.0f} % plus vite"


class Ordre:
    """demander(quoi, filtres, rang) : explorateur public de MetaTFT. guides : True pour écouter aussi les guides (v2)."""
    def __init__(self, lk, units, items, demander, guides=True, fils=6, simuler=None):
        self.f, self.U, self.I, self.demander = Fiches(lk), units, items, demander
        self.guides, self.fils, self.simuler, self.memo = guides, fils, simuler, {}
        self.echecs = 0
        self.craft = {i for i, x in items.items() if x["kind"] == "craft" and len(x["rec"]) == 2 and all(r in (EPEE, ARC, BAG, LARME, GANT, COTTE, NEGA, CEINT) for r in x["rec"])}
        t = [u for u in units.values() if u["role"].startswith("Tank") and u.get("st")]
        moy = lambda k, c: sum(u["st"][k] for u in t if u["cost"] in c) / max(1, sum(u["cost"] in c for u in t))
        # résistances d'un tank adverse : nu au début, avec un ou deux objets d'armure à la fin
        self.res = {k: (moy(k, (1, 2)), moy(k, (4, 5)) + 70) for k in ("ar", "mr")}

    # petites lectures ------------------------------------------------------
    nom = lambda self, i: (self.U.get(i) or self.I.get(i) or {"name": i})["name"].split(" (")[0]
    est_tank = lambda self, u: self.U[u]["role"].startswith("Tank")
    physique = lambda self, u: "physique" in self.U[u]["role"]

    def lire(self, quoi, filtres):
        cle = quoi, filtres
        if cle not in self.memo:
            try:
                self.memo[cle] = self.demander(quoi, filtres, "diamant")
            except Exception:
                self.memo[cle], self.echecs = [], self.echecs + 1
        return self.memo[cle]

    def parts(self, u, k, noyau):
        """Porteurs de u ayant exactement k objets : (combien, part qui porte chaque objet, trios)"""
        r = []
        for x in self.lire("unit_builds", f"&unit_tier_numitems_unique={u}-1_.*_{k}" + noyau):
            a, _, b = (x.get("unit_builds") or "").partition("&")
            l = b.split("|")
            if a == u and len(l) == k and all(i in self.I for i in l):
                r.append((l,) + moyenne(x["placement_count"]))
        n, p = sum(x[1] for x in r), collections.Counter()
        for l, q, _ in r:
            for i in set(l):
                p[i] += q / n
        return n, p, r

    def vus(self, u, k, noyau):
        """Comme parts ; si trop peu de bons joueurs ont ce porteur dans cette compo-là, toutes ses parties"""
        r = self.parts(u, k, noyau)
        return r if r[0] >= 300 or not noyau or k < 3 else max(r, self.parts(u, k, ""), key=lambda x: x[0])

    def pleins(self, u, noyau):
        """Quand u a ses trois objets : autre unité -> (parties, parties où elle n'est pas pleine, objets par partie)"""
        o, n = {}, 0
        for x in self.lire("unit_tier_numitems_unique", f"&unit_tier_numitems_unique={u}-1_.*_3" + noyau):
            a, _, z = (x.get("unit_tier_numitems_unique") or "").rpartition("-")
            q, k = sum(x["placement_count"]), int(z.split("_")[-1])
            if a == u:
                n += q
                continue
            v = o.setdefault(a, [0, 0, 0])
            v[0], v[1], v[2] = v[0] + q, v[1] + q * (k < 3), v[2] + q * min(3, k)
        return n, o

    # qui porte quoi ---------------------------------------------------------
    def tete(self, c):
        """La tête d'affiche ; à défaut, le porteur à trois objets le plus cher qui n'est pas un tank"""
        if c.get("main") in self.U and c["main"] in {f[0] for f in c["final"]}:
            return c["main"]
        l = [f[0] for f in c["final"] if f[0] in self.U and len(f[2]) == 3]
        return max(l, key=lambda u: (not self.est_tank(u), self.U[u]["cost"]), default=None)

    def noyau(self, c, m):
        if c.get("noyau"):
            l = [u for u in c["noyau"] if u != m][:2]
        else:
            H = {f[0] for f in c["final"] if len(f[2]) == 3}
            l = [u for u, _ in sorted((c.get("pres") or {}).items(), key=lambda z: (z[0] in H, -z[1])) if u != m and u in self.U and self.U[u]["cost"] <= 4][:2]
        return "".join(f"&unit_unique={u}-1" for u in l)

    def porteurs(self, c, m, ny):
        """(carry, tank, second carry) : ceux du plateau final que les bons joueurs équipent vraiment, et dans ce sens-là"""
        n, o = self.pleins(m, ny)
        G = {f[0]: f[2] for f in c["final"]}
        if not self.guides and sum(len(x) >= 3 for x in G.values()) >= 3:      # mon plateau dit déjà qui porte des objets
            G = {u: x for u, x in G.items() if len(x) >= 3 or u == m}
        note = {}
        for u, its in G.items():
            if u not in self.U:
                continue
            vu = o[u][2] / max(1, n) if u in o and n >= 300 and not c.get("need") else 0
            note[u] = vu + .5 * len(its)
        garde = TANK | X("SteraksGage", "TitansResolve", "AdaptiveHelm")
        defensif = lambda u: self.est_tank(u) and sum(i in garde for i in G[u]) * 2 >= (max(1, len(G[u])) if self.guides else len(G[u]))
        t = m if m in G and G[m] and defensif(m) else max((u for u in note if u != m and defensif(u)), key=note.get, default=None)
        autres = [u for u in note if u not in (m, t) and note[u] > .4]
        d = max((u for u in autres if not defensif(u)), key=note.get, default=None) or max(autres, key=note.get, default=None)
        t = t if t and (note.get(t, 0) > .4 or t == m) else None
        if t == m:                                # la tête d'affiche est un tank : le carry est l'autre
            m, d = d, None
            if not m:
                return t, None, None
        elif d and not defensif(d):               # le guide nomme parfois en tête celui qu'on équipe en second
            q, k = self.avant(d, m, ny)
            g = next((i for i in c.get("carousel") or [] if (i in G[m]) != (i in G[d])), None) if self.guides else None
            if not self.guides:                   # sans guide, le premier carry est celui que les bons joueurs complètent d'abord
                if k >= 200 and q > .5:
                    m, d = d, m
            elif not c.get("need") and k >= 200 and (q >= .65 and not (g and g in G[m]) or q >= .35 and g and g in G[d]):
                m, d = d, m
        elif d and t and not self.guides:         # deux tanks : le premier servi d'abord
            q, k = self.avant(d, t, ny)
            if k >= 200 and q > .5:
                t, d = d, t
        return m, t, d

    def decrit(self, c, m, t, d, ny):
        """Une compo liée à un augment se joue autrement que les parties sans lui : ses mesures ne valent que si son carry y est vraiment le carry"""
        if not c.get("need"):
            return True
        for u in (t, d):
            if u:
                n, o = self.pleins(u, ny)
                x = o.get(m, (0, 0, 0))
                if x[0] >= 500:
                    return x[1] / x[0] < .45
        return False

    def trio(self, c, u, ny, tank):
        """Les trois objets visés : ceux du plateau final, complétés par ce que les bons joueurs portent"""
        its = next((f[2] for f in c["final"] if f[0] == u), [])
        k = [i for i in its if i in self.craft or self.I.get(i, {}).get("kind") == "emblem"]
        if len(its) >= 3:                         # le troisième est offert par un augment : rien à fabriquer à sa place
            return k[:3]
        if "DA_ThiefsGloves" in k:                # les Gants de voleur prennent les trois emplacements
            return ["DA_ThiefsGloves"]
        if len(k) < 3:
            n, p, r = self.parts(u, 3, ny)
            for i, _ in p.most_common():
                if len(k) >= 3:
                    break
                if i in self.craft and i not in k and i != "DA_ThiefsGloves" and (i in TANK or not tank or p[i] > .3):
                    k.append(i)
        if len(k) < 3:
            k += [i for i in self.U[u].get("best") or [] if i in self.craft and i not in k][:3 - len(k)]
        return k[:3]

    def urgence(self, u, i, ny):
        """À quel point un bon joueur ne s'en passe pas : part des porteurs complets qui l'ont, un peu celle des porteurs à un objet"""
        (a, p1, _), (n, p3, _) = self.parts(u, 1, ny), self.vus(u, 3, ny)
        base = -1.5 + .12 * DEBUT.get(i, 1)       # sans mesure : le plus fort en début de partie
        if n < 60:
            return base
        w = n / (n + 200)
        return w * (math.log(p3.get(i, 0) + .02) + .5 * math.log((p1.get(i, 0) * a + 2) / (a + 40) + .02)) + (1 - w) * base

    # --------------------------------------------------------------- le calcul
    def tous(self, comps):
        """compo -> ordre, pour toutes les compos"""
        M = {c["id"]: self.tete(c) for c in comps if len(c["final"]) >= 5}
        cs = [c for c in comps if M.get(c["id"])]
        ny = {c["id"]: self.noyau(c, M[c["id"]]) for c in cs}
        with ThreadPoolExecutor(self.fils) as ex:
            list(ex.map(lambda c: self.pleins(M[c["id"]], ny[c["id"]]), cs))
            list(ex.map(lambda x: self.pleins(*x), sorted({(f[0], ny[c["id"]]) for c in cs for f in c["final"] if len(f[2]) == 3 and f[0] in self.U and not self.est_tank(f[0])})))
            H = {c["id"]: self.porteurs(c, M[c["id"]], ny[c["id"]]) for c in cs}
            j = {(u, k, ny[c["id"]]) for c in cs for u in H[c["id"]] if u for k in (1, 2, 3)}
            list(ex.map(lambda x: self.parts(*x), sorted(j)))
            list(ex.map(lambda x: self.pleins(*x), sorted({(u, n) for u, _, n in j})))
        prep = {c["id"]: self.prepare(c, ny[c["id"]], *H[c["id"]]) for c in cs if H[c["id"]][0]}
        if self.simuler:
            try:
                sim = self.simuler([{"c": x["c"], "H": {r: u for u, r, _ in x["H"]}, "tmp": x["tamp"], "cles": x["cles"], "essais": self.essais(x)} for x in prep.values()])
            except Exception:
                sim, self.echecs = {}, self.echecs + 1
            for k, x in prep.items():
                x["sim"] = sim.get(k) or {}
        return {k: self.un(x) for k, x in prep.items()}

    def essais(self, x):
        """Objets à essayer seuls, sur chaque porteur, dans les combats simulés du stage 2"""
        o = {}
        for u, r, _ in x["H"]:
            p = self.vus(u, 3, x["ny"])[1]
            l = list(x["cles"][r]) + [i for i, v in p.most_common(7) if v >= .05 and r != "d"] + (sorted(X("SunfireCape", "WarmogsArmor", "GargoyleStoneplate", "SpiritVisage")) if r == "t" else [])
            o[r] = [i for i in dict.fromkeys(l) if i in self.craft and i != "DA_ThiefsGloves"]
        return o

    def avant(self, a, b, ny):
        """Part des bons joueurs qui ont fini a avant b, parmi ceux dont un seul des deux est complet"""
        x, y = self.pleins(a, ny)[1].get(b, (0, 0, 0))[1], self.pleins(b, ny)[1].get(a, (0, 0, 0))[1]
        return (x + 10) / (x + y + 20), x + y

    def prepare(self, c, ny, m, t, d):
        """Les porteurs, leurs trois objets dans l'ordre, et qui les garde en attendant"""
        H = [(m, "c", self.trio(c, m, ny, False))]
        if t:
            H.append((t, "t", self.trio(c, t, ny, True)))
        if d:
            H.append((d, "d", self.trio(c, d, ny, False)))
        guide = [i for i in c.get("carousel") or [] if i in self.I] if self.guides and c.get("src") == "ta" else []
        fiable = self.decrit(c, m, t, d, ny)
        cles, T = {}, {}
        for u, r, its in H:
            f = {i: self.urgence(u, i, ny if fiable else "") for i in its}
            for i in its:
                if i in guide:
                    f[i] += (.5, .3, .2, .15)[min(3, guide.index(i))]
                if i == "DA_StrikersFlail" and any(x in CRITIQUE for x in its):
                    f[i] -= .5                    # inutile sans critique
                if self.I[i]["kind"] == "emblem":
                    f[i] += .3
                if r == "t":                      # d'abord ce qui sert contre tout le monde, et sur n'importe quel tank
                    f[i] -= .6 * (i in X("DragonsClaw", "BrambleVest")) + .35 * (i in X("SteraksGage", "TitansResolve", "AdaptiveHelm") and self.U[u]["cost"] >= 3)
            its = sorted(its, key=lambda i: -f[i])
            its = [i for k, i in enumerate(its) if i not in its[:k]] + [i for k, i in enumerate(its) if i in its[:k]]      # le double en dernier
            cles[r] = its
            T.update({(r, i): f[i] for i in its})
        return {"c": c, "H": H, "cles": cles, "T": T, "fiable": fiable, "guide": guide, "ny": ny if fiable else "", "tamp": self.tampons(c, H), "sim": {}}

    def un(self, x):
        c, H, cles, T, fiable, guide, ny, tamp, sim = (x[k] for k in ("c", "H", "cles", "T", "fiable", "guide", "ny", "tamp", "sim"))
        m, t, d = ({r: u for u, r, _ in H}.get(k) for k in "ctd")
        seul = sim.get("seul") or {}
        if seul:                                  # à égalité ou presque, le plus fort tout de suite
            for r in cles:
                f = {i: T[r, i] + seul.get((r, i), 0) for i in cles[r]}
                l = sorted(cles[r], key=lambda i: -f[i])
                cles[r] = [i for k, i in enumerate(l) if i not in l[:k]] + [i for k, i in enumerate(l) if i in l[:k]]
        # qui passe devant qui : a complet avant b, en proportion
        p, n = {}, {}
        for a in H:
            for b in H:
                if a[1] != b[1]:
                    q, k = self.avant(a[0], b[0], ny) if fiable else ({"ct": .75, "cd": .85, "td": .6, "tc": .25, "dc": .15, "dt": .4}[a[1] + b[1]], 0)
                    w = k / (k + 150)
                    p[a[1] + b[1]] = w * q + (1 - w) * {"ct": .75, "cd": .85, "td": .6, "tc": .25, "dc": .15, "dt": .4}[a[1] + b[1]]
                    n[a[1] + b[1]] = k
        l = []
        for u, r, _ in H:
            for j, i in enumerate(cles[r], 1):
                x = j + sum(min(3, j * (1 - p[r + s]) / max(.02, p[r + s])) for _, s, _ in H if s != r)
                l.append([x, i, r, j])
        arrive = self.arrivee(c, m)
        self.regles(l, cles, arrive, guide, sim)
        l.sort(key=lambda x: x[0])
        # le même objet deux ou trois fois : personne ne reçoit ces composants-là d'affilée. Deuxième au plus tôt en 3, troisième en 5
        fois = collections.Counter()
        for x in list(l):
            k = 2 * fois[x[1], x[2]]
            fois[x[1], x[2]] += 1
            if l.index(x) < k < len(l):
                l.remove(x)
                l.insert(k, x)
        # trois objets de tank pour commencer, c'est un tank qui tient et personne qui tue : le premier objet de dégâts passe en trois
        if len(l) > 3 and all(x[2] == "t" for x in l[:3]) and any(x[2] != "t" for x in l):
            x = next(x for x in l if x[2] != "t")
            l.remove(x)
            l.insert(2, x)
            x[0] = max(l[1][0], min(x[0], l[3][0]))
        o = {"h": [[u, r] for u, r, _ in H], "seq": [], "arr": arrive[1], "tmp": tamp,
             "pre": {"n": n.get("ct") or n.get("cd") or 0, "ct": round(p["ct"], 2) if t else None, "cd": round(p["cd"], 2) if d else None, "td": round(p["td"], 2) if t and d else None}}
        ctx = {"c": c, "H": {r: u for u, r, _ in H}, "cles": cles, "l": l, "arrive": arrive, "tamp": tamp, "p": p, "n": n, "T": T, "ny": ny, "guide": guide, "sim": sim}
        for k, (_, i, r, j) in enumerate(l):
            (nt, pt, _) = self.vus(ctx["H"][r], 3, ctx["ny"])
            o["seq"].append([i, r, PHASE[min(k, 9)], self.raison(i, r, j, k, ctx), round(100 * pt.get(i, 0)) if nt >= 300 and pt.get(i, 0) >= .05 else 0])
        # presque à égalité avec le suivant : c'est aux composants de décider
        o["eg"] = []
        for k in range(min(4, len(l) - 1)):
            (x, i, r, _), (y, i2, r2, _) = l[k], l[k + 1]
            if k - 1 not in o["eg"] and (T[r, i] - T[r2, i2] < .22 if r == r2 else y - x < .55) and i != i2:
                o["eg"].append(k)
        o["mot"] = self.verdict(ctx)
        o["qr"] = self.questions(ctx)
        o["val"] = self.valeurs(ctx)
        o["un"] = self.secours(ctx, o["val"])
        o["cp"] = self.composants(ctx)
        o["non"] = self.pieges(ctx, o["val"])
        if seul:                                  # combats gagnés en plus au stage 2 avec ce seul objet, en points
            o["sim"] = {f"{r}|{i}": round(100 * v) for (r, i), v in sorted(seul.items(), key=lambda x: -x[1])}
        for f in c["final"]:                      # sous chaque porteur, ses objets dans l'ordre où on les fabrique
            r = ctx["H"]
            if f[0] in r.values():                # et les trois, même quand le guide n'en donne qu'un ou deux
                k = [i for i, q, *_ in o["seq"] if r[q] == f[0]]
                f[2] = sorted(f[2], key=lambda i: k.index(i) if i in k else 9) if len(f[2]) >= len(k) else k
        return o

    def arrivee(self, c, m):
        """Quand le carry est-il sur le plateau ? (stage, texte)"""
        k, st = self.U[m]["cost"], c.get("style") or ""
        tps = (c.get("prog") or {}).get("time") or (c.get("plan") or {}).get("time") or {}
        if k <= 2:
            return 2, "dès le stage 2"
        if k == 3:
            return 3, "au stage 3"
        if k == 4:
            t = str(tps.get("8") or "4-2")
            return 4, f"au niveau 8, vers {t}"
        return 5, "au niveau 9, en fin de partie"

    def regles(self, l, cles, arrive, guide, sim):
        """Ce que les fins de partie ne montrent pas : il faut une ligne avant tôt, et l'objet d'équipe avant le confort"""
        tank = [x for x in l if x[2] == "t"]
        if tank:
            # un premier objet de tank reste utile à n'importe quel tank : jamais perdu, surtout quand le carry est loin
            cible = 2.5 if arrive[0] <= 3 else 1.5
            if sim.get("tank"):                    # à partir de combien d'objets la simulation en veut un sur le tank : une voix sur deux
                cible = (cible + sim["tank"] - .5) / 2
            if guide and guide[0] in cles["t"] and guide[0] not in cles["c"]:
                cible = min(cible, .5 if DEBUT.get(guide[0], 1) >= 2 and arrive[0] >= 3 else 1.5)
            tank[0][0] = min(tank[0][0], cible)
        # deux objets de brûlure, ou deux qui enlèvent la même résistance : le second attend
        vus = set()
        for x in sorted(l, key=lambda x: x[0]):
            for s in (BRULE, ARMURE, RESMAG):
                if x[1] in s:
                    x[0] += 2 * (id(s) in vus)
                    vus.add(id(s))
        # le premier objet qui aide toute l'équipe (brûlure, résistances) passe devant le confort du second carry et du tank
        deja = {f for x in l if x[2] == "c" for f, s in (("b", BRULE), ("a", ARMURE), ("m", RESMAG)) if x[1] in s}
        for x in sorted(l, key=lambda x: x[0]):
            if x[2] == "c":
                continue
            for f, s in (("b", BRULE), ("a", ARMURE), ("m", RESMAG)):
                if x[1] in s and f not in deja:
                    deja.add(f)
                    x[0] = min(x[0], max(2.2, x[0] - 1.6))       # jamais avant les deux premiers objets

    def tampons(self, c, H):
        """Qui porte les objets du carry et du tank tant qu'ils ne sont pas là"""
        B = (c.get("prog") or {}).get("boards") or {}
        poids, tot = collections.Counter(), collections.Counter()
        for L, w in (("5", 1), ("6", 1), ("4", .7)):
            l = B.get(L) or []
            z = sum(b[1] for b in l) or 1
            for b in l:
                for u in b[0]:
                    poids[u] += w * b[1] / z
                    tot[u] += b[1] / z / 2 * (L in "45")
        for L, w in (("4", .8), ("5", 1), ("6", 1)):              # v3 : mon propre chemin
            x = ((c.get("prog") or {}).get("moi") or {}).get(L)
            for u in (x[0] if x else []):
                poids[u] += w
                tot[u] += .5 * (L in "45")
        for u in c.get("early") or []:
            poids[u] += .8
        out = {}
        pris = {f[0] for f in c["final"]}         # on le vendra pour reprendre ses objets : pas une unité du plateau final
        moi = (c.get("prog") or {}).get("moi")    # sur mon propre chemin (v3), une petite unité du plateau final convient : on la rachète
        for u, r, _ in H:
            if moi and u in (moi.get("5") or [[]])[0]:
                continue
            if self.U[u]["cost"] <= 2 or self.U[u]["cost"] == 3 and tot.get(u, 0) >= .55:
                continue
            best = None
            for x, w in poids.items():
                if x in {z[0] for z in H} or x in out.values() or x not in self.U or x in pris and (not moi or self.U[x]["cost"] > 2) or self.U[x]["cost"] > min(4, max(2, self.U[u]["cost"] - 1)) or w < .25:
                    continue
                a, b = self.U[x]["role"].split(), self.U[u]["role"].split()
                if r == "t":
                    s = 2 if a[0] == "Tank" else 0
                else:
                    if a[0] == "Tank" and b[0] != "Tank":
                        continue
                    ty = {(1, 1): 1.6}.get((a[-1] == b[-1], True), .7 if "hybride" in (a[-1], b[-1]) else 0)
                    dist = lambda z: self.U[z]["st"]["rg"] >= 3
                    s = ty + (.7 if a[0] == b[0] else .25 if dist(x) == dist(u) else -.5)
                if s < (1 if moi else 1.2):
                    continue
                s += min(1.2, w) * .9 + self.U[x]["cost"] * .12 - .4 * (x in pris)
                if not best or s > best[0]:
                    best = s, x
            if best:
                out[r] = best[1]
                pris.add(best[1])
        return out

    # --------------------------------------------------------------- les mots
    def raison(self, i, r, j, k, ctx):
        """Pourquoi cet objet, à ce moment-là : une phrase courte"""
        f, u, avant = self.f, ctx["H"][r], ctx["cles"][r][:j - 1]
        role, phys = self.U[u]["role"], self.physique(u)
        caster = role.startswith("Compétence")
        s0, s1 = f.cadence(u, avant, role), f.cadence(u, avant + [i], role)
        lance = plus_vite(s0, s1) if s0 < 60 and s1 < s0 else None
        ar, mr = self.res["ar"], self.res["mr"]
        enleve = lambda R: (100 + R) / (100 + .7 * R) - 1
        reste = [x for _, x, *_ in ctx["l"][:k]]
        deja_brule = next((x for x in reste if x in BRULE), None)
        double = f"la brûlure vient déjà de [[{deja_brule}]] : en dernier, ou remplace-le" if deja_brule else ""
        v = f.val
        T = {
            "DA_SpearOfShojin": f"{lance} : tout le reste en profite" if lance else "5 mana de plus par attaque : son sort part plus souvent",
            "DA_BlueBuff": f"{lance}, et le premier sort part plus tôt" if lance else "du mana dès le départ : premier sort plus tôt",
            "DA_AdaptiveHelm": ("armure et résistance magique, plus un peu de mana" if r == "t" else f"{lance}" if lance else "un peu plus de mana en continu"),
            "DA_NashorsTooth": f"{lance}, et des PV : solide pour démarrer" if lance else "vitesse, PV et mana à chaque coup : solide pour démarrer",
            "DA_GuinsoosRageblade": "la vitesse monte chaque seconde : c'est la base, le reste la multiplie",
            "DA_RedBuff": "grosse vitesse" + (", même si " + double.split(" :")[0] if deja_brule else ", brûlure et anti-soin : fort tout de suite, utile jusqu'au bout"),
            "DA_KrakensFury": f"+{nb(v(i, 'ADCounter') * v(i, 'MaxStacks', defaut=15))} % d'attaque après 15 coups" + (" : il a déjà la vitesse pour les empiler" if any(x in VITESSE for x in avant) else ""),
            "DA_Quicksilver": "insensible aux contrôles : à avancer si on te l'étourdit à chaque combat",
            "DA_InfinityEdge": "+35 % d'attaque, et ses sorts peuvent faire des coups critiques" if caster or not role.startswith("Tireur") else "+35 % d'attaque et de critique : le gros saut de dégâts",
            "DA_JeweledGauntlet": "+35 % de puissance, et ses sorts peuvent faire des coups critiques",
            "DA_Deathblade": "+60 % d'attaque : multiplie ce qu'il a déjà, donc après le reste" if j > 1 else "+60 % d'attaque : le plus gros bonus brut, fort dès maintenant",
            "DA_RabadonsDeathcap": "+60 % de puissance : multiplie des sorts qu'il lance déjà souvent" if j > 1 else "+60 % de puissance : le plus gros bonus brut",
            "DA_ArchangelsStaff": "+20 % de puissance toutes les 5 s : paie quand ta ligne avant tient",
            "DA_VoidStaff": f"−30 % de résistance magique : +{pc(enleve(mr[1]))} pour tous tes dégâts magiques sur un gros tank",
            "DA_LastWhisper": f"−30 % d'armure : +{pc(enleve(ar[1]))} pour tous tes dégâts physiques sur un gros tank, +{pc(enleve(ar[0]))} au début",
            "DA_GiantSlayer": "un peu de tout, et +15 % sur les tanks : jamais perdu",
            "DA_StrikersFlail": "amplifie après chaque critique : seulement une fois le critique en place",
            "DA_HextechGunblade": "soigne l'allié le plus blessé : utile quand ta ligne avant tient déjà un peu",
            "DA_Morellonomicon": double or "des PV, la brûlure et l'anti-soin de l'équipe : fort dès le stage 2",
            "DA_Bloodthirster": "soin, et un bouclier à mi-vie : il survit au premier assaut",
            "DA_EdgeOfNight": "le sort du combat à 40 % de PV : il disparaît, se soigne et repart",
            "DA_SteraksGage": "beaucoup de PV et un bouclier : il reste en vie pour taper",
            "DA_TitansResolve": "de l'armure et des dégâts qui montent en tapant : il tient et il tue",
            "DA_HandOfJustice": "dégâts et soin à la fois : bon à tous les moments du combat",
            "DA_WarmogsArmor": f"+{nb(v(i, 'Base_Health', defaut=550))} PV bruts : le meilleur départ d'un tank, avant les résistances",
            "DA_GargoyleStoneplate": "plus on le vise, plus il est dur : parfait seul devant",
            "DA_SunfireCape": double or "PV, armure, et brûlure pour l'équipe : l'objet de tank le plus fort en début de partie",
            "DA_SpiritVisage": "se soigne en continu : vaut cher quand il a déjà des PV et des résistances",
            "DA_Crownguard": "un bouclier dès le début du combat : il encaisse le premier assaut",
            "DA_ProtectorsVow": "du mana au départ : son sort défensif part tout de suite",
            "DA_DragonsClaw": "contre les compos de magie ; sinon garde les manteaux",
            "DA_BrambleVest": "contre les compos d'attaquants ; sinon garde les cottes",
            "DA_Evenshroud": "enlève 30 % d'armure autour de lui : aide tous tes dégâts physiques",
            "DA_IonicSpark": "enlève 30 % de résistance magique autour de lui : aide tous tes dégâts magiques",
            "DA_SteadfastHeart": "réduit tous les dégâts reçus : simple et solide",
        }
        if i in ctx["cles"][r][:j - 1]:
            return "le même en double : ses effets s'ajoutent"
        if i == "DA_ThiefsGloves":
            return "deux objets au hasard à chaque manche : à donner à une unité qui n'a rien, il prend ses trois places"
        if self.I[i]["kind"] == "emblem":
            return "ouvre un palier de trait : fais-le dès que tu as la pièce rare"
        s = T.get(i) or "complète le trio"
        if r == "t" and i in SURVIE | {"DA_AdaptiveHelm"}:
            s = {"DA_SteraksGage": "PV et gros bouclier : il tient, et tape un peu", "DA_TitansResolve": "de l'armure, et il devient inarrêtable"}.get(i, s)
        return s

    def secours(self, ctx, val):
        """Bons premiers objets de remplacement, quand les composants ne donnent aucun des trois premiers : [objet, porteur]"""
        tete, H, note = {i for _, i, *_ in ctx["l"][:3]}, ctx["H"], []
        for i, (v, r, q) in val.items():
            if i in tete or not v or not r or DEBUT.get(i, 1) < 2 or i == "DA_ThiefsGloves":
                continue
            g = (ctx["sim"].get("seul") or {}).get((r, i))
            note.append(((DEBUT.get(i, 1) if g is None else .5 * DEBUT.get(i, 1) + 12 * g) + .5 * v + min(.6, 2 * q) - (.6 if r == "d" else 0), i, r))
        return [[i, ctx["tamp"].get(r) or H[r]] for _, i, r in sorted(note, key=lambda x: (-x[0], x[1]))[:4]]

    def verdict(self, ctx):
        """La réponse à « tank ou dégâts d'abord ? » en quelques mots"""
        H, p, l = ctx["H"], ctx["p"], ctx["l"]
        if "t" not in H:
            return ["Le carry d'abord", f"Ta ligne avant ne porte presque rien ici : tout va sur [[{H['c']}]]" + (f" puis [[{H['d']}]]." if "d" in H else ".")]
        c, t, q = H["c"], H["t"], p["ct"]
        if q >= .66:
            i = next(x[1] for x in l if x[2] == "t")
            if l[0][2] == "t":
                tete, corps = "Un objet de tank, puis le carry", f"[[{i}]] en premier : n'importe quel tank le porte, il ne sera jamais perdu. Ensuite, finis [[{c}]] avant de compléter [[{t}]]"
            else:
                tete, corps = "Le carry d'abord", f"Si tes composants donnent un objet de tank ([[{i}]]), fais-le sans attendre, il ne sera jamais perdu. Mais finis [[{c}]] avant de compléter [[{t}]]"
        elif q >= .4:
            tete, corps = "Un de chaque, en alternance", f"[[{c}]] et [[{t}]] avancent ensemble : si la ligne avant tombe, le carry n'a pas le temps de taper"
        else:
            tete, corps = "Tank d'abord", f"[[{t}]] d'abord : ici c'est la ligne avant qui achète le temps, [[{c}]] peut attendre"
        if "d" in H:
            moy = {r: sum(v) / len(v) for r in "cdt" for v in [[k for k, x in enumerate(l) if x[2] == r]] if v}
            corps += f", et [[{H['d']}]] " + (f"passe devant [[{c}]]" if moy["d"] < moy["c"] - .3 else "prend le relais juste après" if moy["d"] < moy["t"] else "passe en dernier")
        return [tete, corps + "."]

    def questions(self, ctx):
        """Les vraies hésitations d'une partie, avec la réponse pour cette compo"""
        H, l, cles, f, p, n = ctx["H"], ctx["l"], ctx["cles"], self.f, ctx["p"], ctx["n"]
        m, ny, Q = H["c"], ctx["ny"], []
        T = {i: v for (r, i), v in ctx["T"].items() if r == "c"}
        rang = {}
        for k, (_, i, r, j) in enumerate(l):
            rang.setdefault(i, k + 1)
        role, phys, kit = self.U[m]["role"], self.physique(m), cles["c"]
        (n1, p1, _), (_, p2, _), (n3, p3, _) = (self.parts(m, k, ny) for k in (1, 2, 3))
        ph, nom = ctx["arrive"], self.nom
        tete = lambda S, pr=p3: max((i for i in S if i in self.craft), key=lambda i: pr.get(i, 0), default=None)
        # 1. tank ou dégâts
        if "t" in H:
            t, tmp = H["t"], ctx["tamp"].get("t")
            pt, pcx = {x for i in cles["t"] for x in self.I[i]["rec"]}, {x for i in kit for x in self.I[i]["rec"]}
            com, seul = sorted(pt & pcx), sorted(pt - pcx)
            s = ""
            if n.get("ct", 0) >= 200:
                s = f"Quand un seul des deux est complet chez les bons joueurs (Diamant et plus), c'est [[{m}]] dans {pc(p['ct'])} des cas. " if p["ct"] >= .5 else f"Chez les bons joueurs (Diamant et plus), [[{t}]] est complet avant [[{m}]] dans {pc(p['tc'])} des cas. "
            if seul:
                s += ("Mais tu n'as pas souvent à choisir : " if s else "Tu n'as pas souvent à choisir : ") + self.liste(seul) + (" ne servent" if len(seul) > 1 else " ne sert") + f" pas à [[{m}]], fais-en tout de suite un objet de tank. "
            if com:
                s += "La vraie concurrence, c'est " + self.liste(com) + " : priorité à " + (f"[[{m}]]." if p["ct"] >= .5 else f"[[{t}]].")
            Q.append(["Tank ou dégâts d'abord ?", s.strip()])
            part, pt = ctx["sim"].get("part") or {}, []
            dit = lambda a, b: f"{a} de dégâts et {b} de tank" if a and b else f"{a or b} de {'dégâts' if a else 'tank'}"
            for k in (3, 5):
                g = sorted((part.get(k) or {}).items(), key=lambda x: -x[1])
                if len(g) > 1:
                    pt.append(f"Avec {k} objets : " + ", ".join(f"{dit(*z)} {pc(v)}" for z, v in g) + (". Presque pareil en tête : laisse tes composants décider." if g[0][1] - g[1][1] < .025 else "."))
            if pt:
                a = sum(x[2] != "t" for x in l[:3])
                g = part.get(3) or {}
                if g and max(g, key=g.get) != (a, 3 - a):
                    pt.append(f"Mon plan garde quand même {a} de dégâts et {3 - a} de tank : avec six composants au hasard, on ne peut faire trois bons objets de dégâts qu'une fois sur dix environ. Ne les attends pas." if a == 2 else
                              f"Mon plan suit plutôt les bons joueurs, qui équipent [[{t}]] plus tôt ici ; la simulation ignore le placement, les augments, et le fait que tu ne choisis pas tes composants.")
                Q.append(["Combien d'objets pour le tank ?", "Part de combats gagnés dans mes simulations, sur le chemin de cette compo. " + " ".join(pt)])
            # 1 bis. quel objet de tank
            i, pt = cles["t"][0], self.vus(H["t"], 3, ny)
            tot = X("WarmogsArmor", "SunfireCape")
            s = f"[[{i}]]" + (f" : {pc(pt[1][i])} des bons joueurs finissent avec sur [[{t}]]. " if pt[0] >= 300 and pt[1].get(i, 0) >= .2 else f" sur [[{t}]]. ")
            s += "C'est aussi l'un des plus forts tout de suite. " if i in tot else f"Pas les composants ? {self.liste(sorted(tot))} sont les plus forts tout de suite : des PV servent dès le premier combat. "
            if not {"DA_DragonsClaw", "DA_BrambleVest"} & set(cles["t"]):
                s += "Garde [[DA_DragonsClaw]] et [[DA_BrambleVest]] pour la fin de partie, quand tu sais si ce sont les sorts ou les attaques qui te tuent."
            Q.append(["Quel objet de tank en premier ?", s.strip()])
        # 2. mana ou puissance
        man = next((i for i in kit if i in MANA), None) or tete(MANA)
        fort = next((i for i in kit if i in (ATTAQUE | {"DA_StrikersFlail"} if phys else PUISSANCE)), None)
        mm = ((self.U[m].get("ab") or {}).get("mana") or [0, 0])[1]
        lanceur = role.startswith("Compétence") or not role.startswith(("Tireur", "Spécialiste")) and man in kit
        if man and fort and lanceur and mm > 12:
            pw, qui = "attaque" if phys else "puissance", "L'attaque" if phys else "La puissance"
            s0 = f.cadence(m, [], role)
            if man in kit:
                gm, gf = f.gain(m, man, role, phys), f.gain(m, fort, role, phys)
                k1, k2 = rang.get(man, 9), rang.get(fort, 9)
                cad = f"[[{man}]] : " + plus_vite(s0, f.cadence(m, [man], role))
                cmp = f"+{pc(gm)} de dégâts de sorts pour [[{man}]], +{pc(gf)} pour [[{fort}]]"
                serre = abs(T[man] - T[fort]) < .22
                if serre or k2 < k1 and gm > gf + .05:
                    s = f"Les deux se valent : fais celui que tes composants donnent. [[{man}]] rapporte plus si le combat dure ({cmp}), [[{fort}]] aide dès le premier sort et sur chaque coup."
                elif k1 < k2:
                    s = f"Mana d'abord. {cad}. " + (f"En chiffres : {cmp}." if gm > gf else f"[[{fort}]] multiplie ensuite des sorts qui partent souvent.")
                else:
                    s = f"{qui} d'abord : son sort coûte peu, il part déjà toutes les {nb(s0, 1)} s. En chiffres : {cmp}."
                Q.append([f"Mana ou {pw} ?", s])
            else:
                Q.append([f"Mana ou {pw} ?", f"{qui} : [[{m}]] lance déjà un sort toutes les {nb(s0, 1)} s. " + (f"Seuls {pc(p3.get(man, 0))} des bons joueurs lui mettent [[{man}]]." if n3 >= 300 else f"Garde [[{man}]] pour un autre porteur.")])
        # 3. vitesse ou dégâts
        vit = next((i for i in kit if i in VITESSE), None)
        gros = next((i for i in kit if i in ATTAQUE | PUISSANCE | {"DA_StrikersFlail"} and i not in ARMURE | RESMAG), None) or next((i for i in kit if i not in VITESSE), None)
        if vit and gros and not (lanceur and man in kit):
            a0, a1, c0, c1 = f.combat(m, [], role)[0], f.combat(m, [vit], role)[0], f.combat(m, [], role, 8)[0], f.combat(m, [vit], role, 8)[0]
            if rang[vit] < rang[gros]:
                Q.append(["Vitesse ou dégâts ?", f"Vitesse d'abord : avec [[{vit}]], +{pc(c1 / c0 - 1)} de coups en 8 s et +{pc(a1 / a0 - 1)} en {DUREE} s. Les dégâts de [[{gros}]] multiplient ensuite tous ces coups."])
            elif a1 / a0 - c1 / c0 < .05:
                x, y = p3.get(gros, 0), p3.get(vit, 0)
                Q.append(["Vitesse ou dégâts ?", f"[[{gros}]] d'abord" + (f" : {pc(x)} des bons joueurs finissent avec, contre {pc(y)} pour [[{vit}]]" if n3 >= 300 and x > y else "") + f". [[{vit}]] vient juste après : +{pc(a1 / a0 - 1)} de coups dès la première seconde."])
            else:
                Q.append(["Vitesse ou dégâts ?", f"[[{gros}]] d'abord, [[{vit}]] ensuite : la vitesse ne rapporte que si le combat dure ({pc(c1 / c0 - 1)} de coups en plus en 8 s, {pc(a1 / a0 - 1)} en {DUREE} s)."])
        # 4. réduire les résistances ou taper plus fort
        S, R, mot, det = (ARMURE, "ar", "d'armure", "physiques") if phys else (RESMAG, "mr", "de résistance magique", "magiques")
        g0, g1 = ((100 + x) / (100 + .7 * x) - 1 for x in self.res[R])
        brut = next((i for i in kit if i in (X("Deathblade", "InfinityEdge") if phys else X("RabadonsDeathcap", "JeweledGauntlet"))), None)
        qui = [(rang[i], i, r) for _, i, r, _ in l if i in S]
        titre = "Réduire l'armure ou plus d'attaque ?" if phys else "Réduire la résistance magique ou plus de puissance ?"
        if qui:
            k, i, r = min(qui)
            s = f"[[{i}]] enlève 30 % {mot} : +{pc(g0)} sur un tank du début, +{pc(g1)} sur un tank bien équipé, pour tous tes dégâts {det}. "
            autre = "" if len(qui) > 1 else " Un seul suffit, l'effet ne se cumule pas sur une même cible."
            if r == "c" and brut:
                s += (f"[[{brut}]] passe avant : au début, ça rapporte plus." if rang[brut] < k else f"Il passe avant [[{brut}]], car " + ("il donne aussi vitesse et critique." if phys and i == "DA_LastWhisper" else "il donne aussi de la puissance et profite aux autres."))
            elif r != "c":
                s += f"C'est [[{H[r]}]] qui s'en charge : garde les objets de dégâts purs pour [[{m}]]."
            Q.append([titre, s.strip() + (autre or " Le deuxième du plan ne sert que si ses porteurs tapent des cibles différentes : il n'est pas pressé.")])
        elif brut:
            i = tete(S) if phys else "DA_VoidStaff"
            Q.append([titre, f"Plus {'d’attaque' if phys else 'de puissance'} pour [[{m}]]. Mais prévois un [[{i}]] sur un porteur secondaire à partir du stage 4 : +{pc(g1)} sur les gros tanks, pour toute l'équipe."])
        # 5. survie ou dégâts, pour un carry au contact
        if self.U[m]["st"]["rg"] <= 2 and not role.startswith("Compétence"):
            sv, dg = [i for i in kit if i in SURVIE], [i for i in kit if i not in SURVIE and i not in TANK]
            if sv and dg:
                a = rang[sv[0]] < rang[dg[0]]
                Q.append(["Survie ou dégâts sur le carry ?", (f"Survie d'abord : [[{m}]] tape au contact, mort il ne fait rien. [[{sv[0]}]] avant [[{dg[0]}]]." if a else f"[[{dg[0]}]] d'abord, puis [[{sv[0]}]] : au début il tue avant d'être tué, plus tard il lui faut de quoi tenir.")])
            elif sv:
                Q.append(["Survie ou dégâts sur le carry ?", f"Survie : [[{m}]] est au contact et ses objets donnent déjà les deux. N'ajoute pas d'objet de dégâts pur."])
        # 6. brûlure et anti-soin
        br = [(rang[i], i, r) for _, i, r, _ in l if i in BRULE]
        if br:
            k, i, r = min(br)
            Q.append(["Qui met la brûlure et l'anti-soin ?", f"[[{i}]] sur [[{H[r]}]], ton objet n° {k}. N'en fais pas un deuxième : la brûlure ne se cumule pas."])
        else:
            # personne dans les trios : l'objet de brûlure le plus porté par l'équipe, sinon la cape sur un tank
            its = {x[0]: x for x in ctx["c"].get("its") or []}
            i = max(BRULE, key=lambda i: its.get(i, [0, 0])[1])
            u = its.get(i, [0, 0, 0, None])[3]
            u = u if u in self.U and u != m else None
            Q.append(["Qui met la brûlure et l'anti-soin ?", f"Personne dans les trois trios. Si tes composants le permettent, [[{i}]] sur " + (f"[[{u}]]" if u else "un tank secondaire" if i == "DA_SunfireCape" else "un porteur secondaire") + " à partir du stage 3 : utile contre les compos qui se soignent."])
        # 7. le second porteur : aider l'équipe ou lui-même
        if "d" in H and not self.est_tank(H["d"]):
            eq = [i for i in cles["d"] if i in BRULE | ARMURE | RESMAG]
            so = [i for i in cles["d"] if i not in eq]
            if eq and so and rang[eq[0]] < 9:
                Q.append([f"Et [[{H['d']}]] ?", f"D'abord ce qui sert à tout le monde : {self.liste(eq)}. Ensuite ses propres objets : {self.liste(so)}." if cles["d"][0] in eq else f"[[{cles['d'][0]}]] pour démarrer, puis {self.liste(eq)}, qui sert à toute l'équipe."])
        return Q

    def liste(self, l):
        l = [f"[[{x}]]" for x in l]
        return " et ".join([", ".join(l[:-1]), l[-1]]) if len(l) > 1 else l[0]

    def valeurs(self, ctx):
        """Pour chaque objet fabricable : [note 0 à 3, porteur, part]. 3 : dans le plan ; 2 : bon aussi ; 1 : dépanne ; 0 : à éviter"""
        o, H, ny = {}, ctx["H"], ctx["ny"]
        plan = {}
        for k, (_, i, r, _) in enumerate(ctx["l"]):
            plan.setdefault(i, (k, r))
        parts = {r: self.vus(u, 3, ny) for r, u in H.items()}
        for i in sorted(self.craft):
            best = (0, None, 0)
            for w, r in zip(POIDS, "ctd"):
                if r in H and parts[r][0] >= 200:
                    q = parts[r][1].get(i, 0)
                    if q * w > best[0]:
                        best = (q * w, r, q)
            if i in plan:
                r = plan[i][1]
                o[i] = [3, r, round(parts[r][1].get(i, 0), 2)]
            else:
                s = best[2]
                o[i] = [2 if s >= .15 else 1 if s >= .05 else 0, best[1], round(s, 2)]
        # un objet de tank ordinaire dépanne toujours, un objet de l'autre type de dégâts jamais
        for i, x in o.items():
            if x[0] == 0 and i in TANK and "t" in H:
                x[0], x[1] = 1, "t"
        return o

    def composants(self, ctx):
        """Composants à prendre au carrousel : ceux des prochains objets du plan d'abord. [composant, nombre, objets]"""
        s, q = collections.Counter(), collections.defaultdict(list)
        for k, (_, i, r, _) in enumerate(ctx["l"]):
            for x in self.I[i]["rec"]:
                s[x] += 1 / (1.6 + k)
                q[x].append(i)
        return [[x, len(q[x]), list(dict.fromkeys(q[x]))[:3]] for x, _ in s.most_common() if x in self.I][:8]

    def pieges(self, ctx, val):
        """Objets tentants qui mangent un composant très demandé par le plan : [objet, composant, à garder pour]"""
        d, pour = collections.Counter(), {}
        for k, (_, i, r, _) in enumerate(ctx["l"][:5]):
            for x in self.I[i]["rec"]:
                d[x] += 1
                pour.setdefault(x, i)
        out = []
        for i in self.craft:
            if val[i][0] == 0 and i not in TANK:
                k = max(self.I[i]["rec"], key=lambda x: d[x])
                if d[k] >= 1:
                    out.append((d[k] + sum(d[x] for x in self.I[i]["rec"]) * .3 + DEBUT.get(i, 1) * .2, i, k))
        return [[i, k, pour[k]] for _, i, k in sorted(out, key=lambda x: (-x[0], x[1]))[:3]]
