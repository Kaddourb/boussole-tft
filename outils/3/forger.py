"""Boussole TFT 3 : de la donnée brute à mes compos.

Enchaîne les étapes de la méthode, dans l'ordre :
  1. fabrique.py  mesure la force de chaque unité, trait, étoile, association et objet, imagine des
                  plateaux, va vérifier s'ils existent dans de vraies parties, corrige, recommence ;
  2. compos.py    garde les meilleurs, décide comment ils se jouent (reroll, niveau 8 ou 9 rapide) d'après
                  economie.py, écarte ce qui n'est pas faisable, construit un chemin du niveau 4 au
                  niveau 10, puis cherche les meilleurs objets de chaque porteur ;
  3. analyse.py   mesure à qui profite chaque emblème et chaque paire d'emblèmes ;
  4. combat.py    règle le simulateur sur les vrais taux de victoire des débuts de partie ;
  5. exporter.py  écrit tout ce dont la page a besoin.
Aucune compo de site n'entre ici : seulement des résultats de parties.
"""
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import analyse
import combat
import compos
import economie
import exporter
import fabrique
import ordre
from fabrique import moy

FILS = 8                 # lectures en parallèle, au plus
PARTIES_MIN = 150000     # en dessous (patch du jour), les mesures ne tiennent pas


class Lecteur:
    """Explorateur public de MetaTFT, sans jamais relire deux fois la même chose"""
    def __init__(self, lire, fils=FILS):
        self.lire, self.memo, self.n, self.v = lire, {}, 0, threading.Semaphore(fils)

    def __call__(self, quoi, filtres="", rang=None, jours=None):
        cle = quoi, filtres, rang, jours
        if cle not in self.memo:
            with self.v:
                self.memo[cle] = self.lire(quoi, filtres, rang, jours)
                self.n += 1
        return self.memo[cle]


def porteurs(demander, units, mini=.004):
    """Unités qui finissent souvent avec trois objets, de la plus jouée à la moins jouée"""
    total = moy(demander("total")[0]["placement_count"])[0]
    c = {}
    for r in demander("unit_tier_numitems_unique"):
        u, _, z = (r["unit_tier_numitems_unique"] or "").rpartition("-")
        if u in units and z.startswith("1_") and z.endswith("_3"):
            c[u] = c.get(u, 0) + moy(r["placement_count"])[0]
    return [u for u, n in sorted(c.items(), key=lambda x: -x[1]) if n / max(1, total) >= mini], total


def simulateur(J, lk, details, log):
    """Règle le simulateur sur 3/4 des plateaux réels, note sa fiabilité sur le quart restant"""
    A = combat.Arene(J, lk)
    R = combat.Reglage(A, combat.debuts(J, details, 150), 1, (3.0, 6.0), 2400)
    R.regle(6)
    fiab = {str(L): round(float(x[0]), 2) for L, x in R.controle().items()}
    log("     simulateur seul, sur des plateaux jamais vus (1 = parfait), du niveau 4 au niveau 7 : " + ", ".join(f"{v:.2f}".replace(".", ",") for v in fiab.values()))
    return combat.exporter(A, R, fiab), combat.etoiles(A, combat.debuts(J, details, 100)), combat.Essais(A, R)


def etoile_portee(bib, A, J):
    """Étoiles d'un porteur dans la meilleure de mes compos où il porte ses objets : ses objets se lisent à ce niveau-là"""
    t = {}
    for c in bib.cs:
        for i in bib.porteurs(c)[:4]:
            e = c["etoiles"].get(i) or bib.etoile(c, i)
            t.setdefault(i, 3 if i in c["cibles"] else 2 if e[0] + e[1] >= (.7 if J.cost[i] == 5 else .5) else 1)
    return lambda u: max(2 if J.U[u]["cost"] <= 4 else 1, t.get(J.ui[u]) or max(1, min(3, round(float(A.etoile[8][1][J.ui[u]])))))


def passeurs(c):
    """niveau -> qui porte les objets du premier carry, tel que l'ordre des objets le conseille (rien : la tête d'affiche elle-même)"""
    q, t = next(u for u, r in c["ord"]["h"] if r == "c"), c["ord"]["tmp"].get("c")
    por = {}
    for L, (b, *_) in sorted(c["prog"]["moi"].items(), key=lambda x: int(x[0])):
        if q in b:                                # dit une fois, au niveau où il arrive
            return {**por, L: q} if por and q != c["main"] else por
        if t in b:
            por[L] = t
    return por


def forger(lk, units, traits, items, details, lire, aug_tiers, avant, meta, log):
    """avant : poids.json de la dernière mise à jour (point de départ du modèle, photos de la méta)"""
    t0, dem = time.time(), Lecteur(lire)
    log("4/7  Force de chaque élément, plateaux imaginés puis vérifiés (le plus long)…")
    port, total = porteurs(dem, units)
    if total < PARTIES_MIN:
        raise ValueError(f"seulement {total} plateaux depuis le dernier patch")
    fab = {u for u, x in units.items()               # unités qui créent des emblèmes en combat (Smeech)
           if "emblème" in "".join(str(s[1]) for s in (x.get("ab") or {}).get("desc") or [] if len(s) > 1).lower()}
    brut = analyse.Emblemes(details, units, traits, items, fab)
    seuils = {t: bp for t, bp in brut.bp.items() if bp}      # certains paliers manquent dans les fichiers du jeu
    J = fabrique.Jeu(units, traits, items, seuils)
    A, m, B, O, carrys, bilan = fabrique.boucle(J, dem, port, fabrique.Modele.charger(avant.get("poids")), fils=FILS, log=log)
    log(f"     {len(B)} plateaux réels analysés, {dem.n} lectures, {time.time() - t0:.0f} s")

    log("5/7  Mes compos, du niveau 4 au niveau 10, et leurs objets…")
    E = fabrique.Debut(J, details)
    bib = compos.Bibliotheque(J, A, E, O, carrys, dem, details, FILS, log, lignes=B, avant=avant.get("compos"))
    ps = {J.UL[i] for x in bib.cs for i in [x["h"], x["q"], *x["aussi"]] + bib.porteurs(x)[:4]} | set(carrys)
    ob = compos.Objets(J, dem, sorted(ps), etoile_portee(bib, A, J), FILS)
    log(f"     {len(bib.cs)} compos, {len(ps)} porteurs, {time.time() - t0:.0f} s")

    log("6/7  Emblèmes, ouvertures et simulateur de combats…")
    uidx = {u: i for i, u in enumerate(sorted(units))}
    choix, valeurs, embl = None, None, brut
    dons = [(t, k) for t, nb in analyse.traits_a_recompenses(traits) for k in range(2, nb + 1)]
    with ThreadPoolExecutor(1) as ex:                # le simulateur calcule pendant que les emblèmes se lisent
        sim = ex.submit(simulateur, J, lk, details, log)
        try:
            tri = analyse.Choix(dem, brut, units, traits, items, {u for u in ps if not J.tank[J.ui[u]]}, fab, FILS)
            choix = tri.exporter(uidx)
            dons = [tuple(x) for x in choix["fabrique"]]
            embl = analyse.Emblemes(details, units, traits, items, fab, dons)
            valeurs = analyse.Plateaux(details, embl, dem, tri.filtre, dons).exporter(uidx)
        except Exception as e:
            choix = choix or avant.get("choix")
            valeurs = valeurs or avant.get("valeurs")
            log(f"     ! emblèmes : {e} ; mesures précédentes gardées" if choix else f"     ! emblèmes : {e} ; paliers seuls")
        try:
            arene, etoiles, essais = sim.result()
        except Exception as e:
            arene, etoiles, essais = avant.get("arene"), avant.get("etoiles") or {}, None
            log(f"     ! simulateur : {e}" + (" ; réglage précédent gardé" if arene else ""))
    x = exporter.Export(bib, ob, details, dem, aug_tiers, {k: embl.pour_compo(k).get("port") for k in details}, dons, fab, FILS)
    cs, deb = x.compos(), analyse.Debuts(details, units, traits)
    log("     objets : dans quel ordre les fabriquer, avec des combats simulés sur chaque chemin…")
    try:
        Or = ordre.Ordre(lk, units, items, dem, False, FILS, essais)
        ordres = Or.tous(cs)
        if Or.echecs > len(Or.memo) / 4:
            raise RuntimeError(f"{Or.echecs} lectures ont échoué")
        for c in cs:
            if c["id"] in ordres:
                c["ord"] = ordres[c["id"]]
                c["por"] = passeurs(c)
        log(f"     ordre des objets : {len(ordres)} compos, {time.time() - t0:.0f} s")
    except Exception as e:
        log(f"     ! ordre des objets : {e}")
    # dernier contrôle, comme un joueur : une compo qui se contredit n'est pas publiée
    fautes = {c["id"]: economie.controler(c, J) for c in cs}
    for c in cs:
        for f in fautes[c["id"]]:
            log(f"     ! {c['title']} écartée, {f}")
    if sum(not f for f in fautes.values()) < 12:
        raise ValueError("trop de compos incohérentes")
    log(f"     contrôle des règles du jeu : {sum(not f for f in fautes.values())} compos sur {len(cs)} sans contradiction")
    bib.cs = [b for b, c in zip(bib.cs, cs) if not fautes[c["id"]]]
    cs = [c for c in cs if not fautes[c["id"]]]
    forces = x.meta()
    objets, trios = x.objets()
    histo = exporter.historique(avant.get("histo"), meta["date"], meta["patch"], forces, cs)
    cix = sorted({c["cl"] for c in cs if c["cl"] is not None})
    debuts = {"uix": sorted(units), "cix": cix, "boards": deb.bruts(uidx, {c: i for i, c in enumerate(cix)}),
              "n": sum(r[3] for r in deb.rows if r[1] <= 5), "moy": deb.moyennes((4, 5, 6, 7))}
    page = {"comps": cs, "openers": x.ouvertures(deb), "debuts": debuts, "emblemes": {**embl.exporter(uidx), "plateaux": x.plateaux(uidx)},
            "plans": bib.eco.exporter(), "objets": objets, "trios": trios, "etoiles": etoiles, "forces": forces, "histo": histo}
    if choix:
        page["choix"] = choix
    if valeurs:
        page["valeurs"] = valeurs
    garde = {"compos": [[J.UL[c["h"]], c["L0"], [J.UL[i] for i in c["niv"][c["L0"]]]] for c in bib.cs], "set": meta["set"], "patch": meta["patch"], "poids": m.sauver(), "histo": histo, "choix": choix, "valeurs": valeurs, "arene": arene, "etoiles": etoiles}
    log(f"     {len(page['openers'])} ouvertures, {dem.n} lectures en tout, {time.time() - t0:.0f} s")
    return page, {"forge": x.tables(), "combat": arene}, garde, {"lignes": len(B), "bilan": bilan, "niv": {str(L): round(a, 2) for L, a in bib.bas.items() if 7 <= L <= 10}, "fiab": {str(L): round(v, 2) for L, v in E.fiabilite().items()}}


def lire_poids(chemin, set_key):
    try:
        with open(chemin, encoding="utf-8") as f:
            d = json.load(f)
        return d if d.get("set") == set_key else {}
    except (OSError, ValueError):
        return {}
