# Canard à quai

Application web installable (PWA) avec un colvert qui guette ton bus : tu choisis une ligne, une direction et un arrêt, et elle affiche
dans combien de temps arrive le prochain bus ou tram, en temps réel (compte à rebours à la seconde).
Deux onglets, Maison et Travail, pour voir tout ce qui part de là où tu es, d'un coup d'œil.

Deux réseaux, tous deux en open data (GTFS et GTFS-RT) : Fil Bleu (Tours Métropole, Licence Ouverte 2.0) et Rémi (Région Centre-Val de Loire, cars interurbains des départements 18, 28, 36, 37, 41 et 45, licence ODbL 1.0 : `data-remi.json` est une base dérivée, partagée ici sous la même licence).
Aucune clé d'API, aucun serveur : l'application interroge directement les flux temps réel depuis ton téléphone.

## Installer sur Android (10 minutes, gratuit)

1. Crée un compte sur github.com, puis un dépôt public (par exemple `filbleu`).
2. Envoie-y tout le contenu de ce dossier (bouton « Add file » puis « Upload files »).
   Pense à inclure le dossier `.github` (il est masqué sur certains systèmes ; sinon crée le fichier
   `.github/workflows/update-data.yml` à la main avec « Create new file »).
3. Dans le dépôt : Settings, Pages, « Deploy from a branch », branche `main`, dossier `/ (root)`.
   Après une minute, GitHub affiche l'adresse de ton application (`https://TON-PSEUDO.github.io/filbleu/`).
4. Ouvre cette adresse dans Chrome sur ton téléphone, menu ⋮, « Installer l'application »
   (ou « Ajouter à l'écran d'accueil »). L'icône apparaît comme une vraie appli.
5. Onglet Actions du dépôt : active les workflows si GitHub le propose, puis lance une fois
   « Mettre à jour les horaires » (Run workflow). Ensuite, les horaires se mettent à jour chaque nuit tout seuls.

Alternative sans compte GitHub : déposer le dossier sur https://app.netlify.com/drop. Ça marche,
mais les horaires ne se mettent pas à jour tout seuls (voir plus bas).

## Utilisation

- « + Trajet » : ligne, direction, arrêt, temps de marche (facultatif), Maison ou Travail.
- Avec un temps de marche, la carte indique « pars dans X min » et ignore les passages que tu ne peux plus attraper.
- Le chiffre en gros est le temps réel. Une pastille en pointillés ou la mention « Horaire prévu » signale
  un bus qui n'est pas encore en circulation : le flux de Fil Bleu ne suit que les trajets déjà partis,
  l'horaire théorique prend le relais pour ceux-là.
- L'onglet s'ouvre sur Maison le matin (avant 14 h) et sur Travail ensuite.
- Actualisation automatique toutes les 15 secondes (et à chaque retour sur l'appli).

## Fichiers

- `index.html`, `app.js` : l'interface. `core.js` : décodage du flux temps réel et calcul des passages.
- `data.json` (Fil Bleu) et `data-remi.json` (Rémi) : lignes, directions, arrêts et horaires prévus, généré par `build_data.py` à partir du GTFS.
- `.github/workflows/update-data.yml` : régénère les deux fichiers chaque nuit.
- `sw.js`, `manifest.webmanifest`, icônes : installation et ouverture sans réseau.

## Mise à jour manuelle des horaires

```
curl -L -o gtfs.zip "https://data.tours-metropole.fr/api/v2/catalog/datasets/horaires-temps-reel-gtfsrt-reseau-filbleu-tmvl/alternative_exports/filbleu_gtfszip"
mkdir gtfs && unzip gtfs.zip -d gtfs
python3 build_data.py gtfs data.json
```

L'appli affiche un bandeau si `data.json` est périmé ou ne correspond plus au réseau.

## Limites connues

- Les heures sont calculées avec le fuseau du téléphone : il doit être sur l'heure de Paris.
- Les perturbations (flux `service-alerts`) ne sont pas encore affichées.

## Petites animations

- Le canard avance vers le panneau d'arrêt à mesure que le bus approche (échelle : 15 minutes).
- Il se dandine en marchant, saute de joie sous une minute, court quand il faut partir, dort si le bus n'est pas encore parti, et est trempé sans réseau.
- Nouveau trajet : un œuf éclot. Suppression : la carte s'envole (« Bonne migration ! »), avec un bouton Annuler.
- Toucher le canard en haut à droite : coin-coin et, parfois, une phrase secrète.
- Un secret : cinq touches rapides sur le canard (en moins de 3 secondes).

Les animations sont désactivées si ton téléphone est réglé sur « réduire les animations ».

## Graphismes

Les visuels (canard en 8 poses, mare, panneau d'arrêt, logo) sont dans `assets/` au format SVG. `index.html` en reprend les poses ; la mare et le panneau sont chargés depuis `assets/`.
