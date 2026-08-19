// interceptor.js — injected into the PAGE'S world (not isolated content script world)
// This means it shares the same XHR/fetch as Jackrabbit's own JS.

(function () {
  const _captured = {
    whoIsHere: null,
    classes:   null,
    families:  null,
  };

  // ── Intercept fetch ─────────────────────────────────────
  const _origFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input?.url || '');
    if (init?.body && typeof init.body === 'string') {
      if (url.includes('GetWhoIsHereGridData')) {
        _captured.whoIsHere = init.body;
        console.log('[BSS-PAGE] ✓ fetch captured WhoIsHere:', init.body.slice(0, 200));
        window.postMessage({ source: 'bss-interceptor', type: 'whoIsHere', body: init.body }, '*');
      }
      if (url.includes('GetClasses')) {
        _captured.classes = init.body;
        console.log('[BSS-PAGE] ✓ fetch captured Classes:', init.body.slice(0, 200));
        window.postMessage({ source: 'bss-interceptor', type: 'classes', body: init.body }, '*');
      }
      if (url.includes('getfamilies')) {
        _captured.families = init.body;
        console.log('[BSS-PAGE] ✓ fetch captured Families:', init.body.slice(0, 200));
        window.postMessage({ source: 'bss-interceptor', type: 'families', body: init.body }, '*');
      }
    }
    return _origFetch(input, init);
  };

  // ── Intercept XHR ───────────────────────────────────────
  const _origOpen = XMLHttpRequest.prototype.open;
  const _origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this._bssUrl = url || '';
    return _origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    if (body && typeof body === 'string' && this._bssUrl) {
      if (this._bssUrl.includes('GetWhoIsHereGridData')) {
        _captured.whoIsHere = body;
        console.log('[BSS-PAGE] ✓ XHR captured WhoIsHere:', body.slice(0, 200));
        window.postMessage({ source: 'bss-interceptor', type: 'whoIsHere', body }, '*');
      }
      if (this._bssUrl.includes('GetClasses')) {
        _captured.classes = body;
        console.log('[BSS-PAGE] ✓ XHR captured Classes:', body.slice(0, 200));
        window.postMessage({ source: 'bss-interceptor', type: 'classes', body }, '*');
      }
      if (this._bssUrl.includes('getfamilies')) {
        _captured.families = body;
        console.log('[BSS-PAGE] ✓ XHR captured Families:', body.slice(0, 200));
        window.postMessage({ source: 'bss-interceptor', type: 'families', body }, '*');
      }
    }
    return _origSend.apply(this, arguments);
  };

  // ── Expose captured data to content script via CustomEvent ─
  window.addEventListener('message', (e) => {
    if (e.data?.source === 'bss-content' && e.data?.type === 'get-captured') {
      window.postMessage({ source: 'bss-interceptor', type: 'captured-response', captured: _captured }, '*');
    }
  });

  // Clear captured data when URL changes so stale dates don't persist
  let _lastUrl = window.location.href;
  setInterval(() => {
    if (window.location.href !== _lastUrl) {
      _lastUrl = window.location.href;
      _captured.whoIsHere = null;
      _captured.classes   = null;
      _captured.families  = null;
      console.log('[BSS-PAGE] URL changed — cleared captured data');
    }
  }, 500);

  console.log('[BSS-PAGE] Interceptor installed in page world ✓');
})();
