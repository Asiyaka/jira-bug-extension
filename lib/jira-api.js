/**
 * Jira REST API Client
 * Compatible with Jira Cloud (REST API v3 / ADF) & Jira Server / Data Center (REST API v2 / Wiki Markup).
 * Supports Browser Session Cookie, Personal Access Token (PAT), and Basic Auth (Email + API Token / User + Password).
 */

export function normalizeBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withProto.replace(/\/+$/, '');
}

export function extractJiraContextFromUrl(rawUrl, title = '') {
  if (typeof rawUrl !== 'string' || !/^https?:\/\//i.test(rawUrl)) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname || '/';
  const titleStr = String(title || '');

  // Detect optional /jira context path (e.g. https://company.com/jira/browse/CS-123)
  const ctxMatch = pathname.match(/^(\/jira)(?:\/|$)/i);
  const baseUrl = ctxMatch ? `${parsed.origin}${ctxMatch[1]}` : parsed.origin;

  // Extract issue key if on a Jira browse / selectedIssue page
  let issueKey = '';
  const browseMatch = pathname.match(/\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)/i);
  if (browseMatch) {
    issueKey = browseMatch[1].toUpperCase();
  } else {
    const selectedIssue = parsed.searchParams.get('selectedIssue');
    if (selectedIssue && /^[A-Za-z][A-Za-z0-9_]*-\d+$/i.test(selectedIssue)) {
      issueKey = selectedIssue.toUpperCase();
    }
  }

  let score = 0;
  if (host.endsWith('.atlassian.net')) score += 100;
  if (/(^|[.-])jira([.-]|$)/i.test(host) || host.includes('jira')) score += 90;
  if (issueKey) score += 80;
  if (/\/(secure\/(Dashboard|RapidBoard|MyJiraHome|CreateIssue)|projects\/[A-Za-z0-9_]+|jira\/)/i.test(pathname)) {
    score += 70;
  }
  if (/\bjira\b/i.test(titleStr)) score += 40;

  if (score === 0) return null;
  return { baseUrl, issueKey, score, tabTitle: titleStr, tabUrl: rawUrl };
}

export function pickPreferredPriority(priorities, preferredName = 'P2') {
  if (!Array.isArray(priorities) || priorities.length === 0) return null;
  const target = String(preferredName || '').trim();
  if (!target) return null;
  const lower = target.toLowerCase();

  // 1. Exact match (e.g. "P2")
  const exact = priorities.find((p) => String(p.name || '').trim().toLowerCase() === lower);
  if (exact) return exact;

  // 2. Prefix / boundary match (e.g. "P2 - Medium", "P2 (Normal)", "P2-高")
  const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixRe = new RegExp(`^${escaped}(\\b|[\\s\\-_（(：:]|$)`, 'i');
  const prefixHit = priorities.find((p) => prefixRe.test(String(p.name || '').trim()));
  if (prefixHit) return prefixHit;

  // 3. Substring match
  return priorities.find((p) => String(p.name || '').toLowerCase().includes(lower)) || null;
}

const COUNTRY_ALIAS_GROUPS = [
  ['sg', 'sgp', 'singapore', '新加坡'],
  ['my', 'mys', 'malaysia', '马来西亚', '大马'],
  ['id', 'idn', 'indonesia', '印尼', '印度尼西亚'],
  ['th', 'tha', 'thailand', '泰国'],
  ['vn', 'vnm', 'vietnam', 'viet nam', '越南'],
  ['ph', 'phl', 'philippines', '菲律宾'],
  ['cn', 'chn', 'china', '中国', '中国大陆'],
  ['hk', 'hkg', 'hong kong', 'hongkong', '香港', '中国香港'],
  ['tw', 'twn', 'taiwan', '台湾', '中国台湾'],
  ['mo', 'mac', 'macau', 'macao', '澳门'],
  ['jp', 'jpn', 'japan', '日本'],
  ['kr', 'kor', 'korea', 'south korea', '韩国'],
  ['us', 'usa', 'united states', 'america', '美国'],
  ['uk', 'gb', 'gbr', 'united kingdom', 'britain', '英国'],
  ['au', 'aus', 'australia', '澳大利亚', '澳洲'],
  ['nz', 'nzl', 'new zealand', '新西兰'],
  ['in', 'ind', 'india', '印度'],
  ['br', 'bra', 'brazil', '巴西'],
  ['mx', 'mex', 'mexico', '墨西哥'],
  ['ca', 'can', 'canada', '加拿大'],
  ['de', 'deu', 'germany', '德国'],
  ['fr', 'fra', 'france', '法国'],
  ['es', 'esp', 'spain', '西班牙'],
  ['it', 'ita', 'italy', '意大利'],
  ['nl', 'nld', 'netherlands', '荷兰'],
  ['ru', 'rus', 'russia', '俄罗斯'],
  ['ae', 'are', 'uae', 'united arab emirates', '阿联酋'],
  ['sa', 'sau', 'saudi arabia', '沙特', '沙特阿拉伯'],
  ['all', 'global', 'all countries', '全部', '所有国家', '全球']
];

function expandAliasesForToken(rawToken) {
  const token = String(rawToken || '').trim().toLowerCase();
  if (!token) return [];
  const expanded = [token];
  for (const group of COUNTRY_ALIAS_GROUPS) {
    if (group.includes(token)) {
      for (const alias of group) {
        if (!expanded.includes(alias)) expanded.push(alias);
      }
      break;
    }
  }
  return expanded;
}

function matchOptionByToken(allowedValues, rawToken) {
  if (!Array.isArray(allowedValues) || allowedValues.length === 0) return null;
  const candidates = expandAliasesForToken(rawToken);
  if (candidates.length === 0) return null;

  // Pass 1: Exact match across all aliases (highest precision)
  for (const lower of candidates) {
    const exact = allowedValues.find(
      (opt) =>
        (opt.id && String(opt.id).toLowerCase() === lower) ||
        (opt.value && String(opt.value).trim().toLowerCase() === lower) ||
        (opt.name && String(opt.name).trim().toLowerCase() === lower) ||
        (opt.label && String(opt.label).trim().toLowerCase() === lower)
    );
    if (exact) return exact;
  }

  // Pass 2: Word-boundary match across all aliases (e.g. "SG" -> "SG - Singapore")
  for (const lower of candidates) {
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryRe = new RegExp(`(^|[\\s\\-_(/（])${escaped}($|[\\s\\-_)/）])`, 'i');
    const boundaryHit = allowedValues.find((opt) =>
      boundaryRe.test(String(opt.label || opt.value || opt.name || ''))
    );
    if (boundaryHit) return boundaryHit;
  }

  // Pass 3: Substring fallback (only length >= 4 or Chinese to avoid 2-3 letter ISO false matches like "ind" -> "Indonesia")
  for (const lower of candidates) {
    if (lower.length >= 4 || /[\u4e00-\u9fa5]/.test(lower)) {
      const subHit = allowedValues.find((opt) =>
        String(opt.label || opt.value || opt.name || '')
          .toLowerCase()
          .includes(lower)
      );
      if (subHit) return subHit;
    }
  }

  return null;
}

export { matchOptionByToken };

export function matchOptionListByTokens(allowedValues, rawInput) {
  const tokens = Array.isArray(rawInput)
    ? rawInput
    : String(rawInput || '')
        .split(/[,，;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
  if (tokens.length === 0) return [];

  const matched = [];
  const seen = new Set();
  for (const token of tokens) {
    const hit = matchOptionByToken(allowedValues, token);
    if (hit) {
      const key = hit.id || hit.value || hit.name || hit.label;
      if (key && !seen.has(key)) {
        seen.add(key);
        matched.push(hit);
      }
    }
  }
  return matched;
}

function inferEnvStageFromText(text, isStatus = false) {
  const str = String(text || '').trim();
  if (!str) return null;

  // Check more specific/later stages carefully
  if (/\b(uat|in\s*uat|ready\s*for\s*uat|uat\s*testing)\b|验收/i.test(str)) {
    return { stage: 'UAT', rank: 3, tokens: ['UAT'] };
  }
  if (/\b(sit|fat|in\s*sit|sit\s*testing|qa\s*test)\b|集成测试|测试环境/i.test(str)) {
    return { stage: 'SIT', rank: 2, tokens: ['SIT', 'FAT'] };
  }
  if (/\b(stg|stage|staging|pre[\s-]*prod|pre[\s-]*release|pre)\b|预发|灰度/i.test(str)) {
    return { stage: 'STG', rank: 4, tokens: ['STG', 'Staging', 'Pre'] };
  }
  if (
    /\b(prod|production|live|online)\b|生产|线上/i.test(str) ||
    (isStatus && /\b(released|deployed|done|closed)\b|已上线|已发布/i.test(str))
  ) {
    return { stage: 'PROD', rank: 5, tokens: ['PROD', 'Production', 'Live'] };
  }
  if (/\b(dev|development|in\s*dev)\b|开发中|开发环境/i.test(str)) {
    return { stage: 'DEV', rank: 1, tokens: ['DEV'] };
  }
  return null;
}

export function checkRequirementEnvMismatch(reqStatus, selectedEnvLabel, envAllowedValues = []) {
  const statusStage = inferEnvStageFromText(reqStatus, true);
  const envStage = inferEnvStageFromText(selectedEnvLabel, false);

  if (!statusStage || !envStage) {
    return { mismatch: false };
  }
  if (statusStage.stage === envStage.stage) {
    return { mismatch: false };
  }

  let suggestedOption = null;
  for (const tok of statusStage.tokens) {
    const hit = matchOptionByToken(envAllowedValues, tok);
    if (hit) {
      suggestedOption = hit;
      break;
    }
  }

  return {
    mismatch: true,
    reqStatus: String(reqStatus || ''),
    reqStage: statusStage.stage,
    selectedEnvLabel: String(selectedEnvLabel || ''),
    selectedStage: envStage.stage,
    direction: statusStage.rank > envStage.rank ? 'env_behind_status' : 'env_ahead_of_status',
    suggestedOption
  };
}

export function detectDeploymentMode(config) {
  if (config?.deploymentMode === 'cloud') return 'cloud';
  if (config?.deploymentMode === 'server') return 'server';
  const baseUrl = normalizeBaseUrl(config?.baseUrl);
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    if (hostname.endsWith('.atlassian.net')) {
      return 'cloud';
    }
  } catch {
    // Fallback to server
  }
  return 'server';
}

export function getApiVersion(config) {
  return detectDeploymentMode(config) === 'cloud' ? '3' : '2';
}

export function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(String(str));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function buildAuthHeaders(config) {
  const authMode = config?.authMode || 'cookie';
  if (authMode === 'pat') {
    const token = String(config?.token || '').trim();
    if (!token) throw new Error('请先在设置中填写 Personal Access Token (PAT)');
    return { Authorization: `Bearer ${token}` };
  }
  if (authMode === 'basic') {
    const username = String(config?.username || '').trim();
    const token = String(config?.token || '').trim();
    if (!username || !token) {
      throw new Error('请先在设置中填写账号/邮箱和 API Token / 密码');
    }
    return { Authorization: `Basic ${encodeBase64Utf8(`${username}:${token}`)}` };
  }
  return {};
}

function formatJiraError(status, data, rawText, authMode = 'cookie') {
  const details = [];
  if (data && typeof data === 'object') {
    if (Array.isArray(data.errorMessages) && data.errorMessages.length > 0) {
      details.push(...data.errorMessages);
    }
    if (data.errors && typeof data.errors === 'object') {
      for (const [field, msg] of Object.entries(data.errors)) {
        details.push(`${field}: ${msg}`);
      }
    }
    if (data.message && details.length === 0) {
      details.push(data.message);
    }
  }

  const detailText = details.join('；');

  if (status === 401) {
    if (authMode === 'cookie') {
      return `当前未登录 Jira 或登录已失效 (401)：请先在当前浏览器打开并登录 Jira，再回来重试${detailText ? `（${detailText}）` : ''}。`;
    }
    if (authMode === 'pat') {
      return `Jira PAT 认证失败 (401)：请检查 Personal Access Token 是否正确或已过期${detailText ? `（${detailText}）` : ''}。`;
    }
    return `Jira 认证失败 (401)：请检查账号/邮箱与 API Token/密码是否正确${detailText ? `（${detailText}）` : ''}。`;
  }
  if (status === 403) {
    return `Jira 无访问权限 (403)${detailText ? `：${detailText}` : '：当前账号缺少该项目或接口的操作权限。'}`;
  }
  if (status === 404) {
    return `Jira 接口或资源不存在 (404)${detailText ? `：${detailText}` : ''}`;
  }
  if (status === 413) {
    return `上传内容或附件过大，超出 Jira / 网关大小限制 (HTTP 413)${detailText ? `：${detailText}` : '：请压缩文件或裁剪视频后重试。'}`;
  }
  if (detailText) {
    return `Jira 请求失败 (${status})：${detailText}`;
  }
  if (rawText && /<html[\s>]/i.test(rawText)) {
    if (status >= 500) {
      return `Jira 服务或网关返回异常页面 (HTTP ${status})，请稍后重试。`;
    }
    return `Jira 返回了 HTML 登录页 (HTTP ${status})：如使用“复用浏览器登录态”，请先在当前浏览器打开并登录 Jira，或改用 PAT / API Token。`;
  }
  return `Jira 请求失败 (HTTP ${status})`;
}

export async function jiraFetch(config, path, options = {}, fetchImpl = globalThis.fetch) {
  const baseUrl = normalizeBaseUrl(config?.baseUrl);
  if (!baseUrl) {
    throw new Error('请先在设置中配置 Jira 地址');
  }

  const apiVersion = options.apiVersion || getApiVersion(config);
  const url = path.startsWith('/rest/')
    ? `${baseUrl}${path}`
    : `${baseUrl}/rest/api/${apiVersion}${path.startsWith('/') ? path : `/${path}`}`;

  const authMode = config?.authMode || 'cookie';
  const method = (options.method || 'GET').toUpperCase();
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

  const headers = {
    Accept: 'application/json',
    ...buildAuthHeaders(config),
    ...(options.headers || {})
  };

  if (!isFormData && options.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (method !== 'GET' || options.noCheck) {
    headers['X-Atlassian-Token'] = 'no-check';
  }

  let response;
  try {
    response = await fetchImpl(url, {
      method,
      headers,
      body: isFormData
        ? options.body
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
      credentials: authMode === 'cookie' ? 'include' : 'omit'
    });
  } catch (err) {
    throw new Error(`无法连接到 Jira (${baseUrl})：${err?.message || '网络异常，请检查地址和内网/VPN 连接'}`);
  }

  const contentType = response.headers?.get?.('content-type') || '';
  const rawText = response.status === 204 ? '' : await response.text();
  let data = null;

  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const err = new Error(formatJiraError(response.status, data, rawText, authMode));
    err.status = response.status;
    err.authMode = authMode;
    err.jiraErrors = data && typeof data.errors === 'object' ? data.errors : null;
    err.jiraErrorMessages = Array.isArray(data?.errorMessages) ? data.errorMessages : [];
    throw err;
  }

  if (response.status !== 204 && rawText && data === null && /text\/html/i.test(contentType)) {
    throw new Error(
      'Jira 返回了 HTML 页面而非 JSON：若使用“复用浏览器登录态”，请确认已在浏览器完成 SSO/账号登录，或检查 Jira 根地址是否正确。'
    );
  }

  return data;
}

export async function testConnection(config, fetchImpl = globalThis.fetch) {
  const user = await jiraFetch(config, '/myself', {}, fetchImpl);
  let serverInfo = null;
  try {
    serverInfo = await jiraFetch(config, '/serverInfo', {}, fetchImpl);
  } catch {
    // Some restricted Jira setups block /serverInfo
  }

  const detectedDeployment =
    serverInfo?.deploymentType?.toLowerCase() === 'cloud'
      ? 'cloud'
      : serverInfo?.deploymentType
        ? 'server'
        : detectDeploymentMode(config);

  return {
    ok: true,
    user: {
      displayName: user?.displayName || user?.name || user?.emailAddress || 'Unknown',
      emailAddress: user?.emailAddress || '',
      accountId: user?.accountId || '',
      name: user?.name || '',
      avatarUrl: user?.avatarUrls?.['24x24'] || user?.avatarUrls?.['48x48'] || ''
    },
    serverInfo: serverInfo
      ? {
          version: serverInfo.version || '',
          deploymentType: serverInfo.deploymentType || '',
          serverTitle: serverInfo.serverTitle || ''
        }
      : null,
    detectedDeployment
  };
}

export async function getProjects(config, fetchImpl = globalThis.fetch) {
  let list = [];
  try {
    const res = await jiraFetch(config, '/project', {}, fetchImpl);
    if (Array.isArray(res)) {
      list = res;
    } else if (Array.isArray(res?.values)) {
      list = res.values;
    }
  } catch (err) {
    if (detectDeploymentMode(config) === 'cloud') {
      const res = await jiraFetch(config, '/project/search?maxResults=100', {}, fetchImpl);
      list = Array.isArray(res?.values) ? res.values : [];
    } else {
      throw err;
    }
  }

  return list
    .map((p) => ({
      id: String(p.id || ''),
      key: String(p.key || ''),
      name: String(p.name || p.key || '')
    }))
    .filter((p) => p.key)
    .sort((a, b) => a.key.localeCompare(b.key));
}

function pickDefaultBugIssueType(issueTypes) {
  if (!Array.isArray(issueTypes) || issueTypes.length === 0) return null;
  const bugRegex = /^(bug|缺陷|故障|线上bug|测试bug|软件缺陷|defect)$/i;
  const exact = issueTypes.find((t) => bugRegex.test(String(t.name || '').trim()));
  if (exact) return exact;
  const fuzzy = issueTypes.find((t) => /(bug|缺陷|故障|defect)/i.test(String(t.name || '')));
  if (fuzzy) return fuzzy;
  return issueTypes[0];
}

function pickDefaultLinkType(linkTypes) {
  if (!Array.isArray(linkTypes) || linkTypes.length === 0) return null;
  const preferred = linkTypes.find((t) =>
    /(relates|关联|相关)/i.test(`${t.name || ''} ${t.inward || ''} ${t.outward || ''}`)
  );
  return preferred || linkTypes[0];
}

async function fetchProjectIssueTypes(config, projectKey, fetchImpl) {
  // 1. Jira Server 9+ & Cloud standard endpoint
  if (projectKey) {
    try {
      const res = await jiraFetch(
        config,
        `/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes?maxResults=100`,
        {},
        fetchImpl
      );
      const items = Array.isArray(res?.values)
        ? res.values
        : Array.isArray(res?.issueTypes)
          ? res.issueTypes
          : [];
      if (items.length > 0) return items;
    } catch {
      // Fallback below
    }

    // 2. Jira Server 7/8 endpoint
    try {
      const res = await jiraFetch(
        config,
        `/issue/createmeta?projectKeys=${encodeURIComponent(projectKey)}`,
        {},
        fetchImpl
      );
      const items = res?.projects?.[0]?.issuetypes || [];
      if (items.length > 0) return items;
    } catch {
      // Fallback below
    }

    // 3. Project detail endpoint
    try {
      const proj = await jiraFetch(
        config,
        `/project/${encodeURIComponent(projectKey)}`,
        {},
        fetchImpl
      );
      if (Array.isArray(proj?.issueTypes) && proj.issueTypes.length > 0) {
        return proj.issueTypes;
      }
    } catch {
      // Fallback below
    }
  }

  // 4. Global issue types fallback
  const allTypes = await jiraFetch(config, '/issuetype', {}, fetchImpl);
  return Array.isArray(allTypes) ? allTypes : [];
}

export async function getProjectMeta(config, projectKey, fetchImpl = globalThis.fetch) {
  const [issueTypesRes, prioritiesRes, linkTypesRes] = await Promise.allSettled([
    fetchProjectIssueTypes(config, projectKey, fetchImpl),
    jiraFetch(config, '/priority', {}, fetchImpl),
    jiraFetch(config, '/issueLinkType', {}, fetchImpl)
  ]);

  const rawIssueTypes = issueTypesRes.status === 'fulfilled' ? issueTypesRes.value : [];
  const nonSubtasks = rawIssueTypes.filter((t) => !t.subtask);
  const issueTypes = (nonSubtasks.length > 0 ? nonSubtasks : rawIssueTypes).map((t) => ({
    id: String(t.id || ''),
    name: String(t.name || ''),
    subtask: Boolean(t.subtask)
  }));

  const rawPriorities =
    prioritiesRes.status === 'fulfilled' && Array.isArray(prioritiesRes.value)
      ? prioritiesRes.value
      : [];
  const priorities = rawPriorities.map((p) => ({
    id: String(p.id || ''),
    name: String(p.name || '')
  }));

  const rawLinkTypes =
    linkTypesRes.status === 'fulfilled' && Array.isArray(linkTypesRes.value?.issueLinkTypes)
      ? linkTypesRes.value.issueLinkTypes
      : [];
  const linkTypes = rawLinkTypes.map((l) => ({
    id: String(l.id || ''),
    name: String(l.name || ''),
    inward: String(l.inward || ''),
    outward: String(l.outward || '')
  }));

  return {
    issueTypes,
    priorities,
    linkTypes,
    defaultBugIssueType: pickDefaultBugIssueType(issueTypes),
    defaultLinkType: pickDefaultLinkType(linkTypes)
  };
}

const BUILTIN_HANDLED_FIELDS = new Set([
  'project',
  'issuetype',
  'summary',
  'description',
  'priority',
  'assignee',
  'labels',
  'attachment',
  'issuelinks',
  'issuelink',
  'linkedissues',
  'reporter',
  'timetracking'
]);

function isBuiltinHandledField(field) {
  const id = String(field?.fieldId || '').trim().toLowerCase();
  const sys = String(field?.schemaSystem || '').trim().toLowerCase();
  const name = String(field?.name || '').trim();
  if (BUILTIN_HANDLED_FIELDS.has(id) || BUILTIN_HANDLED_FIELDS.has(sys)) {
    return true;
  }
  if (/^(link(ed)?\s*issues?|issue\s*links?|关联问题|关联需求)$/i.test(name)) {
    return true;
  }
  return false;
}

function normalizeAllowedValue(item) {
  if (item === null || item === undefined) return null;
  if (typeof item === 'string' || typeof item === 'number') {
    const s = String(item);
    return { id: '', value: s, name: s, label: s, children: [] };
  }
  const id = item.id !== undefined && item.id !== null ? String(item.id) : '';
  const value = item.value !== undefined && item.value !== null ? String(item.value) : '';
  const name = item.name !== undefined && item.name !== null ? String(item.name) : '';
  const label = value || name || item.label || item.key || id;
  const children = Array.isArray(item.children)
    ? item.children.map(normalizeAllowedValue).filter(Boolean)
    : [];
  const out = { id, value, name, label, children };
  if (typeof item.released === 'boolean') out.released = item.released;
  if (typeof item.archived === 'boolean') out.archived = item.archived;
  return out;
}

function normalizeCreateField(fieldId, raw) {
  const id = String(fieldId || raw?.fieldId || raw?.key || '');
  if (!id) return null;
  const schema = raw?.schema || {};
  const allowedValues = Array.isArray(raw?.allowedValues)
    ? raw.allowedValues.map(normalizeAllowedValue).filter(Boolean)
    : [];

  return {
    fieldId: id,
    name: String(raw?.name || id),
    required: Boolean(raw?.required),
    schemaType: String(schema.type || 'string'),
    schemaItems: String(schema.items || ''),
    schemaSystem: String(schema.system || ''),
    schemaCustom: String(schema.custom || ''),
    hasDefaultValue: Boolean(raw?.hasDefaultValue),
    defaultValue: raw?.defaultValue ?? null,
    allowedValues
  };
}

export async function getCreateFields(
  config,
  projectKey,
  issueTypeId,
  fetchImpl = globalThis.fetch
) {
  if (!projectKey || !issueTypeId) {
    return { requiredFields: [], optionalFields: [] };
  }

  let normalizedFields = [];

  // 1. Modern endpoint (Jira Server/DC 9.x & Jira Cloud)
  try {
    let startAt = 0;
    let isLast = false;
    const collected = [];
    while (!isLast && startAt < 600) {
      const res = await jiraFetch(
        config,
        `/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(issueTypeId)}?startAt=${startAt}&maxResults=200`,
        {},
        fetchImpl
      );
      const list = Array.isArray(res?.values)
        ? res.values
        : Array.isArray(res?.fields)
          ? res.fields
          : [];
      for (const item of list) {
        const nf = normalizeCreateField(item.fieldId || item.key, item);
        if (nf) collected.push(nf);
      }
      if (res?.isLast === false && list.length > 0) {
        startAt += list.length;
      } else {
        isLast = true;
      }
    }
    if (collected.length > 0) {
      normalizedFields = collected;
    }
  } catch {
    // Fallback to classic createmeta endpoint below
  }

  // 2. Classic endpoint (Jira Server 7.x / 8.x & legacy Cloud)
  if (normalizedFields.length === 0) {
    try {
      const res = await jiraFetch(
        config,
        `/issue/createmeta?projectKeys=${encodeURIComponent(projectKey)}&issuetypeIds=${encodeURIComponent(issueTypeId)}&expand=projects.issuetypes.fields`,
        {},
        fetchImpl
      );
      const fieldsMap = res?.projects?.[0]?.issuetypes?.[0]?.fields || {};
      for (const [fKey, fMeta] of Object.entries(fieldsMap)) {
        const nf = normalizeCreateField(fKey, fMeta);
        if (nf) normalizedFields.push(nf);
      }
    } catch {
      // Return empty gracefully if endpoint blocked
    }
  }

  // Enrich versions (with released/archived metadata from /project/{key}/versions) & components
  const needsProjectVersions = normalizedFields.some(
    (f) =>
      (f.fieldId === 'versions' || f.fieldId === 'fixVersions' || f.schemaItems === 'version') &&
      (f.allowedValues.length === 0 ||
        !f.allowedValues.some((v) => typeof v.released === 'boolean' && typeof v.archived === 'boolean'))
  );
  let projectVersions = null;
  if (needsProjectVersions) {
    try {
      const versions = await jiraFetch(
        config,
        `/project/${encodeURIComponent(projectKey)}/versions`,
        {},
        fetchImpl
      );
      if (Array.isArray(versions)) {
        projectVersions = versions.map(normalizeAllowedValue).filter(Boolean);
      }
    } catch {
      // Fallback to createmeta allowedValues
    }
  }

  for (const field of normalizedFields) {
    if (
      (field.fieldId === 'versions' || field.fieldId === 'fixVersions' || field.schemaItems === 'version') &&
      Array.isArray(projectVersions) &&
      projectVersions.length > 0
    ) {
      field.allowedValues = projectVersions;
    } else if (field.fieldId === 'components' && field.allowedValues.length === 0) {
      try {
        const comps = await jiraFetch(
          config,
          `/project/${encodeURIComponent(projectKey)}/components`,
          {},
          fetchImpl
        );
        if (Array.isArray(comps)) {
          field.allowedValues = comps.map(normalizeAllowedValue).filter(Boolean);
        }
      } catch {
        // Ignore
      }
    }
  }

  const dynamicFields = normalizedFields.filter((f) => !isBuiltinHandledField(f));
  const promotedPattern =
    /(^env$|environment|环境|applicable\s*countr|国家|地区|region|country|affects\s*version|影响版本|^platform$|平台|client\s*terminal|终端|repro(\s*rate|ducibility)?|复现(率|频率|情况)|occurred\s*at|发生时间|发现时间)/i;
  const deprecatedFieldPattern = /(\(old\)|（旧）|deprecated|废弃)/i;

  const requiredFields = [];
  const promotedFields = [];
  const optionalFields = [];

  for (const f of dynamicFields) {
    if (f.required) {
      requiredFields.push(f);
    } else if (
      f.fieldId === 'versions' ||
      (!deprecatedFieldPattern.test(f.name || '') && promotedPattern.test(f.name || ''))
    ) {
      promotedFields.push(f);
    } else {
      optionalFields.push(f);
    }
  }

  return {
    requiredFields,
    promotedFields,
    optionalFields,
    allFields: dynamicFields
  };
}

function normalizeUserObject(u, sourceLabel = '') {
  if (!u || typeof u !== 'object') return null;
  const accountId = String(u.accountId || '');
  const name = String(u.name || u.key || '');
  const displayName = String(u.displayName || u.name || u.emailAddress || '');
  if (!accountId && !name && !displayName) return null;
  return {
    accountId,
    name,
    displayName,
    emailAddress: String(u.emailAddress || ''),
    sourceLabel
  };
}

export function extractDevelopersFromIssue(issue) {
  const fields = issue?.fields || {};
  const names = issue?.names || {};
  const candidates = [];
  const seen = new Set();

  const pushUser = (rawUser, sourceLabel, priority) => {
    const u = normalizeUserObject(rawUser, sourceLabel);
    if (!u) return;
    const dedupKey = u.accountId || u.name || u.displayName;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    candidates.push({ ...u, _priority: priority });
  };

  // Scan custom/named fields for developer fields (e.g. Developer / 开发 / 开发人员 / 研发 / 前端开发 / 后端开发)
  const strongDevRe =
    /(^dev(eloper)?s?$|开发人员|开发负责人|研发人员|研发负责人|前端开发|后端开发|客户端开发|移动端开发|主开发|开发|研发|developer|engineer|\brd\b|\bfe\b|\bbe\b)/i;
  const excludeFieldRe = /(测试|qa|tester|product|产品|pm|设计|design|reporter|报告人|创建人)/i;

  for (const [fieldId, fieldLabel] of Object.entries(names)) {
    if (fieldId === 'assignee' || fieldId === 'reporter' || fieldId === 'creator') continue;
    const labelStr = String(fieldLabel || '');
    if (!strongDevRe.test(labelStr) || excludeFieldRe.test(labelStr)) continue;

    const val = fields[fieldId];
    if (!val) continue;

    const priority = /(开发人员|开发负责人|^developer|^dev$|开发)/i.test(labelStr) ? 1 : 2;
    if (Array.isArray(val)) {
      for (const item of val) {
        pushUser(item, labelStr, priority);
      }
    } else if (typeof val === 'object') {
      pushUser(val, labelStr, priority);
    }
  }

  // Fallback: requirement's own assignee
  if (fields.assignee && typeof fields.assignee === 'object') {
    pushUser(fields.assignee, '需求经办人', 3);
  }

  candidates.sort((a, b) => a._priority - b._priority);
  return candidates.map(({ _priority, ...rest }) => rest);
}

export async function getIssueDetails(config, issueKey, fetchImpl = globalThis.fetch) {
  const key = String(issueKey || '').trim().toUpperCase();
  if (!key) throw new Error('缺少 Jira 单号');
  const baseUrl = normalizeBaseUrl(config?.baseUrl);

  const issue = await jiraFetch(
    config,
    `/issue/${encodeURIComponent(key)}?expand=names`,
    {},
    fetchImpl
  );

  return {
    id: String(issue?.id || ''),
    key: String(issue?.key || key),
    summary: String(issue?.fields?.summary || ''),
    issueType: String(issue?.fields?.issuetype?.name || ''),
    status: String(issue?.fields?.status?.name || ''),
    projectKey: String(issue?.fields?.project?.key || key.split('-')[0] || ''),
    browseUrl: baseUrl ? `${baseUrl}/browse/${issue?.key || key}` : '',
    fields: issue?.fields || {},
    names: issue?.names || {},
    developers: extractDevelopersFromIssue(issue)
  };
}

export function formatJiraDateTime(rawValue) {
  const str = String(rawValue || '').trim();
  if (!str) return undefined;

  // Already in Jira ISO-8601 format with 4-digit offset (e.g. 2026-12-10T17:29:00.000+0800)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{4}$/.test(str)) {
    return str;
  }

  let date;
  const localMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (localMatch) {
    const [, y, mo, d, h, mi, s = '00'] = localMatch;
    date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), 0);
  } else {
    date = new Date(str);
  }

  if (Number.isNaN(date.getTime())) {
    return str;
  }

  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const offH = pad(Math.floor(absMin / 60));
  const offM = pad(absMin % 60);

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.000${sign}${offH}${offM}`
  );
}

export function toDateTimeLocalInputValue(rawValue) {
  if (!rawValue) return '';
  const str = String(rawValue).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(str)) return str;
  const d = rawValue instanceof Date ? rawValue : new Date(str);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function inferClientTerminalFromEnv(env) {
  const ua = String(env?.userAgent || '');
  if (!ua) return 'PC-web';
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)) {
    return 'mobile-web';
  }
  return 'PC-web';
}

export function formatDynamicFieldValue(fieldMeta, rawValue, deploymentMode = 'server') {
  if (rawValue === undefined || rawValue === null) return undefined;

  const isCascading = /cascadingselect/i.test(fieldMeta.schemaCustom || '');
  if (isCascading && typeof rawValue === 'object' && !Array.isArray(rawValue)) {
    const parentId = String(rawValue.parentId || '').trim();
    const childId = String(rawValue.childId || '').trim();
    if (!parentId) return undefined;
    const out = { id: parentId };
    if (childId) out.child = { id: childId };
    return out;
  }

  if (fieldMeta.schemaType === 'datetime') {
    return formatJiraDateTime(rawValue);
  }

  if (fieldMeta.schemaType === 'array') {
    const list = Array.isArray(rawValue)
      ? rawValue
      : String(rawValue)
          .split(/[,，\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    if (list.length === 0) return undefined;

    if (fieldMeta.schemaItems === 'string') {
      return list.map((v) => String(v));
    }

    return list.map((val) => {
      if (val && typeof val === 'object') return val;
      const str = String(val);
      const matched = (fieldMeta.allowedValues || []).find(
        (opt) => (opt.id && opt.id === str) || opt.value === str || opt.name === str || opt.label === str
      );
      if (matched) {
        if (matched.id) return { id: matched.id };
        if (matched.value) return { value: matched.value };
        if (matched.name) return { name: matched.name };
      }
      if (fieldMeta.schemaItems === 'user') {
        return deploymentMode === 'cloud' ? { accountId: str } : { name: str };
      }
      if (fieldMeta.schemaItems === 'version' || fieldMeta.schemaItems === 'component') {
        return /^\d+$/.test(str) ? { id: str } : { name: str };
      }
      return /^\d+$/.test(str) ? { id: str } : { value: str };
    });
  }

  if (fieldMeta.allowedValues && fieldMeta.allowedValues.length > 0) {
    const str = String(rawValue).trim();
    if (!str) return undefined;
    const matched = fieldMeta.allowedValues.find(
      (opt) => (opt.id && opt.id === str) || opt.value === str || opt.name === str || opt.label === str
    );
    if (matched) {
      if (matched.id) return { id: matched.id };
      if (matched.value) return { value: matched.value };
      if (matched.name) return { name: matched.name };
    }
    return /^\d+$/.test(str) ? { id: str } : { value: str };
  }

  if (fieldMeta.schemaType === 'number') {
    if (String(rawValue).trim() === '') return undefined;
    const num = Number(rawValue);
    return Number.isNaN(num) ? undefined : num;
  }

  if (fieldMeta.schemaType === 'user') {
    const str = String(rawValue).trim();
    if (!str) return undefined;
    return deploymentMode === 'cloud' ? { accountId: str } : { name: str };
  }

  const text = String(rawValue).trim();
  if (!text) return undefined;

  if (deploymentMode === 'cloud' && /textarea/i.test(fieldMeta.schemaCustom || '')) {
    return {
      type: 'doc',
      version: 1,
      content: text.split(/\r?\n/).map((line) => ({
        type: 'paragraph',
        content: line ? [{ type: 'text', text: line }] : []
      }))
    };
  }

  return text;
}

function escapeJqlValue(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

function normalizeIssueSearchResult(issue, baseUrl) {
  return {
    id: String(issue.id || ''),
    key: String(issue.key || ''),
    summary: String(issue.fields?.summary || issue.summaryText || issue.summary || ''),
    issueType: String(issue.fields?.issuetype?.name || ''),
    status: String(issue.fields?.status?.name || ''),
    projectKey: String(issue.fields?.project?.key || (issue.key ? issue.key.split('-')[0] : '')),
    browseUrl: baseUrl && issue.key ? `${baseUrl}/browse/${issue.key}` : ''
  };
}

async function runJqlSearch(config, jql, maxResults, fetchImpl) {
  const mode = detectDeploymentMode(config);
  const fields = ['summary', 'issuetype', 'status', 'project'];

  if (mode === 'cloud') {
    try {
      const res = await jiraFetch(
        config,
        '/search/jql',
        {
          method: 'POST',
          body: { jql, maxResults, fields }
        },
        fetchImpl
      );
      if (Array.isArray(res?.issues)) return res.issues;
    } catch {
      // Fallback to legacy v2/v3 search
    }
  }

  const res = await jiraFetch(
    config,
    '/search',
    {
      method: 'POST',
      body: { jql, maxResults, fields }
    },
    fetchImpl
  );
  return Array.isArray(res?.issues) ? res.issues : [];
}

export async function searchRequirements(
  config,
  query = '',
  projectKey = '',
  fetchImpl = globalThis.fetch
) {
  const baseUrl = normalizeBaseUrl(config?.baseUrl);
  const trimmed = String(query || '').trim();
  const isIssueKey = /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(trimmed);
  const results = [];
  const seenKeys = new Set();

  const pushUnique = (item) => {
    if (!item || !item.key || seenKeys.has(item.key)) return;
    seenKeys.add(item.key);
    results.push(item);
  };

  // Direct lookup if query looks like an exact Jira key
  if (isIssueKey) {
    const upperKey = trimmed.toUpperCase();
    try {
      const exact = await jiraFetch(
        config,
        `/issue/${encodeURIComponent(upperKey)}?fields=summary,issuetype,status,project`,
        {},
        fetchImpl
      );
      if (exact?.key) {
        pushUnique(normalizeIssueSearchResult(exact, baseUrl));
      }
    } catch {
      // Fall through to JQL search
    }
  }

  let jql = '';
  if (trimmed) {
    const escaped = escapeJqlValue(trimmed);
    const textClause = isIssueKey
      ? `(key = "${trimmed.toUpperCase()}" OR summary ~ "${escaped}")`
      : `(summary ~ "${escaped}" OR text ~ "${escaped}")`;
    jql = projectKey && !isIssueKey
      ? `project = "${escapeJqlValue(projectKey)}" AND ${textClause} ORDER BY updated DESC`
      : `${textClause} ORDER BY updated DESC`;
  } else {
    jql = projectKey
      ? `project = "${escapeJqlValue(projectKey)}" ORDER BY updated DESC`
      : `ORDER BY updated DESC`;
  }

  try {
    const issues = await runJqlSearch(config, jql, 15, fetchImpl);
    for (const issue of issues) {
      pushUnique(normalizeIssueSearchResult(issue, baseUrl));
    }

    // If project-scoped search found nothing for a keyword, broaden to all projects
    if (results.length === 0 && trimmed && projectKey && !isIssueKey) {
      const escaped = escapeJqlValue(trimmed);
      const broadIssues = await runJqlSearch(
        config,
        `(summary ~ "${escaped}" OR text ~ "${escaped}") ORDER BY updated DESC`,
        15,
        fetchImpl
      );
      for (const issue of broadIssues) {
        pushUnique(normalizeIssueSearchResult(issue, baseUrl));
      }
    }
  } catch (err) {
    // Fallback to issue picker API
    try {
      const pickerParams = new URLSearchParams({ query: trimmed });
      if (projectKey) pickerParams.set('currentProjectId', projectKey);
      const picker = await jiraFetch(
        config,
        `/issue/picker?${pickerParams.toString()}`,
        {},
        fetchImpl
      );
      const sections = Array.isArray(picker?.sections) ? picker.sections : [];
      for (const section of sections) {
        for (const item of section.issues || []) {
          pushUnique(normalizeIssueSearchResult(item, baseUrl));
        }
      }
    } catch {
      if (results.length === 0) throw err;
    }
  }

  return results;
}

function normalizeBugListItem(issue, baseUrl, queriedTicketKeys = []) {
  const f = issue?.fields || {};
  const key = String(issue?.key || '');
  const assignee = f.assignee
    ? {
        accountId: String(f.assignee.accountId || ''),
        name: String(f.assignee.name || f.assignee.key || ''),
        displayName: String(f.assignee.displayName || f.assignee.name || '')
      }
    : null;
  const reporter = f.reporter
    ? {
        accountId: String(f.reporter.accountId || ''),
        name: String(f.reporter.name || f.reporter.key || ''),
        displayName: String(f.reporter.displayName || f.reporter.name || '')
      }
    : null;

  const linkedSet = new Set();
  if (Array.isArray(f.issuelinks)) {
    for (const link of f.issuelinks) {
      const target = link?.inwardIssue || link?.outwardIssue;
      if (target?.key) {
        const targetType = String(target.fields?.issuetype?.name || '');
        if (!/bug|缺陷|defect/i.test(targetType) || queriedTicketKeys.includes(target.key.toUpperCase())) {
          linkedSet.add(String(target.key).toUpperCase());
        }
      }
    }
  }
  if (linkedSet.size === 0 && queriedTicketKeys.length === 1) {
    linkedSet.add(queriedTicketKeys[0]);
  }

  return {
    id: String(issue?.id || ''),
    key,
    browseUrl: baseUrl && key ? `${baseUrl}/browse/${key}` : '',
    summary: String(f.summary || ''),
    projectKey: String(f.project?.key || (key.includes('-') ? key.split('-')[0] : '')),
    issueType: String(f.issuetype?.name || 'Bug'),
    status: String(f.status?.name || ''),
    statusCategory: String(f.status?.statusCategory?.key || ''),
    priority: String(f.priority?.name || ''),
    assignee,
    reporter,
    linkedRequirements: Array.from(linkedSet),
    createdAt: String(f.created || ''),
    updatedAt: String(f.updated || ''),
    source: 'jira'
  };
}

export async function searchTicketBugs(
  config,
  options = {},
  fetchImpl = globalThis.fetch
) {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const mode = detectDeploymentMode(config);
  const ticketKeys = Array.from(
    new Set(
      (Array.isArray(options.ticketKeys) ? options.ticketKeys : [])
        .map((k) => String(k || '').trim().toUpperCase())
        .filter((k) => /^[A-Z][A-Z0-9_]*-\d+$/.test(k))
    )
  );
  const extraKeys = Array.from(
    new Set(
      (Array.isArray(options.extraKeys) ? options.extraKeys : [])
        .map((k) => String(k || '').trim().toUpperCase())
        .filter((k) => /^[A-Z][A-Z0-9_]*-\d+$/.test(k))
    )
  ).slice(0, 40);
  const exactKey = String(options.exactKey || '').trim().toUpperCase();
  const isExactValid = /^[A-Z][A-Z0-9_]*-\d+$/.test(exactKey);
  const searchQuery = String(options.searchQuery || '').trim();
  const projectKey = String(options.projectKey || '').trim().toUpperCase();
  const maxResults = Math.min(Math.max(Number(options.maxResults || 100), 10), 100);

  let curTicketKeys = [...ticketKeys];
  let curExtraKeys = [...extraKeys];

  const buildJql = (tKeys, eKeys) => {
    if (isExactValid) {
      return `key = "${escapeJqlValue(exactKey)}"`;
    }
    if (searchQuery) {
      const escaped = escapeJqlValue(searchQuery);
      const scopeClause =
        tKeys.length > 0
          ? `(${tKeys.map((tk) => `issue in linkedIssues("${escapeJqlValue(tk)}")`).join(' OR ')})`
          : projectKey
            ? `project = "${escapeJqlValue(projectKey)}"`
            : '';
      const textClause = `(summary ~ "${escaped}" OR text ~ "${escaped}")`;
      return scopeClause
        ? `${scopeClause} AND ${textClause} ORDER BY created DESC`
        : `${textClause} ORDER BY created DESC`;
    }
    const clauses = [];
    for (const tk of tKeys) {
      clauses.push(`issue in linkedIssues("${escapeJqlValue(tk)}")`);
    }
    if (eKeys.length > 0) {
      clauses.push(`key in (${eKeys.map((k) => `"${escapeJqlValue(k)}"`).join(', ')})`);
    }
    if (clauses.length === 0) {
      return '';
    }
    return `(${clauses.join(' OR ')}) ORDER BY created DESC`;
  };

  const extractMissingKeysFromError = (err) => {
    const text = [err?.message || '', ...(Array.isArray(err?.jiraErrorMessages) ? err.jiraErrorMessages : [])].join(' ');
    const missing = new Set();
    const patterns = [
      /key\s+['"]([A-Z][A-Z0-9_]*-\d+)['"]\s+(?:does not exist|is invalid)/gi,
      /issue\s+['"]([A-Z][A-Z0-9_]*-\d+)['"]\s+(?:could not be found|does not exist)/gi,
      /['"]([A-Z][A-Z0-9_]*-\d+)['"]\s+(?:does not exist|could not be found|is invalid)/gi,
      /['"]([A-Z][A-Z0-9_]*-\d+)['"][^。\n;；]{0,20}(?:不存在|找不到|无效|无权查看)/g
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(text)) !== null) {
        if (m[1]) missing.add(m[1].toUpperCase());
      }
    }
    return missing;
  };

  const fields = [
    'summary',
    'issuetype',
    'status',
    'priority',
    'assignee',
    'reporter',
    'project',
    'created',
    'updated',
    'issuelinks'
  ];

  const runSearch = async (jql) => {
    let issues = [];
    if (mode === 'cloud') {
      try {
        const res = await jiraFetch(
          config,
          '/search/jql',
          {
            method: 'POST',
            body: { jql, maxResults, fields }
          },
          fetchImpl
        );
        if (Array.isArray(res?.issues)) issues = res.issues;
      } catch {
        // Fallback to /search
      }
    }
    if (issues.length === 0) {
      try {
        const res = await jiraFetch(
          config,
          '/search',
          {
            method: 'POST',
            body: { jql, maxResults, fields }
          },
          fetchImpl
        );
        issues = Array.isArray(res?.issues) ? res.issues : [];
      } catch (postErr) {
        // Fallback to GET /search if POST is blocked by XSRF / proxy (403/405) and query fits in URL
        if (mode !== 'cloud' && (postErr?.status === 403 || postErr?.status === 405) && jql.length < 1500) {
          const qs = new URLSearchParams({
            jql,
            maxResults: String(maxResults),
            fields: fields.join(',')
          });
          const res = await jiraFetch(config, `/search?${qs.toString()}`, {}, fetchImpl);
          issues = Array.isArray(res?.issues) ? res.issues : [];
        } else {
          throw postErr;
        }
      }
    }
    return issues;
  };

  let rawIssues = [];
  const deletedKeys = new Set();
  for (let attempt = 0; attempt < 3; attempt++) {
    const jql = buildJql(curTicketKeys, curExtraKeys);
    if (!jql) {
      return { items: [], deletedKeys: Array.from(deletedKeys) };
    }
    try {
      rawIssues = await runSearch(jql);
      break;
    } catch (err) {
      if (err?.status !== 400 || attempt === 2) {
        throw err;
      }
      const missingKeys = extractMissingKeysFromError(err);
      for (const mk of missingKeys) deletedKeys.add(mk);
      if (isExactValid && missingKeys.has(exactKey)) {
        return { items: [], deletedKeys: Array.from(deletedKeys) };
      }
      if (missingKeys.size > 0) {
        const nextTicketKeys = curTicketKeys.filter((k) => !missingKeys.has(k));
        const nextExtraKeys = curExtraKeys.filter((k) => !missingKeys.has(k));
        if (nextTicketKeys.length !== curTicketKeys.length || nextExtraKeys.length !== curExtraKeys.length) {
          curTicketKeys = nextTicketKeys;
          curExtraKeys = nextExtraKeys;
          continue;
        }
      }
      if (!isExactValid && !searchQuery && curExtraKeys.length > 0 && curTicketKeys.length > 0) {
        curExtraKeys = [];
        continue;
      }
      throw err;
    }
  }

  const extraKeySet = new Set(curExtraKeys);
  if (isExactValid) extraKeySet.add(exactKey);
  const seen = new Set();
  const items = [];
  for (const issue of rawIssues) {
    const key = String(issue?.key || '').toUpperCase();
    if (!key || seen.has(key)) continue;
    const issueType = String(issue?.fields?.issuetype?.name || '');
    const isBugLike = /bug|缺陷|defect/i.test(issueType);
    if (!isBugLike && !extraKeySet.has(key)) continue;
    seen.add(key);
    items.push(normalizeBugListItem(issue, baseUrl, curTicketKeys));
  }

  return { items, deletedKeys: Array.from(deletedKeys) };
}

export async function searchAssignableUsers(
  config,
  projectKey,
  query = '',
  fetchImpl = globalThis.fetch
) {
  const mode = detectDeploymentMode(config);
  const params = new URLSearchParams();
  if (projectKey) params.set('project', projectKey);
  params.set('maxResults', '20');
  if (mode === 'cloud') {
    params.set('query', query || '');
  } else {
    params.set('username', query || '');
  }

  const users = await jiraFetch(
    config,
    `/user/assignable/search?${params.toString()}`,
    {},
    fetchImpl
  );
  if (!Array.isArray(users)) return [];

  return users.map((u) => ({
    accountId: u.accountId || '',
    name: u.name || u.key || '',
    displayName: u.displayName || u.name || u.emailAddress || '',
    emailAddress: u.emailAddress || ''
  }));
}

function formatLogLines(logs) {
  if (!Array.isArray(logs) || logs.length === 0) return '';
  return logs
    .map((log) => {
      const time = log.timestamp ? log.timestamp.replace('T', ' ').replace('Z', '') : '';
      const src = log.source ? ` (${log.source})` : '';
      const head = `[${time}] [${String(log.level || 'log').toUpperCase()}]${src} ${log.message || ''}`;
      return log.stack ? `${head}\n${log.stack}` : head;
    })
    .join('\n\n');
}

function formatNetworkLines(networkList) {
  if (!Array.isArray(networkList) || networkList.length === 0) return '';
  return networkList
    .map((req, idx) => {
      const isFailed =
        req.outcome === 'failed' || Boolean(req.error) || !req.status || req.status >= 400;
      const tag = isFailed ? 'FAILED' : 'OK';
      const lines = [
        `#${idx + 1} [${tag}] [${String(req.type || 'fetch').toUpperCase()}] ${req.method} ${req.url}`,
        `Status: ${req.status || 0} ${req.statusText || ''} | Duration: ${req.durationMs || 0}ms | Time: ${req.timestamp || ''}`
      ];
      if (req.traceId) lines.push(`Trace ID: ${req.traceId}`);
      if (req.error) lines.push(`Error: ${req.error}`);
      if (req.requestBody) lines.push(`Request Body: ${req.requestBody}`);
      if (req.responseBody) lines.push(`Response Body: ${req.responseBody}`);
      return lines.join('\n');
    })
    .join('\n----------------------------------------\n');
}

function truncateBlock(text, maxLen = 12000) {
  if (!text) return '';
  if (text.length <= maxLen) return text;
  return (
    text.slice(0, maxLen) +
    `\n... [日志已截断，超出部分共 ${text.length - maxLen} 字符，完整内容请查看附件]`
  );
}

/**
 * Jira Server / Data Center backed by MySQL 3-byte utf8 (utf8mb3) rejects any
 * 4-byte Unicode characters (emojis / astral plane U+10000..U+10FFFF) and XML
 * control chars with "We can't create this issue for you right now, it could be
 * due to unsupported content...". Strip them cleanly for Server/DC payloads.
 */
export function sanitizeForJiraServer(text, maxLen = 0) {
  let out = String(text ?? '')
    // Remove 4-byte UTF-8 characters (UTF-16 surrogate pairs) & lone surrogates
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')
    .replace(/[\uD800-\uDFFF]/g, '')
    // Remove zero-width joiner / variation selectors left behind by emojis
    .replace(/[\u200D\uFE0E\uFE0F]/g, '')
    // Remove illegal XML / DB control chars (keep \t, \n, \r)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  if (maxLen > 0 && out.length > maxLen) {
    out = out.slice(0, maxLen) + '\n... [内容过长已截断]';
  }
  return out;
}

function sanitizeFieldsDeepForServer(value) {
  if (typeof value === 'string') {
    return sanitizeForJiraServer(value);
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeFieldsDeepForServer);
  }
  if (value && typeof value === 'object') {
    const copy = {};
    for (const [k, v] of Object.entries(value)) {
      copy[k] = sanitizeFieldsDeepForServer(v);
    }
    return copy;
  }
  return value;
}

function escapeWikiTableCell(text) {
  return String(text || '-')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim() || '-';
}

export function buildFullLogAttachmentText(payload) {
  const sections = [];
  sections.push(`=== Jira Bug 诊断日志 ===`);
  sections.push(`生成时间: ${new Date().toISOString()}`);

  if (payload.env) {
    sections.push(
      `\n=== 页面与环境信息 ===\n` +
        `页面标题: ${payload.env.title || '-'}\n` +
        `页面 URL: ${payload.env.url || '-'}\n` +
        `User-Agent: ${payload.env.userAgent || '-'}\n` +
        `视口 / 分辨率: ${payload.env.viewport || '-'} / ${payload.env.screen || '-'} (DPR: ${payload.env.devicePixelRatio || 1})\n` +
        `抓取时间: ${payload.env.capturedAt || '-'}`
    );
  }

  if (Array.isArray(payload.logs) && payload.logs.length > 0) {
    sections.push(`\n=== 控制台日志 (${payload.logs.length} 条) ===\n${formatLogLines(payload.logs)}`);
  }

  if (Array.isArray(payload.network) && payload.network.length > 0) {
    sections.push(
      `\n=== 接口数据 (${payload.network.length} 条) ===\n${formatNetworkLines(payload.network)}`
    );
  }

  return sections.join('\n');
}

function normalizeStepLines(rawSteps) {
  return String(rawSteps || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d+[.\)）、]|[#*\-•])\s*/, '').trim())
    .filter(Boolean);
}

function buildEvidenceText(rawEvidence, attachmentNames = []) {
  const text = String(rawEvidence || '').trim();
  const names = Array.isArray(attachmentNames)
    ? attachmentNames.map((n) => String(n || '').trim()).filter(Boolean)
    : [];
  if (text && names.length > 0) {
    return `${text}\n附件: ${names.join(', ')}`;
  }
  if (text) return text;
  if (names.length > 0) return `见附件: ${names.join(', ')}`;
  return '';
}

export function normalizeTemplatePlatform(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (/mobile[\s_-]*web|h5|mweb/.test(s)) return 'mobile-web';
  if (/^app$|native[\s_-]*app|mobile[\s_-]*app/.test(s)) return 'app';
  return 'pc-web';
}

function normalizeDiagnosticGroups(tpl) {
  if (Array.isArray(tpl?.diagnosticGroups) && tpl.diagnosticGroups.length > 0) {
    return tpl.diagnosticGroups
      .map((g) => ({
        apiName: String(g?.apiName || '').trim(),
        traceId: String(g?.traceId || '').trim(),
        apiCurl: String(g?.apiCurl || '').trim()
      }))
      .filter((g) => g.apiName || g.traceId || g.apiCurl);
  }
  const traceId = String(tpl?.traceId || '').trim();
  const apiCurl = String(tpl?.apiCurl || '').trim();
  if (traceId || apiCurl) {
    return [{ apiName: '', traceId, apiCurl }];
  }
  return [];
}

function formatWikiFieldValue(value) {
  const s = String(value || '').trim();
  if (!s) return ' -';
  return s.includes('\n') ? `\n${s}` : ` ${s}`;
}

export function buildWikiDescription(payload) {
  const parts = [];
  const guidelines = String(payload.bugHandlingGuidelines || '').trim();
  if (guidelines) {
    parts.push(
      `h2. 0. Bug Handling Guidelines / Bug 处理准则\n\n${guidelines}\n\n----`
    );
  }
  const tpl = payload.descriptionMode === 'template' && payload.bugTemplate ? payload.bugTemplate : null;

  if (tpl) {
    const platform = normalizeTemplatePlatform(tpl.platform);
    const reqMark = '{color:#de350b}*✱*{color}';
    const osBrowser = String(tpl.osBrowser || payload.env?.userAgent || '').trim();
    const appVersion = String(tpl.appVersion || '').trim();
    const deviceOs = String(tpl.deviceOs || '').trim();
    const browserWebView = String(tpl.browserWebView || '').trim();
    const accountInfo = String(tpl.accountInfo || '').trim();
    const tenantInfo = String(tpl.tenantInfo || '').trim();
    const businessData = String(tpl.businessData || '').trim();
    const moduleScenario = String(tpl.moduleScenario || '').trim();
    const affectedPageUrl = String(tpl.affectedPageUrl || '').trim();
    const steps = normalizeStepLines(tpl.stepsToReproduce);
    const actualResult = String(tpl.actualResult || '').trim();
    const expectedResult = String(tpl.expectedResult || '').trim();
    const traceId = String(tpl.traceId || '').trim();
    const apiCurl = String(tpl.apiCurl || '').trim();
    const evidenceText = buildEvidenceText(tpl.evidence, payload.attachmentNames);

    const envLines = ['h2. 1. Environment', ''];
    if (platform === 'app') {
      envLines.push(
        `App Name, Version & Build ${reqMark}: ${appVersion || '-'}`,
        '',
        `Device & OS Version ${reqMark}:${formatWikiFieldValue(deviceOs)}`
      );
    } else if (platform === 'mobile-web') {
      envLines.push(
        `Device & OS Version ${reqMark}:${formatWikiFieldValue(deviceOs)}`,
        '',
        `Browser / WebView & Version ${reqMark}: ${browserWebView || '-'}`
      );
    } else {
      envLines.push(`OS & Browser Version ${reqMark}: ${osBrowser || '-'}`);
    }
    envLines.push('', `Account Information ${reqMark}:${formatWikiFieldValue(accountInfo)}`);
    if (tenantInfo) {
      envLines.push('', `Tenant Information (*If applicable*): ${tenantInfo}`);
    }
    if (businessData) {
      envLines.push('', `Business Data / Reference IDs (*If applicable*):${formatWikiFieldValue(businessData)}`);
    }
    const envSection = envLines.join('\n');

    const stepsBlock =
      steps.length > 0 ? steps.map((s) => `# ${s}`).join('\n') : '# -';

    const problemLines = [
      'h2. 2. Problem Description',
      '',
      `Module or Business Scenario ${reqMark}: ${moduleScenario || '-'}`
    ];
    if (affectedPageUrl) {
      const urlLine =
        platform === 'app'
          ? `Page URL (*Required if a corresponding link is available*):${formatWikiFieldValue(affectedPageUrl)}`
          : `Affected Page URL (*Required if a page URL is available*):${formatWikiFieldValue(affectedPageUrl)}`;
      problemLines.push('', urlLine);
    }
    problemLines.push(
      '',
      `Steps to Reproduce ${reqMark} (include relevant preconditions):\n${stepsBlock}`,
      '',
      `Actual Result ${reqMark}:${formatWikiFieldValue(actualResult)}`,
      '',
      `Expected Result ${reqMark}:${formatWikiFieldValue(expectedResult)}`
    );
    const problemSection = problemLines.join('\n');

    parts.push(envSection, problemSection);

    const diagnosticGroups = normalizeDiagnosticGroups(tpl);
    let nextSectionNum = 3;
    if (diagnosticGroups.length > 0) {
      const diagnosticsLines = [`h2. ${nextSectionNum}. Diagnostics`];
      const showGroupHeader = diagnosticGroups.length > 1 || Boolean(diagnosticGroups[0]?.apiName);
      diagnosticGroups.forEach((g, idx) => {
        if (showGroupHeader) {
          const title = g.apiName
            ? (diagnosticGroups.length > 1 ? `#${idx + 1} ${g.apiName}` : g.apiName)
            : `#${idx + 1}`;
          diagnosticsLines.push('', `h3. ${title}`);
        }
        if (g.traceId) {
          diagnosticsLines.push('', `Trace ID (*If available*):${formatWikiFieldValue(g.traceId)}`);
        }
        if (g.apiCurl) {
          diagnosticsLines.push('', `API cURL (*If applicable*):\n{code:bash}\n${g.apiCurl}\n{code}`);
        }
      });
      parts.push(diagnosticsLines.join('\n'));
      nextSectionNum += 1;
    }

    if (evidenceText) {
      const evidenceSection = [
        `h2. ${nextSectionNum}. Evidence`,
        '',
        `Screenshot / Video / Log (*Required if applicable*): ${evidenceText}`
      ].join('\n');
      parts.push(evidenceSection);
    }
  } else {
    if (payload.description && payload.description.trim()) {
      parts.push(`h3. Bug 描述\n${payload.description.trim()}`);
    }

    if (payload.includeEnv && payload.env) {
      const env = payload.env;
      const rows = [
        '||项目||详情||',
        `|页面标题|${escapeWikiTableCell(env.title)}|`,
        `|页面地址|${escapeWikiTableCell(env.url)}|`,
        `|浏览器 UA|${escapeWikiTableCell(env.userAgent)}|`,
        `|视口 / 分辨率|${escapeWikiTableCell(`${env.viewport || '-'} / ${env.screen || '-'} (DPR ${env.devicePixelRatio || 1})`)}|`,
        `|抓取时间|${escapeWikiTableCell(env.capturedAt)}|`
      ];
      parts.push(`h3. 环境信息\n${rows.join('\n')}`);
    }
  }

  if (payload.includeLogs && Array.isArray(payload.logs) && payload.logs.length > 0) {
    const logText = truncateBlock(formatLogLines(payload.logs), 12000);
    parts.push(`h3. 控制台信息 (${payload.logs.length} 条)\n{code:title=Console Logs}\n${logText}\n{code}`);
  }

  if (payload.includeNetwork && Array.isArray(payload.network) && payload.network.length > 0) {
    const netText = truncateBlock(formatNetworkLines(payload.network), 10000);
    parts.push(
      `h3. 接口数据 (${payload.network.length} 条)\n{code:title=Network Requests}\n${netText}\n{code}`
    );
  }

  const combined = parts.join('\n\n') || '（无详细描述）';
  return sanitizeForJiraServer(combined, 28000);
}

function adfHeading(text, level = 3) {
  return {
    type: 'heading',
    attrs: { level },
    content: [{ type: 'text', text: String(text) }]
  };
}

function adfParagraph(text) {
  return {
    type: 'paragraph',
    content: text ? [{ type: 'text', text: String(text) }] : []
  };
}

function appendAdfValueWithBreaks(nodes, prefix, value) {
  const s = String(value || '').trim();
  if (!s) {
    nodes.push({ type: 'text', text: `${prefix} -` });
    return;
  }
  const lines = s.split(/\r?\n/);
  if (lines.length === 1) {
    nodes.push({ type: 'text', text: `${prefix} ${lines[0]}` });
    return;
  }
  nodes.push({ type: 'text', text: prefix });
  for (const line of lines) {
    nodes.push({ type: 'hardBreak' });
    if (line) nodes.push({ type: 'text', text: line });
  }
}

function adfFieldParagraph(label, tag, suffix, value) {
  const nodes = [
    { type: 'text', text: `${label} (` },
    { type: 'text', text: tag, marks: [{ type: 'strong' }] }
  ];
  appendAdfValueWithBreaks(nodes, `${suffix || ''}):`, value);
  return { type: 'paragraph', content: nodes };
}

function adfRequiredFieldParagraph(label, value) {
  const nodes = [
    { type: 'text', text: `${label} ` },
    { type: 'text', text: '✱', marks: [{ type: 'strong' }, { type: 'textColor', attrs: { color: '#de350b' } }] }
  ];
  appendAdfValueWithBreaks(nodes, ':', value);
  return { type: 'paragraph', content: nodes };
}

function adfCodeBlock(text, language = 'text') {
  return {
    type: 'codeBlock',
    attrs: { language },
    content: [{ type: 'text', text: String(text) }]
  };
}

export function buildAdfDescription(payload) {
  const content = [];
  const guidelines = String(payload.bugHandlingGuidelines || '').trim();
  if (guidelines) {
    const guideLines = guidelines.split(/\r?\n/);
    content.push(
      adfHeading('0. Bug Handling Guidelines / Bug 处理准则', 2),
      ...guideLines.map((line) => adfParagraph(line)),
      { type: 'rule' }
    );
  }
  const tpl = payload.descriptionMode === 'template' && payload.bugTemplate ? payload.bugTemplate : null;

  if (tpl) {
    const platform = normalizeTemplatePlatform(tpl.platform);
    const osBrowser = String(tpl.osBrowser || payload.env?.userAgent || '').trim();
    const appVersion = String(tpl.appVersion || '').trim();
    const deviceOs = String(tpl.deviceOs || '').trim();
    const browserWebView = String(tpl.browserWebView || '').trim();
    const accountInfo = String(tpl.accountInfo || '').trim();
    const tenantInfo = String(tpl.tenantInfo || '').trim();
    const businessData = String(tpl.businessData || '').trim();
    const moduleScenario = String(tpl.moduleScenario || '').trim();
    const affectedPageUrl = String(tpl.affectedPageUrl || '').trim();
    const steps = normalizeStepLines(tpl.stepsToReproduce);
    const actualResult = String(tpl.actualResult || '').trim();
    const expectedResult = String(tpl.expectedResult || '').trim();
    const traceId = String(tpl.traceId || '').trim();
    const apiCurl = String(tpl.apiCurl || '').trim();
    const evidenceText = buildEvidenceText(tpl.evidence, payload.attachmentNames);

    content.push(adfHeading('1. Environment', 2));
    if (platform === 'app') {
      content.push(adfRequiredFieldParagraph('App Name, Version & Build', appVersion));
      content.push(adfRequiredFieldParagraph('Device & OS Version', deviceOs));
    } else if (platform === 'mobile-web') {
      content.push(adfRequiredFieldParagraph('Device & OS Version', deviceOs));
      content.push(adfRequiredFieldParagraph('Browser / WebView & Version', browserWebView));
    } else {
      content.push(adfRequiredFieldParagraph('OS & Browser Version', osBrowser));
    }
    content.push(adfRequiredFieldParagraph('Account Information', accountInfo));
    if (tenantInfo) {
      content.push(adfFieldParagraph('Tenant Information', 'If applicable', '', tenantInfo));
    }
    if (businessData) {
      content.push(adfFieldParagraph('Business Data / Reference IDs', 'If applicable', '', businessData));
    }

    content.push(adfHeading('2. Problem Description', 2));
    content.push(adfRequiredFieldParagraph('Module or Business Scenario', moduleScenario));
    if (affectedPageUrl) {
      if (platform === 'app') {
        content.push(adfFieldParagraph('Page URL', 'Required if a corresponding link is available', '', affectedPageUrl));
      } else {
        content.push(adfFieldParagraph('Affected Page URL', 'Required if a page URL is available', '', affectedPageUrl));
      }
    }
    content.push({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Steps to Reproduce ' },
        { type: 'text', text: '✱', marks: [{ type: 'strong' }, { type: 'textColor', attrs: { color: '#de350b' } }] },
        { type: 'text', text: ' (include relevant preconditions):' }
      ]
    });
    content.push({
      type: 'orderedList',
      content: (steps.length > 0 ? steps : ['-']).map((step) => ({
        type: 'listItem',
        content: [adfParagraph(step)]
      }))
    });
    content.push(adfRequiredFieldParagraph('Actual Result', actualResult));
    content.push(adfRequiredFieldParagraph('Expected Result', expectedResult));

    const diagnosticGroups = normalizeDiagnosticGroups(tpl);
    let nextSectionNum = 3;
    if (diagnosticGroups.length > 0) {
      content.push(adfHeading(`${nextSectionNum}. Diagnostics`, 2));
      const showGroupHeader = diagnosticGroups.length > 1 || Boolean(diagnosticGroups[0]?.apiName);
      diagnosticGroups.forEach((g, idx) => {
        if (showGroupHeader) {
          const title = g.apiName
            ? (diagnosticGroups.length > 1 ? `#${idx + 1} ${g.apiName}` : g.apiName)
            : `#${idx + 1}`;
          content.push(adfHeading(title, 3));
        }
        if (g.traceId) {
          content.push(adfFieldParagraph('Trace ID', 'If available', '', g.traceId));
        }
        if (g.apiCurl) {
          content.push({
            type: 'paragraph',
            content: [
              { type: 'text', text: 'API cURL (' },
              { type: 'text', text: 'If applicable', marks: [{ type: 'strong' }] },
              { type: 'text', text: '):' }
            ]
          });
          content.push(adfCodeBlock(g.apiCurl, 'bash'));
        }
      });
      nextSectionNum += 1;
    }

    if (evidenceText) {
      content.push(adfHeading(`${nextSectionNum}. Evidence`, 2));
      content.push(adfFieldParagraph('Screenshot / Video / Log', 'Required if applicable', '', evidenceText));
    }
  } else {
    if (payload.description && payload.description.trim()) {
      content.push(adfHeading('Bug 描述', 3));
      const lines = payload.description.trim().split(/\r?\n/);
      for (const line of lines) {
        content.push(adfParagraph(line));
      }
    }

    if (payload.includeEnv && payload.env) {
      const env = payload.env;
      content.push(adfHeading('环境信息', 3));
      const envItems = [
        `页面标题: ${env.title || '-'}`,
        `页面地址: ${env.url || '-'}`,
        `浏览器 UA: ${env.userAgent || '-'}`,
        `视口 / 分辨率: ${env.viewport || '-'} / ${env.screen || '-'} (DPR ${env.devicePixelRatio || 1})`,
        `抓取时间: ${env.capturedAt || '-'}`
      ];
      content.push({
        type: 'bulletList',
        content: envItems.map((item) => ({
          type: 'listItem',
          content: [adfParagraph(item)]
        }))
      });
    }
  }

  if (payload.includeLogs && Array.isArray(payload.logs) && payload.logs.length > 0) {
    content.push(adfHeading(`控制台信息 (${payload.logs.length} 条)`, 3));
    content.push(adfCodeBlock(truncateBlock(formatLogLines(payload.logs), 12000), 'text'));
  }

  if (payload.includeNetwork && Array.isArray(payload.network) && payload.network.length > 0) {
    content.push(adfHeading(`接口数据 (${payload.network.length} 条)`, 3));
    content.push(adfCodeBlock(truncateBlock(formatNetworkLines(payload.network), 10000), 'text'));
  }

  if (content.length === 0) {
    content.push(adfParagraph('（无详细描述）'));
  }

  return {
    type: 'doc',
    version: 1,
    content
  };
}

export async function createBugIssue(config, payload, fetchImpl = globalThis.fetch) {
  const mode = detectDeploymentMode(config);
  const baseUrl = normalizeBaseUrl(config?.baseUrl);

  if (!payload.projectKey) throw new Error('请选择目标 Jira 项目');
  if (!payload.summary || !payload.summary.trim()) throw new Error('请填写 Bug 标题');

  const issuetype = payload.issueTypeId
    ? { id: String(payload.issueTypeId) }
    : { name: payload.issueTypeName || 'Bug' };

  const rawSummary = payload.summary.replace(/[\r\n]+/g, ' ').trim();
  const safeSummary =
    mode === 'server'
      ? sanitizeForJiraServer(rawSummary).slice(0, 250).trim()
      : rawSummary.slice(0, 255);

  if (!safeSummary) throw new Error('Bug 标题不能为空（已过滤不支持的特殊字符）');

  const fields = {
    project: { key: payload.projectKey },
    issuetype,
    summary: safeSummary,
    description: mode === 'cloud' ? buildAdfDescription(payload) : buildWikiDescription(payload)
  };

  if (payload.priorityId) {
    fields.priority = { id: String(payload.priorityId) };
  } else if (payload.priorityName) {
    fields.priority = { name: String(payload.priorityName) };
  }

  if (payload.assignee) {
    if (mode === 'cloud' && payload.assignee.accountId) {
      fields.assignee = { accountId: payload.assignee.accountId };
    } else if (payload.assignee.name) {
      fields.assignee = { name: payload.assignee.name };
    } else if (payload.assignee.accountId) {
      fields.assignee = { accountId: payload.assignee.accountId };
    }
  }

  if (Array.isArray(payload.labels) && payload.labels.length > 0) {
    fields.labels = payload.labels.map((s) => String(s).trim()).filter(Boolean);
  }

  // Merge dynamic / custom fields (e.g. Env, versions, Applicable Countries)
  if (payload.dynamicFields && typeof payload.dynamicFields === 'object') {
    const metaList = Array.isArray(payload.dynamicFieldMetas) ? payload.dynamicFieldMetas : [];
    const metaById = new Map(metaList.map((m) => [m.fieldId, m]));

    for (const [fieldId, rawVal] of Object.entries(payload.dynamicFields)) {
      const meta = metaById.get(fieldId);
      if (isBuiltinHandledField(meta || { fieldId })) continue;
      const formatted = meta ? formatDynamicFieldValue(meta, rawVal, mode) : rawVal;
      if (formatted !== undefined && formatted !== '') {
        fields[fieldId] = formatted;
      }
    }
  }

  const reqKeys = Array.isArray(payload.linkedRequirements)
    ? payload.linkedRequirements
        .map((r) => (typeof r === 'string' ? r : r?.key))
        .map((k) => String(k || '').trim().toUpperCase())
        .filter(Boolean)
    : [];
  const linkTypeName = payload.linkTypeName || 'Relates';
  const linkDirection = payload.linkDirection || 'inward';

  const finalFields = mode === 'server' ? sanitizeFieldsDeepForServer(fields) : fields;
  const body = { fields: finalFields };
  let attemptedInlineLinks = false;

  if (reqKeys.length > 0) {
    attemptedInlineLinks = true;
    body.update = {
      issuelinks: reqKeys.map((reqKey) => ({
        add:
          linkDirection === 'outward'
            ? { type: { name: linkTypeName }, inwardIssue: { key: reqKey } }
            : { type: { name: linkTypeName }, outwardIssue: { key: reqKey } }
      }))
    };
  }

  let res;
  let linkedOnCreate = false;
  try {
    res = await jiraFetch(
      config,
      '/issue',
      {
        method: 'POST',
        body
      },
      fetchImpl
    );
    linkedOnCreate = attemptedInlineLinks;
  } catch (err) {
    // Fallback for Jira projects where issuelinks is not on the Create screen
    const issueLinksErr = String(err?.jiraErrors?.issuelinks || '');
    const notOnScreen =
      attemptedInlineLinks &&
      /(cannot be set|not on the appropriate screen|unknown)/i.test(issueLinksErr);
    if (!notOnScreen) {
      err.debugRequestBody = body;
      throw err;
    }
    res = await jiraFetch(
      config,
      '/issue',
      {
        method: 'POST',
        body: { fields: finalFields }
      },
      fetchImpl
    );
    linkedOnCreate = false;
  }

  return {
    id: String(res?.id || ''),
    key: String(res?.key || ''),
    self: String(res?.self || ''),
    browseUrl: res?.key ? `${baseUrl}/browse/${res.key}` : baseUrl,
    linkedOnCreate
  };
}

export async function linkIssues(
  config,
  { bugKey, requirementKey, linkTypeName = 'Relates', direction = 'inward' },
  fetchImpl = globalThis.fetch
) {
  if (!bugKey || !requirementKey) {
    throw new Error('缺少需要关联的 Jira 单号');
  }

  const body =
    direction === 'outward'
      ? {
          type: { name: linkTypeName },
          outwardIssue: { key: bugKey },
          inwardIssue: { key: requirementKey }
        }
      : {
          type: { name: linkTypeName },
          inwardIssue: { key: bugKey },
          outwardIssue: { key: requirementKey }
        };

  await jiraFetch(
    config,
    '/issueLink',
    {
      method: 'POST',
      body
    },
    fetchImpl
  );

  return { ok: true, bugKey, requirementKey, linkTypeName };
}

export async function uploadAttachment(
  config,
  issueKey,
  blob,
  filename,
  fetchImpl = globalThis.fetch
) {
  const formData = new FormData();
  formData.append('file', blob, filename);

  return jiraFetch(
    config,
    `/issue/${encodeURIComponent(issueKey)}/attachments`,
    {
      method: 'POST',
      body: formData,
      noCheck: true
    },
    fetchImpl
  );
}

function adfNodeToPlainText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfNodeToPlainText).join('');
  if (node.type === 'text') return String(node.text || '');
  if (node.type === 'hardBreak') return '\n';
  const children = Array.isArray(node.content) ? node.content.map(adfNodeToPlainText).join('') : '';
  if (
    node.type === 'paragraph' ||
    node.type === 'heading' ||
    node.type === 'listItem' ||
    node.type === 'blockquote' ||
    node.type === 'codeBlock'
  ) {
    return `${children}\n`;
  }
  return children;
}

function commentBodyToPlainText(body) {
  if (!body) return '';
  if (typeof body === 'string') return body;
  if (typeof body === 'object') return adfNodeToPlainText(body).trim();
  return String(body);
}

function isAutomatedCommitComment(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/mentioned this issue in\s*\[?a commit\]?/i.test(s)) return true;
  if (/mentioned this issue in\s*\[?a merge request\]?/i.test(s)) return true;
  return false;
}

const RCA_LABEL_PATTERN =
  '(?:根因分析|根本原因|根因|问题原因|缺陷原因|bug\\s*原因|故障原因|原因分析|原因|root\\s*cause\\s*analysis|root\\s*cause|rca)';

const NON_RCA_SECTION_PATTERN =
  '(?:改动|修改|修复内容|修复方案|修复说明|修复|解决方案|解决|方案|处理方案|处理|发布|上线|部署|验证|测试验证|测试|复核|回归|影响范围|影响|待产品确认|待确认|备注|总结|changes?|fix(?:ed|es)?|solution|resolution|release|deploy(?:ment)?|verif(?:y|ication)|testing|impact|notes?)';

const RCA_BRACKET_HEADING_RE = new RegExp(
  `^[【\\[]\\s*${RCA_LABEL_PATTERN}(?:\\s*[（(][^）)]*[）)])?\\s*[】\\]]\\s*(?:[:：]\\s*)?(.*)$`,
  'i'
);

const RCA_PLAIN_HEADING_RE = new RegExp(
  `^${RCA_LABEL_PATTERN}(?:\\s*[（(][^）)]*[）)])?\\s*(?:[:：]\\s*(.*))?$`,
  'i'
);

const NON_RCA_BRACKET_LINE_RE = new RegExp(
  `^[【\\[]\\s*${NON_RCA_SECTION_PATTERN}(?:\\s*[（(][^）)]*[）)])?\\s*[】\\]]`,
  'i'
);

const NON_RCA_COLON_LINE_RE = new RegExp(
  `^${NON_RCA_SECTION_PATTERN}\\s*(?:[（(][^）)]*[）)])?\\s*[:：]`,
  'i'
);

const INLINE_NEXT_BRACKET_SECTION_RE = new RegExp(
  `[;；。,，\\s]*[【\\[]\\s*${NON_RCA_SECTION_PATTERN}(?:\\s*[（(][^）)]*[）)])?\\s*[】\\]]`,
  'i'
);

const INLINE_NEXT_COLON_SECTION_RE = new RegExp(
  `(?:[;；。]\\s*|\\s+)${NON_RCA_SECTION_PATTERN}\\s*(?:[（(][^）)]*[）)])?\\s*[:：]`,
  'i'
);

const RCA_FALLBACK_KEYWORD_RE = /(?:根因|原因|root\s*cause|\brca\b)/i;

function stripLineMarkup(line) {
  return String(line || '')
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^h[1-6]\.\s+/i, '')
    .replace(/^\{\*\}(.*?)\{\*\}/, '$1')
    .replace(/^\*{1,2}([^*]+)\*{1,2}/, '$1')
    .trim();
}

function stripLeadingListMarker(line) {
  return String(line || '')
    .trim()
    .replace(/^(?:[-*•]\s+|\d+[.)）、]\s+)/, '')
    .trim();
}

function trimInlineNextSection(text) {
  const s = String(text || '').trim();
  if (!s) return { text: '', truncated: false };

  let cutIndex = -1;
  const bracketMatch = INLINE_NEXT_BRACKET_SECTION_RE.exec(s);
  if (bracketMatch && bracketMatch.index > 0) {
    cutIndex = bracketMatch.index;
  }
  const colonMatch = INLINE_NEXT_COLON_SECTION_RE.exec(s);
  if (colonMatch && colonMatch.index > 0 && (cutIndex === -1 || colonMatch.index < cutIndex)) {
    cutIndex = colonMatch.index;
  }

  if (cutIndex > 0) {
    return {
      text: s.slice(0, cutIndex).replace(/[;；\s]+$/, '').trim(),
      truncated: true
    };
  }
  return { text: s, truncated: false };
}

function isSectionHeaderLine(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) return false;
  // Markdown heading (### ...), Jira Wiki heading (h3. ...), or standalone bold line (**...** / *...* / {*}...{*})
  if (/^#{1,6}\s+\S/.test(trimmed)) return true;
  if (/^h[1-6]\.\s+\S/i.test(trimmed)) return true;
  if (/^\*\*[^*]+\*\*\s*[:：]?$/.test(trimmed)) return true;
  if (/^\{\*\}[^*]+\{\*\}\s*[:：]?$/.test(trimmed)) return true;
  if (/^\*[^*\s][^*]*\*\s*[:：]?$/.test(trimmed) && !/^\*\s+/.test(trimmed)) return true;
  // Known non-RCA labeled section boundaries (both 【修复】/[Fix] and 修复：/Fix:)
  const plain = stripLineMarkup(stripLeadingListMarker(trimmed));
  if (NON_RCA_BRACKET_LINE_RE.test(plain) || NON_RCA_COLON_LINE_RE.test(plain)) {
    return true;
  }
  return false;
}

/**
 * Extract Root Cause Analysis (RCA) text from a ticket's comments.
 * Inspects comments from newest to oldest, skipping automated GitLab commit mentions.
 * 1) Prefer structured RCA headings/tags (e.g. "根因：...", "【原因】...", "### Root Cause").
 * 2) Fallback: if no structured heading matches, return the newest comment mentioning 根因/原因/Root Cause/RCA.
 */
export function extractRcaFromComments(comments) {
  if (!Array.isArray(comments) || comments.length === 0) return '';

  const candidateTexts = [];

  for (let i = comments.length - 1; i >= 0; i--) {
    const rawText = commentBodyToPlainText(comments[i]?.body);
    if (!rawText || isAutomatedCommitComment(rawText)) continue;
    candidateTexts.push(rawText);

    const lines = rawText.replace(/\r\n/g, '\n').split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      const rawLine = lines[idx];
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      const plain = stripLineMarkup(stripLeadingListMarker(trimmed));
      const match = plain.match(RCA_BRACKET_HEADING_RE) || plain.match(RCA_PLAIN_HEADING_RE);
      if (!match) continue;

      const rawInlineRest = String(match[1] || '')
        .replace(/^\*{1,2}\s*/, '')
        .replace(/\s*\*{1,2}$/, '')
        .trim();

      const { text: inlineRest, truncated: inlineTruncated } = trimInlineNextSection(rawInlineRest);

      const collected = [];
      if (inlineRest) {
        collected.push(inlineRest);
      }

      // Collect following lines belonging to this RCA section unless inline content already hit the next section
      if (!inlineTruncated) {
        let blankRun = 0;
        for (let j = idx + 1; j < lines.length; j++) {
          const nextRaw = lines[j];
          const nextTrim = nextRaw.trim();
          if (!nextTrim) {
            blankRun++;
            // Stop after a blank line if we already captured content and next non-empty line looks like a new section
            if (collected.length > 0 && blankRun >= 1) {
              let peek = j + 1;
              while (peek < lines.length && !lines[peek].trim()) peek++;
              if (peek >= lines.length || isSectionHeaderLine(lines[peek])) {
                break;
              }
              // For inline "根因：xxx", a blank line separates paragraphs unless followed by list items
              if (inlineRest && !/^(\d+[.)）、]|[-*•#])\s+/.test(lines[peek].trim())) {
                break;
              }
            }
            continue;
          }
          if (isSectionHeaderLine(nextRaw)) {
            break;
          }
          blankRun = 0;
          const { text: nextClean, truncated: nextTruncated } = trimInlineNextSection(nextTrim);
          if (nextClean) {
            collected.push(nextClean);
          }
          if (nextTruncated) {
            break;
          }
        }
      }

      const result = collected.join('\n').trim();
      if (result) {
        return result;
      }
    }
  }

  // Fallback: directly use the newest comment that mentions 根因 / 原因 / Root Cause / RCA
  for (const rawText of candidateTexts) {
    const trimmed = rawText.trim();
    if (trimmed && RCA_FALLBACK_KEYWORD_RE.test(trimmed)) {
      return trimmed;
    }
  }

  return '';
}

function normalizeTransitionField(fieldId, raw) {
  const nf = normalizeCreateField(fieldId, raw);
  if (!nf) return null;
  nf.operations = Array.isArray(raw?.operations) ? raw.operations : [];
  return nf;
}

export async function getIssueTransitionContext(
  config,
  issueKey,
  fetchImpl = globalThis.fetch
) {
  const key = String(issueKey || '').trim().toUpperCase();
  if (!key) throw new Error('缺少 Jira 单号');
  const baseUrl = normalizeBaseUrl(config?.baseUrl);

  const [transitionsRes, issueRes] = await Promise.all([
    jiraFetch(
      config,
      `/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`,
      {},
      fetchImpl
    ),
    jiraFetch(
      config,
      `/issue/${encodeURIComponent(key)}?expand=names`,
      {},
      fetchImpl
    )
  ]);

  const rawTransitions = Array.isArray(transitionsRes?.transitions) ? transitionsRes.transitions : [];
  const projectKey = String(issueRes?.fields?.project?.key || key.split('-')[0] || '');

  const transitions = rawTransitions.map((tr) => {
    const fieldsMap = tr?.fields && typeof tr.fields === 'object' ? tr.fields : {};
    const fields = [];
    for (const [fKey, fMeta] of Object.entries(fieldsMap)) {
      const nf = normalizeTransitionField(fKey, fMeta);
      if (nf) fields.push(nf);
    }
    return {
      id: String(tr?.id || ''),
      name: String(tr?.name || ''),
      hasScreen: Boolean(tr?.hasScreen),
      to: {
        id: String(tr?.to?.id || ''),
        name: String(tr?.to?.name || ''),
        statusCategory: String(tr?.to?.statusCategory?.key || '')
      },
      fields
    };
  });

  // Enrich fixVersions / versions allowedValues with released/archived metadata from project versions
  const needsVersions = transitions.some((tr) =>
    tr.fields.some(
      (f) =>
        (f.fieldId === 'fixVersions' || f.fieldId === 'versions' || f.schemaItems === 'version') &&
        (f.allowedValues.length === 0 ||
          !f.allowedValues.some((v) => typeof v.released === 'boolean' && typeof v.archived === 'boolean'))
    )
  );
  if (needsVersions && projectKey) {
    try {
      const versions = await jiraFetch(
        config,
        `/project/${encodeURIComponent(projectKey)}/versions`,
        {},
        fetchImpl
      );
      if (Array.isArray(versions) && versions.length > 0) {
        const normalizedVersions = versions.map(normalizeAllowedValue).filter(Boolean);
        for (const tr of transitions) {
          for (const f of tr.fields) {
            if (f.fieldId === 'fixVersions' || f.fieldId === 'versions' || f.schemaItems === 'version') {
              f.allowedValues = normalizedVersions;
            }
          }
        }
      }
    } catch {
      // Keep allowedValues from transitions response
    }
  }

  // Enrich priority allowedValues if missing
  const needsPriorities = transitions.some((tr) =>
    tr.fields.some((f) => f.fieldId === 'priority' && f.allowedValues.length === 0)
  );
  if (needsPriorities) {
    try {
      const priorities = await jiraFetch(config, '/priority', {}, fetchImpl);
      if (Array.isArray(priorities) && priorities.length > 0) {
        const normalizedPriorities = priorities.map(normalizeAllowedValue).filter(Boolean);
        for (const tr of transitions) {
          for (const f of tr.fields) {
            if (f.fieldId === 'priority' && f.allowedValues.length === 0) {
              f.allowedValues = normalizedPriorities;
            }
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  const rawComments = Array.isArray(issueRes?.fields?.comment?.comments)
    ? issueRes.fields.comment.comments
    : [];
  const extractedRca = extractRcaFromComments(rawComments);

  return {
    issue: {
      id: String(issueRes?.id || ''),
      key: String(issueRes?.key || key),
      summary: String(issueRes?.fields?.summary || ''),
      issueType: String(issueRes?.fields?.issuetype?.name || ''),
      status: String(issueRes?.fields?.status?.name || ''),
      statusCategory: String(issueRes?.fields?.status?.statusCategory?.key || ''),
      projectKey,
      browseUrl: baseUrl ? `${baseUrl}/browse/${issueRes?.key || key}` : '',
      assignee: normalizeUserObject(issueRes?.fields?.assignee, 'Assignee'),
      reporter: normalizeUserObject(issueRes?.fields?.reporter, 'Reporter'),
      fields: issueRes?.fields || {},
      names: issueRes?.names || {}
    },
    transitions,
    extractedRca
  };
}

export async function transitionIssue(
  config,
  issueKey,
  payload = {},
  fetchImpl = globalThis.fetch
) {
  const key = String(issueKey || '').trim().toUpperCase();
  if (!key) throw new Error('缺少 Jira 单号');
  const transitionId = String(payload.transitionId || '').trim();
  if (!transitionId) throw new Error('缺少 Jira 状态流转 ID');

  const mode = detectDeploymentMode(config);
  const metaList = Array.isArray(payload.fieldMetas) ? payload.fieldMetas : [];
  const metaById = new Map(metaList.map((m) => [m.fieldId, m]));

  const fields = {};
  if (payload.fields && typeof payload.fields === 'object') {
    for (const [fieldId, rawVal] of Object.entries(payload.fields)) {
      const meta = metaById.get(fieldId);
      const formatted = meta ? formatDynamicFieldValue(meta, rawVal, mode) : rawVal;
      if (formatted !== undefined && formatted !== '') {
        fields[fieldId] = formatted;
      }
    }
  }

  const finalFields = mode === 'server' ? sanitizeFieldsDeepForServer(fields) : fields;
  const body = {
    transition: { id: transitionId }
  };

  if (Object.keys(finalFields).length > 0) {
    body.fields = finalFields;
  }

  const commentText = String(payload.comment || '').trim();
  if (commentText) {
    const commentBody =
      mode === 'cloud'
        ? {
            type: 'doc',
            version: 1,
            content: commentText.split(/\r?\n/).map((line) => adfParagraph(line))
          }
        : sanitizeForJiraServer(commentText);
    body.update = {
      comment: [{ add: { body: commentBody } }]
    };
  }

  await jiraFetch(
    config,
    `/issue/${encodeURIComponent(key)}/transitions`,
    {
      method: 'POST',
      body
    },
    fetchImpl
  );

  return { ok: true, key, transitionId };
}
