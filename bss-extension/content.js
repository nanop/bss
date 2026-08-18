// content.js — injected into app.jackrabbitclass.com
// Extracts CSRF tokens and proxies Jackrabbit API calls on behalf of the popup.

// ── Ping handler (lets popup confirm content script is alive) ──
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {

  if (msg.type === 'PING') {
    sendResponse({ pong: true });
    return true;
  }

  if (msg.type === 'GET_TOKENS') {
    sendResponse(getTokens());
    return true;
  }

  if (msg.type === 'FETCH_FAMILIES') {
    const { minBalance } = msg;
    const tokens = getTokens();
    if (!tokens.legacy || !tokens.core) {
      sendResponse({ ok: false, error: 'CSRF tokens not found. Navigate to any Jackrabbit page and try again.' });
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

    fetch('https://app.jackrabbitclass.com/jr4.0/api/families/getfamilies', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        '__requestverificationtoken':     tokens.legacy,
        '__requestverificationtokencore': tokens.core,
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
      },
      body,
    })
      .then(r => r.json())
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));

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
      location,
      'category1[0]': '',
      hereDate,
      showRollNotes: 'No',
      showHomePhone: 'Yes',
      showFamilyBalance: 'Yes',
      includeStudentsWithScheduledAbsences: 'No',
      includeStudentsWithScheduledMakeups: 'Yes',
      showClasses: 'OnlyFirstClass',
      sortBy: 'ClassStartTimeStudent',
      showBarcodeID: 'No',
      'session[0]': '',
      forceRefresh: 'true',
    }).toString();

    fetch('https://app.jackrabbitclass.com/jr4.0/api/students/GetWhoIsHereGridData', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        '__requestverificationtoken':     tokens.legacy,
        '__requestverificationtokencore': tokens.core,
        'X-Requested-With': 'XMLHttpRequest',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
      },
      body,
    })
      .then(r => r.json())
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));

    return true;
  }
});

function getTokens() {
  const legacyInput = document.querySelector('input[name="__RequestVerificationToken"]');
  const coreInput   = document.querySelector('input[name="__RequestVerificationTokenCore"]');
  return {
    legacy: legacyInput?.value || null,
    core:   coreInput?.value   || null,
  };
}

// Signal to popup that content script is ready
window.__bssContentReady = true;
