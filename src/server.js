const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const db = require('./db');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));



function erreur(res, status, message) {
  return res.status(status).json({ erreur: message });
}

function exemplaireAvecDetails(row) {
  if (!row) return null;
  const article = db.prepare('SELECT * FROM articles WHERE id = ?').get(row.article_id);
  const localisation = db.prepare('SELECT * FROM localisations WHERE id = ?').get(row.localisation_id);
  return { ...row, article, localisation };
}

function localisations() {
  return db.prepare('SELECT * FROM localisations ORDER BY type, nom').all();
}

app.get('/api/localisations', (req, res) => {
  const { type } = req.query;
  const rows = type
    ? db.prepare('SELECT * FROM localisations WHERE type = ? ORDER BY nom').all(type)
    : localisations();
  res.json(rows);
});

app.post('/api/localisations', (req, res) => {
  const { nom, type, adresse = '', telephone = '' } = req.body || {};
  if (!nom || !['depot', 'depot_tiers', 'client'].includes(type)) {
    return erreur(res, 400, 'nom et type (depot, depot_tiers, client) requis');
  }
  try {
    const info = db.prepare('INSERT INTO localisations (nom, type, adresse, telephone) VALUES (?,?,?,?)')
      .run(nom, type, adresse, telephone);
    res.status(201).json(db.prepare('SELECT * FROM localisations WHERE id = ?').get(info.lastInsertRowid));
  } catch (e) {
    return erreur(res, 400, e.message);
  }
});

app.get('/api/articles', (req, res) => {
  const { search = '' } = req.query;
  const like = `%${search}%`;
  const rows = db.prepare(`
    SELECT a.*, (SELECT COUNT(*) FROM exemplaires e WHERE e.article_id = a.id) AS nb_exemplaires,
           (SELECT COUNT(*) FROM exemplaires e WHERE e.article_id = a.id AND e.etat = 'EN_STOCK') AS nb_en_stock
    FROM articles a
    WHERE a.ref LIKE ? OR a.ean LIKE ? OR a.marque LIKE ? OR a.modele LIKE ? OR a.categorie LIKE ?
    ORDER BY a.id DESC
  `).all(like, like, like, like, like);
  res.json(rows);
});

app.post('/api/articles', (req, res) => {
  const { ref, ean = null, marque = '', modele = '', categorie = '', prix_achat = 0, prix_vente = 0 } = req.body || {};
  if (!ref) return erreur(res, 400, 'La référence est requise');
  try {
    const info = db.prepare(
      'INSERT INTO articles (ref, ean, marque, modele, categorie, prix_achat, prix_vente) VALUES (?,?,?,?,?,?,?)'
    ).run(ref, ean || null, marque, modele, categorie, prix_achat || 0, prix_vente || 0);
    res.status(201).json(db.prepare('SELECT * FROM articles WHERE id = ?').get(info.lastInsertRowid));
  } catch (e) {
    if (e.errcode === 2067 || /UNIQUE constraint failed/.test(e.message)) return erreur(res, 409, 'Cette référence ou cet EAN existe déjà');
    return erreur(res, 400, e.message);
  }
});

app.get('/api/articles/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id);
  if (!a) return erreur(res, 404, 'Article introuvable');
  const exemplaires = db.prepare(`
    SELECT e.*, l.nom AS localisation_nom, l.type AS localisation_type
    FROM exemplaires e LEFT JOIN localisations l ON l.id = e.localisation_id
    WHERE e.article_id = ? ORDER BY e.id DESC
  `).all(a.id);
  res.json({ ...a, exemplaires });
});

function trouverExemplaireParCode(code) {
  const direct = db.prepare(`
    SELECT e.*, a.ref AS article_ref, a.marque, a.modele, l.nom AS localisation_nom, l.type AS localisation_type
    FROM exemplaires e
    JOIN articles a ON a.id = e.article_id
    LEFT JOIN localisations l ON l.id = e.localisation_id
    WHERE e.code_unique = ? OR e.numero_serie = ?
  `).get(code, code);
  if (direct) return { type: 'exemplaire', exemplaire: direct };
  const article = db.prepare('SELECT * FROM articles WHERE ean = ? OR ref = ?').get(code, code);
  if (article) {
    const dispo = db.prepare(`
      SELECT e.*, l.nom AS localisation_nom FROM exemplaires e
      LEFT JOIN localisations l ON l.id = e.localisation_id
      WHERE e.article_id = ? AND e.etat = 'EN_STOCK' ORDER BY e.id
    `).all(article.id);
    if (dispo.length === 1) return { type: 'exemplaire', exemplaire: { ...dispo[0], article_ref: article.ref, marque: article.marque, modele: article.modele } };
    return { type: 'article', article, candidats: dispo };
  }
  return { type: 'inconnu', code };
}

app.get('/api/scan/resolve', (req, res) => {
  const code = (req.query.code || '').trim();
  if (!code) return erreur(res, 400, 'code requis');
  res.json(trouverExemplaireParCode(code));
});

app.get('/api/exemplaires', (req, res) => {
  const { etat, localisation_id, search } = req.query;
  let sql = `
    SELECT e.*, a.ref AS article_ref, a.marque, a.modele, a.ean,
           l.nom AS localisation_nom, l.type AS localisation_type
    FROM exemplaires e
    JOIN articles a ON a.id = e.article_id
    LEFT JOIN localisations l ON l.id = e.localisation_id
    WHERE 1=1
  `;
  const params = [];
  if (etat) { sql += ' AND e.etat = ?'; params.push(etat); }
  if (localisation_id) { sql += ' AND e.localisation_id = ?'; params.push(localisation_id); }
  if (search) {
    sql += ' AND (e.numero_serie LIKE ? OR e.code_unique LIKE ? OR a.ref LIKE ? OR a.marque LIKE ? OR a.modele LIKE ?)';
    const like = `%${search}%`;
    params.push(like, like, like, like, like);
  }
  sql += ' ORDER BY e.updated_at DESC, e.id DESC';
  res.json(db.prepare(sql).all(...params));
});

app.get('/api/exemplaires/:id', (req, res) => {
  const e = db.prepare('SELECT * FROM exemplaires WHERE id = ?').get(req.params.id);
  if (!e) return erreur(res, 404, 'Exemplaire introuvable');
  const historique = db.prepare(`
    SELECT m.*, lf.nom AS depuis_nom, lt.nom AS vers_nom
    FROM mouvements m
    LEFT JOIN localisations lf ON lf.id = m.depuis_id
    LEFT JOIN localisations lt ON lt.id = m.vers_id
    WHERE m.exemplaire_id = ? ORDER BY m.date DESC, m.id DESC
  `).all(e.id);
  res.json({ ...exemplaireAvecDetails(e), historique });
});

app.post('/api/exemplaires', (req, res) => {
  const { article_id, ean, ref, marque = '', modele = '', numero_serie, localisation_id, operateur = '' } = req.body || {};
  const serieFournie = (numero_serie || '').trim();
  const serie = serieFournie || 'AUTO-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  let article = article_id ? db.prepare('SELECT * FROM articles WHERE id = ?').get(article_id) : null;
  if (!article && ean) article = db.prepare('SELECT * FROM articles WHERE ean = ?').get(ean);
  if (!article && ref) article = db.prepare('SELECT * FROM articles WHERE ref = ?').get(ref);
  if (!article && ref) {
    const code = ref.trim();
    if (!code) return erreur(res, 400, 'La référence ne peut pas être vide');
    const info = db.prepare('INSERT INTO articles (ref, ean, marque, modele) VALUES (?,?,?,?)').run(code, ean || null, marque, modele);
    article = db.prepare('SELECT * FROM articles WHERE id = ?').get(info.lastInsertRowid);
  }
  if (!article) return erreur(res, 404, 'Article inconnu : indiquez ref, ean ou article_id');
  const loc = db.prepare('SELECT * FROM localisations WHERE id = ?').get(localisation_id);
  if (!loc) return erreur(res, 400, 'localisation_id requis (dépôt de réception)');
  if (loc.type === 'client') return erreur(res, 400, 'Un exemplaire ne peut pas entrer directement chez un client');
  const codeUnique = 'EX-' + crypto.randomUUID();
  if (serieFournie) {
    const existe = db.prepare('SELECT id FROM exemplaires WHERE article_id = ? AND numero_serie = ?').get(article.id, serieFournie);
    if (existe) return erreur(res, 409, 'Un exemplaire existe déjà avec ce numéro de série pour cet article');
  }
  const trx = db.transaction(() => {
    const info = db.prepare(
      'INSERT INTO exemplaires (article_id, numero_serie, code_unique, etat, localisation_id) VALUES (?,?,?,?,?)'
    ).run(article.id, serie, codeUnique, 'EN_STOCK', loc.id);
    db.prepare(
      'INSERT INTO mouvements (exemplaire_id, type, vers_id, operateur, commentaire) VALUES (?,?,?,?,?)'
    ).run(info.lastInsertRowid, 'ENTREE', loc.id, operateur, 'Entrée en stock');
    return info.lastInsertRowid;
  });
  const id = trx();
  res.status(201).json(exemplaireAvecDetails(db.prepare('SELECT * FROM exemplaires WHERE id = ?').get(id)));
});

app.post('/api/mouvements', (req, res) => {
  const { exemplaire_id, type, vers_id, operateur = '', commentaire = '' } = req.body || {};
  if (!['TRANSFERT', 'SORTIE', 'RETOUR'].includes(type)) {
    return erreur(res, 400, 'type doit être TRANSFERT, SORTIE ou RETOUR');
  }
  const ex = db.prepare('SELECT * FROM exemplaires WHERE id = ?').get(exemplaire_id);
  if (!ex) return erreur(res, 404, 'Exemplaire introuvable');
  const vers = db.prepare('SELECT * FROM localisations WHERE id = ?').get(vers_id);
  if (!vers) return erreur(res, 400, 'vers_id requis');

  if (type === 'TRANSFERT' && ex.etat !== 'EN_STOCK') return erreur(res, 409, 'Seul un exemplaire en stock peut être transféré');
  if (type === 'SORTIE') {
    if (ex.etat !== 'EN_STOCK') return erreur(res, 409, 'Cet exemplaire n\'est pas en stock');
    if (vers.type !== 'client') return erreur(res, 400, 'Une sortie se fait vers un client');
  }
  if (type === 'RETOUR') {
    if (ex.etat !== 'CHEZ_CLIENT') return erreur(res, 409, 'Seul un exemplaire chez un client peut revenir');
    if (vers.type === 'client') return erreur(res, 400, 'Un retour se fait vers un dépôt');
  }

  const nouvelEtat = type === 'SORTIE' ? 'CHEZ_CLIENT' : 'EN_STOCK';
  const trx = db.transaction(() => {
    db.prepare(
      'INSERT INTO mouvements (exemplaire_id, type, depuis_id, vers_id, operateur, commentaire) VALUES (?,?,?,?,?,?)'
    ).run(ex.id, type, ex.localisation_id, vers.id, operateur, commentaire);
    db.prepare('UPDATE exemplaires SET etat = ?, localisation_id = ?, updated_at = datetime(\'now\') WHERE id = ?')
      .run(nouvelEtat, vers.id, ex.id);
  });
  trx();
  res.status(201).json(exemplaireAvecDetails(db.prepare('SELECT * FROM exemplaires WHERE id = ?').get(ex.id)));
});

app.get('/api/mouvements', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '100', 10), 500);
  const rows = db.prepare(`
    SELECT m.*, e.numero_serie, e.code_unique, a.ref AS article_ref, a.marque, a.modele,
           lf.nom AS depuis_nom, lt.nom AS vers_nom
    FROM mouvements m
    JOIN exemplaires e ON e.id = m.exemplaire_id
    JOIN articles a ON a.id = e.article_id
    LEFT JOIN localisations lf ON lf.id = m.depuis_id
    LEFT JOIN localisations lt ON lt.id = m.vers_id
    ORDER BY m.date DESC, m.id DESC LIMIT ?
  `).all(limit);
  res.json(rows);
});

app.post('/api/inventaire/scan', (req, res) => {
  const { code, localisation_id, operateur = '' } = req.body || {};
  if (!code || !localisation_id) return erreur(res, 400, 'code et localisation_id requis');
  const loc = db.prepare('SELECT * FROM localisations WHERE id = ?').get(localisation_id);
  if (!loc || loc.type === 'client') return erreur(res, 400, 'Choisissez un dépôt ou dépôt tiers');
  const trouve = trouverExemplaireParCode(code);
  if (trouve.type !== 'exemplaire') return erreur(res, 404, 'Aucun exemplaire trouvé avec ce code');
  const ex = trouve.exemplaire;
  const attendu = ex.etat === 'EN_STOCK' && ex.localisation_id === Number(localisation_id);
  db.prepare('INSERT INTO inventaire_scans (exemplaire_id, localisation_id, operateur) VALUES (?,?,?)')
    .run(ex.id, localisation_id, operateur);
  res.json({ exemplaire: ex, attendu_ici: attendu });
});

app.get('/api/inventaire/rapport', (req, res) => {
  const { localisation_id } = req.query;
  if (!localisation_id) return erreur(res, 400, 'localisation_id requis');
  const attendus = db.prepare(`
    SELECT e.*, a.ref AS article_ref, a.marque, a.modele
    FROM exemplaires e JOIN articles a ON a.id = e.article_id
    WHERE e.etat = 'EN_STOCK' AND e.localisation_id = ?
  `).all(localisation_id);
  const scannes = db.prepare(`
    SELECT DISTINCT i.exemplaire_id, MAX(i.date) AS dernier_scan, MAX(i.operateur) AS operateur
    FROM inventaire_scans i WHERE i.localisation_id = ? GROUP BY i.exemplaire_id
  `).all(localisation_id);
  const scannesIds = new Set(scannes.map(s => s.exemplaire_id));
  res.json({
    localisation_id: Number(localisation_id),
    attendus: attendus.map(e => ({ ...e, scanne: scannesIds.has(e.id) })),
    manquants: attendus.filter(e => !scannesIds.has(e.id)),
    inattendus: scannes.filter(s => !attendus.some(e => e.id === s.exemplaire_id))
  });
});

app.get('/api/dashboard', (req, res) => {
  const parEtat = db.prepare('SELECT etat, COUNT(*) AS nb FROM exemplaires GROUP BY etat').all();
  const parLocalisation = db.prepare(`
    SELECT l.id, l.nom, l.type, COUNT(e.id) AS nb
    FROM localisations l LEFT JOIN exemplaires e ON e.localisation_id = l.id AND e.etat = 'EN_STOCK'
    GROUP BY l.id ORDER BY l.type, l.nom
  `).all();
  const parCategorie = db.prepare(`
    SELECT a.categorie, COUNT(e.id) AS nb_en_stock
    FROM articles a LEFT JOIN exemplaires e ON e.article_id = a.id AND e.etat = 'EN_STOCK'
    GROUP BY a.categorie
  `).all();
  const recents = db.prepare(`
    SELECT m.*, e.numero_serie, a.ref AS article_ref, a.marque, a.modele,
           lf.nom AS depuis_nom, lt.nom AS vers_nom
    FROM mouvements m
    JOIN exemplaires e ON e.id = m.exemplaire_id
    JOIN articles a ON a.id = e.article_id
    LEFT JOIN localisations lf ON lf.id = m.depuis_id
    LEFT JOIN localisations lt ON lt.id = m.vers_id
    ORDER BY m.date DESC, m.id DESC LIMIT 10
  `).all();
  res.json({ parEtat, parLocalisation, parCategorie, recents });
});

function sourcesEanPour(code) {
  const persos = (process.env.EAN_LOOKUP_SOURCES || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (persos.length) return persos;
  const defaut = [
    'https://world.openfoodfacts.org/api/v2/product/{EAN}.json',
    'https://world.openproductsfacts.org/api/v1/product/{EAN}.json',
    'https://api.openbeautyfacts.org/api/v1/product/{EAN}.json',
  ];
  if (/^\d{12}$/.test(code)) defaut.unshift('https://api.upcitemdb.com/prod/trial/lookup?upc={EAN}');
  return defaut;
}

function normaliserSourceEan(url, j) {
  if (/openfoodfacts|openproductsfacts|openbeautyfacts/.test(url)) {
    if (j.status !== 1 || !j.product) return null;
    const p = j.product;
    return {
      marque: p.brands || '',
      modele: p.product_name || '',
      categorie: Array.isArray(p.categories_tags) ? p.categories_tags.join(' > ') : '',
    };
  }
  const item = Array.isArray(j.items) && j.items[0];
  if (!item) return null;
  return {
    marque: item.brand || '',
    modele: item.title || '',
    categorie: (Array.isArray(item.category) ? item.category.join(' > ') : item.category) || '',
  };
}

app.get('/api/lookup/ean', async (req, res) => {
  const code = (req.query.code || '').trim();
  if (!/^\d{8,14}$/.test(code)) return res.json({ trouve: false });

  const enCache = db.prepare('SELECT * FROM ean_cache WHERE ean = ?').get(code);
  if (enCache) {
    return res.json({ trouve: true, marque: enCache.marque, modele: enCache.modele, categorie: enCache.categorie, suggestionRef: enCache.suggestion_ref, source: enCache.source + ' (cache)' });
  }

  const sources = sourcesEanPour(code);
  for (const tpl of sources) {
    const url = tpl.replace('{EAN}', code);
    for (let tentative = 0; tentative < 2; tentative++) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 5000);
        const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'stock-app/1.0', Accept: 'application/json' } });
        clearTimeout(timer);
        if (r.status === 429 && tentative === 0) {
          await new Promise((ok) => setTimeout(ok, 2000));
          continue;
        }
        if (!r.ok) break;
        const j = await r.json();
        const n = normaliserSourceEan(url, j);
        if (!n || (!n.marque && !n.modele)) break;
        const suggestionRef = (n.modele || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        const source = new URL(url).hostname;
        db.prepare('INSERT OR REPLACE INTO ean_cache (ean, marque, modele, categorie, suggestion_ref, source) VALUES (?,?,?,?,?,?)')
          .run(code, n.marque, n.modele, n.categorie, suggestionRef, source);
        return res.json({ trouve: true, marque: n.marque, modele: n.modele, categorie: n.categorie, suggestionRef, source });
      } catch (e) {
        break;
      }
    }
  }
  res.json({ trouve: false });
});

app.get('/api/exemplaires/:id/etiquette', async (req, res) => {
  const e = db.prepare('SELECT * FROM exemplaires WHERE id = ?').get(req.params.id);
  if (!e) return erreur(res, 404, 'Exemplaire introuvable');
  const article = db.prepare('SELECT * FROM articles WHERE id = ?').get(e.article_id);
  const qr = await QRCode.toDataURL(e.code_unique, { margin: 1, width: 300 });
  res.json({ code_unique: e.code_unique, numero_serie: e.numero_serie, article, qr });
});

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log(`Application disponible sur http://${HOST}:${PORT}`);
});
