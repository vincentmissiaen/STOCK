# ⚡ Stock Électro — Gestion de stock d'électroménager

Application web (utilisable sur téléphone via le navigateur) pour suivre les appareils électroménagers :
entrées en stock, transferts entre dépôts, sorties chez les clients, retours, inventaires — le tout par scan de QR code ou de code-barres EAN.

## Prérequis

- Node.js 22.5 ou supérieur (testé avec Node 22) — la base de données utilise le module `node:sqlite` intégré à Node, aucune compilation native ni Python requis

## Installation et lancement

```bash
cd stock-app
npm install
npm run seed    # données de démonstration (optionnel)
npm start       # lance le serveur
```

Puis ouvrir `http://localhost:3000` sur ordinateur, ou `http://<IP-du-serveur>:3000` depuis un téléphone sur le même réseau Wi-Fi.

Variables d'environnement : `PORT` (défaut 3000) et `HOST` (défaut 0.0.0.0).

## Utilisation

1. **Dépôts** : créer vos dépôts, dépôts tiers et clients.
2. **Articles** : créer les références produits (avec l'EAN/code-barres usine pour le scan fournisseur).
3. **Scanner > Entrée stock** : scanner l'EAN du carton fournisseur, saisir le n° de série → l'appareil entre en stock. Une étiquette QR unique est générée pour chaque exemplaire (bouton « Étiquette QR » → imprimer, à coller sur l'appareil).
4. **Scanner > Transfert / Sortie client / Retour** : scanner l'étiquette QR de l'appareil et choisir la destination.
5. **Exemplaires** : rechercher « où est cet appareil ? » par n° de série, référence, marque, état ou localisation.
6. **Inventaire** : choisir un dépôt, scanner chaque appareil présent → rapport des présents/manquants.
7. **Historique** : tous les mouvements horodatés.

## Scan caméra

Le scan utilise l'API native `BarcodeDetector` du navigateur (QR + EAN-13/EAN-8 + Code 128), disponible sur Chrome Android. Sur les autres navigateurs, la saisie manuelle du code reste disponible.

## Recherche EAN en ligne (remplissage automatique)

Lorsqu'un **EAN** (code-barres) est scanné en mode « Entrée stock », le serveur interroge automatiquement **plusieurs bases de données produit en ligne en cascade** (upcitemdb, Open Food Facts, Barcode Lookup) et pré-remplit **référence, marque et modèle** — il ne reste que le n° de série à saisir. Les résultats sont **mis en cache localement** : un EAN déjà cherché répond instantanément, même sans internet. Si tout échoue, la référence proposée est le n° EAN lui-même (modifiable). Sources personnalisables via la variable d'environnement `EAN_LOOKUP_SOURCES` (URL séparées par des virgules, `{EAN}` = code recherché).

## Structure

```
stock-app/
├── src/
│   ├── db.js        # schéma SQLite
│   ├── server.js    # API Express + serveur statique
│   └── seed.js      # données de démo
├── public/
│   ├── index.html   # interface (onglets)
│   ├── app.js       # logique front + scan caméra
│   └── style.css
└── data/stock.db    # base créée au lancement
```

## API (principaux endpoints)

| Méthode | Route | Rôle |
|---|---|---|
| GET/POST | `/api/articles` | Articles (références produits) |
| GET/POST | `/api/localisations` | Dépôts, dépôts tiers, clients |
| POST | `/api/exemplaires` | Entrée en stock (article + n° de série) |
| GET | `/api/exemplaires?search=&etat=&localisation_id=` | Recherche / liste |
| POST | `/api/mouvements` | Transfert, sortie client, retour |
| GET | `/api/scan/resolve?code=` | Résolution d'un code scanné |
| POST/GET | `/api/inventaire/scan`, `/api/inventaire/rapport` | Inventaire par dépôt |
| GET | `/api/exemplaires/:id/etiquette` | QR code imprimable |
| GET | `/api/dashboard` | Statistiques |
