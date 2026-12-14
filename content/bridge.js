(() => {
  if (window.__JIRA_BUG_HELPER_BRIDGE_INSTALLED__) {
    return;
  }
  window.__JIRA_BUG_HELPER_BRIDGE_INSTALLED__ = true;

  const CHANNEL = '__JIRA_BUG_HELPER_V1__';
  const pendingRequests = new Map();
  let reqCounter = 1;

  function sendToPageHook(type, extra = {}, timeoutMs = 1500) {
    return new Promise((resolve) => {
      const requestId = `req_${reqCounter++}_${Date.now()}`;
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        resolve(null);
      }, timeoutMs);

      pendingRequests.set(requestId, (data) => {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        resolve(data);
      });

      window.postMessage(
        {
          channel: CHANNEL,
          source: 'bridge',
          type,
          requestId,
          ...extra
        },
        '*'
      );
    });
  }

  function collectEnvironment() {
    return {
      title: document.title || '',
      url: window.location.href || '',
      userAgent: navigator.userAgent || '',
      platform: navigator.platform || '',
      language: navigator.language || '',
      viewport: `${window.innerWidth} x ${window.innerHeight}`,
      screen: `${window.screen?.width || 0} x ${window.screen?.height || 0}`,
      devicePixelRatio: window.devicePixelRatio || 1,
      capturedAt: new Date().toISOString()
    };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.channel !== CHANNEL) {
      return;
    }
    if (event.data.source !== 'page-hook') return;

    const { type, requestId, payload, counts } = event.data;

    if (requestId && pendingRequests.has(requestId)) {
      const resolver = pendingRequests.get(requestId);
      resolver(
        type === 'CAPTURED_DATA_RESPONSE' || type === 'PING_HOOK_RESPONSE' ? payload : { ok: true }
      );
      return;
    }

    if (type === 'CAPTURE_UPDATED') {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'PAGE_CAPTURE_UPDATED',
            counts,
            url: window.location.href
          },
          () => {
            // Read lastError to avoid unchecked runtime.lastError warnings when side panel is closed
            void chrome.runtime.lastError;
          }
        );
      } catch {
        // Extension context invalidated on reload
      }
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;

    if (message.type === 'PING_BRIDGE') {
      sendToPageHook('PING_HOOK', {}, 300).then((pong) => {
        sendResponse({
          ok: true,
          hookReady: Boolean(pong),
          installedLate: Boolean(pong?.installedLate)
        });
      });
      return true;
    }

    if (message.type === 'GET_PAGE_DATA') {
      sendToPageHook('GET_CAPTURED_DATA').then((captured) => {
        sendResponse({
          ok: true,
          env: collectEnvironment(),
          logs: captured?.logs || [],
          network: captured?.network || [],
          hookReady: Boolean(captured),
          installedLate: Boolean(captured?.installedLate)
        });
      });
      return true;
    }

    if (message.type === 'CLEAR_PAGE_DATA') {
      sendToPageHook('CLEAR_CAPTURED_DATA', { target: message.target || 'all' }).then(() => {
        sendResponse({ ok: true });
      });
      return true;
    }
  });
})();
