(() => {
  if (window.__JIRA_BUG_HELPER_MAIN_INSTALLED__) {
    return;
  }
  window.__JIRA_BUG_HELPER_MAIN_INSTALLED__ = true;

  const CHANNEL = '__JIRA_BUG_HELPER_V1__';
  const MAX_LOGS = 200;
  const MAX_NETWORK = 200;
  const MAX_TEXT_LEN = 2500;
  const FETCH_BODY_READ_TIMEOUT_MS = 5000;
  const installedAt = new Date().toISOString();
  const installedLate = document.readyState !== 'loading';
  let isTopFrame = true;
  try {
    isTopFrame = window.top === window;
  } catch {
    isTopFrame = false;
  }

  let seq = 1;
  const store = {
    logs: [],
    network: []
  };

  function resolveUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return '';
    if (/^(data:|blob:|chrome-extension:|moz-extension:|https?:)/i.test(s)) {
      return s;
    }
    try {
      return new URL(s, window.location.href).toString();
    } catch {
      return s;
    }
  }

  function truncate(str, maxLen = MAX_TEXT_LEN) {
    if (typeof str !== 'string') return '';
    if (str.length <= maxLen) return str;
    return str.slice(0, maxLen) + `... [truncated ${str.length - maxLen} chars]`;
  }

  function safeSerialize(value, depth = 0, seen = new WeakSet()) {
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';

    const type = typeof value;
    if (type === 'string') return truncate(value, 1500);
    if (type === 'number' || type === 'boolean' || type === 'symbol') {
      return String(value);
    }
    if (type === 'bigint') return `${value}n`;
    if (type === 'function') {
      return `[Function ${value.name || 'anonymous'}]`;
    }

    if (value instanceof Error) {
      return value.stack || `${value.name}: ${value.message}`;
    }

    if (typeof Element !== 'undefined' && value instanceof Element) {
      const id = value.id ? `#${value.id}` : '';
      const cls =
        typeof value.className === 'string' && value.className.trim()
          ? '.' + value.className.trim().split(/\s+/).slice(0, 3).join('.')
          : '';
      return `<${value.tagName.toLowerCase()}${id}${cls}>`;
    }

    if (depth >= 3) {
      return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
    }

    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);

    try {
      if (Array.isArray(value)) {
        const items = value.slice(0, 20).map((item) => safeSerialize(item, depth + 1, seen));
        if (value.length > 20) items.push(`... +${value.length - 20} more`);
        return `[${items.join(', ')}]`;
      }

      const entries = Object.keys(value).slice(0, 20);
      const pairs = entries.map((k) => {
        let v;
        try {
          v = safeSerialize(value[k], depth + 1, seen);
        } catch {
          v = '[Unreadable]';
        }
        return `${k}: ${v}`;
      });
      if (Object.keys(value).length > 20) {
        pairs.push('...');
      }
      return `{${pairs.join(', ')}}`;
    } catch {
      try {
        return String(value);
      } catch {
        return '[Unserializable]';
      }
    }
  }

  function formatArgs(args) {
    const parts = [];
    let stack = '';
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg instanceof Error && !stack && arg.stack) {
        stack = truncate(arg.stack, MAX_TEXT_LEN);
      }
      parts.push(safeSerialize(arg));
    }
    return {
      message: truncate(parts.join(' '), MAX_TEXT_LEN),
      stack
    };
  }

  let notifyTimer = null;
  function notifyBridge() {
    if (notifyTimer) return;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      try {
        window.postMessage(
          {
            channel: CHANNEL,
            source: 'page-hook',
            type: 'CAPTURE_UPDATED',
            counts: {
              logs: store.logs.length,
              errors: store.logs.filter((l) => l.level === 'error').length,
              warns: store.logs.filter((l) => l.level === 'warn').length,
              network: store.network.length,
              networkFailed: store.network.filter((n) => n.outcome === 'failed').length,
              networkSuccess: store.network.filter((n) => n.outcome === 'success').length
            }
          },
          '*'
        );
      } catch {
        // Ignore postMessage failures
      }
    }, 250);
  }

  function pushLog(level, message, stack = '', source = '') {
    store.logs.push({
      id: `log_${seq++}`,
      level,
      message: truncate(String(message || ''), MAX_TEXT_LEN),
      stack: truncate(String(stack || ''), MAX_TEXT_LEN),
      source: truncate(String(source || ''), 300),
      frameUrl: truncate(window.location.href || '', 500),
      isTopFrame,
      timestamp: new Date().toISOString()
    });
    if (store.logs.length > MAX_LOGS) {
      store.logs.splice(0, store.logs.length - MAX_LOGS);
    }
    notifyBridge();
  }

  function isIgnoredUrl(url) {
    const s = String(url || '').trim();
    return !s || /^(data:|blob:|chrome-extension:|moz-extension:)/i.test(s);
  }

  function isBinaryContentType(contentType) {
    return /^(image|video|audio|font)\/|application\/(octet-stream|pdf|zip|gzip|wasm)/i.test(
      String(contentType || '').trim()
    );
  }

  const TRACE_HEADER_NAMES = [
    'x-trace-id',
    'trace-id',
    'traceid',
    'trace',
    'x-b3-traceid',
    'x-request-id',
    'request-id',
    'x-amzn-trace-id',
    'traceparent'
  ];

  function extractTraceIdFromHeadersObj(headersObj) {
    if (!headersObj) return '';
    try {
      if (typeof Headers !== 'undefined' && headersObj instanceof Headers) {
        for (const name of TRACE_HEADER_NAMES) {
          const val = headersObj.get(name);
          if (val && val.trim()) return val.trim();
        }
        return '';
      }
      if (Array.isArray(headersObj)) {
        for (const pair of headersObj) {
          if (!Array.isArray(pair) || pair.length < 2) continue;
          const k = String(pair[0] || '').toLowerCase().trim();
          if (TRACE_HEADER_NAMES.includes(k) && String(pair[1] || '').trim()) {
            return String(pair[1]).trim();
          }
        }
        return '';
      }
      if (typeof headersObj === 'object') {
        const lowerMap = {};
        for (const [k, v] of Object.entries(headersObj)) {
          lowerMap[String(k).toLowerCase().trim()] = String(v || '').trim();
        }
        for (const name of TRACE_HEADER_NAMES) {
          if (lowerMap[name]) return lowerMap[name];
        }
      }
    } catch {
      // Ignore
    }
    return '';
  }

  function extractTraceIdFromBody(bodyText) {
    if (typeof bodyText !== 'string' || !bodyText) return '';
    const match = bodyText.match(
      /["'](?:x[-_]?trace[-_]?id|trace[-_]?id|traceId|request[-_]?id|requestId)["']\s*:\s*["']([^"'\s]{4,128})["']/i
    );
    return match ? match[1].trim() : '';
  }

  function extractTraceIdFromXhr(xhr, reqHeaders) {
    try {
      const rawHeaders = xhr.getAllResponseHeaders?.() || '';
      if (rawHeaders) {
        const map = {};
        for (const line of rawHeaders.split(/\r?\n/)) {
          const idx = line.indexOf(':');
          if (idx <= 0) continue;
          const k = line.slice(0, idx).trim().toLowerCase();
          const v = line.slice(idx + 1).trim();
          if (k && v) map[k] = v;
        }
        const hit = extractTraceIdFromHeadersObj(map);
        if (hit) return hit;
      }
    } catch {
      // Ignore
    }
    for (const name of TRACE_HEADER_NAMES) {
      try {
        const v = xhr.getResponseHeader?.(name);
        if (v && v.trim()) return v.trim();
      } catch {
        // Ignore
      }
    }
    return extractTraceIdFromHeadersObj(reqHeaders);
  }

  function pushNetwork(entry) {
    const urlStr = resolveUrl(entry.url || '');
    if (isIgnoredUrl(urlStr)) return;
    const status = typeof entry.status === 'number' ? entry.status : 0;
    const error = truncate(String(entry.error || ''), 500);
    const isFailed = Boolean(error) || status === 0 || status >= 400;
    const responseBody = truncate(String(entry.responseBody || ''), 1800);
    const traceId = truncate(
      String(entry.traceId || extractTraceIdFromBody(responseBody) || ''),
      128
    );

    store.network.push({
      id: `net_${seq++}`,
      type: entry.type || 'fetch',
      method: (entry.method || 'GET').toUpperCase(),
      url: truncate(urlStr, 1000),
      status,
      statusText: truncate(String(entry.statusText || ''), 120),
      outcome: isFailed ? 'failed' : 'success',
      traceId,
      responseDate: truncate(String(entry.responseDate || ''), 80),
      responseLength: truncate(String(entry.responseLength || ''), 32),
      durationMs: Math.max(0, Math.round(entry.durationMs || 0)),
      requestBody: truncate(String(entry.requestBody || ''), 1200),
      responseBody,
      error,
      frameUrl: truncate(window.location.href || '', 500),
      isTopFrame,
      timestamp: new Date().toISOString()
    });

    // Prefer evicting oldest successful requests before dropping failed ones
    while (store.network.length > MAX_NETWORK) {
      const oldestSuccessIdx = store.network.findIndex((item) => item.outcome === 'success');
      if (oldestSuccessIdx >= 0) {
        store.network.splice(oldestSuccessIdx, 1);
      } else {
        store.network.shift();
      }
    }
    notifyBridge();
  }

  function serializeBodyPreview(body) {
    if (body === null || body === undefined) return '';
    if (typeof body === 'string') return truncate(body, 1200);
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
      return truncate(body.toString(), 1200);
    }
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const keys = [];
      try {
        for (const [k, v] of body.entries()) {
          keys.push(`${k}=${typeof v === 'string' ? truncate(v, 100) : '[File]'}`);
          if (keys.length >= 15) break;
        }
      } catch {
        return '[FormData]';
      }
      return `FormData(${keys.join('&')})`;
    }
    if (typeof Blob !== 'undefined' && body instanceof Blob) {
      return `[Blob type=${body.type || 'unknown'} size=${body.size}]`;
    }
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      return `[Binary byteLength=${body.byteLength}]`;
    }
    return safeSerialize(body);
  }

  // 1. Hook console methods
  const consoleLevels = ['error', 'warn', 'log', 'info', 'debug'];
  for (const level of consoleLevels) {
    const original = console[level];
    if (typeof original !== 'function') continue;
    console[level] = function (...args) {
      try {
        const { message, stack } = formatArgs(args);
        pushLog(level, message, stack, `console.${level}`);
      } catch {
        // Never break host page console
      }
      return original.apply(this, args);
    };
  }
  if (typeof console.assert === 'function') {
    const origAssert = console.assert;
    console.assert = function (condition, ...rest) {
      if (!condition) {
        try {
          const { message, stack } = formatArgs(rest.length > 0 ? rest : ['Assertion failed']);
          pushLog('error', `Assertion failed: ${message}`, stack, 'console.assert');
        } catch {
          // Ignore
        }
      }
      return origAssert.apply(this, arguments);
    };
  }

  // 1b. Observe browser-emitted deprecation / intervention / CSP reports (when supported)
  if (typeof ReportingObserver === 'function') {
    try {
      const observer = new ReportingObserver(
        (reports) => {
          for (const report of reports) {
            try {
              const type = String(report.type || 'report');
              const body = report.body || {};
              const msg =
                body.message ||
                (body.blockedURL
                  ? `CSP violation: ${body.effectiveDirective || ''} blocked ${body.blockedURL}`
                  : safeSerialize(body));
              const loc = body.sourceFile
                ? `${body.sourceFile}:${body.lineNumber || 0}:${body.columnNumber || 0}`
                : '';
              const level = type === 'csp-violation' ? 'error' : 'warn';
              pushLog(level, `[${type}] ${msg}`, '', loc ? `browser.${type} (${loc})` : `browser.${type}`);
            } catch {
              // Ignore
            }
          }
        },
        { types: ['deprecation', 'intervention', 'csp-violation'], buffered: true }
      );
      observer.observe();
    } catch {
      // Ignore if ReportingObserver options not supported
    }
  }

  // 2. Hook uncaught runtime errors & resource load errors
  window.addEventListener(
    'error',
    (event) => {
      try {
        if (event instanceof ErrorEvent) {
          const loc = event.filename
            ? `${event.filename}:${event.lineno || 0}:${event.colno || 0}`
            : '';
          const stack = event.error && event.error.stack ? event.error.stack : '';
          pushLog(
            'error',
            event.message || 'Uncaught Error',
            stack,
            loc ? `window.onerror (${loc})` : 'window.onerror'
          );
        } else if (event.target && event.target !== window) {
          const target = event.target;
          const tag = (target.tagName || 'RESOURCE').toLowerCase();
          const src = target.src || target.href || '';
          if (src) {
            pushLog('error', `资源加载失败: <${tag}> ${src}`, '', 'resource.error');
          }
        }
      } catch {
        // Ignore
      }
    },
    true
  );

  // 3. Hook unhandled promise rejections
  window.addEventListener('unhandledrejection', (event) => {
    try {
      const reason = event.reason;
      let message = 'Unhandled Promise Rejection';
      let stack = '';
      if (reason instanceof Error) {
        message = `UnhandledRejection: ${reason.name}: ${reason.message}`;
        stack = reason.stack || '';
      } else {
        message = `UnhandledRejection: ${safeSerialize(reason)}`;
      }
      pushLog('error', message, stack, 'unhandledrejection');
    } catch {
      // Ignore
    }
  });

  // 4. Hook window.fetch
  if (typeof window.fetch === 'function') {
    const originalFetch = window.fetch;
    window.fetch = function (input, init = {}) {
      const startTime = performance.now();
      let url = '';
      let method = 'GET';
      let requestBody = '';
      let reqTraceId = '';

      try {
        if (typeof input === 'string') {
          url = input;
        } else if (input instanceof URL) {
          url = input.toString();
        } else if (input && typeof input === 'object') {
          url = input.url || '';
          method = input.method || 'GET';
          if (input.headers) {
            reqTraceId = extractTraceIdFromHeadersObj(input.headers);
          }
        }
        if (init && init.method) {
          method = init.method;
        }
        if (init && init.headers && !reqTraceId) {
          reqTraceId = extractTraceIdFromHeadersObj(init.headers);
        }
        if (init && init.body !== undefined) {
          requestBody = serializeBodyPreview(init.body);
        }
      } catch {
        // Ignore parse failures
      }

      return originalFetch.apply(this, arguments).then(
        (response) => {
          try {
            if (response) {
              const durationMs = performance.now() - startTime;
              const status = typeof response.status === 'number' ? response.status : 0;
              const statusText = response.statusText || '';
              const finalUrl = response.url || url;
              const contentType = response.headers?.get?.('content-type') || '';
              const traceId = extractTraceIdFromHeadersObj(response.headers) || reqTraceId;
              const responseDate = response.headers?.get?.('date') || '';
              const responseLength = response.headers?.get?.('content-length') || '';

              if (status === 204 || response.type === 'opaque') {
                pushNetwork({
                  type: 'fetch',
                  method,
                  url: finalUrl,
                  status,
                  statusText,
                  traceId,
                  responseDate,
                  responseLength,
                  durationMs,
                  requestBody,
                  responseBody: response.type === 'opaque' ? '[Opaque cross-origin response]' : ''
                });
              } else if (/^text\/event-stream\b/i.test(contentType)) {
                pushNetwork({
                  type: 'fetch',
                  method,
                  url: finalUrl,
                  status,
                  statusText,
                  traceId,
                  responseDate,
                  responseLength,
                  durationMs,
                  requestBody,
                  responseBody: '[EventStream response]'
                });
              } else if (isBinaryContentType(contentType)) {
                pushNetwork({
                  type: 'fetch',
                  method,
                  url: finalUrl,
                  status,
                  statusText,
                  traceId,
                  responseDate,
                  responseLength,
                  durationMs,
                  requestBody,
                  responseBody: `[Binary response: ${contentType}]`
                });
              } else {
                let cloned = null;
                try {
                  cloned = response.clone();
                } catch {
                  pushNetwork({
                    type: 'fetch',
                    method,
                    url: finalUrl,
                    status,
                    statusText,
                    traceId,
                    responseDate,
                    responseLength,
                    durationMs,
                    requestBody,
                    responseBody: '[Unable to clone response body]'
                  });
                }
                if (cloned) {
                  let settled = false;
                  const finishFetch = (bodyText) => {
                    if (settled) return;
                    settled = true;
                    pushNetwork({
                      type: 'fetch',
                      method,
                      url: finalUrl,
                      status,
                      statusText,
                      traceId,
                      responseDate,
                      responseLength,
                      durationMs,
                      requestBody,
                      responseBody: bodyText
                    });
                  };
                  const readTimer = setTimeout(() => {
                    finishFetch('[Response body read timeout]');
                  }, FETCH_BODY_READ_TIMEOUT_MS);
                  cloned
                    .text()
                    .then((bodyText) => {
                      clearTimeout(readTimer);
                      finishFetch(bodyText);
                    })
                    .catch(() => {
                      clearTimeout(readTimer);
                      finishFetch('[Unable to read response body]');
                    });
                }
              }
            }
          } catch {
            // Never interfere with host page fetch
          }
          return response;
        },
        (err) => {
          try {
            pushNetwork({
              type: 'fetch',
              method,
              url,
              status: 0,
              statusText: 'Network Error',
              traceId: reqTraceId,
              durationMs: performance.now() - startTime,
              requestBody,
              error: err instanceof Error ? err.message : String(err)
            });
          } catch {
            // Ignore
          }
          throw err;
        }
      );
    };
  }

  // 5. Hook XMLHttpRequest
  if (typeof XMLHttpRequest !== 'undefined') {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

    XMLHttpRequest.prototype.open = function (method, url) {
      this.__jiraBugMeta = {
        method: method || 'GET',
        url: typeof url === 'string' ? url : String(url || ''),
        startTime: 0,
        requestBody: '',
        requestHeaders: {},
        recorded: false
      };
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      try {
        if (this.__jiraBugMeta && name) {
          this.__jiraBugMeta.requestHeaders[String(name).toLowerCase()] = String(value || '');
        }
      } catch {
        // Ignore
      }
      return origSetHeader.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function (body) {
      const meta = this.__jiraBugMeta;
      if (meta) {
        meta.startTime = performance.now();
        meta.requestBody = serializeBodyPreview(body);

        const recordRequest = (errorLabel = '', forceRecord = false) => {
          if (meta.recorded) return;
          const status = this.status || 0;
          if (status > 0 || errorLabel || forceRecord) {
            meta.recorded = true;
            const effectiveError = errorLabel || (status === 0 ? 'XHR Failed (status 0)' : '');
            let responseBody = '';
            let responseDate = '';
            let responseLength = '';
            try {
              const contentType = this.getResponseHeader?.('content-type') || '';
              responseDate = this.getResponseHeader?.('date') || '';
              responseLength = this.getResponseHeader?.('content-length') || '';
              if (isBinaryContentType(contentType)) {
                responseBody = `[Binary response: ${contentType}]`;
              } else if (!this.responseType || this.responseType === 'text') {
                responseBody = this.responseText || '';
              } else if (this.responseType === 'json') {
                responseBody = safeSerialize(this.response);
              } else {
                responseBody = `[${this.responseType} response]`;
              }
            } catch {
              responseBody = '[Unable to read XHR response]';
            }
            const traceId = extractTraceIdFromXhr(this, meta.requestHeaders);
            pushNetwork({
              type: 'xhr',
              method: meta.method,
              url: this.responseURL || meta.url,
              status,
              statusText: this.statusText || effectiveError,
              traceId,
              responseDate,
              responseLength,
              durationMs: performance.now() - meta.startTime,
              requestBody: meta.requestBody,
              responseBody,
              error: effectiveError
            });
          }
        };

        this.addEventListener('error', () => recordRequest('XHR Network Error', true));
        this.addEventListener('timeout', () => recordRequest('XHR Timeout', true));
        this.addEventListener('abort', () => recordRequest('XHR Aborted', true));
        this.addEventListener('loadend', () => recordRequest('', true));
      }
      return origSend.apply(this, arguments);
    };
  }

  // 6. Direct API for chrome.scripting.executeScript (bypasses window.postMessage interference & supports all frames)
  const api = {
    version: 2,
    ping() {
      return {
        ok: true,
        installedAt,
        installedLate,
        isTopFrame,
        frameUrl: window.location.href || ''
      };
    },
    getData() {
      return {
        ok: true,
        installedAt,
        installedLate,
        isTopFrame,
        frameUrl: window.location.href || '',
        env: isTopFrame
          ? {
              title: document.title || '',
              url: window.location.href || '',
              userAgent: navigator.userAgent || '',
              platform: navigator.platform || '',
              language: navigator.language || '',
              viewport: `${window.innerWidth} x ${window.innerHeight}`,
              screen: `${window.screen?.width || 0} x ${window.screen?.height || 0}`,
              devicePixelRatio: window.devicePixelRatio || 1,
              capturedAt: new Date().toISOString()
            }
          : null,
        logs: store.logs.slice(),
        network: store.network.slice()
      };
    },
    clear(target = 'all') {
      if (target === 'logs' || target === 'all') {
        store.logs.length = 0;
      }
      if (target === 'network' || target === 'all') {
        store.network.length = 0;
      }
      notifyBridge();
      return { ok: true };
    }
  };
  try {
    Object.defineProperty(window, '__JIRA_BUG_HELPER_API__', {
      value: api,
      configurable: true,
      enumerable: false,
      writable: false
    });
  } catch {
    window.__JIRA_BUG_HELPER_API__ = api;
  }

  // 7. Bridge communication (live updates + backward-compatible fallback)
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.channel !== CHANNEL) {
      return;
    }
    if (event.data.source !== 'bridge') return;

    const { type, requestId, target } = event.data;

    if (type === 'PING_HOOK') {
      window.postMessage(
        {
          channel: CHANNEL,
          source: 'page-hook',
          type: 'PING_HOOK_RESPONSE',
          requestId,
          payload: api.ping()
        },
        '*'
      );
    } else if (type === 'GET_CAPTURED_DATA') {
      window.postMessage(
        {
          channel: CHANNEL,
          source: 'page-hook',
          type: 'CAPTURED_DATA_RESPONSE',
          requestId,
          payload: {
            logs: store.logs.slice(),
            network: store.network.slice(),
            installedLate
          }
        },
        '*'
      );
    } else if (type === 'CLEAR_CAPTURED_DATA') {
      api.clear(target || 'all');
      window.postMessage(
        {
          channel: CHANNEL,
          source: 'page-hook',
          type: 'CLEAR_CAPTURED_RESPONSE',
          requestId,
          ok: true
        },
        '*'
      );
    }
  });
})();
