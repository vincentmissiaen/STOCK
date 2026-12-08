const BASE = 'http://127.0.0.1:3000';
let failures = 0;

async function req(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function check(nom, cond, extra = '') {
  if (cond) console.log('✅', nom);
  else { failures++; console.log('❌', nom, extra); }
}

const locs = (await req('GET', '/api/localisations')).data;
const depot = locs.find((l) => l.type === 'depot');
const depotTiers = locs.find((l) => l.type === 'depot_tiers');
const client = locs.find((l) => l.type === 'client');
check('localisations de démo présentes', locs.length >= 4);

const art = (await req('POST', '/api/articles', { ref: 'TEST-CAF-01', ean: '9990001112223', marque: 'Test', modele: 'Cafetière', categorie: 'Petit électro', prix_achat: 50, prix_vente: 79 })).data;
check('création article', art && art.id > 0);

const dup = await req('POST', '/api/articles', { ref: 'TEST-CAF-01' });
check('ref unique rejetée (409)', dup.status === 409);

const entree = await req('POST', '/api/exemplaires', { article_id: art.id, numero_serie: 'SN-TEST-1', localisation_id: depot.id, operateur: 'testeur' });
check('entrée en stock (201)', entree.status === 201 && entree.data.etat === 'EN_STOCK', JSON.stringify(entree.data));

const resQR = await req('GET', '/api/scan/resolve?code=' + entree.data.code_unique);
check('scan QR retrouve l\'exemplaire', resQR.data.type === 'exemplaire' && resQR.data.exemplaire.numero_serie === 'SN-TEST-1');

const resEAN = await req('GET', '/api/scan/resolve?code=9990001112223');
check('scan EAN retombe sur l\'article/exemplaire en stock', resEAN.data.type === 'exemplaire' || resEAN.data.type === 'article');

const transfert = await req('POST', '/api/mouvements', { exemplaire_id: entree.data.id, type: 'TRANSFERT', vers_id: depotTiers.id, operateur: 'testeur' });
check('transfert vers dépôt tiers', transfert.status === 201 && transfert.data.localisation_id === depotTiers.id && transfert.data.etat === 'EN_STOCK', JSON.stringify(transfert.data));

const sortie = await req('POST', '/api/mouvements', { exemplaire_id: entree.data.id, type: 'SORTIE', vers_id: client.id, operateur: 'testeur' });
check('sortie chez le client', sortie.status === 201 && sortie.data.etat === 'CHEZ_CLIENT', JSON.stringify(sortie.data));

const sortieInvalide = await req('POST', '/api/mouvements', { exemplaire_id: entree.data.id, type: 'SORTIE', vers_id: client.id });
check('double sortie refusée (409)', sortieInvalide.status === 409);

const retour = await req('POST', '/api/mouvements', { exemplaire_id: entree.data.id, type: 'RETOUR', vers_id: depot.id });
check('retour en dépôt', retour.status === 201 && retour.data.etat === 'EN_STOCK' && retour.data.localisation_id === depot.id);

const recherche = await req('GET', '/api/exemplaires?search=SN-TEST-1');
check('recherche par n° de série', recherche.data.length === 1 && recherche.data[0].numero_serie === 'SN-TEST-1');

const fiche = await req('GET', '/api/exemplaires/' + entree.data.id);
check('fiche avec historique (4 mouvements)', fiche.data.historique.length === 4, 'reçu ' + fiche.data.historique.length);

const inv = await req('POST', '/api/inventaire/scan', { code: entree.data.code_unique, localisation_id: depot.id });
check('scan inventaire', inv.status === 200 && inv.data.attendu_ici === true, JSON.stringify(inv.data));
const rapport = (await req('GET', '/api/inventaire/rapport?localisation_id=' + depot.id)).data;
check('rapport inventaire cohérent', rapport.attendus.length >= 1 && rapport.manquants.length === rapport.attendus.length - rapport.attendus.filter((e) => e.scanne).length);

const etiquette = await req('GET', '/api/exemplaires/' + entree.data.id + '/etiquette');
check('étiquette QR générée', etiquette.status === 200 && String(etiquette.data.qr).startsWith('data:image/png'));

const dash = (await req('GET', '/api/dashboard')).data;
check('dashboard alimenté', Array.isArray(dash.parEtat) && Array.isArray(dash.recents) && dash.recents.length >= 4);

const hist = (await req('GET', '/api/mouvements?limit=50')).data;
check('historique global', hist.length >= 5 && ['ENTREE', 'TRANSFERT', 'SORTIE', 'RETOUR'].every((t) => hist.some((m) => m.type === t)));

const auto = await req('POST', '/api/exemplaires', { ref: 'BFL550MB0', marque: 'Bosch', modele: 'Micro-onde', numero_serie: 'SN-AUTO-1', localisation_id: depot.id });
check('entrée avec création auto de l\'article par référence', auto.status === 201 && auto.data.article.ref === 'BFL550MB0', JSON.stringify(auto.data).slice(0, 200));
const auto2 = await req('POST', '/api/exemplaires', { ref: 'BFL550MB0', numero_serie: 'SN-AUTO-2', localisation_id: depot.id });
check('2e exemplaire même référence réutilise l\'article', auto2.status === 201 && auto2.data.article_id === auto.data.article_id);
const autoEan = await req('POST', '/api/exemplaires', { ref: 'HBA572BB4', ean: '4242005038916', marque: 'Bosch', numero_serie: '202270156', localisation_id: depot.id });
check('entrée avec ref + EAN séparés', autoEan.status === 201 && autoEan.data.article.ean === '4242005038916' && autoEan.data.article.ref === 'HBA572BB4');
const resEAN2 = await req('GET', '/api/scan/resolve?code=4242005038916');
check('le scan de l\'EAN retrouve ensuite l\'article HBA572BB4', resEAN2.data.type === 'exemplaire' || (resEAN2.data.article && resEAN2.data.article.ref === 'HBA572BB4'));

const { DatabaseSync } = await import('node:sqlite');
const dbTest = new DatabaseSync(new URL('./data/stock.db', import.meta.url).pathname);
dbTest.exec("INSERT OR REPLACE INTO ean_cache (ean, marque, modele, categorie, suggestion_ref, source) VALUES ('4242005038916','BOSCH','Bosch HBA572BB4 Four encastrable','Cuisson','Bosch HBA572BB4 Four encastrable','test')");
const cacheHit = await req('GET', '/api/lookup/ean?code=4242005038916');
check('lookup EAN servi depuis le cache local', cacheHit.data.trouve === true && cacheHit.data.marque === 'BOSCH' && /cache/.test(cacheHit.data.source || ''), JSON.stringify(cacheHit.data));
const lookupInvalide = await req('GET', '/api/lookup/ean?code=ABC');
check('lookup EAN invalide rejeté proprement', lookupInvalide.data.trouve === false);
dbTest.close();

const sansSerie = await req('POST', '/api/exemplaires', { ref: 'HBA572BB4', localisation_id: depot.id });
check('entrée sans n° de série (auto-généré)', sansSerie.status === 201 && /^AUTO-/.test(sansSerie.data.numero_serie), JSON.stringify(sansSerie.data).slice(0, 150));

const index = await fetch(BASE + '/');
const html = await index.text();
check('page d\'accueil servie', index.status === 200 && html.includes('Stock Électro'));

console.log(failures === 0 ? '\n🎉 Tous les tests passent.' : `\n${failures} test(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
