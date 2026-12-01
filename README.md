# Coin de Poche

Application web installable (PWA), *Le quotidien sans prise de bec*, avec Gustave le canard. Trois écrans :
- **Accueil** : une phrase de Gustave sur ta journée, le prochain départ de ton bus ou tram, et un résumé météo de tes trajets.
- **Bus** : tes trajets (ligne, direction, arrêt) en temps réel, avec les onglets Maison et Travail.
- **Météo** : la météo sur tes deux fenêtres de trajet seulement (matin et soir), avec des conseils d'habillage (parapluie, couches, verglas, nuit).

Deux réseaux, tous deux en open data (GTFS et GTFS-RT) : Fil Bleu (Tours Métropole, Licence Ouverte 2.0) et Rémi (Région Centre-Val de Loire, cars interurbains des départements 18, 28, 36, 37, 41 et 45, licence ODbL 1.0 : `data-remi.json` est une base dérivée, partagée ici sous la même licence).
La météo vient d'[Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Aucune clé d'API, aucun serveur : l'application interroge directement les flux depuis ton téléphone. Tes trajets et réglages restent dans ton navigateur.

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

## Gustave et les animations

- Gustave avance vers le panneau d'arrêt à mesure que le bus approche (échelle : 15 minutes) : il marche, saute de joie sous une minute, court quand il faut partir.
- Sur l'accueil, sa pose suit la priorité du kit graphique : pas de réseau, départ imminent, verglas, pluie, froid, chaleur, vent, nuit, matin, bureau, sourire. Chaque phrase de canard est suivie d'une explication.
- Nouveau trajet : un œuf éclot. Suppression : la carte s'envole, avec un bouton Annuler.
- Toucher Gustave : coin-coin (`assets/coin.mp3`) et, parfois, une phrase. Un secret : cinq touches rapides.

Les animations sont désactivées si ton téléphone est réglé sur « réduire les animations ».

## Graphismes

Kit « Coin de Poche » : poses de Gustave en WebP dans `gustave/` (21 poses, canevas commun 416 × 384, pieds alignés au sol), scènes et panneau d'arrêt dans `ui/`, pictogrammes de navigation et météo dans `ui/`, polices Balsamiq Sans et Nunito Sans dans `fonts/` (hébergées localement). Le choix des poses est centralisé dans `gustave.js` ; la météo (analyse et phrases) dans `weather.js`.
