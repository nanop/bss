// background.js — service worker
// Manages the extension window and acts as storage broker for captured requests

let bssWindowId = null;

// ── Open extension as persistent window ───────────────────
chrome.action.onClicked.addListener(async () => {
  if (bssWindowId !== null) {
    try {
      await chrome.windows.update(bssWindowId, { focused: true });
      return;
    } catch {
      bssWindowId = null;
    }
  }
  const win = await chrome.windows.create({
    url:    chrome.runtime.getURL('popup.html'),
    type:   'popup',
    width:  660,
    height: 900,
    top:    100,
    left:   100,
    focused: true,
  });
  bssWindowId = win.id;
  chrome.windows.onRemoved.addListener(function onRemoved(windowId) {
    if (windowId === bssWindowId) {
      bssWindowId = null;
      chrome.windows.onRemoved.removeListener(onRemoved);
    }
  });
});

// ── Storage broker — popup reads/writes storage via background ─
// This avoids chrome.storage access issues in content scripts
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'STORAGE_SET') {
    chrome.storage.session.set(msg.data, () => {
      sendResponse({ ok: true });
    });
    return true;
  }
  if (msg.type === 'STORAGE_GET') {
    chrome.storage.session.get(msg.keys, (result) => {
      sendResponse({ ok: true, data: result });
    });
    return true;
  }
  if (msg.type === 'STORAGE_CLEAR') {
    chrome.storage.session.remove(['bss_whoIsHere', 'bss_classes', 'bss_families'], () => {
      sendResponse({ ok: true });
    });
    return true;
  }
});
