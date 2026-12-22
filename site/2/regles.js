'use strict';
/* Règles chiffrées de TFT utilisées par le moteur et l'onglet Mémo.
   Fichier tenu à la main : les sites de stats ne publient pas ces tables dans leurs données.
   Vérifié le 22/12/2026 pour le patch 19.2 (table de TFTflow, notes de patch Riot). */
window.REGLES = {
  patch: '19.2', date: '2026-12-22',
  // chances (en %) de voir chaque coût dans une case du shop, selon le niveau
  odds: {
    2: [100, 0, 0, 0, 0], 3: [75, 25, 0, 0, 0], 4: [55, 30, 15, 0, 0], 5: [45, 33, 20, 2, 0], 6: [30, 40, 25, 5, 0],
    7: [16, 30, 43, 10, 1], 8: [15, 20, 32, 30, 3], 9: [10, 17, 25, 33, 15], 10: [5, 10, 20, 40, 25], 11: [1, 2, 12, 50, 35],
  },
  pool: {1: 30, 2: 25, 3: 18, 4: 10, 5: 9, 7: 9},                     // exemplaires de chaque unité
  xp: {3: 2, 4: 6, 5: 10, 6: 20, 7: 36, 8: 60, 9: 68, 10: 68},        // XP pour atteindre ce niveau
  degats: {2: 2, 3: 6, 4: 7, 5: 10, 6: 12, 7: 17},                    // + 1 par unité ennemie survivante
  augments: {Or: 65, Argent: 26, Prismatique: 9},                     // premier augment (2-1)
  // boutiques gratuites vues d'ici la prochaine grande décision : [niveau, nombre de boutiques]
  boutiques: {2: [[4, 3], [5, 4]], 3: [[6, 6]], 4: [[7, 2], [8, 4]]},
  jusqua: {2: '3-2', 3: '4-1', 4: '5-1'},
};
