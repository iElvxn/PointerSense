// Classic content script. Manifest content scripts can't be ES modules, so this
// loads the real pipeline (content.js) as a module from the extension's files.
(async () => {
  try {
    await import(chrome.runtime.getURL('content/content.js'));
  } catch (err) {
    console.warn('[PointerSense] failed to load content script:', err);
  }
})();
