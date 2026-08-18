// popup.js — BSS Billing Texter Chrome Extension v5.0

// ═══════════════════════════════════════════════════════════
//  DEFAULTS
// ═══════════════════════════════════════════════════════════
const DEFAULTS = {
  zapierWebhookUrl: 'https://hooks.zapier.com/hooks/catch/19613460/4y9wah9/',
  location: '24ANT',
  minBalance: 5,
  delayBetweenTexts: 6000,
  billingMsg: `Greetings, Swim Family! Your British Swim School of Brentwood-Antioch tuition is coming up. You can view details anytime in the Parent Portal or app. Need to adjust your schedule, plan a vacation, or chat billing? Text us anytime. Your card on file will be charged {{BALANCE}}.`,
};

// ═══════════════════════════════════════════════════════════
//  STATE
// ═══════════════════════════════════════════════════════════
let cfg = { ...DEFAULTS };

// Billing
let billingFamilies        = [];
let billingExcluded        = new Set();
let billingSending         = false;

// Attendance
let attFamilies            = [];
let attExcluded            = new Set();

// Modal context — which tab opened it
let activeModalContext     = null; // 'billing' | 'attendance'

// ═══════════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════════
function esc(s) {
  const d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML;
}

function log(panelId, msg, type = 'info') {
  const el = document.getElementById(panelId);
  if (!el) return;
  const d = document.createElement('div');
  d.className = type;
  d.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  el.appendChild(d);
  el.scrollTop = el.scrollHeight;
}

function fmtPhone(raw) {
  const d = String(raw).replace(/\D/g, '');
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d[0] === '1') return '+' + d;
  return d ? '+' + d : '';
}

function normalizePhone(raw) {
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 10)                       return `+1${digits}`;
  if (digits.length === 11 && digits[0] === '1')  return `+${digits}`;
  if (digits.length > 10)                         return `+1${digits.slice(-10)}`;
  return '';
}

function todayPlusOne() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

// ═══════════════════════════════════════════════════════════
//  GET ACTIVE JACKRABBIT TAB
// ═══════════════════════════════════════════════════════════
async function getJackrabbitTab() {
  const tabs = await chrome.tabs.query({ url: 'https://app.jackrabbitclass.com/*' });
  return tabs[0] || null;
}

// Ensures content script is alive — injects it if not responding (MV3 fix)
async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    return; // already alive
  } catch {
    // Not responding — inject it fresh
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content.js'],
    });
    // Give it a moment to register its listener
    await new Promise(r => setTimeout(r, 300));
  }
}

async function sendToContent(msg) {
  const tab = await getJackrabbitTab();
  if (!tab) throw new Error('No Jackrabbit tab open. Open app.jackrabbitclass.com first.');
  await ensureContentScript(tab.id);
  return chrome.tabs.sendMessage(tab.id, msg);
}

// ═══════════════════════════════════════════════════════════
//  TOKEN STATUS CHECK
// ═══════════════════════════════════════════════════════════
async function checkTokenStatus() {
  const el = document.getElementById('tok-status');
  try {
    const res = await sendToContent({ type: 'GET_TOKENS' });
    if (res && res.legacy && res.core) {
      el.textContent = '✓ Tokens OK';
      el.className = 'tok-ok';
    } else {
      el.textContent = '⚠ No token';
      el.className = 'tok-bad';
    }
  } catch {
    el.textContent = '⚠ No JR tab';
    el.className = 'tok-bad';
  }
}

// ═══════════════════════════════════════════════════════════
//  SETTINGS
// ═══════════════════════════════════════════════════════════
async function loadSettings() {
  const stored = await chrome.storage.local.get(['bssCfg', 'billingMsg']);
  if (stored.bssCfg) cfg = { ...DEFAULTS, ...stored.bssCfg };
  if (stored.billingMsg) cfg.billingMsg = stored.billingMsg;

  document.getElementById('cfg-webhook').value  = cfg.zapierWebhookUrl;
  document.getElementById('cfg-location').value = cfg.location;
  document.getElementById('cfg-minbal').value   = cfg.minBalance;
  document.getElementById('cfg-delay').value    = cfg.delayBetweenTexts;
  document.getElementById('billing-msg').value  = cfg.billingMsg;
  document.getElementById('att-date').value     = todayPlusOne();
}

async function saveSettings() {
  cfg.zapierWebhookUrl  = document.getElementById('cfg-webhook').value.trim()  || DEFAULTS.zapierWebhookUrl;
  cfg.location          = document.getElementById('cfg-location').value.trim() || DEFAULTS.location;
  cfg.minBalance        = parseFloat(document.getElementById('cfg-minbal').value) || DEFAULTS.minBalance;
  cfg.delayBetweenTexts = parseInt(document.getElementById('cfg-delay').value)   || DEFAULTS.delayBetweenTexts;
  const billingMsg      = document.getElementById('billing-msg').value.trim();

  await chrome.storage.local.set({ bssCfg: cfg, billingMsg });
  log('cfg-log', 'Settings saved ✓', 'ok');
}

// ═══════════════════════════════════════════════════════════
//  EXCLUSION HELPERS (shared)
// ═══════════════════════════════════════════════════════════
function parseTerms(inputId) {
  const raw = document.getElementById(inputId).value.trim();
  if (!raw) return [];
  return raw.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
}

function getMatchReason(familyName, kids, terms) {
  const lName = familyName.toLowerCase();
  const lKids = (kids || '').toLowerCase();
  for (const term of terms) {
    if (lName === term || lName.includes(term)) return `family: "${familyName}"`;
    const kidArr = lKids.split(',').map(k => k.trim());
    for (const kid of kidArr) {
      if (kid === term || kid.includes(term)) return `kid: "${kid}"`;
    }
  }
  return '';
}

// ═══════════════════════════════════════════════════════════
//  EXCLUSION MODAL (shared by both tabs)
// ═══════════════════════════════════════════════════════════
function openModal(context) {
  activeModalContext = context;

  const families  = context === 'billing' ? billingFamilies  : attFamilies;
  const excluded  = context === 'billing' ? billingExcluded  : attExcluded;
  const termInput = context === 'billing' ? 'billing-excl'   : 'att-excl';
  const terms     = parseTerms(termInput);

  // Reset exclusions and auto-mark matches
  if (context === 'billing') billingExcluded = new Set();
  else                       attExcluded     = new Set();

  families.forEach((f, i) => {
    const name = f.familyName || f.name || '';
    const kids = f.kids || '';
    if (terms.length > 0 && getMatchReason(name, kids, terms)) {
      if (context === 'billing') billingExcluded.add(i);
      else                       attExcluded.add(i);
    }
  });

  const desc = document.getElementById('modal-desc');
  desc.textContent = terms.length === 0
    ? 'No exclusion terms entered. All families included. Toggle any to manually exclude.'
    : `Terms: ${terms.map(t => '"' + t + '"').join(', ')} — matched families pre-marked for exclusion.`;

  document.getElementById('excl-search').value = '';
  renderModalList('');
  updateModalSummary();
  document.getElementById('modal-overlay').classList.add('open');
}

function closeModal() {
  document.getElementById('modal-overlay').classList.remove('open');
  activeModalContext = null;
}

function renderModalList(filter) {
  const list    = document.getElementById('excl-list');
  const context = activeModalContext;
  const families = context === 'billing' ? billingFamilies : attFamilies;
  const excluded = context === 'billing' ? billingExcluded : attExcluded;
  const termInput = context === 'billing' ? 'billing-excl' : 'att-excl';
  const terms    = parseTerms(termInput);

  list.innerHTML = '';
  const lf = filter.toLowerCase();

  families.forEach((f, i) => {
    const name  = f.familyName || f.name || '';
    const kids  = f.kids || '';
    const bal   = f.balance || '';

    if (lf && !(name + kids).toLowerCase().includes(lf)) return;

    const isExcl  = excluded.has(i);
    const reason  = terms.length > 0 ? getMatchReason(name, kids, terms) : '';

    const row = document.createElement('div');
    row.className = `excl-row ${isExcl ? 'excluded' : 'included'}`;
    row.innerHTML = `
      <div class="excl-family">${esc(name)}</div>
      <div class="excl-kids">👶 ${esc(kids || '—')}</div>
      ${bal ? `<div class="excl-bal">$${esc(bal)}</div>` : '<div></div>'}
      <div class="excl-match">${reason ? `<span>↑ ${esc(reason)}</span>` : ''}</div>
      <button class="excl-toggle ${isExcl ? '' : 'keeping'}" data-idx="${i}">
        ${isExcl ? '✕ EXCLUDED' : '✓ INCLUDE'}
      </button>`;

    row.querySelector('.excl-toggle').addEventListener('click', () => {
      const ex = context === 'billing' ? billingExcluded : attExcluded;
      if (ex.has(i)) ex.delete(i); else ex.add(i);
      const nowExcl = ex.has(i);
      row.className = `excl-row ${nowExcl ? 'excluded' : 'included'}`;
      const btn = row.querySelector('.excl-toggle');
      btn.textContent = nowExcl ? '✕ EXCLUDED' : '✓ INCLUDE';
      btn.className   = `excl-toggle ${nowExcl ? '' : 'keeping'}`;
      updateModalSummary();
    });

    list.appendChild(row);
  });

  if (!list.children.length) {
    list.innerHTML = '<div style="color:#64748b;text-align:center;padding:16px;">No families match.</div>';
  }
}

function updateModalSummary() {
  const context  = activeModalContext;
  const families = context === 'billing' ? billingFamilies : attFamilies;
  const excluded = context === 'billing' ? billingExcluded : attExcluded;
  const excl     = excluded.size;
  const fin      = families.length - excl;
  document.getElementById('excl-summary').innerHTML =
    `<span style="color:#ef4444">${excl} excluded</span> · <span style="color:#22c55e">${fin} will be sent</span>`;
}

function confirmModal() {
  const context  = activeModalContext;
  const families = context === 'billing' ? billingFamilies : attFamilies;
  const excluded = context === 'billing' ? billingExcluded : attExcluded;
  const logId    = context === 'billing' ? 'billing-log'   : 'att-log';
  const fin      = families.length - excluded.size;

  log(logId, `Exclusions confirmed: ${excluded.size} excluded, ${fin} will be sent.`, 'ok');

  if (context === 'billing') {
    updateBillingStats();
    document.getElementById('btn-b-send').disabled = fin === 0;
  } else {
    updateAttCount();
    document.getElementById('btn-a-send').disabled = fin === 0;
  }

  closeModal();
}

// ═══════════════════════════════════════════════════════════
//  ── BILLING TAB ──
// ═══════════════════════════════════════════════════════════

function updateBillingStats() {
  const tot = billingFamilies.length;
  const exc = billingExcluded.size;
  const fin = tot - exc;
  document.getElementById('b-tot').textContent = tot;
  document.getElementById('b-exc').textContent = exc;
  document.getElementById('b-fin').textContent = fin;
  document.getElementById('b-snt').textContent = 0;
  document.getElementById('b-pb').style.width  = '0%';
}

async function loadBillingFamilies() {
  log('billing-log', 'Calling Jackrabbit families API…', 'info');
  document.getElementById('btn-b-load').disabled = true;
  document.getElementById('btn-b-excl').disabled = true;
  document.getElementById('btn-b-send').disabled = true;

  try {
    const res = await sendToContent({ type: 'FETCH_FAMILIES', minBalance: cfg.minBalance });
    if (!res.ok) throw new Error(res.error);

    const raw = res.data;
    log('billing-log', `API: Total=${raw.Total}, AllRecords=${raw.AllRecordsTotal}`, 'info');

    const arr = raw.Data || raw.data || [];
    if (!Array.isArray(arr) || arr.length === 0) {
      log('billing-log', 'No families returned. Response keys: ' + Object.keys(raw).join(', '), 'warn');
      return;
    }

    billingFamilies  = [];
    billingExcluded  = new Set();
    let skBal=0, skStat=0, skMiss=0;

    for (const item of arr) {
      const name   = item.FamilyName || '';
      const status = item.Status     || 'Active';
      const bal    = parseFloat(item.Balance) || 0;
      const bc     = item.BillingContact || {};
      const phone  = bc.CellPhone || bc.HomePhone || item.HomePhone || '';
      const kids   = (item.Students || []).map(s => s.FirstName).filter(Boolean).join(', ');

      if (!status.toLowerCase().includes('active')) { skStat++; continue; }
      if (bal <= cfg.minBalance)                    { skBal++;  continue; }
      if (!name || !phone)                          { skMiss++; continue; }

      billingFamilies.push({ familyName: name.trim(), phone: fmtPhone(phone), balance: bal.toFixed(2), kids });
    }

    log('billing-log', `✓ ${billingFamilies.length} qualifying families | skipped: ${skBal} low bal, ${skStat} inactive, ${skMiss} missing data`, 'ok');

    // Auto-apply exclusion terms
    const terms = parseTerms('billing-excl');
    if (terms.length > 0) {
      billingFamilies.forEach((f, i) => {
        if (getMatchReason(f.familyName, f.kids, terms)) billingExcluded.add(i);
      });
      log('billing-log', `Auto-matched ${billingExcluded.size} exclusions.`, 'warn');
    }

    updateBillingStats();
    document.getElementById('btn-b-excl').disabled = false;
    document.getElementById('btn-b-dl').disabled   = false;
    document.getElementById('btn-b-send').disabled = (billingFamilies.length - billingExcluded.size) === 0;

  } catch (err) {
    log('billing-log', 'Error: ' + err.message, 'err');
  } finally {
    document.getElementById('btn-b-load').disabled = false;
  }
}

async function sendBillingTexts() {
  if (billingSending) return;
  const toSend = billingFamilies.filter((_, i) => !billingExcluded.has(i));
  if (!toSend.length) { log('billing-log', 'Nothing to send.', 'warn'); return; }

  const tmpl = document.getElementById('billing-msg').value.trim();
  if (!tmpl) { log('billing-log', 'Message is empty.', 'err'); return; }
  if (!cfg.zapierWebhookUrl.includes('hooks.zapier.com')) {
    log('billing-log', 'Invalid webhook URL — check Settings.', 'err'); return;
  }

  billingSending = true;
  document.getElementById('btn-b-send').disabled = true;
  document.getElementById('btn-b-load').disabled = true;
  log('billing-log', `Sending ${toSend.length} texts…`, 'info');

  let sent = 0, failed = 0;

  for (let i = 0; i < toSend.length; i++) {
    const f       = toSend[i];
    const message = tmpl.replace(/{{BALANCE}}/g, '$' + parseFloat(f.balance).toFixed(2));
    const payload = { familyName: f.familyName, phone: f.phone, balance: f.balance, message };

    const pct = Math.round((i / toSend.length) * 100);
    document.getElementById('b-pb').style.width = pct + '%';

    try {
      const res = await fetch(cfg.zapierWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        sent++;
        document.getElementById('b-snt').textContent = sent;
        if (sent <= 3 || sent % 10 === 0 || sent === toSend.length)
          log('billing-log', `[${sent}/${toSend.length}] ✓ ${f.familyName} — $${f.balance}`, 'ok');
      } else {
        failed++;
        log('billing-log', `✗ ${f.familyName}: HTTP ${res.status}`, 'err');
      }
    } catch (err) {
      failed++;
      log('billing-log', `✗ ${f.familyName}: ${err.message}`, 'err');
    }

    if (i < toSend.length - 1) await delay(cfg.delayBetweenTexts);
  }

  document.getElementById('b-pb').style.width = '100%';
  log('billing-log', `─── Done: ${sent} sent, ${failed} failed ───`, failed === 0 ? 'ok' : 'warn');
  billingSending = false;
  document.getElementById('btn-b-send').disabled = false;
  document.getElementById('btn-b-load').disabled = false;
}

function sendBillingTest() {
  const rawPhone = document.getElementById('b-test-phone').value.trim();
  const tmpl     = document.getElementById('billing-msg').value.trim();
  const phone    = fmtPhone(rawPhone);

  if (!phone || phone.replace(/\D/g,'').length < 10) {
    log('billing-log', 'Enter a valid test phone number.', 'warn'); return;
  }
  if (!tmpl) { log('billing-log', 'Message is empty.', 'err'); return; }

  const testBal = '99.99';
  const message = tmpl.replace(/{{BALANCE}}/g, '$' + testBal);
  const payload = { familyName: 'TEST FAMILY', phone, balance: testBal, message, _isTest: true };

  log('billing-log', `🧪 Sending test to ${phone}…`, 'dbg');
  document.getElementById('btn-b-test').disabled = true;

  fetch(cfg.zapierWebhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
    .then(r => {
      if (r.ok) log('billing-log', `🧪 ✓ Test sent! Check ${phone} for the text.`, 'ok');
      else      log('billing-log', `🧪 ✗ Zapier HTTP ${r.status}`, 'err');
    })
    .catch(e => log('billing-log', `🧪 ✗ ${e.message}`, 'err'))
    .finally(() => { document.getElementById('btn-b-test').disabled = false; });
}

function previewBilling() {
  const toSend = billingFamilies.filter((_, i) => !billingExcluded.has(i));
  if (!toSend.length) { alert('No families loaded (or all excluded).'); return; }
  const f    = toSend[0];
  const tmpl = document.getElementById('billing-msg').value;
  const msg  = tmpl.replace(/{{BALANCE}}/g, '$' + parseFloat(f.balance).toFixed(2));
  alert(`PREVIEW (1 of ${toSend.length})\n\nFamily: ${f.familyName}\nKids: ${f.kids}\nPhone: ${f.phone}\nBalance: $${f.balance}\n\n${msg}`);
}

function downloadBillingCSV() {
  const toSend = billingFamilies.filter((_, i) => !billingExcluded.has(i));
  if (!toSend.length) { log('billing-log', 'No families to download.', 'warn'); return; }
  const tmpl = document.getElementById('billing-msg').value.trim();
  const rows = ['phone,family_name,kids,balance,message'];
  for (const f of toSend) {
    const msg = '"' + tmpl.replace(/{{BALANCE}}/g, '$' + parseFloat(f.balance).toFixed(2)).replace(/"/g,'""') + '"';
    rows.push(`${f.phone},"${f.familyName.replace(/"/g,'""')}","${(f.kids||'').replace(/"/g,'""')}",${f.balance},${msg}`);
  }
  const blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const a    = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `BSS_Billing_${new Date().toISOString().slice(0,10)}.csv` });
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  log('billing-log', `✓ Downloaded ${toSend.length} rows.`, 'ok');
}

function resetBilling() {
  billingFamilies = []; billingExcluded = new Set(); billingSending = false;
  ['b-tot','b-exc','b-snt','b-fin'].forEach(id => document.getElementById(id).textContent = '0');
  document.getElementById('b-pb').style.width = '0%';
  document.getElementById('billing-log').innerHTML = '<span class="info">Reset. Ready.</span>';
  document.getElementById('btn-b-send').disabled = true;
  document.getElementById('btn-b-excl').disabled = true;
  document.getElementById('btn-b-dl').disabled   = true;
}

// ═══════════════════════════════════════════════════════════
//  ── ATTENDANCE TAB ──
// ═══════════════════════════════════════════════════════════

function updateAttCount() {
  const total   = attFamilies.length;
  const excluded = attExcluded.size;
  const sending = total - excluded;
  const el = document.getElementById('att-count');
  el.innerHTML = excluded > 0
    ? `<strong>${sending}</strong> of <strong>${total}</strong> families will be texted <span class="excl-note">(${excluded} excluded)</span>`
    : `<strong>${total}</strong> families ready to text`;
}

async function loadAttFamilies() {
  attFamilies = []; attExcluded = new Set();
  document.getElementById('att-log').innerHTML = '';
  document.getElementById('btn-a-send').style.display = 'none';
  document.getElementById('btn-a-excl').disabled = true;
  document.getElementById('att-count').textContent = '';

  const dateStr = document.getElementById('att-date').value;
  if (!dateStr) { log('att-log', 'Please select a date.', 'err'); return; }

  const hereDate = `${dateStr}T00:00`;
  log('att-log', `Calling GetWhoIsHereGridData for ${dateStr}…`, 'info');

  try {
    const res = await sendToContent({ type: 'FETCH_ATTENDANCE', location: cfg.location, hereDate });
    if (!res.ok) throw new Error(res.error);

    const rows = res.data.Data || res.data.data || [];
    if (!rows.length) {
      log('att-log', 'API returned 0 rows for this date/location.', 'warn');
      log('att-log', 'Raw: ' + JSON.stringify(res.data).slice(0, 200), 'info');
      return;
    }

    log('att-log', `${rows.length} student rows. Sample keys: ${Object.keys(rows[0]).join(', ')}`, 'info');

    // Deduplicate by phone, collect kid names
    const byPhone = new Map();
    for (const row of rows) {
      const name     = row.FamilyName || row.familyName || row.Family || row.family || row.ParentName || '';
      const rawPhone = row.HomePhone  || row.homePhone  || row.Phone  || row.phone  || row.CellPhone  || '';
      const kidName  = row.StudentName || row.studentName || row.Student || row.FirstName || row.firstName || '';
      if (!name || !rawPhone) continue;
      const phone = normalizePhone(rawPhone);
      if (!phone) continue;
      if (!byPhone.has(phone)) byPhone.set(phone, { name: name.trim(), phone, kidsSet: new Set() });
      if (kidName) byPhone.get(phone).kidsSet.add(kidName.trim());
    }

    attFamilies = Array.from(byPhone.values()).map(f => ({
      name: f.name,
      familyName: f.name,
      phone: f.phone,
      kids: Array.from(f.kidsSet).join(', '),
    }));

    if (!attFamilies.length) {
      log('att-log', 'No families with phone numbers found. Check sample keys above.', 'warn');
      return;
    }

    log('att-log', `✓ ${attFamilies.length} families with phone numbers:`, 'ok');
    attFamilies.forEach(f => log('att-log', `  • ${f.name} (${f.kids || '—'}) — ${f.phone}`, 'info'));

    // Auto-apply exclusion terms
    const terms = parseTerms('att-excl');
    if (terms.length > 0) {
      attFamilies.forEach((f, i) => {
        if (getMatchReason(f.name, f.kids, terms)) attExcluded.add(i);
      });
    }

    document.getElementById('btn-a-excl').disabled = false;
    document.getElementById('btn-a-send').style.display = 'block';
    document.getElementById('btn-a-send').disabled = (attFamilies.length - attExcluded.size) === 0;
    updateAttCount();

  } catch (err) {
    log('att-log', 'Error: ' + err.message, 'err');
  }
}

async function sendAttTexts() {
  const toSend = attFamilies.filter((_, i) => !attExcluded.has(i));
  if (!toSend.length) { log('att-log', 'No families to send.', 'warn'); return; }

  const message = document.getElementById('att-msg').value.trim();
  if (!message) { log('att-log', 'Please enter a message.', 'err'); return; }
  if (!cfg.zapierWebhookUrl.includes('hooks.zapier.com')) {
    log('att-log', 'Invalid webhook URL — check Settings.', 'err'); return;
  }

  document.getElementById('btn-a-send').disabled = true;
  log('att-log', `Sending to ${toSend.length} families…`, 'info');

  let sent = 0, failed = 0;

  for (let i = 0; i < toSend.length; i++) {
    const { name, phone } = toSend[i];
    const personalizedMsg = message.replace(/\{\{NAME\}\}/gi, name);

    log('att-log', `Sending to ${name} (${phone})…`, 'info');
    try {
      const res = await fetch(cfg.zapierWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, name, message: personalizedMsg }),
      });
      if (res.ok) { log('att-log', `✓ Sent to ${name}`, 'ok'); sent++; }
      else        { log('att-log', `✗ ${name}: HTTP ${res.status}`, 'err'); failed++; }
    } catch (err) {
      log('att-log', `✗ ${name}: ${err.message}`, 'err'); failed++;
    }

    if (i < toSend.length - 1) await delay(cfg.delayBetweenTexts);
  }

  log('att-log', `─── Done: ${sent} sent, ${failed} failed, ${attExcluded.size} excluded ───`, failed === 0 ? 'ok' : 'warn');
  document.getElementById('btn-a-send').disabled = false;
}

function resetAtt() {
  attFamilies = []; attExcluded = new Set();
  document.getElementById('att-log').innerHTML = '<span class="info">Reset. Ready.</span>';
  document.getElementById('att-count').textContent = '';
  document.getElementById('btn-a-send').style.display = 'none';
  document.getElementById('btn-a-excl').disabled = true;
}

// ═══════════════════════════════════════════════════════════
//  UTILS
// ═══════════════════════════════════════════════════════════
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// ═══════════════════════════════════════════════════════════
//  TABS
// ═══════════════════════════════════════════════════════════
function initTabs() {
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    });
  });
}

// ═══════════════════════════════════════════════════════════
//  WIRE UP ALL BUTTONS
// ═══════════════════════════════════════════════════════════
function wireButtons() {
  // Billing
  document.getElementById('btn-b-load').addEventListener('click', loadBillingFamilies);
  document.getElementById('btn-b-excl').addEventListener('click', () => openModal('billing'));
  document.getElementById('btn-b-send').addEventListener('click', sendBillingTexts);
  document.getElementById('btn-b-dl').addEventListener('click', downloadBillingCSV);
  document.getElementById('btn-b-test').addEventListener('click', sendBillingTest);
  document.getElementById('btn-b-prev').addEventListener('click', previewBilling);
  document.getElementById('btn-b-rst').addEventListener('click', resetBilling);

  // Attendance
  document.getElementById('btn-a-load').addEventListener('click', loadAttFamilies);
  document.getElementById('btn-a-excl').addEventListener('click', () => openModal('attendance'));
  document.getElementById('btn-a-send').addEventListener('click', sendAttTexts);
  document.getElementById('btn-a-rst').addEventListener('click', resetAtt);

  // Settings
  document.getElementById('btn-save-cfg').addEventListener('click', saveSettings);

  // Modal
  document.getElementById('modal-cancel').addEventListener('click', closeModal);
  document.getElementById('modal-confirm').addEventListener('click', confirmModal);
  document.getElementById('excl-search').addEventListener('input', e => renderModalList(e.target.value));
  document.getElementById('modal-overlay').addEventListener('click', e => {
    if (e.target === document.getElementById('modal-overlay')) closeModal();
  });
}

// ═══════════════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', async () => {
  initTabs();
  wireButtons();
  await loadSettings();
  checkTokenStatus();
});
