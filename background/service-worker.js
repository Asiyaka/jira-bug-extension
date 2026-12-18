import {
  extractJiraContextFromUrl,
  testConnection,
  getProjects,
  getProjectMeta,
  getCreateFields,
  getIssueDetails,
  getIssueTransitionContext,
  transitionIssue,
  searchRequirements,
  searchTicketBugs,
  searchAssignableUsers,
  createBugIssue,
  linkIssues,
  uploadAttachment,
  buildFullLogAttachmentText
} from '../lib/jira-api.js';

// Enable clicking the toolbar icon to open the Side Panel directly
async function configureSidePanelBehavior() {
  if (chrome.sidePanel?.setPanelBehavior) {
    try {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    } catch (err) {
      console.warn('[JiraBugHelper] setPanelBehavior failed:', err);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
});

configureSidePanelBehavior();

// Capture raw HTTP response headers + fallback xmlhttprequest/fetch ledger across all frames & workers
const MAX_TAB_HEADERS = 250;
const MAX_TAB_WEBREQUESTS = 250;
const SESSION_WEBREQ_KEY = 'jira_bug_helper_webreq_cache_v1';
const tabHeadersCache = new Map();
const tabWebReqCache = new Map(); // tabId -> Array<entry>
const pendingWebRequests = new Map(); // requestId -> { tabId, frameId, method, url, startTime }
let sessionHydrated = false;
let sessionHydratePromise = null;
let sessionPersistTimer = null;

const TRACE_HEADER_PRIORITY = [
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

function extractHeaderMeta(responseHeaders = []) {
  const map = new Map();
  for (const h of responseHeaders) {
    if (!h || !h.name) continue;
    const key = String(h.name).toLowerCase().trim();
    const val = String(h.value || '').trim();
    if (key && val && !map.has(key)) {
      map.set(key, val);
    }
  }
  let traceId = '';
  for (const name of TRACE_HEADER_PRIORITY) {
    if (map.has(name)) {
      traceId = map.get(name);
      break;
    }
  }
  return {
    traceId,
    responseDate: map.get('date') || '',
    responseLength: map.get('content-length') || ''
  };
}

function hydrateWebReqCacheFromSession() {
  if (sessionHydrated) return Promise.resolve();
  if (sessionHydratePromise) return sessionHydratePromise;
  if (!chrome.storage?.session?.get) {
    sessionHydrated = true;
    return Promise.resolve();
  }
  sessionHydratePromise = chrome.storage.session
    .get(SESSION_WEBREQ_KEY)
    .then((data) => {
      const saved = data?.[SESSION_WEBREQ_KEY];
      if (saved && typeof saved === 'object') {
        for (const [tidStr, list] of Object.entries(saved)) {
          const tid = Number(tidStr);
          if (!Number.isFinite(tid) || !Array.isArray(list)) continue;
          const existing = tabWebReqCache.get(tid) || [];
          if (existing.length === 0) {
            tabWebReqCache.set(tid, list.slice(-MAX_TAB_WEBREQUESTS));
          } else {
            const seen = new Set(existing.map((x) => x.requestId));
            const merged = [...list.filter((x) => !seen.has(x.requestId)), ...existing];
            tabWebReqCache.set(tid, merged.slice(-MAX_TAB_WEBREQUESTS));
          }
        }
      }
      sessionHydrated = true;
    })
    .catch(() => {
      sessionHydrated = true;
    });
  return sessionHydratePromise;
}

function schedulePersistWebReqCache() {
  if (!chrome.storage?.session?.set) return;
  if (sessionPersistTimer) return;
  sessionPersistTimer = setTimeout(() => {
    sessionPersistTimer = null;
    try {
      const serialized = {};
      for (const [tid, list] of tabWebReqCache.entries()) {
        if (Array.isArray(list) && list.length > 0) {
          serialized[String(tid)] = list.slice(-MAX_TAB_WEBREQUESTS);
        }
      }
      chrome.storage.session.set({ [SESSION_WEBREQ_KEY]: serialized }).catch(() => {});
    } catch {
      // Ignore storage quota errors
    }
  }, 400);
}

const webReqNotifyTimers = new Map();
function notifySidePanelWebReqUpdated(tabId) {
  if (tabId < 0 || webReqNotifyTimers.has(tabId)) return;
  const timer = setTimeout(() => {
    webReqNotifyTimers.delete(tabId);
    try {
      chrome.runtime.sendMessage({ type: 'PAGE_CAPTURE_UPDATED', tabId, source: 'webRequest' }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Ignore if sidepanel is closed
    }
  }, 450);
  webReqNotifyTimers.set(tabId, timer);
}

function upsertTabWebRequest(tabId, entry) {
  if (tabId < 0 || !entry?.requestId) return;
  let list = tabWebReqCache.get(tabId);
  if (!list) {
    list = [];
    tabWebReqCache.set(tabId, list);
  }
  const idx = list.findIndex((item) => item.requestId === entry.requestId);
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...entry };
  } else {
    list.push(entry);
    while (list.length > MAX_TAB_WEBREQUESTS) {
      const oldestSuccessIdx = list.findIndex((item) => item.outcome === 'success');
      if (oldestSuccessIdx >= 0) {
        list.splice(oldestSuccessIdx, 1);
      } else {
        list.shift();
      }
    }
  }
  schedulePersistWebReqCache();
}

function registerWebRequestTraceListener() {
  if (!chrome.webRequest) return;

  const xhrFilter = {
    urls: ['http://*/*', 'https://*/*'],
    types: ['xmlhttprequest']
  };
  const headerFilter = {
    urls: ['http://*/*', 'https://*/*'],
    types: ['xmlhttprequest', 'other']
  };
  const mainFrameFilter = {
    urls: ['http://*/*', 'https://*/*'],
    types: ['main_frame']
  };

  // Clear tab network cache when a full top-level navigation begins
  if (chrome.webRequest.onBeforeRequest) {
    try {
      chrome.webRequest.onBeforeRequest.addListener((details) => {
        if (!details || details.tabId < 0 || details.frameId !== 0) return;
        tabHeadersCache.delete(details.tabId);
        tabWebReqCache.delete(details.tabId);
        schedulePersistWebReqCache();
      }, mainFrameFilter);

      chrome.webRequest.onBeforeRequest.addListener((details) => {
        if (!details || details.tabId < 0 || !details.url) return;
        const method = String(details.method || 'GET').toUpperCase();
        if (method === 'OPTIONS') return;
        pendingWebRequests.set(String(details.requestId), {
          tabId: details.tabId,
          frameId: typeof details.frameId === 'number' ? details.frameId : 0,
          method,
          url: details.url,
          startTime: Number(details.timeStamp || Date.now())
        });
        if (pendingWebRequests.size > 600) {
          const oldestKey = pendingWebRequests.keys().next().value;
          if (oldestKey !== undefined) pendingWebRequests.delete(oldestKey);
        }
      }, xhrFilter);
    } catch (err) {
      console.warn('[JiraBugHelper] webRequest onBeforeRequest registration failed:', err);
    }
  }

  // Capture raw response headers (including cross-origin Trace IDs hidden from page JS by CORS)
  if (chrome.webRequest.onHeadersReceived) {
    const headerListener = (details) => {
      if (!details || details.tabId < 0 || !details.url) return;
      const method = String(details.method || 'GET').toUpperCase();
      if (method === 'OPTIONS') return;
      const meta = extractHeaderMeta(details.responseHeaders);

      if (meta.traceId || meta.responseDate || meta.responseLength) {
        let list = tabHeadersCache.get(details.tabId);
        if (!list) {
          list = [];
          tabHeadersCache.set(details.tabId, list);
        }
        list.push({
          requestId: String(details.requestId || ''),
          url: details.url,
          method,
          statusCode: Number(details.statusCode || 0),
          traceId: meta.traceId,
          responseDate: meta.responseDate,
          responseLength: meta.responseLength,
          timeStamp: Number(details.timeStamp || Date.now())
        });
        if (list.length > MAX_TAB_HEADERS) {
          list.splice(0, list.length - MAX_TAB_HEADERS);
        }
      }

      if (details.type === 'xmlhttprequest') {
        const reqId = String(details.requestId || '');
        const pending = pendingWebRequests.get(reqId);
        if (pending) {
          pending.traceId = meta.traceId || pending.traceId || '';
          pending.responseDate = meta.responseDate || pending.responseDate || '';
          pending.responseLength = meta.responseLength || pending.responseLength || '';
          pending.statusLine = String(details.statusLine || '');
        }
      }
    };

    try {
      chrome.webRequest.onHeadersReceived.addListener(headerListener, headerFilter, [
        'responseHeaders',
        'extraHeaders'
      ]);
    } catch {
      try {
        chrome.webRequest.onHeadersReceived.addListener(headerListener, headerFilter, ['responseHeaders']);
      } catch (err) {
        console.warn('[JiraBugHelper] webRequest onHeadersReceived registration failed:', err);
      }
    }
  }

  // Capture completed XHR/Fetch requests (works even across iframes, workers, or late-injected pages)
  if (chrome.webRequest.onCompleted) {
    try {
      chrome.webRequest.onCompleted.addListener((details) => {
        if (!details || details.tabId < 0 || !details.url) return;
        const method = String(details.method || 'GET').toUpperCase();
        if (method === 'OPTIONS') return;
        const reqId = String(details.requestId || '');
        const pending = pendingWebRequests.get(reqId);
        pendingWebRequests.delete(reqId);

        const nowMs = Number(details.timeStamp || Date.now());
        const statusCode = Number(details.statusCode || 0);
        const durationMs = pending?.startTime ? Math.max(0, Math.round(nowMs - pending.startTime)) : 0;
        const statusText = pending?.statusLine
          ? pending.statusLine.replace(/^HTTP\/[\d.]+\s+\d+\s*/i, '').trim()
          : '';
        const isFailed = statusCode === 0 || statusCode >= 400;

        upsertTabWebRequest(details.tabId, {
          requestId: reqId,
          frameId: typeof details.frameId === 'number' ? details.frameId : (pending?.frameId ?? 0),
          method,
          url: details.url,
          status: statusCode,
          statusText,
          outcome: isFailed ? 'failed' : 'success',
          traceId: pending?.traceId || '',
          responseDate: pending?.responseDate || '',
          responseLength: pending?.responseLength || '',
          durationMs,
          error: '',
          timeStamp: nowMs,
          timestamp: new Date(nowMs).toISOString()
        });
        notifySidePanelWebReqUpdated(details.tabId);
      }, xhrFilter);
    } catch (err) {
      console.warn('[JiraBugHelper] webRequest onCompleted registration failed:', err);
    }
  }

  // Capture network-level XHR/Fetch failures (CORS, DNS, connection refused, aborted, etc.)
  if (chrome.webRequest.onErrorOccurred) {
    try {
      chrome.webRequest.onErrorOccurred.addListener((details) => {
        if (!details || details.tabId < 0 || !details.url) return;
        const method = String(details.method || 'GET').toUpperCase();
        if (method === 'OPTIONS') return;
        const reqId = String(details.requestId || '');
        const pending = pendingWebRequests.get(reqId);
        pendingWebRequests.delete(reqId);

        const nowMs = Number(details.timeStamp || Date.now());
        const durationMs = pending?.startTime ? Math.max(0, Math.round(nowMs - pending.startTime)) : 0;
        const errLabel = String(details.error || 'net::ERR_FAILED');

        upsertTabWebRequest(details.tabId, {
          requestId: reqId,
          frameId: typeof details.frameId === 'number' ? details.frameId : (pending?.frameId ?? 0),
          method,
          url: details.url,
          status: 0,
          statusText: errLabel,
          outcome: 'failed',
          traceId: pending?.traceId || '',
          responseDate: pending?.responseDate || '',
          responseLength: pending?.responseLength || '',
          durationMs,
          error: errLabel,
          timeStamp: nowMs,
          timestamp: new Date(nowMs).toISOString()
        });
        notifySidePanelWebReqUpdated(details.tabId);
      }, xhrFilter);
    } catch (err) {
      console.warn('[JiraBugHelper] webRequest onErrorOccurred registration failed:', err);
    }
  }
}

hydrateWebReqCacheFromSession();
registerWebRequestTraceListener();

chrome.tabs.onRemoved.addListener((tabId) => {
  tabHeadersCache.delete(tabId);
  tabWebReqCache.delete(tabId);
  schedulePersistWebReqCache();
});

function isInjectableUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

async function detectJiraFromOpenTabs() {
  const tabs = await chrome.tabs.query({});
  const matches = [];

  for (const tab of tabs) {
    const ctx = extractJiraContextFromUrl(tab.url, tab.title);
    if (!ctx) continue;
    // Slightly prioritize currently active tab
    const bonus = tab.active ? 15 : 0;
    matches.push({ ...ctx, score: ctx.score + bonus });
  }

  matches.sort((a, b) => b.score - a.score);

  const candidates = [];
  const seenUrls = new Set();
  const openIssueKeys = [];
  const seenKeys = new Set();

  for (const m of matches) {
    if (!seenUrls.has(m.baseUrl)) {
      seenUrls.add(m.baseUrl);
      candidates.push(m.baseUrl);
    }
    if (m.issueKey && !seenKeys.has(m.issueKey)) {
      seenKeys.add(m.issueKey);
      openIssueKeys.push({ key: m.issueKey, title: m.tabTitle });
    }
  }

  return {
    ok: true,
    baseUrl: candidates[0] || '',
    candidates,
    openIssueKeys
  };
}

function normalizeUrlForMatch(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    return `${u.origin}${u.pathname}${u.search}`;
  } catch {
    return s.split('#')[0];
  }
}

function isIgnoredCaptureUrl(url) {
  const s = String(url || '').trim();
  return !s || /^(data:|blob:|chrome-extension:|moz-extension:)/i.test(s);
}

async function ensureContentScripts(tabId, tabUrl) {
  if (!tabId || !isInjectableUrl(tabUrl)) {
    return { ok: false, injectable: false, reason: '当前页面不支持脚本注入（非 http/https 页面）' };
  }

  let mainStatus = [];
  try {
    mainStatus = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: () => ({
        installed: Boolean(window.__JIRA_BUG_HELPER_MAIN_INSTALLED__),
        hasApi: Boolean(window.__JIRA_BUG_HELPER_API__ && typeof window.__JIRA_BUG_HELPER_API__.getData === 'function')
      })
    });
  } catch (err) {
    return {
      ok: false,
      injectable: false,
      reason: `注入抓取脚本失败：${err?.message || '页面受浏览器保护'}`
    };
  }

  const missingHookFrames = mainStatus
    .filter((r) => !r?.result?.installed)
    .map((r) => r.frameId)
    .filter((id) => typeof id === 'number');

  let bridgeReady = false;
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'PING_BRIDGE' });
    bridgeReady = Boolean(ping?.ok);
  } catch {
    bridgeReady = false;
  }

  if (missingHookFrames.length === 0 && bridgeReady) {
    return { ok: true, injectable: true, alreadyReady: true };
  }

  let injectedNow = false;
  try {
    if (missingHookFrames.length > 0) {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: missingHookFrames },
        files: ['content/page-hook.js'],
        world: 'MAIN'
      });
      injectedNow = true;
    }
    if (!bridgeReady || missingHookFrames.length > 0) {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ['content/bridge.js'],
        world: 'ISOLATED'
      });
    }
    return { ok: true, injectable: true, injectedNow };
  } catch (err) {
    return {
      ok: false,
      injectable: false,
      reason: `注入抓取脚本失败：${err?.message || '页面受浏览器保护'}`
    };
  }
}

function mergePageNetworkWithWebRequests(pageNetwork, tabId) {
  const webReqs = tabWebReqCache.get(tabId) || [];
  const rawHeaders = tabHeadersCache.get(tabId) || [];
  const merged = pageNetwork.map((item) => ({ ...item }));
  const usedWebReq = new Set();
  const usedHeaders = new Set();

  // 1. Match page-hook entries against webRequest ledger to enrich traceId/date/length & prevent duplicates
  for (const req of merged) {
    const reqUrl = normalizeUrlForMatch(req.url);
    const reqMethod = String(req.method || 'GET').toUpperCase();
    const reqTs = Date.parse(req.timestamp || '') || 0;
    if (!reqUrl) continue;

    let bestWrIdx = -1;
    let bestWrDiff = Infinity;
    for (let i = 0; i < webReqs.length; i++) {
      if (usedWebReq.has(i)) continue;
      const wr = webReqs[i];
      if (!wr || wr.method !== reqMethod) continue;
      if (normalizeUrlForMatch(wr.url) !== reqUrl) continue;
      if (req.status && wr.status && req.status !== wr.status) continue;
      const diff = reqTs && wr.timeStamp ? Math.abs(reqTs - wr.timeStamp) : 0;
      if (diff <= 15000 && diff < bestWrDiff) {
        bestWrDiff = diff;
        bestWrIdx = i;
      }
    }

    if (bestWrIdx >= 0) {
      usedWebReq.add(bestWrIdx);
      const hit = webReqs[bestWrIdx];
      if (!req.traceId && hit.traceId) req.traceId = hit.traceId;
      if (!req.responseDate && hit.responseDate) req.responseDate = hit.responseDate;
      if (!req.responseLength && hit.responseLength) req.responseLength = hit.responseLength;
    }

    // Secondary enrichment from rawHeaders (covers 'other' resource types)
    if (!req.traceId || !req.responseDate || !req.responseLength) {
      let bestHdrIdx = -1;
      let bestHdrDiff = Infinity;
      for (let i = 0; i < rawHeaders.length; i++) {
        if (usedHeaders.has(i)) continue;
        const h = rawHeaders[i];
        if (!h || (h.method && h.method !== reqMethod)) continue;
        if (normalizeUrlForMatch(h.url) !== reqUrl) continue;
        if (req.status && h.statusCode && req.status !== h.statusCode) continue;
        const diff = reqTs && h.timeStamp ? Math.abs(reqTs - h.timeStamp) : 0;
        if (diff <= 30000 && diff < bestHdrDiff) {
          bestHdrDiff = diff;
          bestHdrIdx = i;
        }
      }
      if (bestHdrIdx >= 0) {
        usedHeaders.add(bestHdrIdx);
        const hit = rawHeaders[bestHdrIdx];
        if (!req.traceId && hit.traceId) req.traceId = hit.traceId;
        if (!req.responseDate && hit.responseDate) req.responseDate = hit.responseDate;
        if (!req.responseLength && hit.responseLength) req.responseLength = hit.responseLength;
      }
    }
  }

  // 2. Append any unmatched webRequest XHR/Fetch calls missed by page-hook (e.g. pre-injection, workers, sandboxed iframes)
  let fallbackAdded = 0;
  for (let i = 0; i < webReqs.length; i++) {
    if (usedWebReq.has(i)) continue;
    const wr = webReqs[i];
    if (!wr || isIgnoredCaptureUrl(wr.url)) continue;
    fallbackAdded++;
    merged.push({
      id: `wr_${wr.requestId}`,
      type: 'webRequest',
      method: wr.method || 'GET',
      url: wr.url,
      status: Number(wr.status || 0),
      statusText: wr.statusText || wr.error || '',
      outcome: wr.outcome || (wr.error || !wr.status || wr.status >= 400 ? 'failed' : 'success'),
      traceId: wr.traceId || '',
      responseDate: wr.responseDate || '',
      responseLength: wr.responseLength || '',
      durationMs: wr.durationMs || 0,
      requestBody: '',
      responseBody: '',
      error: wr.error || '',
      frameId: typeof wr.frameId === 'number' ? wr.frameId : 0,
      isTopFrame: wr.frameId === 0,
      timestamp: wr.timestamp || new Date(wr.timeStamp || Date.now()).toISOString()
    });
  }

  merged.sort((a, b) => (Date.parse(a.timestamp || '') || 0) - (Date.parse(b.timestamp || '') || 0));
  return { network: merged, webRequestFallbackCount: fallbackAdded };
}

async function collectTabCapture(tabId, tabUrl) {
  await hydrateWebReqCacheFromSession();

  const ensureRes = await ensureContentScripts(tabId, tabUrl);
  if (!ensureRes.ok) {
    return ensureRes;
  }

  let env = null;
  let allLogs = [];
  let allNetwork = [];
  let hookReady = false;
  let topInstalledLate = false;
  let frameCount = 0;
  let needsBridgeFallback = false;

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: () => {
        const api = window.__JIRA_BUG_HELPER_API__;
        if (api && typeof api.getData === 'function') {
          return { mode: 'api', data: api.getData() };
        }
        return {
          mode: window.__JIRA_BUG_HELPER_MAIN_INSTALLED__ ? 'legacy' : 'missing',
          isTopFrame: (() => {
            try {
              return window.top === window;
            } catch {
              return false;
            }
          })(),
          env: (() => {
            try {
              if (window.top !== window) return null;
            } catch {
              return null;
            }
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
          })()
        };
      }
    });

    frameCount = results.length;
    for (const item of results) {
      const fid = typeof item.frameId === 'number' ? item.frameId : 0;
      const res = item?.result;
      if (!res) continue;

      if (res.mode === 'api' && res.data?.ok) {
        hookReady = true;
        if (fid === 0) {
          env = res.data.env || env;
          topInstalledLate = Boolean(res.data.installedLate);
        }
        const fLogs = Array.isArray(res.data.logs) ? res.data.logs : [];
        const fNet = Array.isArray(res.data.network) ? res.data.network : [];
        for (const l of fLogs) {
          allLogs.push({ ...l, id: `f${fid}_${l.id}`, frameId: fid });
        }
        for (const n of fNet) {
          allNetwork.push({ ...n, id: `f${fid}_${n.id}`, frameId: fid });
        }
      } else if (res.mode === 'legacy') {
        needsBridgeFallback = true;
        if (fid === 0 && res.env) env = res.env;
      } else if (fid === 0 && res.env) {
        env = res.env;
      }
    }
  } catch {
    needsBridgeFallback = true;
  }

  // Backward-compatible fallback for tabs opened before this extension update (legacy page-hook without __JIRA_BUG_HELPER_API__)
  if (needsBridgeFallback) {
    try {
      const legacyData = await chrome.tabs.sendMessage(tabId, { type: 'GET_PAGE_DATA' });
      if (legacyData?.ok) {
        if (!env && legacyData.env) env = legacyData.env;
        if (legacyData.hookReady) hookReady = true;
        if (legacyData.installedLate) topInstalledLate = true;
        if (allLogs.length === 0 && Array.isArray(legacyData.logs)) {
          allLogs = legacyData.logs;
        }
        if (allNetwork.length === 0 && Array.isArray(legacyData.network)) {
          allNetwork = legacyData.network;
        }
      }
    } catch {
      // Ignore bridge fallback error
    }
  }

  allLogs.sort((a, b) => (Date.parse(a.timestamp || '') || 0) - (Date.parse(b.timestamp || '') || 0));
  const { network: mergedNetwork, webRequestFallbackCount } = mergePageNetworkWithWebRequests(
    allNetwork,
    tabId
  );

  return {
    ok: true,
    injectable: true,
    injectedNow: Boolean(ensureRes.injectedNow),
    hookReady,
    installedLate: topInstalledLate,
    frameCount,
    webRequestFallbackCount,
    env,
    logs: allLogs,
    network: mergedNetwork
  };
}

async function clearTabCapture(tabId, target = 'all') {
  if (typeof tabId !== 'number' || tabId < 0) return { ok: true };

  if (target === 'network' || target === 'all') {
    tabHeadersCache.delete(tabId);
    tabWebReqCache.delete(tabId);
    schedulePersistWebReqCache();
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      args: [target],
      func: (t) => {
        if (window.__JIRA_BUG_HELPER_API__?.clear) {
          window.__JIRA_BUG_HELPER_API__.clear(t);
        }
      }
    });
  } catch {
    // Ignore if page is non-injectable
  }

  try {
    await chrome.tabs.sendMessage(tabId, { type: 'CLEAR_PAGE_DATA', target });
  } catch {
    // Ignore if bridge not present
  }

  return { ok: true };
}

function dataUrlToBlob(dataUrl, fallbackMime = 'application/octet-stream') {
  const parts = String(dataUrl || '').split(',');
  if (parts.length < 2) {
    throw new Error('附件数据格式无效');
  }
  const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function handleSubmitBug(config, payload) {
  // Step 1: Create Bug Issue
  const created = await createBugIssue(config, payload);

  const report = {
    ok: true,
    issue: created,
    links: [],
    attachments: [],
    warnings: []
  };

  // Step 2: Link to Requirement Jira(s) (skip if already linked atomically via update.issuelinks on create)
  const reqKeys = Array.isArray(payload.linkedRequirements) ? payload.linkedRequirements : [];
  if (created.linkedOnCreate) {
    for (const req of reqKeys) {
      const reqKey = typeof req === 'string' ? req : req?.key;
      if (!reqKey) continue;
      report.links.push({
        ok: true,
        bugKey: created.key,
        requirementKey: reqKey,
        linkTypeName: payload.linkTypeName || 'Relates'
      });
    }
  } else {
    for (const req of reqKeys) {
      const reqKey = typeof req === 'string' ? req : req?.key;
      if (!reqKey) continue;
      try {
        const linkRes = await linkIssues(config, {
          bugKey: created.key,
          requirementKey: reqKey,
          linkTypeName: payload.linkTypeName || 'Relates',
          direction: payload.linkDirection || 'inward'
        });
        report.links.push({ ...linkRes, ok: true });
      } catch (err) {
        report.links.push({ ok: false, requirementKey: reqKey, error: err.message });
        report.warnings.push(`关联需求 ${reqKey} 失败：${err.message}`);
      }
    }
  }

  // Step 3: Upload Screenshots & Local Attachments
  const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
  for (const item of attachments) {
    try {
      const blob = dataUrlToBlob(item.dataUrl, item.mimeType || 'image/png');
      const filename = item.name || `screenshot-${Date.now()}.png`;
      await uploadAttachment(config, created.key, blob, filename);
      report.attachments.push({ ok: true, name: filename });
    } catch (err) {
      report.attachments.push({ ok: false, name: item.name, error: err.message });
      report.warnings.push(`上传附件 ${item.name} 失败：${err.message}`);
    }
  }

  // Step 4: Optional Full Diagnostics Log Attachment
  if (
    payload.attachFullLogFile &&
    ((payload.logs && payload.logs.length > 0) || (payload.network && payload.network.length > 0))
  ) {
    try {
      const logText = buildFullLogAttachmentText(payload);
      const blob = new Blob([logText], { type: 'text/plain;charset=utf-8' });
      const filename = `bug-diagnostics-${created.key}.txt`;
      await uploadAttachment(config, created.key, blob, filename);
      report.attachments.push({ ok: true, name: filename });
    } catch (err) {
      report.warnings.push(`上传完整日志附件失败：${err.message}`);
    }
  }

  return report;
}

const GITHUB_UPDATE_CONFIG = {
  owner: 'Asiyaka',
  repo: 'jira-bug-extension',
  branch: 'main'
};

function normalizeSemver(raw) {
  return String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/)[0];
}

function compareSemver(a, b) {
  const pa = normalizeSemver(a)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = normalizeSemver(b)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      cache: 'no-store',
      signal: controller.signal
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      cache: 'no-store',
      signal: controller.signal
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function extractChangelogSince(markdown, currentVersion) {
  const text = String(markdown || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return '';
  const headingRe = /^##\s+v?(\d+(?:\.\d+)*)\b[^\n]*/gm;
  const matches = [];
  let m;
  while ((m = headingRe.exec(text)) !== null) {
    matches.push({
      version: normalizeSemver(m[1]),
      header: m[0].replace(/^##\s+/, '').trim(),
      start: m.index,
      bodyStart: m.index + m[0].length
    });
  }
  if (!matches.length) return '';

  const sections = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const end = i + 1 < matches.length ? matches[i + 1].start : text.length;
    const body = text.slice(cur.bodyStart, end).trim();
    if (!body) continue;
    if (compareSemver(cur.version, currentVersion) > 0) {
      sections.push(`${cur.header}\n${body}`);
    }
  }
  if (!sections.length && matches.length > 0) {
    const first = matches[0];
    const end = matches.length > 1 ? matches[1].start : text.length;
    const body = text.slice(first.bodyStart, end).trim();
    if (body) sections.push(`${first.header}\n${body}`);
  }
  return sections.join('\n\n').trim();
}

function extractReleaseSummary(notes) {
  const lines = String(notes || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (/^#{1,6}\s+/.test(line)) continue;
    if (/^v?\d+(?:\.\d+)+(?:\s*\([^)]*\))?$/i.test(line)) continue;
    const cleaned = line.replace(/^[-*•·]\s+/, '').trim();
    if (cleaned) {
      return cleaned.length > 72 ? `${cleaned.slice(0, 72)}…` : cleaned;
    }
  }
  return '';
}

async function checkExtensionUpdate() {
  const { owner, repo, branch } = GITHUB_UPDATE_CONFIG;
  const currentVersion = normalizeSemver(chrome.runtime.getManifest()?.version || '0.0.0');
  const repoUrl = `https://github.com/${owner}/${repo}`;
  const mainZipUrl = `${repoUrl}/archive/refs/heads/${branch}.zip`;
  const rawManifestUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/manifest.json`;
  const rawChangelogUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/CHANGELOG.md`;
  const releaseApiUrl = `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
  const commitsApiUrl = `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=6`;

  const [manifestRes, releaseRes] = await Promise.allSettled([
    fetchJsonWithTimeout(rawManifestUrl, {}, 6000),
    fetchJsonWithTimeout(
      releaseApiUrl,
      { headers: { Accept: 'application/vnd.github+json' } },
      5000
    )
  ]);

  let manifestVersion = '';
  if (manifestRes.status === 'fulfilled' && manifestRes.value?.version) {
    manifestVersion = normalizeSemver(manifestRes.value.version);
  }

  let releaseVersion = '';
  let releaseNotes = '';
  let releaseUrl = '';
  let releaseZipUrl = '';
  let publishedAt = '';
  if (releaseRes.status === 'fulfilled' && releaseRes.value?.tag_name) {
    const rel = releaseRes.value;
    releaseVersion = normalizeSemver(rel.tag_name);
    releaseNotes = String(rel.body || '').trim();
    releaseUrl = String(rel.html_url || '').trim();
    publishedAt = String(rel.published_at || '').trim();
    const zipAsset = Array.isArray(rel.assets)
      ? rel.assets.find((a) => /\.zip$/i.test(String(a?.name || '')) && a?.browser_download_url)
      : null;
    if (zipAsset?.browser_download_url) {
      releaseZipUrl = String(zipAsset.browser_download_url);
    }
  }

  if (!manifestVersion && !releaseVersion) {
    const reason =
      manifestRes.status === 'rejected'
        ? manifestRes.reason?.message || 'Network error'
        : 'Unable to read remote version';
    return { ok: false, currentVersion, error: reason };
  }

  let latestVersion = manifestVersion || releaseVersion;
  let source = manifestVersion ? 'manifest' : 'release';
  if (releaseVersion && (!manifestVersion || compareSemver(releaseVersion, manifestVersion) >= 0)) {
    latestVersion = releaseVersion;
    source = 'release';
  }

  const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
  let finalReleaseNotes = source === 'release' ? releaseNotes : '';

  // When a newer version is available and no GitHub Release notes exist,
  // fetch CHANGELOG.md first, then fall back to recent commit messages.
  if (hasUpdate && !finalReleaseNotes) {
    try {
      const changelogMd = await fetchTextWithTimeout(rawChangelogUrl, {}, 5000);
      finalReleaseNotes = extractChangelogSince(changelogMd, currentVersion);
    } catch {
      // Fall through to commits API
    }
    if (!finalReleaseNotes) {
      try {
        const commits = await fetchJsonWithTimeout(
          commitsApiUrl,
          { headers: { Accept: 'application/vnd.github+json' } },
          5000
        );
        if (Array.isArray(commits) && commits.length > 0) {
          finalReleaseNotes = commits
            .map((c) => {
              const subject = String(c?.commit?.message || '').split('\n')[0].trim();
              const sha = String(c?.sha || '').slice(0, 7);
              return subject ? `- ${subject}${sha ? ` (${sha})` : ''}` : '';
            })
            .filter(Boolean)
            .join('\n');
        }
      } catch {
        // Ignore commit fetch failures; UI will show default text
      }
    }
  }

  return {
    ok: true,
    hasUpdate,
    currentVersion,
    latestVersion,
    source,
    releaseNotes: finalReleaseNotes,
    releaseSummary: extractReleaseSummary(finalReleaseNotes),
    releaseUrl: source === 'release' && releaseUrl ? releaseUrl : `${repoUrl}/commits/${branch}`,
    downloadUrl: source === 'release' && releaseZipUrl ? releaseZipUrl : mainZipUrl,
    repoUrl,
    gitPullCmd: `git pull origin ${branch}`,
    publishedAt,
    checkedAt: new Date().toISOString()
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return;

  const { type } = message;

  if (type === 'CHECK_EXTENSION_UPDATE') {
    checkExtensionUpdate()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Update check failed' }));
    return true;
  }

  if (type === 'COLLECT_TAB_CAPTURE') {
    collectTabCapture(message.tabId, message.tabUrl)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'CLEAR_TAB_CAPTURE') {
    clearTabCapture(message.tabId, message.target || 'all')
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'GET_TAB_NETWORK_HEADERS') {
    const list = message.tabId >= 0 ? tabHeadersCache.get(message.tabId) || [] : [];
    sendResponse({ ok: true, headers: list });
    return;
  }

  if (type === 'CLEAR_TAB_NETWORK_HEADERS') {
    if (message.tabId >= 0) {
      tabHeadersCache.delete(message.tabId);
      tabWebReqCache.delete(message.tabId);
      schedulePersistWebReqCache();
    }
    sendResponse({ ok: true });
    return;
  }

  if (type === 'ENSURE_CONTENT_SCRIPTS') {
    ensureContentScripts(message.tabId, message.tabUrl)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'DETECT_JIRA_CONTEXT') {
    detectJiraFromOpenTabs()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'CAPTURE_SCREENSHOT') {
    chrome.tabs
      .captureVisibleTab(message.windowId ?? null, { format: 'png' })
      .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: `截图失败：${err?.message || '请确保当前标签页为普通网页且处于激活状态'}`
        })
      );
    return true;
  }

  if (type === 'GET_TAB_CAPTURE_STREAM_ID') {
    if (!chrome.tabCapture?.getMediaStreamId) {
      sendResponse({ ok: false, error: 'tabCapture API unavailable' });
      return false;
    }
    chrome.tabCapture
      .getMediaStreamId({ targetTabId: message.tabId })
      .then((streamId) => sendResponse({ ok: true, streamId }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (type === 'JIRA_TEST_CONNECTION') {
    testConnection(message.config)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err.message,
          status: err.status || 0,
          authMode: err.authMode || message.config?.authMode || 'cookie'
        })
      );
    return true;
  }

  if (type === 'JIRA_GET_PROJECTS') {
    getProjects(message.config)
      .then((projects) => sendResponse({ ok: true, projects }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_GET_PROJECT_META') {
    getProjectMeta(message.config, message.projectKey)
      .then((meta) => sendResponse({ ok: true, meta }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_GET_CREATE_FIELDS') {
    getCreateFields(message.config, message.projectKey, message.issueTypeId)
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_GET_ISSUE_DETAILS') {
    getIssueDetails(message.config, message.issueKey)
      .then((issue) => sendResponse({ ok: true, issue }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_GET_TRANSITION_CONTEXT') {
    getIssueTransitionContext(message.config, message.issueKey)
      .then((ctx) => sendResponse({ ok: true, ...ctx }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_TRANSITION_ISSUE') {
    transitionIssue(message.config, message.issueKey, message.payload || {})
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err.message,
          errorFields: err.jiraErrors || null,
          errorMessages: err.jiraErrorMessages || []
        })
      );
    return true;
  }

  if (type === 'JIRA_SEARCH_REQUIREMENTS') {
    searchRequirements(message.config, message.query, message.projectKey)
      .then((items) => sendResponse({ ok: true, items }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_SEARCH_TICKET_BUGS') {
    searchTicketBugs(message.config, message.options || {})
      .then((result) => {
        const items = Array.isArray(result) ? result : (result?.items || []);
        const deletedKeys = Array.isArray(result?.deletedKeys) ? result.deletedKeys : [];
        sendResponse({ ok: true, items, deletedKeys });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_SEARCH_USERS') {
    searchAssignableUsers(message.config, message.projectKey, message.query)
      .then((users) => sendResponse({ ok: true, users }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (type === 'JIRA_SUBMIT_BUG') {
    handleSubmitBug(message.config, message.payload)
      .then((report) => sendResponse(report))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err.message,
          errorFields: err.jiraErrors || null,
          errorMessages: err.jiraErrorMessages || [],
          debugRequestBody: err.debugRequestBody || null
        })
      );
    return true;
  }
});
