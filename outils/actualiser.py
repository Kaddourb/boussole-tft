"""Rafraîchit les données des trois versions (lancé chaque jour par GitHub).

Chaque version est préparée dans un dossier temporaire : site/ n'est modifié que si
ses données sont complètes. Une version en panne garde les siennes sans bloquer les autres.
Écrit ok=true/false et patch=true/false (nouveau patch) pour les étapes suivantes.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date

import alleger

ICI = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(os.path.dirname(ICI), "site")
EN_LIGNE = "https://kaddourb.github.io/boussole-tft"
VERSIONS = ("1", "2", "3")
DUREE_MAX = {"1": 600, "2": 600, "3": 1800}     # secondes ; la version 3 refait tous ses calculs


def sortie(**kv):
    lignes = "".join(f"{k}={str(v).lower()}\n" for k, v in kv.items())
    print(lignes, end="")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write(lignes)


def meta(v):
    return alleger.charger(os.path.join(SITE, v, "data", "data.js"))["meta"]


def telecharger(chemin, dest):
    req = urllib.request.Request(f"{EN_LIGNE}/{chemin}", headers={"User-Agent": "tft-comps-updater/1.0", "Cache-Control": "no-cache"})
    with urllib.request.urlopen(req, timeout=60) as r:
        contenu = r.read()
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, "wb") as f:
        f.write(contenu)


def reprendre(v):
    """Le dépôt ne reçoit les données qu'à chaque patch : celles du site en ligne sont souvent plus récentes.
    La version 3 en a besoin (elle repart des mesures de la veille), et une version en panne garde les siennes."""
    dossier = os.path.join(SITE, v, "data")
    with tempfile.TemporaryDirectory() as t:
        telecharger(f"{v}/data/data.js", os.path.join(t, "data.js"))
        if alleger.charger(os.path.join(t, "data.js"))["meta"]["date"] <= meta(v)["date"]:
            return
        for f in os.listdir(dossier):
            if f != "data.js":
                telecharger(f"{v}/data/{f}", os.path.join(t, f))
        with open(os.path.join(t, "images.js"), encoding="utf-8") as f:
            s = f.read()
        for p in json.loads(s[s.index("["):s.rindex("]") + 1]):
            if not os.path.exists(os.path.join(SITE, v, "img", p)):
                telecharger(f"{v}/img/{p}", os.path.join(SITE, v, "img", p))
        shutil.copytree(t, dossier, dirs_exist_ok=True)
    print(f"version {v} : données en ligne du {meta(v)['date']} reprises")


def recente(v):
    """À une simple publication, la version 3 ne refait pas ses calculs s'ils datent d'hier ou d'aujourd'hui."""
    return (v == "3" and os.environ.get("GITHUB_EVENT_NAME") == "push"
            and (date.today() - date.fromisoformat(meta(v)["date"])).days <= 1)


def preparer(v, tmp):
    t = os.path.join(tmp, v)
    shutil.copytree(os.path.join(ICI, v), t)
    shutil.copytree(os.path.join(SITE, v, "img"), os.path.join(t, "img"))
    if v != "1":     # si l'explorateur de MetaTFT ne répond pas, les mesures de la veille servent encore
        shutil.copytree(os.path.join(SITE, v, "data"), os.path.join(t, "data"))
    journal = os.path.join(tmp, v + ".log")
    try:
        with open(journal, "w", encoding="utf-8") as f:
            subprocess.run([sys.executable, "mettre_a_jour.py"], cwd=t, check=True, timeout=DUREE_MAX[v], stdout=f,
                           stderr=subprocess.STDOUT, env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"})
    finally:
        with open(journal, encoding="utf-8", errors="replace") as f:
            print(f"::group::Version {v}\n{f.read()}\n::endgroup::", flush=True)
    data = os.path.join(t, "data", "data.js")
    alleger.alleger(data)
    d = alleger.charger(data)
    n = (len(d["comps"]), len(d["units"]), sum(1 for c in d["comps"] if c.get("stats")))
    # la version 3 retire elle-même les compos qui se contredisent : elle peut en publier un peu moins
    if n[0] < (18 if v == "3" else 25) or n[1] < 50 or n[2] < (15 if v == "3" else 20):
        raise ValueError(f"données incomplètes : {n[0]} compos, {n[1]} champions, {n[2]} compos avec statistiques")
    return t, d["meta"]["patch"]


def main():
    patchs = {v: meta(v)["patch"] for v in VERSIONS}      # ceux du dépôt
    sures, pret = set(), {}                               # sures : versions dont site/ est au moins aussi récent que le site en ligne
    for v in VERSIONS:
        try:
            reprendre(v)
            sures.add(v)
        except urllib.error.HTTPError as e:
            if e.code == 404:                             # version pas encore en ligne
                sures.add(v)
            else:
                print(f"::warning::Version {v} : données en ligne illisibles ({e})")
        except Exception as e:
            print(f"::warning::Version {v} : données en ligne illisibles ({e})")
    with tempfile.TemporaryDirectory() as tmp:
        with ThreadPoolExecutor(len(VERSIONS)) as ex:
            taches = {v: ex.submit(preparer, v, tmp) for v in VERSIONS if not recente(v)}
        for v, x in taches.items():
            try:
                pret[v] = x.result()
            except Exception as e:  # source en panne ou qui a changé : cette version garde ses données
                print(f"::warning::Version {v} : mise à jour impossible, elle garde ses données : {e}")
        if "1" in pret:
            alleger.reporter_codes(os.path.join(pret["2"][0] if "2" in pret else os.path.join(SITE, "2"), "data", "data.js"),
                                   os.path.join(pret["1"][0], "data", "data.js"))
        for v, (t, _) in pret.items():
            for dossier in ("data", "img"):
                shutil.copytree(os.path.join(t, dossier), os.path.join(SITE, v, dossier), dirs_exist_ok=True)
    print("versions mises à jour : " + (", ".join(sorted(pret)) or "aucune"))
    sortie(ok=bool(pret) and all(v in pret or v in sures for v in VERSIONS), patch=any(patchs[v] != p for v, (_, p) in pret.items()))


if __name__ == "__main__":
    main()
