# VC ascensionnelle · Ruthène Coach'in

Application web qui calcule la **vitesse critique ascensionnelle (VCasc, m/h)** et la **réserve D'asc (m)** à partir des fichiers `.fit` du test en côte 9 · 6 · 3 min, puis les **zones d'intensité** (modèle à 3 domaines) en vitesse ascensionnelle et en fréquence cardiaque.

## Fonctionnement

1. Un fichier `.fit` par effort (9, 6 et 3 min). Les fichiers sont lus dans le navigateur (SDK FIT officiel de Garmin, embarqué dans `vendor/fitsdk`).
2. Dans chaque fichier, l'appli retient la fenêtre de 9, 6 ou 3 min qui a le plus grand D+ (altitude barométrique lissée sur 7 s). Le D+ peut être corrigé à la main.
3. Régression linéaire D+ = VCasc × t + D'asc, avec erreurs-types et indicateur de qualité.
4. Zones : Z1 < 82 % VC (réglable), Z2 de 82 à 100 % VC, Z3 > VC.
5. Correction des zones selon la pente de la séance (équation de coût énergétique de Minetti et al., 2002).
6. Calibration FC facultative : séance 2 × 10 min à 80 % et 95 % de la VCasc.
7. Compte rendu PDF.

## Données

Stockées dans Supabase (tables `vc_athletes` et `vc_tests`, protégées par RLS : seul le compte connecté voit ses données). Les suppressions sont logiques (`deleted_at`). Export / import JSON de secours depuis la barre latérale.

## Références

- Lipková L. et al. (2025). Field-based tests for determining critical speed among runners and its practical application: a systematic review. *Front Sports Act Living*, 7:1520914.
- Hunter B. et al. (2024). The relationship between the moderate–heavy boundary and critical speed in running. *IJSPP*.
- Hingrand C. et al. (2023). Power is more relevant than ascensional speed to determine metabolic demand at different gradient slopes during running. *JSCR*, 37(11):2298-2301.
- Minetti A.E. et al. (2002). Energy cost of walking and running at extreme uphill and downhill slopes. *J Appl Physiol*, 93(3):1039-1046.

## Fichiers

- `index.html`, `css/app.css` : interface
- `js/engine.js` : moteur de calcul (indépendant de l'interface)
- `js/app.js` : application, `js/pdf.js` : compte rendu
- `vendor/` : Garmin FIT SDK (licence dans `vendor/fitsdk/LICENSE.txt`), Chart.js, jsPDF, supabase-js
