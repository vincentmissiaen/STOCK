const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.erreur || `Erreur ${res.status}`);
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function badgeEtat(etat) {
  return etat === 'CHEZ_CLIENT'
    ? '<span class="badge client">Chez client</span>'
    : '<span class="badge">En stock</span>';
}

function fermerModal() { $('#modal').classList.add('hidden'); $('#modal-content').innerHTML = ''; }
function ouvrirModal(html) { $('#modal-content').innerHTML = html; $('#modal').classList.remove('hidden'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') fermerModal(); });

let scanMode = 'ENTREE';
let localisationsCache = [];

async function chargerLocalisations() {
  localisationsCache = await api('/api/localisations');
  for (const sel of ['#ex-loc', '#inv-loc']) {
    const el = $(sel);
    const garder = el.value;
    el.innerHTML = sel === '#ex-loc' ? '<option value="">Toutes les localisations</option>' : '<option value="">Choisir un dépôt…</option>';
    for (const l of localisationsCache) {
      const label = { depot: '🏭', depot_tiers: '🚚', client: '👤' }[l.type] + ' ' + l.nom;
      el.innerHTML += `<option value="${l.id}">${esc(label)}</option>`;
    }
    el.value = garder;
  }
}

$$('#tabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('#tabs button').forEach((b) => b.classList.remove('active'));
    $$('.tab').forEach((t) => t.classList.remove('active'));
    btn.classList.add('active');
    $('#tab-' + btn.dataset.tab).classList.add('active');
    stopCamera();
    const loaders = {
      dashboard: chargerDashboard,
      scanner: () => {},
      exemplaires: chargerExemplaires,
      articles: chargerArticles,
      historique: chargerHistorique,
      inventaire: () => {},
      localisations: chargerLocalisationsListe,
    };
    (loaders[btn.dataset.tab] || (() => {}))();
  });
});

async function chargerDashboard() {
  const d = await api('/api/dashboard');
  const total = d.parEtat.reduce((s, x) => s + x.nb, 0);
  const enStock = d.parEtat.find((x) => x.etat === 'EN_STOCK')?.nb || 0;
  const chezClient = d.parEtat.find((x) => x.etat === 'CHEZ_CLIENT')?.nb || 0;
  $('#dash-stats').innerHTML = `
    <div class="card"><div class="nb">${total}</div><div class="lbl">Exemplaires suivis</div></div>
    <div class="card"><div class="nb">${enStock}</div><div class="lbl">En stock</div></div>
    <div class="card"><div class="nb">${chezClient}</div><div class="lbl">Chez des clients</div></div>`;
  $('#dash-locs').innerHTML = d.parLocalisation.map((l) => `
    <div class="item"><span class="titre">${esc(l.nom)}</span>
    <div class="sous">${l.type === 'depot' ? 'Mon dépôt' : l.type === 'depot_tiers' ? 'Dépôt tiers' : 'Client'} — ${l.nb} en stock</div></div>`
  ).join('') || '<p>Aucune localisation.</p>';
  $('#dash-recents').innerHTML = d.recents.map(renderMouvement).join('') || '<p>Aucun mouvement.</p>';
}

function renderMouvement(m) {
  const type = { ENTREE: '⬇️ Entrée', TRANSFERT: '🔁 Transfert', SORTIE: '⬆️ Sortie client', RETOUR: '↩️ Retour' }[m.type] || m.type;
  const ou = m.type === 'ENTREE' ? `→ ${esc(m.vers_nom)}` : `${esc(m.depuis_nom)} → ${esc(m.vers_nom)}`;
  return `<div class="item"><span class="titre">${type} — ${esc(m.article_ref)}</span>
    <div class="sous">${esc(m.marque)} ${esc(m.modele)} · n° ${esc(m.numero_serie)} · ${esc(ou)} · ${esc(m.date)}${m.operateur ? ' · ' + esc(m.operateur) : ''}</div></div>`;
}

$$('#scan-modes button').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('#scan-modes button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    scanMode = btn.dataset.mode;
    $('#scan-result').innerHTML = '';
    setScanStatus(modeLabel(scanMode));
  });
});

function modeLabel(mode) {
  return { ENTREE: 'Mode : entrée en stock (scannez l\'EAN usine ou saisissez le n° de série)', TRANSFERT: 'Mode : transfert entre dépôts (scannez l\'étiquette de l\'appareil)', SORTIE: 'Mode : sortie chez un client (scannez l\'étiquette)', RETOUR: 'Mode : retour d\'un appareil (scannez l\'étiquette)' }[mode];
}

function setScanStatus(msg) { $('#scan-status').textContent = msg || ''; }

let videoStream = null;
let detector = null;
let scanEnCours = false;

async function startCamera() {
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setScanStatus('Caméra bloquée : Chrome n\'autorise la caméra que en HTTPS ou sur localhost. Astuce : dans Chrome, allez dans chrome://flags, activez « Insecure origins treated as secure » et ajoutez http://' + location.hostname + ':3000, puis relancez Chrome. Sinon, utilisez la saisie manuelle ci-dessous.');
    return;
  }
  if (!('BarcodeDetector' in window)) {
    setScanStatus('Scan caméra non supporté sur ce navigateur : utilisez la saisie manuelle (Chrome Android recommandé).');
    return;
  }
  try {
    detector = new BarcodeDetector({ formats: ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39'] });
    videoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = $('#camera');
    video.srcObject = videoStream;
    video.classList.add('on');
    await video.play();
    $('#btn-camera').textContent = '📷 Arrêter la caméra';
    boucleScan();
  } catch (e) {
    setScanStatus('Caméra indisponible : ' + e.message);
  }
}

function stopCamera() {
  if (videoStream) { videoStream.getTracks().forEach((t) => t.stop()); videoStream = null; }
  $('#camera').classList.remove('on');
  $('#btn-camera').textContent = '📷 Activer la caméra';
}

$('#btn-camera').addEventListener('click', () => (videoStream ? stopCamera() : startCamera()));

async function boucleScan() {
  if (!videoStream) return;
  try {
    const codes = await detector.detect($('#camera'));
    if (codes.length && !scanEnCours) {
      scanEnCours = true;
      $('#scan-overlay').classList.remove('hidden');
      await traiterScan(codes[0].rawValue);
      setTimeout(() => { scanEnCours = false; $('#scan-overlay').classList.add('hidden'); }, 1200);
    }
  } catch (e) { /* trame ignorée */ }
  if (videoStream) requestAnimationFrame(boucleScan);
}

$('#btn-scan-manuel').addEventListener('click', () => {
  const code = $('#scan-manuel').value.trim();
  if (code) { $('#scan-manuel').value = ''; traiterScan(code); }
});
$('#scan-manuel').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-scan-manuel').click(); });

async function traiterScan(code) {
  setScanStatus('Code lu : ' + code);
  try {
    const res = await api('/api/scan/resolve?code=' + encodeURIComponent(code));
    if (scanMode === 'ENTREE') await traiterEntree(code, res);
    else await traiterMouvement(code, res);
  } catch (e) {
    setScanStatus('❌ ' + e.message);
    $('#scan-result').innerHTML = `<div class="item"><span class="titre">Code inconnu : ${esc(code)}</span><div class="sous">${esc(e.message)}</div></div>`;
  }
}

async function traiterEntree(code, res) {
  if (res.type === 'exemplaire') {
    afficherFicheExemplaire(res.exemplaire);
    setScanStatus('Cet exemplaire existe déjà.');
    return;
  }
  if (res.type === 'article') {
    ouvrirModal(`
      <h3>Entrée en stock — ${esc(res.article.marque)} ${esc(res.article.modele)}</h3>
      <p>Référence : ${esc(res.article.ref)} · EAN : ${esc(res.article.ean || '—')}</p>
      <input id="m-serie" placeholder="Numéro de série *" autocomplete="off">
      <select id="m-loc"></select>
      <input id="m-op" placeholder="Votre nom (opérateur)">
      <div class="actions"><button id="m-valider">Valider l'entrée</button><button class="secondary" id="m-annuler">Annuler</button></div>
    `);
    remplirSelectLocalisations('#m-loc', ['depot', 'depot_tiers']);
    $('#m-annuler').onclick = fermerModal;
    $('#m-valider').onclick = async () => {
      try {
        const ex = await api('/api/exemplaires', { method: 'POST', body: JSON.stringify({
          article_id: res.article.id,
          numero_serie: $('#m-serie').value.trim(),
          localisation_id: $('#m-loc').value,
          operateur: $('#m-op').value.trim(),
        })});
        fermerModal();
        setScanStatus('✅ Entrée enregistrée : ' + ex.numero_serie);
        afficherFicheExemplaire({ ...ex, article_ref: res.article.ref, marque: res.article.marque, modele: res.article.modele, localisation_nom: ex.localisation.nom });
      } catch (e) { alert(e.message); }
    };
    return;
  }
  const estEAN = /^\d{8,14}$/.test(code);
  ouvrirModal(`
    <h3>Nouvel appareil</h3>
    <p>${estEAN ? 'Code-barres (EAN) lu : <strong>' + esc(code) + '</strong> — maintenant, la référence imprimée sur l\'étiquette.' : 'Code lu : <strong>' + esc(code) + '</strong>'}</p>
    <input id="m-ref" placeholder="Référence de l'appareil * (ex: HBA572BB4)" autocomplete="off">
    <input id="m-ean" value="${estEAN ? esc(code) : ''}" placeholder="EAN / code-barres (optionnel)">
    <input id="m-marque" placeholder="Marque (ex: BOSCH)">
    <input id="m-modele" placeholder="Modèle / désignation (rempli auto via l'EAN si trouvé)">
    <input id="m-serie" placeholder="Numéro de série * (ex: Serial no sur l'étiquette)" autocomplete="off">
    <select id="m-loc"></select>
    <input id="m-op" placeholder="Votre nom (opérateur)">
    <div class="actions">
      <button id="m-ocr" class="secondary">📷 Lire l'étiquette (photo)</button>
      <input type="file" id="m-photo" accept="image/*" capture="environment" class="hidden" style="display:none">
    </div>
    <div class="actions"><button id="m-valider">Valider l'entrée</button><button class="secondary" id="m-annuler">Annuler</button></div>
    <p id="m-ocr-status" style="font-size:0.85rem;color:#5b7a99"></p>
  `);
  remplirSelectLocalisations('#m-loc', ['depot', 'depot_tiers']);
  $('#m-ref').focus();
  $('#m-ocr').onclick = () => $('#m-photo').click();
  $('#m-photo').addEventListener('change', (e) => { if (e.target.files[0]) lireEtiquetteOCR(e.target.files[0]); });
  if (estEAN) {
    api('/api/lookup/ean?code=' + encodeURIComponent(code)).then((r) => {
      if (r.trouve) {
        if (!$('#m-marque').value) $('#m-marque').value = r.marque;
        if (!$('#m-modele').value) $('#m-modele').value = r.modele;
        $('#m-ocr-status').textContent = '🔎 Infos trouvées en ligne pour cet EAN : ' + [r.marque, r.modele].filter(Boolean).join(' — ');
      } else {
        $('#m-ocr-status').textContent = '🔎 Aucune info en ligne pour cet EAN (ou pas d\'internet) — saisie manuelle.';
      }
    }).catch(() => {});
  }
  $('#m-annuler').onclick = fermerModal;
  $('#m-valider').onclick = async () => {
    try {
      const ex = await api('/api/exemplaires', { method: 'POST', body: JSON.stringify({
        ref: $('#m-ref').value.trim(),
        ean: $('#m-ean').value.trim() || null,
        marque: $('#m-marque').value.trim(),
        modele: $('#m-modele').value.trim(),
        numero_serie: $('#m-serie').value.trim(),
        localisation_id: $('#m-loc').value,
        operateur: $('#m-op').value.trim(),
      })});
      fermerModal();
      setScanStatus('✅ Entrée enregistrée : ' + ex.numero_serie + ' (' + ex.article.ref + ')');
      afficherFicheExemplaire({ ...ex, article_ref: ex.article.ref, marque: ex.article.marque, modele: ex.article.modele, localisation_nom: ex.localisation.nom });
    } catch (e) { alert(e.message); }
  };
}

function extraireReference(text) {
  const tokens = text.toUpperCase().match(/[A-Z0-9]{5,15}/g) || [];
  const candidats = tokens.filter((t) => /[A-Z]/.test(t) && /\d/.test(t) && !/^\d+$/.test(t));
  candidats.sort((a, b) => b.length - a.length);
  return candidats[0] || '';
}

function extraireSerie(text) {
  const m = text.match(/(?:serial(?:\s*no)?|s\/n|n°)\s*[:.]?\s*([A-Z0-9-]{4,})/i);
  if (m) return m[1].toUpperCase();
  const tokens = text.toUpperCase().match(/[A-Z0-9-]{6,}/g) || [];
  return tokens.find((t) => /\d/.test(t) && /[A-Z]/.test(t)) || '';
}

async function lireEtiquetteOCR(file) {
  const status = $('#m-ocr-status');
  if (!status || typeof Tesseract === 'undefined') { alert('OCR non disponible'); return; }
  status.textContent = '📖 Lecture de l\'étiquette en cours…';
  try {
    const worker = await Tesseract.createWorker('eng', 1, {
      workerPath: '/vendor/tesseract/worker.min.js',
      corePath: '/vendor/core/tesseract-core-lstm.wasm.js',
      langPath: '/vendor/lang',
      gzip: true,
    });
    const { data: { text } } = await worker.recognize(file);
    await worker.terminate();
    const ref = extraireReference(text);
    const serie = extraireSerie(text);
    if (ref && !$('#m-ref').value) $('#m-ref').value = ref;
    if (serie && !$('#m-serie').value) $('#m-serie').value = serie;
    const marque = (text.match(/\b(BOSCH|SIEMENS|SAMSUNG|LG|WHIRLPOOL| ELECTROLUX|ELECTROLUX|MIELE|Beko|BEKO|CANDY|INDESIT|ARTHUR MARTIN|NEFF|LIEBHERR|SMEG|FAGOR|TEKA|KITCHENAID|PANASONIC|HITACHI|TOSHIBA)\b/i) || [])[1];
    if (marque && !$('#m-marque').value) $('#m-marque').value = marque.toUpperCase();
    status.textContent = '✅ Lecture terminée — vérifiez et corrigez si besoin. (Ref trouvée : ' + (ref || 'aucune') + ')';
  } catch (e) {
    status.textContent = '❌ Lecture impossible : ' + e.message;
  }
}

function remplirSelectLocalisations(sel, types) {
  const el = $(sel);
  el.innerHTML = '';
  for (const l of localisationsCache.filter((x) => types.includes(x.type))) {
    el.innerHTML += `<option value="${l.id}">${esc(l.nom)}</option>`;
  }
}

async function traiterMouvement(code, res) {
  if (res.type === 'article') {
    const c = res.candidats || [];
    $('#scan-result').innerHTML = `<div class="item"><span class="titre">${c.length} exemplaire(s) en stock pour ${esc(res.article.ref)}</span>
      ${c.map((x) => `<div class="sous">n° ${esc(x.numero_serie)} — ${esc(x.localisation_nom || '')}</div>`).join('')}
      <div class="sous">Scannez l'étiquette QR de l'appareil pour viser le bon exemplaire.</div></div>`;
    setScanStatus('Plusieurs exemplaires : scannez l\'étiquette de l\'appareil.');
    return;
  }
  if (res.type !== 'exemplaire') {
    setScanStatus('❌ Aucun exemplaire trouvé pour ce code.');
    return;
  }
  const ex = res.exemplaire;
  const typesVers = { TRANSFERT: ['depot', 'depot_tiers'], SORTIE: ['client'], RETOUR: ['depot', 'depot_tiers'] }[scanMode];
  const titre = { TRANSFERT: 'Transfert', SORTIE: 'Sortie chez le client', RETOUR: 'Retour en dépôt' }[scanMode];
  const peut = (scanMode === 'TRANSFERT' && ex.etat === 'EN_STOCK') ||
                (scanMode === 'SORTIE' && ex.etat === 'EN_STOCK') ||
                (scanMode === 'RETOUR' && ex.etat === 'CHEZ_CLIENT');
  ouvrirModal(`
    <h3>${titre} — ${esc(ex.article_ref || '')}</h3>
    <p>${esc(ex.marque || '')} ${esc(ex.modele || '')}<br>n° de série : <strong>${esc(ex.numero_serie)}</strong><br>
    Actuellement : ${esc(ex.localisation_nom || '')} ${badgeEtat(ex.etat)}</p>
    ${peut ? `
      <select id="m-vers"></select>
      <input id="m-op" placeholder="Votre nom (opérateur)">
      <input id="m-com" placeholder="Commentaire (optionnel)">
      <div class="actions"><button id="m-valider">Confirmer</button><button class="secondary" id="m-annuler">Annuler</button></div>
    ` : `<p style="color:#b03a2e">Action impossible dans l'état actuel (${ex.etat}).</p>
       <div class="actions"><button class="secondary" id="m-annuler">Fermer</button></div>`}
  `);
  $('#m-annuler').onclick = fermerModal;
  if (peut) {
    remplirSelectLocalisations('#m-vers', typesVers);
    $('#m-valider').onclick = async () => {
      try {
        const maj = await api('/api/mouvements', { method: 'POST', body: JSON.stringify({
          exemplaire_id: ex.id, type: scanMode, vers_id: $('#m-vers').value,
          operateur: $('#m-op').value.trim(), commentaire: $('#m-com').value.trim(),
        })});
        fermerModal();
        setScanStatus(`✅ ${titre} enregistré(e).`);
        afficherFicheExemplaire({ ...maj, article_ref: ex.article_ref, marque: ex.marque, modele: ex.modele });
      } catch (e) { alert(e.message); }
    };
  }
}

function afficherFicheExemplaire(ex) {
  $('#scan-result').innerHTML = `
    <div class="item ${ex.etat === 'CHEZ_CLIENT' ? 'client' : ''}">
      <span class="titre">${esc(ex.article_ref || '')} ${badgeEtat(ex.etat)}</span>
      <div class="sous">${esc(ex.marque || '')} ${esc(ex.modele || '')} — n° de série <strong>${esc(ex.numero_serie)}</strong></div>
      <div class="sous">📍 ${esc(ex.localisation_nom || (ex.localisation && ex.localisation.nom) || '')}</div>
      <div class="actions">
        <button onclick="voirDetails(${ex.id})">Voir la fiche</button>
        <button class="secondary" onclick="voirEtiquette(${ex.id})">Étiquette QR</button>
      </div>
    </div>`;
}

async function chargerExemplaires() {
  const params = new URLSearchParams();
  const search = $('#ex-search').value.trim();
  const etat = $('#ex-etat').value;
  const loc = $('#ex-loc').value;
  if (search) params.set('search', search);
  if (etat) params.set('etat', etat);
  if (loc) params.set('localisation_id', loc);
  const rows = await api('/api/exemplaires?' + params);
  $('#ex-list').innerHTML = rows.map((e) => `
    <div class="item ${e.etat === 'CHEZ_CLIENT' ? 'client' : ''}">
      <span class="titre">${esc(e.article_ref)} — n° ${esc(e.numero_serie)} ${badgeEtat(e.etat)}</span>
      <div class="sous">${esc(e.marque)} ${esc(e.modele)} · 📍 ${esc(e.localisation_nom || '—')}</div>
      <div class="actions">
        <button onclick="voirDetails(${e.id})">Fiche</button>
        <button class="secondary" onclick="voirEtiquette(${e.id})">Étiquette</button>
      </div>
    </div>`).join('') || '<p>Aucun exemplaire.</p>';
}
['#ex-search', '#ex-etat', '#ex-loc'].forEach((s) => $(s).addEventListener('input', chargerExemplaires));

async function voirDetails(id) {
  const e = await api('/api/exemplaires/' + id);
  ouvrirModal(`
    <h3>${esc(e.article.ref)} — n° ${esc(e.numero_serie)} ${badgeEtat(e.etat)}</h3>
    <p>${esc(e.article.marque)} ${esc(e.article.modele)} · ${esc(e.article.categorie)}<br>
    EAN : ${esc(e.article.ean || '—')}<br>📍 ${esc(e.localisation.nom)} (${e.localisation.type})<br>
    Achat : ${e.article.prix_achat} € · Vente : ${e.article.prix_vente} €</p>
    <h3>Historique</h3>
    ${e.historique.map((m) => `<div class="sous">${esc(m.date)} — ${esc(m.type)}${m.vers_nom ? ' → ' + esc(m.vers_nom) : ''}${m.depuis_nom ? ' depuis ' + esc(m.depuis_nom) : ''}</div>`).join('') || '<p>Aucun mouvement.</p>'}
    <div class="actions"><button onclick="voirEtiquette(${e.id})">Étiquette QR</button><button class="secondary" id="m-fermer">Fermer</button></div>
  `);
  $('#m-fermer').onclick = fermerModal;
}

async function voirEtiquette(id) {
  const e = await api('/api/exemplaires/' + id + '/etiquette');
  ouvrirModal(`
    <div class="etiquette">
      <img src="${e.qr}" alt="QR code">
      <div class="ref">${esc(e.article.ref)} — ${esc(e.article.marque)} ${esc(e.article.modele)}</div>
      <div class="serie">N° de série : ${esc(e.numero_serie)}</div>
    </div>
    <div class="actions"><button onclick="window.print()">🖨️ Imprimer</button><button class="secondary" id="m-fermer">Fermer</button></div>
  `);
  $('#m-fermer').onclick = fermerModal;
}

async function chargerArticles() {
  const search = $('#art-search').value.trim();
  const rows = await api('/api/articles' + (search ? '?search=' + encodeURIComponent(search) : ''));
  $('#art-list').innerHTML = rows.map((a) => `
    <div class="item">
      <span class="titre">${esc(a.ref)}</span> <span class="badge">${a.nb_en_stock}/${a.nb_exemplaires} en stock</span>
      <div class="sous">${esc(a.marque)} ${esc(a.modele)} · ${esc(a.categorie)} · EAN ${esc(a.ean || '—')} · vente ${a.prix_vente} €</div>
    </div>`).join('') || '<p>Aucun article.</p>';
}
$('#art-search').addEventListener('input', chargerArticles);

$('#form-article').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/api/articles', { method: 'POST', body: JSON.stringify({
      ref: f.ref.value.trim(), ean: f.ean.value.trim() || null, marque: f.marque.value.trim(),
      modele: f.modele.value.trim(), categorie: f.categorie.value.trim(),
      prix_achat: parseFloat(f.prix_achat.value) || 0, prix_vente: parseFloat(f.prix_vente.value) || 0,
    })});
    f.reset();
    chargerArticles();
  } catch (err) { alert(err.message); }
});

async function chargerHistorique() {
  const rows = await api('/api/mouvements?limit=200');
  $('#hist-list').innerHTML = rows.map(renderMouvement).join('') || '<p>Aucun mouvement.</p>';
}

$('#btn-inv-scan').addEventListener('click', async () => {
  const code = $('#inv-scan').value.trim();
  const loc = $('#inv-loc').value;
  if (!code) return;
  if (!loc) { alert('Choisissez d\'abord un dépôt.'); return; }
  try {
    const r = await api('/api/inventaire/scan', { method: 'POST', body: JSON.stringify({ code, localisation_id: loc, operateur: '' })});
    $('#inv-scan').value = '';
    afficherRapportInventaire();
    alert(r.attendu_ici ? '✅ Pointé : ' + r.exemplaire.numero_serie : '⚠️ ' + r.exemplaire.numero_serie + ' n\'est pas attendu à cet endroit');
  } catch (e) { alert(e.message); }
});
$('#inv-scan').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-inv-scan').click(); });
$('#btn-inv-rapport').addEventListener('click', afficherRapportInventaire);

async function afficherRapportInventaire() {
  const loc = $('#inv-loc').value;
  if (!loc) { $('#inv-rapport').innerHTML = '<p>Choisissez un dépôt.</p>'; return; }
  const r = await api('/api/inventaire/rapport?localisation_id=' + loc);
  const att = r.attendus.filter((e) => e.scanne).length;
  $('#inv-rapport').innerHTML = `
    <div class="panel"><strong>${att}/${r.attendus.length}</strong> exemplaire(s) pointé(s) à cet endroit.</div>
    <h3>Présents ✅</h3>
    ${r.attendus.filter((e) => e.scanne).map((e) => `<div class="item"><span class="titre">${esc(e.article_ref)} — n° ${esc(e.numero_serie)}</span></div>`).join('') || '<p>Aucun.</p>'}
    <h3>Manquants ❌</h3>
    ${r.manquants.map((e) => `<div class="item client"><span class="titre">${esc(e.article_ref)} — n° ${esc(e.numero_serie)}</span></div>`).join('') || '<p>Aucun, tout est là. 🎉</p>'}
    ${r.inattendus.length ? `<h3>Scannés mais pas attendus ici ⚠️</h3>` + r.inattendus.map((s) => `<div class="item"><span class="titre">Exemplaire #${s.exemplaire_id}</span></div>`).join('') : ''}`;
}

async function chargerLocalisationsListe() {
  await chargerLocalisations();
  $('#loc-list').innerHTML = localisationsCache.map((l) => `
    <div class="item">
      <span class="titre">${l.type === 'depot' ? '🏭' : l.type === 'depot_tiers' ? '🚚' : '👤'} ${esc(l.nom)}</span>
      <div class="sous">${l.type === 'depot' ? 'Mon dépôt' : l.type === 'depot_tiers' ? 'Dépôt tiers' : 'Client'} · ${esc(l.adresse)} ${l.telephone ? '· ' + esc(l.telephone) : ''}</div>
    </div>`).join('') || '<p>Aucune localisation.</p>';
}

$('#form-loc').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/api/localisations', { method: 'POST', body: JSON.stringify({
      nom: f.nom.value.trim(), type: f.type.value, adresse: f.adresse.value.trim(), telephone: f.telephone.value.trim(),
    })});
    f.reset();
    chargerLocalisationsListe();
  } catch (err) { alert(err.message); }
});

function allerOnglet(nom) {
  $(`#tabs button[data-tab="${nom}"]`).click();
}

async function init() {
  await chargerLocalisations();
  chargerDashboard();
  setScanStatus(modeLabel(scanMode));
}
init();
