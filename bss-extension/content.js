// content.js — isolated world
// Uses postMessage to receive from interceptor.js (MAIN world)
// Routes storage through background service worker

// Storage helpers via background
function storageSave(data) {
  chrome.runtime.sendMessage({ type: 'STORAGE_SET', data });
}
function storageGet(keys) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'STORAGE_GET', keys }, res => resolve(res?.data || {}));
  });
}
function storageClear() {
  chrome.runtime.sendMessage({ type: 'STORAGE_CLEAR' });
}

// Ask page world for already-captured data on load
window.postMessage({ source: 'bss-content', type: 'get-captured' }, '*');

// Receive postMessages from interceptor.js (MAIN world)
window.addEventListener('message', (e) => {
  if (!e.data || e.data.source !== 'bss-interceptor') return;

  if (['whoIsHere', 'classes', 'families'].includes(e.data.type)) {
    const key = `bss_${e.data.type}`;
    console.log(`[BSS] postMessage ${e.data.type} → saving:`, e.data.body.slice(0, 80));
    storageSave({ [key]: e.data.body });
  }

  if (e.data.type === 'captured-response') {
    const toStore = {};
    if (e.data.captured.whoIsHere) toStore.bss_whoIsHere = e.data.captured.whoIsHere;
    if (e.data.captured.classes)   toStore.bss_classes   = e.data.captured.classes;
    if (e.data.captured.families)  toStore.bss_families  = e.data.captured.families;
    if (Object.keys(toStore).length) storageSave(toStore);
  }
});

// Clear storage on URL change
let _lastUrl = window.location.href;
setInterval(() => {
  if (window.location.href !== _lastUrl) {
    _lastUrl = window.location.href;
    storageClear();
    console.log('[BSS] URL changed — cleared storage');
  }
}, 500);

// ═══════════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════════
function getTokens() {
  const l = document.querySelector('input[name="__RequestVerificationToken"]');
  const c = document.querySelector('input[name="__RequestVerificationTokenCore"]');
  return { legacy: l?.value || null, core: c?.value || null };
}

function callJR(url, body, tokens) {
  return fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type':                   'application/x-www-form-urlencoded; charset=UTF-8',
      '__requestverificationtoken':     tokens.legacy,
      '__requestverificationtokencore': tokens.core,
      'X-Requested-With':               'XMLHttpRequest',
      'Accept':                         'application/json, text/javascript, */*; q=0.01',
    },
    body,
  }).then(r => r.json());
}

function summarise(body) {
  try {
    const p = new URLSearchParams(body);
    const parts = [];
    const date     = p.get('hereDate');
    const location = p.get('location');
    const filter   = p.get('filter');
    if (filter && filter.trim()) parts.push(`filter: ${filter}`);
    if (date)     parts.push(`date: ${date.replace('T00:00','')}`);
    if (location) parts.push(`location: ${location}`);
    return parts.length ? parts.join(' | ') : '(no filters)';
  } catch { return body.slice(0, 120); }
}

function buildFinalBody(capturedBody) {
  const params = new URLSearchParams(capturedBody);
  params.set('pageSize',     '1000');
  params.set('forceRefresh', 'true');
  const urlParams = new URLSearchParams(window.location.search);
  const rawDate   = urlParams.get('HereDate');
  if (rawDate) {
    const parts = rawDate.split('/');
    if (parts.length === 3) {
      const [m, d, y] = parts;
      const apiDate = `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}T00:00`;
      params.set('hereDate', apiDate);
      console.log('[BSS] hereDate from URL:', apiDate);
    }
  }
  const body = params.toString();
  console.log('[BSS] Final body:', body);
  return body;
}

// ═══════════════════════════════════════════════════════════
//  MESSAGE HANDLER
// ═══════════════════════════════════════════════════════════
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  if (msg.type === 'PING') {
    sendResponse({ pong: true });
    return true;
  }

  if (msg.type === 'GET_TOKENS') {
    sendResponse(getTokens());
    return true;
  }

  if (msg.type === 'GET_CAPTURED') {
    window.postMessage({ source: 'bss-content', type: 'get-captured' }, '*');
    setTimeout(async () => {
      const stored = await storageGet(['bss_whoIsHere', 'bss_classes', 'bss_families']);
      console.log('[BSS] GET_CAPTURED:', stored.bss_whoIsHere?.slice(0,80) || 'empty');
      const result = { ok: true, captured: {} };
      if (stored.bss_whoIsHere) result.captured.whoIsHere = { body: stored.bss_whoIsHere, summary: summarise(stored.bss_whoIsHere) };
      if (stored.bss_classes)   result.captured.classes   = { body: stored.bss_classes,   summary: summarise(stored.bss_classes)   };
      if (stored.bss_families)  result.captured.families  = { body: stored.bss_families,  summary: summarise(stored.bss_families)  };
      sendResponse(result);
    }, 300);
    return true;
  }

  if (msg.type === 'REPLAY_CAPTURED') {
    const tokens = getTokens();
    if (!tokens.legacy || !tokens.core) {
      sendResponse({ ok: false, error: 'CSRF tokens not found.' });
      return true;
    }
    storageGet(['bss_whoIsHere']).then(stored => {
      const capturedBody = stored.bss_whoIsHere;
      console.log('[BSS] REPLAY body:', capturedBody?.slice(0,100) || 'NULL');
      if (!capturedBody) {
        sendResponse({ ok: false, error: 'Nothing captured — go to WhoIsHereResults in Jackrabbit, let it fully load, then try again.' });
        return;
      }
      const finalBody = buildFinalBody(capturedBody);
      callJR(
        'https://app.jackrabbitclass.com/jr4.0/api/students/GetWhoIsHereGridData',
        finalBody,
        tokens
      )
        .then(data => {
          console.log('[BSS] API Total:', data.Total, 'rows:', data.Data?.length);
          sendResponse({ ok: true, data });
        })
        .catch(err => sendResponse({ ok: false, error: err.message }));
    });
    return true;
  }

  if (msg.type === 'FETCH_FAMILIES') {
    const { minBalance } = msg;
    const tokens = getTokens();
    if (!tokens.legacy || !tokens.core) {
      sendResponse({ ok: false, error: 'CSRF tokens not found.' });
      return true;
    }
    const body = new URLSearchParams({
      sort: '', page: '1', pageSize: '500', group: '',
      filter: `Balance~gte~${minBalance}`,
      'AdditionalFilters.Status.dataKey': 'Status',
      'AdditionalFilters.Status.values[0].value': 'Active',
      'AdditionalFilters.Status.values[0].operator': 'eq',
      'AdditionalFilters.Status.valuesLogic': 'or',
      'AdditionalFilters.Status.handlingType': 'Custom',
      forceRefresh: 'false',
    }).toString();
    callJR('https://app.jackrabbitclass.com/jr4.0/api/families/getfamilies', body, tokens)
      .then(data => sendResponse({ ok: true, data }))
      .catch(err  => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'FETCH_ATTENDANCE') {
    const { location, hereDate } = msg;
    const tokens = getTokens();
    if (!tokens.legacy || !tokens.core) {
      sendResponse({ ok: false, error: 'CSRF tokens not found.' });
      return true;
    }
    const body = new URLSearchParams({
      sort: '', page: '1', pageSize: '500', group: '', filter: '', aggregate: '',
      location, 'category1[0]': '', hereDate,
      showRollNotes: 'No', showHomePhone: 'Yes', showFamilyBalance: 'Yes',
      includeStudentsWithScheduledAbsences: 'No',
      includeStudentsWithScheduledMakeups: 'Yes',
      showClasses: 'OnlyFirstClass', sortBy: 'ClassStartTimeStudent',
      showBarcodeID: 'No', 'session[0]': '', forceRefresh: 'true',
    }).toString();
    callJR('https://app.jackrabbitclass.com/jr4.0/api/students/GetWhoIsHereGridData', body, tokens)
      .then(data => sendResponse({ ok: true, data }))
      .catch(err  => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'TRIGGER_REFETCH') {
    const btn = document.querySelector('input[type="submit"], button[type="submit"], #btnSearch');
    if (btn) {
      btn.click();
      sendResponse({ ok: true, method: 'button_click' });
    } else {
      sendResponse({ ok: false, error: 'No search button found.' });
    }
    return true;
  }

});

window.__bssContentReady = true;
