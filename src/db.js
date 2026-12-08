const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const dataDir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'stock.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE,
  ean TEXT UNIQUE,
  marque TEXT DEFAULT '',
  modele TEXT DEFAULT '',
  categorie TEXT DEFAULT '',
  prix_achat REAL DEFAULT 0,
  prix_vente REAL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS localisations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('depot','depot_tiers','client')),
  adresse TEXT DEFAULT '',
  telephone TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS exemplaires (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER NOT NULL REFERENCES articles(id),
  numero_serie TEXT NOT NULL,
  code_unique TEXT NOT NULL UNIQUE,
  etat TEXT NOT NULL DEFAULT 'EN_STOCK' CHECK (etat IN ('EN_STOCK','CHEZ_CLIENT')),
  localisation_id INTEGER NOT NULL REFERENCES localisations(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exemplaires_article ON exemplaires(article_id);
CREATE INDEX IF NOT EXISTS idx_exemplaires_etat ON exemplaires(etat);
CREATE INDEX IF NOT EXISTS idx_exemplaires_localisation ON exemplaires(localisation_id);

CREATE TABLE IF NOT EXISTS mouvements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exemplaire_id INTEGER NOT NULL REFERENCES exemplaires(id),
  type TEXT NOT NULL CHECK (type IN ('ENTREE','TRANSFERT','SORTIE','RETOUR')),
  depuis_id INTEGER REFERENCES localisations(id),
  vers_id INTEGER REFERENCES localisations(id),
  operateur TEXT DEFAULT '',
  commentaire TEXT DEFAULT '',
  date TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mouvements_exemplaire ON mouvements(exemplaire_id);
CREATE INDEX IF NOT EXISTS idx_mouvements_date ON mouvements(date);

CREATE TABLE IF NOT EXISTS ean_cache (
  ean TEXT PRIMARY KEY,
  marque TEXT DEFAULT '',
  modele TEXT DEFAULT '',
  categorie TEXT DEFAULT '',
  suggestion_ref TEXT DEFAULT '',
  source TEXT DEFAULT '',
  date TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventaire_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  exemplaire_id INTEGER NOT NULL REFERENCES exemplaires(id),
  localisation_id INTEGER NOT NULL REFERENCES localisations(id),
  operateur TEXT DEFAULT '',
  date TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

db.transaction = (fn) => () => {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
};

module.exports = db;
