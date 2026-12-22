"""Recopie les deux Boussoles locales vers site/ en version web.

À lancer sur le PC après avoir modifié une Boussole :  python outils/importer.py
Les dossiers d'origine sont seulement lus. Différences avec la version locale :
pas de bouton de mise à jour, pas de textes de guides recopiés (un lien suffit),
pas de référencement par les moteurs de recherche.
"""
import os
import re
import shutil

import alleger

ICI = os.path.dirname(os.path.abspath(__file__))
DEPOT = os.path.dirname(ICI)
PARENT = os.path.dirname(DEPOT)
VERSIONS = {"1": "Boussole TFT", "2": "Boussole TFT 2"}
FICHIERS = {"1": ["index.html", "style.css", "app.js"],
            "2": ["index.html", "style.css", "app.js", "moteur.js", "regles.js"]}
SCRIPTS = {"1": ["mettre_a_jour.py"], "2": ["mettre_a_jour.py", "analyse.py"]}

RIOT = ("<p>Projet de fan, gratuit et sans publicité. Boussole TFT n'est ni approuvé ni sponsorisé par Riot Games, "
        "et ne reflète pas ses opinions. Teamfight Tactics et ses images appartiennent à Riot Games, Inc.</p>")
ERREUR = "Les données n'ont pas pu être chargées. Recharge la page dans un moment."


def lire(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def ecrire(p, s):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(s)


def remplacer(s, motif, par, regex=False):
    """Un remplacement doit toucher un seul endroit : sinon l'original a changé, on s'arrête."""
    n = len(re.findall(motif, s, re.S)) if regex else s.count(motif)
    if n != 1:
        raise SystemExit(f"À revoir, {n} passage(s) trouvé(s) pour : {motif[:80]}")
    return re.sub(motif, lambda _: par, s, count=1, flags=re.S) if regex else s.replace(motif, par)


def page(s, v):
    autre = "2" if v == "1" else "1"
    s = remplacer(s, "<title>", '<meta name="robots" content="noindex, nofollow">\n<title>')
    s = remplacer(s, r'<div class="majw">.*?</div>',
                  f'<div class="majw"><a class="majb" href="../{autre}/" style="text-decoration:none">'
                  f'Voir la version {autre}</a></div>', True)
    s = remplacer(s, r'(?<=id="err" hidden>)[^<]*', ERREUR, True)
    s = remplacer(s, r"<p>Rien ne lit le jeu.*?</p>",
                  "<p>Rien ne lit le jeu : tu entres tes infos toi-même. Elles restent dans ton navigateur.</p>\n  "
                  + RIOT, True)
    return remplacer(s, '<script src="maj.js"></script>\n', "")


def code(s, v):
    s = remplacer(s, ", ['pro', 'Conseils de pros']", "")
    if v == "1":
        return remplacer(s, " : clique sur « Mettre à jour les données » pour récupérer le dernier patch.", ".")
    return remplacer(s, " jours : pense à mettre à jour.</b>", " jours.</b>")


def collecte(s):
    """Le robot en ligne s'annonce comme tel, au lieu de se présenter comme un navigateur."""
    s = remplacer(s, r'UA = \(".*?"\s*".*?"\)', 'UA = "tft-comps-updater/1.0"', True)
    return remplacer(s, r'    if origin:\n        headers\["Origin"\].*?\n        headers\["Referer"\].*?\n', "", True)


def main():
    for v, nom in VERSIONS.items():
        src, dst = os.path.join(PARENT, nom), os.path.join(DEPOT, "site", v)
        for f in FICHIERS[v]:
            s = lire(os.path.join(src, f))
            ecrire(os.path.join(dst, f), page(s, v) if f == "index.html" else code(s, v) if f == "app.js" else s)
        for f in SCRIPTS[v]:
            s = lire(os.path.join(src, f))
            ecrire(os.path.join(ICI, v, f), collecte(s) if f == "mettre_a_jour.py" else s)
        shutil.copytree(os.path.join(src, "img"), os.path.join(dst, "img"), dirs_exist_ok=True)
        shutil.copytree(os.path.join(src, "data"), os.path.join(dst, "data"), dirs_exist_ok=True)
        n = alleger.alleger(os.path.join(dst, "data", "data.js"))
        print(f"version {v} : {n} textes de guides retirés")


if __name__ == "__main__":
    main()
