const crypto = require('crypto');
const db = require('./db');

const locs = [
  { nom: 'Dépôt principal', type: 'depot', adresse: '12 rue des Artisans', telephone: '' },
  { nom: 'Dépôt tiers LogiPro', type: 'depot_tiers', adresse: 'Zone industrielle Nord', telephone: '01 23 45 67 89' },
  { nom: 'Client — Mme Durant', type: 'client', adresse: '5 avenue des Lilas', telephone: '06 11 22 33 44' },
  { nom: 'Client — M. Bernard', type: 'client', adresse: '28 rue du Moulin', telephone: '06 55 66 77 88' },
];
const locIds = locs.map((l) => db.prepare('INSERT INTO localisations (nom, type, adresse, telephone) VALUES (?,?,?,?)').run(l.nom, l.type, l.adresse, l.telephone).lastInsertRowid);

const articles = [
  { ref: 'LL-9000', ean: '3017620422003', marque: 'Bosch', modele: 'Série 4 9kg', categorie: 'Lavage', prix_achat: 420, prix_vente: 549 },
  { ref: 'FRIGO-450', ean: '8711496521098', marque: 'Samsung', modele: 'NoFrost 450L', categorie: 'Froid', prix_achat: 380, prix_vente: 499 },
  { ref: 'FOUR-60', ean: '5901234123457', marque: 'Whirlpool', modele: 'Pyrolyse 60L', categorie: 'Cuisson', prix_achat: 310, prix_vente: 429 },
  { ref: 'LV-14', ean: '4015775871005', marque: 'LG', modele: '14 couverts', categorie: 'Lavage', prix_achat: 290, prix_vente: 399 },
];
const artIds = articles.map((a) => db.prepare(
  'INSERT INTO articles (ref, ean, marque, modele, categorie, prix_achat, prix_vente) VALUES (?,?,?,?,?,?,?)'
).run(a.ref, a.ean, a.marque, a.modele, a.categorie, a.prix_achat, a.prix_vente).lastInsertRowid);

function ajouterExemplaire(articleId, serie, locId, etat) {
  const code = 'EX-' + crypto.randomUUID();
  const id = db.prepare('INSERT INTO exemplaires (article_id, numero_serie, code_unique, etat, localisation_id) VALUES (?,?,?,?,?)')
    .run(articleId, serie, code, etat, locId).lastInsertRowid;
  return { id, code };
}

const e1 = ajouterExemplaire(artIds[0], 'SN-LL-001', locIds[0], 'EN_STOCK');
const e2 = ajouterExemplaire(artIds[0], 'SN-LL-002', locIds[1], 'EN_STOCK');
const e3 = ajouterExemplaire(artIds[1], 'SN-FR-101', locIds[0], 'EN_STOCK');
const e4 = ajouterExemplaire(artIds[2], 'SN-FO-201', locIds[2], 'CHEZ_CLIENT');
const e5 = ajouterExemplaire(artIds[3], 'SN-LV-301', locIds[0], 'EN_STOCK');

db.prepare('INSERT INTO mouvements (exemplaire_id, type, vers_id, operateur, commentaire) VALUES (?,?,?,?,?)').run(e1.id, 'ENTREE', locIds[0], 'démo', 'Réception fournisseur');
db.prepare('INSERT INTO mouvements (exemplaire_id, type, depuis_id, vers_id, operateur, commentaire) VALUES (?,?,?,?,?,?)').run(e2.id, 'TRANSFERT', locIds[0], locIds[1], 'démo', 'Stockage chez LogiPro');
db.prepare('INSERT INTO mouvements (exemplaire_id, type, vers_id, operateur, commentaire) VALUES (?,?,?,?,?)').run(e3.id, 'ENTREE', locIds[0], 'démo', 'Réception fournisseur');
db.prepare('INSERT INTO mouvements (exemplaire_id, type, depuis_id, vers_id, operateur, commentaire) VALUES (?,?,?,?,?,?)').run(e4.id, 'SORTIE', locIds[0], locIds[2], 'démo', 'Livraison client');
db.prepare('INSERT INTO mouvements (exemplaire_id, type, vers_id, operateur, commentaire) VALUES (?,?,?,?,?)').run(e5.id, 'ENTREE', locIds[0], 'démo', 'Réception fournisseur');

console.log('Données de démo créées :', locIds.length, 'localisations,', artIds.length, 'articles, 5 exemplaires.');
