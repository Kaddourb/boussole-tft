"""Rafraîchit les données des deux versions (lancé chaque jour par GitHub).

Tout se passe dans un dossier temporaire : site/ n'est modifié que si les deux
versions ont des données complètes. Sinon le site garde ce qu'il a déjà.
Écrit ok=true/false et patch=true/false (nouveau patch) pour les étapes suivantes.
"""
import os
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

import alleger

ICI = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(os.path.dirname(ICI), "site")


def sortie(**kv):
    lignes = "".join(f"{k}={str(v).lower()}\n" for k, v in kv.items())
    print(lignes, end="")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write(lignes)


def preparer(v, tmp):
    t = os.path.join(tmp, v)
    shutil.copytree(os.path.join(ICI, v), t)
    shutil.copytree(os.path.join(SITE, v, "img"), os.path.join(t, "img"))
    if v == "2":     # si l'explorateur de MetaTFT ne répond pas, les mesures d'emblèmes de la veille servent encore
        os.makedirs(os.path.join(t, "data"), exist_ok=True)
        shutil.copy(os.path.join(SITE, v, "data", "data.js"), os.path.join(t, "data", "data.js"))
    subprocess.run([sys.executable, "mettre_a_jour.py"], cwd=t, check=True, timeout=420)
    data = os.path.join(t, "data", "data.js")
    alleger.alleger(data)
    d = alleger.charger(data)
    n = (len(d["comps"]), len(d["units"]), sum(1 for c in d["comps"] if c.get("stats")))
    if n[0] < 25 or n[1] < 50 or n[2] < 20:
        raise ValueError(f"données incomplètes : {n[0]} compos, {n[1]} champions, {n[2]} compos avec statistiques")
    return t, d["meta"]["patch"]


def main():
    with tempfile.TemporaryDirectory() as tmp:
        try:
            with ThreadPoolExecutor(2) as ex:
                pret = dict(zip(("1", "2"), ex.map(lambda v: preparer(v, tmp), ("1", "2"))))
        except Exception as e:  # source en panne ou qui a changé : on garde l'ancienne version
            print(f"::warning::Mise à jour impossible, le site garde ses données : {e}")
            return sortie(ok=False, patch=False)
        patch = any(alleger.charger(os.path.join(SITE, v, "data", "data.js"))["meta"]["patch"] != p
                    for v, (_, p) in pret.items())
        alleger.reporter_codes(*(os.path.join(pret[v][0], "data", "data.js") for v in ("2", "1")))
        for v, (t, _) in pret.items():
            for dossier in ("data", "img"):
                shutil.copytree(os.path.join(t, dossier), os.path.join(SITE, v, dossier), dirs_exist_ok=True)
        sortie(ok=True, patch=patch)


if __name__ == "__main__":
    main()
