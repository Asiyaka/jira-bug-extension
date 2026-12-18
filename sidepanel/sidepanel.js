import {
  pickPreferredPriority,
  matchOptionByToken,
  matchOptionListByTokens,
  checkRequirementEnvMismatch,
  uploadAttachment,
  toDateTimeLocalInputValue,
  inferClientTerminalFromEnv,
  normalizeTemplatePlatform
} from '../lib/jira-api.js';
import {
  detectSystemLang,
  setCurrentLang,
  getCurrentLang,
  t,
  applyI18nToDom
} from './i18n.js';
import {
  isDirectoryPickerSupported,
  getSavedInstallDirHandle,
  clearInstallDirHandle,
  inspectInstallDirHandle,
  pickAndBindInstallDir,
  applyOnlineUpdateToDirectory,
  downloadCleanExtensionZip
} from '../lib/local-updater.js';

const STORAGE_KEYS = {
  CONFIG: 'jira_bug_helper_config_v1',
  HISTORY: 'jira_bug_helper_history_v1',
  RECENT_REQS: 'jira_bug_helper_recent_reqs_v1',
  DRAFT: 'jira_bug_helper_draft_v1',
  FIELD_MEMORY: 'jira_bug_helper_field_memory_v1',
  LEARNED_REQUIRED: 'jira_bug_helper_learned_req_v1',
  TEMPLATE_MEMORY: 'jira_bug_helper_tpl_memory_v1',
  ONBOARDING: 'jira_bug_helper_onboarding_v1',
  UPDATE_META: 'jira_bug_helper_update_meta_v1'
};

const DEFAULT_CONFIG = {
  baseUrl: '',
  deploymentMode: 'auto',
  authMode: 'cookie',
  username: '',
  token: '',
  defaultProjectKey: 'CS',
  defaultPriorityName: 'P2',
  defaultCountries: '',
  defaultIssueTypeName: '',
  defaultLinkTypeName: 'Relates',
  linkDirection: 'inward',
  recentWorkItems: [],
  autoLinkRecentWork: true,
  projectDefaults: {},
  language: 'auto',
  lastConnectedUser: '',
  lastConnectedUsername: '',
  lastConnectedAccountId: ''
};

const state = {
  config: { ...DEFAULT_CONFIG },
  projects: [],
  projectMeta: {
    issueTypes: [],
    priorities: [],
    linkTypes: [],
    defaultBugIssueType: null,
    defaultLinkType: null
  },
  requiredFields: [],
  promotedFields: [],
  optionalFields: [],
  allCreateFields: [],
  showOptionalFields: false,
  dynamicFieldValues: {},
  dynamicManualEdited: new Set(),
  fieldSourceMap: {},
  fieldMemory: {},
  learnedRequiredMap: {},
  linkedReqDetailsMap: {},
  primaryReqKey: '',
  descriptionMode: 'template',
  guidelinesManualEdited: false,
  guidelinesEditorOpen: false,
  guidelinesSourceScope: '',
  guidelinesDefaultText: '',
  templateMemory: { accountInfo: '', tenantInfo: '' },
  templateManualEdited: { osBrowser: false, browserWebView: false },
  diagnosticGroups: [{ id: 'diag_init_1', apiName: '', traceId: '', apiCurl: '', sourceNetId: '' }],
  activeTab: null,
  pageEnv: null,
  logs: [],
  excludedLogIds: new Set(),
  logFilter: 'errwarn',
  network: [],
  manualNetwork: [],
  networkTypes: { failed: true, success: true },
  networkSearchQuery: '',
  excludedFailedNetIds: new Set(),
  selectedSuccessNetIds: new Set(),
  expandedNetIds: new Set(),
  linkedRequirements: [],
  selectedAssignee: null,
  cfgProjDefOpen: false,
  cfgProjDefScope: '',
  cfgProjDefAssignee: null,
  cfgProjDefVersions: [],
  cfgProjDefCountries: [],
  attachments: [], // { id, name, mimeType, size, dataUrl, isImage }
  history: [],
  recentReqs: [],
  lastSubmittedRecord: null,
  historyFilterTicket: '',
  historyFilterTicketInitialized: false,
  historyCustomTickets: [],
  historyBugQuery: '',
  historyExactSearchBugs: [],
  historyFilterReporter: ['__ME__'],
  historyFilterAssignee: [],
  historyFilterStatus: ['Resolved'],
  historyFilterPriority: [],
  historyRemoteBugs: [],
  historyRemoteLoaded: false,
  historyVisibleItems: [],
  historyLoading: false,
  historyLoadSeq: 0,
  submitting: false,
  authState: 'unknown', // 'unknown' | 'checking' | 'connected' | 'unauthenticated' | 'unconfigured'
  transitionModal: {
    open: false,
    loading: false,
    submitting: false,
    actionType: 'close', // 'close' | 'reopen'
    record: null,
    issue: null,
    transition: null,
    fields: [],
    values: {},
    sources: {},
    extractedRca: '',
    attachments: []
  },
  onboardingCompleted: false,
  guideOpen: false,
  guideStepIndex: 0,
  guideReturnTab: 'bug',
  updateCheck: {
    status: 'idle', // 'idle' | 'checking' | 'latest' | 'available' | 'error'
    currentVersion:
      (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.()?.version) || '1.0.0',
    latestVersion: '',
    hasUpdate: false,
    releaseNotes: '',
    releaseSummary: '',
    releaseUrl: 'https://github.com/Asiyaka/jira-bug-extension',
    downloadUrl: 'https://github.com/Asiyaka/jira-bug-extension/archive/refs/heads/main.zip',
    repoUrl: 'https://github.com/Asiyaka/jira-bug-extension',
    gitPullCmd: 'git pull origin main',
    error: '',
    dismissedVersion: ''
  },
  installDir: {
    handle: null,
    name: '',
    isGitRepo: false,
    updating: false
  }
};

// ==================== DOM References ====================
const $ = (id) => document.getElementById(id);

const els = {
  updateBtn: $('updateBtn'),
  updateBanner: $('updateBanner'),
  updateBannerText: $('updateBannerText'),
  updateBannerActionBtn: $('updateBannerActionBtn'),
  updateBannerDismissBtn: $('updateBannerDismissBtn'),
  aboutCurrentVersion: $('aboutCurrentVersion'),
  aboutUpdateDot: $('aboutUpdateDot'),
  aboutUpdateStatus: $('aboutUpdateStatus'),
  aboutOpenUpdateBtn: $('aboutOpenUpdateBtn'),
  aboutReloadBtn: $('aboutReloadBtn'),
  checkUpdatesBtn: $('checkUpdatesBtn'),
  aboutInstallDirBadge: $('aboutInstallDirBadge'),
  aboutInstallDirHint: $('aboutInstallDirHint'),
  aboutOpenExtPageBtn: $('aboutOpenExtPageBtn'),
  aboutBindDirBtn: $('aboutBindDirBtn'),
  aboutClearDirBtn: $('aboutClearDirBtn'),
  updateModal: $('updateModal'),
  updateModalBackdrop: $('updateModalBackdrop'),
  closeUpdateModalBtn: $('closeUpdateModalBtn'),
  updateCurrentVerText: $('updateCurrentVerText'),
  updateLatestVerText: $('updateLatestVerText'),
  updateNotesBox: $('updateNotesBox'),
  updatePrimaryGuideLine: $('updatePrimaryGuideLine'),
  updateTargetDirText: $('updateTargetDirText'),
  updateOpenExtPageBtn: $('updateOpenExtPageBtn'),
  updateChangeDirBtn: $('updateChangeDirBtn'),
  updateAutoProgress: $('updateAutoProgress'),
  updateAutoInstallBtn: $('updateAutoInstallBtn'),
  updateDownloadZipBtn: $('updateDownloadZipBtn'),
  updateCopyGitBtn: $('updateCopyGitBtn'),
  updateViewGithubBtn: $('updateViewGithubBtn'),
  updateReloadBtn: $('updateReloadBtn'),
  updateLaterBtn: $('updateLaterBtn'),
  guideBtn: $('guideBtn'),
  langToggleBtn: $('langToggleBtn'),
  connBadge: $('connBadge'),
  connBadgeText: $('connBadgeText'),
  historyCountBadge: $('historyCountBadge'),
  toast: $('toast'),
  pinnedContextBar: $('pinnedContextBar'),
  bugFooter: $('bugFooter'),

  unconfiguredBanner: $('unconfiguredBanner'),
  unconfiguredBannerTitle: $('unconfiguredBannerTitle'),
  unconfiguredBannerDesc: $('unconfiguredBannerDesc'),
  openJiraLoginBtn: $('openJiraLoginBtn'),
  recheckAuthBtn: $('recheckAuthBtn'),
  goSettingsBtn: $('goSettingsBtn'),
  submitErrorCard: $('submitErrorCard'),
  closeErrorBtn: $('closeErrorBtn'),
  submitErrorMsg: $('submitErrorMsg'),
  copyDebugPayloadBtn: $('copyDebugPayloadBtn'),
  submitResultCard: $('submitResultCard'),
  closeResultBtn: $('closeResultBtn'),
  resultIssueLink: $('resultIssueLink'),
  copyResultKeyBtn: $('copyResultKeyBtn'),
  copyResultUrlBtn: $('copyResultUrlBtn'),
  cloneResultBugBtn: $('cloneResultBugBtn'),
  resultSummaryMeta: $('resultSummaryMeta'),
  resultWarnings: $('resultWarnings'),

  activeTabTitle: $('activeTabTitle'),
  activeTabUrl: $('activeTabUrl'),
  refreshCaptureBtn: $('refreshCaptureBtn'),
  statErrors: $('statErrors'),
  statWarns: $('statWarns'),
  statLogs: $('statLogs'),
  statNetwork: $('statNetwork'),
  statNetworkSuccess: $('statNetworkSuccess'),
  captureHint: $('captureHint'),

  projectSelect: $('projectSelect'),
  issueTypeSelect: $('issueTypeSelect'),
  prioritySelect: $('prioritySelect'),
  reloadMetaBtn: $('reloadMetaBtn'),
  summaryInput: $('summaryInput'),
  fillTitleFromErrorBtn: $('fillTitleFromErrorBtn'),

  linkTypeSelect: $('linkTypeSelect'),
  reqSearchInput: $('reqSearchInput'),
  addReqManualBtn: $('addReqManualBtn'),
  reqDropdown: $('reqDropdown'),
  selectedReqs: $('selectedReqs'),
  recentReqsWrap: $('recentReqsWrap'),
  recentReqsList: $('recentReqsList'),

  templateDescWrap: $('templateDescWrap'),
  rawDescWrap: $('rawDescWrap'),
  bugGuidelinesBanner: $('bugGuidelinesBanner'),
  includeGuidelinesCheck: $('includeGuidelinesCheck'),
  bugGuidelinesSourceBadge: $('bugGuidelinesSourceBadge'),
  toggleGuidelinesEditorBtn: $('toggleGuidelinesEditorBtn'),
  bugGuidelinesPreview: $('bugGuidelinesPreview'),
  bugGuidelinesEditorWrap: $('bugGuidelinesEditorWrap'),
  bugGuidelinesInput: $('bugGuidelinesInput'),
  resetGuidelinesBtn: $('resetGuidelinesBtn'),
  tplPlatformBadge: $('tplPlatformBadge'),
  syncTemplateEnvBtn: $('syncTemplateEnvBtn'),
  fillCurrentUrlBtn: $('fillCurrentUrlBtn'),
  tplOsBrowserInput: $('tplOsBrowserInput'),
  tplAppVersionInput: $('tplAppVersionInput'),
  tplDeviceOsInput: $('tplDeviceOsInput'),
  tplBrowserWebViewInput: $('tplBrowserWebViewInput'),
  tplAccountInput: $('tplAccountInput'),
  tplTenantInput: $('tplTenantInput'),
  tplBusinessDataInput: $('tplBusinessDataInput'),
  tplModuleInput: $('tplModuleInput'),
  tplPageUrlLabelText: $('tplPageUrlLabelText'),
  tplPageUrlTag: $('tplPageUrlTag'),
  tplPageUrlInput: $('tplPageUrlInput'),
  tplStepsInput: $('tplStepsInput'),
  tplActualInput: $('tplActualInput'),
  tplExpectedInput: $('tplExpectedInput'),
  diagGroupsContainer: $('diagGroupsContainer'),
  addDiagGroupBtn: $('addDiagGroupBtn'),
  tplEvidenceInput: $('tplEvidenceInput'),
  descriptionInput: $('descriptionInput'),
  insertTemplateBtn: $('insertTemplateBtn'),
  assigneeInput: $('assigneeInput'),
  clearAssigneeBtn: $('clearAssigneeBtn'),
  assigneeDropdown: $('assigneeDropdown'),
  labelsInput: $('labelsInput'),
  reqDevSuggestions: $('reqDevSuggestions'),

  requiredFieldsCard: $('requiredFieldsCard'),
  requiredFieldsCount: $('requiredFieldsCount'),
  saveProjectDefaultBtn: $('saveProjectDefaultBtn'),
  toggleOptionalFieldsBtn: $('toggleOptionalFieldsBtn'),
  requiredFieldsLoading: $('requiredFieldsLoading'),
  requiredFieldsContainer: $('requiredFieldsContainer'),

  includeLogsCheck: $('includeLogsCheck'),
  logsSelectedBadge: $('logsSelectedBadge'),
  clearLogsBtn: $('clearLogsBtn'),
  consoleBody: $('consoleBody'),
  consoleList: $('consoleList'),
  attachFullLogCheck: $('attachFullLogCheck'),

  includeNetworkCheck: $('includeNetworkCheck'),
  networkSelectedBadge: $('networkSelectedBadge'),
  clearNetworkBtn: $('clearNetworkBtn'),
  netTypeFailedCheck: $('netTypeFailedCheck'),
  netTypeSuccessCheck: $('netTypeSuccessCheck'),
  netFailedCount: $('netFailedCount'),
  netSuccessCount: $('netSuccessCount'),
  selectedNetworkChips: $('selectedNetworkChips'),
  networkSearchInput: $('networkSearchInput'),
  syncNetworkClipboardBtn: $('syncNetworkClipboardBtn'),
  networkBody: $('networkBody'),
  networkList: $('networkList'),

  attachmentCard: $('attachmentCard'),
  attachmentCountBadge: $('attachmentCountBadge'),
  captureScreenshotBtn: $('captureScreenshotBtn'),
  recordScreenBtn: $('recordScreenBtn'),
  recordScreenMonitorBtn: $('recordScreenMonitorBtn'),
  uploadFileBtn: $('uploadFileBtn'),
  fileInput: $('fileInput'),
  attachmentGrid: $('attachmentGrid'),

  includeEnvCheck: $('includeEnvCheck'),
  pageEnvCard: $('pageEnvCard'),
  diagPanelNetwork: $('diagPanelNetwork'),
  diagPanelConsole: $('diagPanelConsole'),
  syncTraceFromNetBtn: $('syncTraceFromNetBtn'),
  envUrl: $('envUrl'),
  envUa: $('envUa'),
  envViewport: $('envViewport'),
  envTime: $('envTime'),

  resetFormBtn: $('resetFormBtn'),
  submitBugBtn: $('submitBugBtn'),

  historyVisibleCount: $('historyVisibleCount'),
  refreshHistoryBtn: $('refreshHistoryBtn'),
  refreshHistoryBtnLabel: $('refreshHistoryBtnLabel'),
  histResetFiltersBtn: $('histResetFiltersBtn'),
  histBugSearchInput: $('histBugSearchInput'),
  clearHistBugSearchBtn: $('clearHistBugSearchBtn'),
  histBugSearchBtn: $('histBugSearchBtn'),
  histRelatedTicketInput: $('histRelatedTicketInput'),
  clearHistRelatedTicketBtn: $('clearHistRelatedTicketBtn'),
  histRelatedTicketDropdown: $('histRelatedTicketDropdown'),
  histTicketQuickChips: $('histTicketQuickChips'),
  histReporterFilter: $('histReporterFilter'),
  histAssigneeFilter: $('histAssigneeFilter'),
  histStatusFilter: $('histStatusFilter'),
  histPriorityFilter: $('histPriorityFilter'),
  historyLoadingHint: $('historyLoadingHint'),
  historyList: $('historyList'),
  clearHistoryBtn: $('clearHistoryBtn'),

  cfgBaseUrl: $('cfgBaseUrl'),
  detectJiraUrlBtn: $('detectJiraUrlBtn'),
  detectedUrlCandidates: $('detectedUrlCandidates'),
  cfgDeploymentMode: $('cfgDeploymentMode'),
  cfgAuthMode: $('cfgAuthMode'),
  authHintBox: $('authHintBox'),
  cfgUsernameWrap: $('cfgUsernameWrap'),
  cfgUsername: $('cfgUsername'),
  cfgTokenWrap: $('cfgTokenWrap'),
  cfgToken: $('cfgToken'),
  testConnBtn: $('testConnBtn'),
  saveSettingsBtn: $('saveSettingsBtn'),
  savePrefsBtn: $('savePrefsBtn'),
  testConnResult: $('testConnResult'),
  cfgLanguage: $('cfgLanguage'),
  cfgLangAutoOpt: $('cfgLangAutoOpt'),
  cfgDefaultProject: $('cfgDefaultProject'),
  cfgDefaultPriority: $('cfgDefaultPriority'),
  cfgDefaultCountries: $('cfgDefaultCountries'),
  cfgCountryQuickChips: $('cfgCountryQuickChips'),
  cfgRecentWorkInput: $('cfgRecentWorkInput'),
  addRecentWorkBtn: $('addRecentWorkBtn'),
  detectOpenIssueBtn: $('detectOpenIssueBtn'),
  cfgRecentWorkDropdown: $('cfgRecentWorkDropdown'),
  cfgRecentWorkChips: $('cfgRecentWorkChips'),
  cfgDefaultIssueType: $('cfgDefaultIssueType'),
  cfgDefaultLinkType: $('cfgDefaultLinkType'),
  cfgLinkDirection: $('cfgLinkDirection'),

  projDefCard: $('projDefCard'),
  cfgProjDefActiveTitle: $('cfgProjDefActiveTitle'),
  closeProjDefBtn: $('closeProjDefBtn'),
  cfgProjDefAssigneeInput: $('cfgProjDefAssigneeInput'),
  clearCfgProjDefAssigneeBtn: $('clearCfgProjDefAssigneeBtn'),
  cfgProjDefAssigneeDropdown: $('cfgProjDefAssigneeDropdown'),
  cfgProjDefDevSuggestions: $('cfgProjDefDevSuggestions'),
  cfgProjDefVersionChips: $('cfgProjDefVersionChips'),
  cfgProjDefVersionPicker: $('cfgProjDefVersionPicker'),
  cfgProjDefVersionSearch: $('cfgProjDefVersionSearch'),
  cfgProjDefVersionList: $('cfgProjDefVersionList'),
  cfgProjDefCountryChips: $('cfgProjDefCountryChips'),
  cfgProjDefCountryPicker: $('cfgProjDefCountryPicker'),
  cfgProjDefCountrySearch: $('cfgProjDefCountrySearch'),
  cfgProjDefCountryList: $('cfgProjDefCountryList'),
  cfgProjDefTerminal: $('cfgProjDefTerminal'),
  cfgProjDefEnv: $('cfgProjDefEnv'),
  cfgProjDefReproRate: $('cfgProjDefReproRate'),
  cfgProjDefGuidelines: $('cfgProjDefGuidelines'),
  cfgProjDefGuidelinesMigrationBtn: $('cfgProjDefGuidelinesMigrationBtn'),
  cfgProjDefGuidelinesClearBtn: $('cfgProjDefGuidelinesClearBtn'),
  saveProjDefBtn: $('saveProjDefBtn'),
  clearProjDefBtn: $('clearProjDefBtn'),

  annotatorModal: $('annotatorModal'),
  annotatorCanvas: $('annotatorCanvas'),
  toolRectBtn: $('toolRectBtn'),
  toolPenBtn: $('toolPenBtn'),
  toolUndoBtn: $('toolUndoBtn'),
  cancelAnnotateBtn: $('cancelAnnotateBtn'),
  saveAnnotateBtn: $('saveAnnotateBtn'),

  videoPreviewModal: $('videoPreviewModal'),
  videoPreviewTitle: $('videoPreviewTitle'),
  videoPreviewPlayer: $('videoPreviewPlayer'),
  closeVideoPreviewBtn: $('closeVideoPreviewBtn'),

  transitionModal: $('transitionModal'),
  transitionModalBackdrop: $('transitionModalBackdrop'),
  transitionModalTitle: $('transitionModalTitle'),
  transitionStatusFlow: $('transitionStatusFlow'),
  closeTransitionModalBtn: $('closeTransitionModalBtn'),
  transitionIssueMeta: $('transitionIssueMeta'),
  transitionIssueKeyLink: $('transitionIssueKeyLink'),
  transitionIssueSummary: $('transitionIssueSummary'),
  transitionLoadingHint: $('transitionLoadingHint'),
  transitionErrorBox: $('transitionErrorBox'),
  transitionFormContent: $('transitionFormContent'),
  transitionFieldsContainer: $('transitionFieldsContainer'),
  transitionCommentWrap: $('transitionCommentWrap'),
  transitionCommentInput: $('transitionCommentInput'),
  transitionAttachmentsWrap: $('transitionAttachmentsWrap'),
  transitionAttachmentCountBadge: $('transitionAttachmentCountBadge'),
  transitionCaptureScreenshotBtn: $('transitionCaptureScreenshotBtn'),
  transitionUploadFileBtn: $('transitionUploadFileBtn'),
  transitionFileInput: $('transitionFileInput'),
  transitionAttachmentGrid: $('transitionAttachmentGrid'),
  cancelTransitionBtn: $('cancelTransitionBtn'),
  submitTransitionBtn: $('submitTransitionBtn'),

  onboardingOverlay: $('onboardingOverlay'),
  onboardingBackdrop: $('onboardingBackdrop'),
  onboardingCard: $('onboardingCard'),
  guideIcon: $('guideIcon'),
  guideStepBadge: $('guideStepBadge'),
  guideCloseBtn: $('guideCloseBtn'),
  guideTitle: $('guideTitle'),
  guideDesc: $('guideDesc'),
  guideBullets: $('guideBullets'),
  guideTip: $('guideTip'),
  guideDots: $('guideDots'),
  guideSkipBtn: $('guideSkipBtn'),
  guidePrevBtn: $('guidePrevBtn'),
  guideActionBtn: $('guideActionBtn'),
  guideNextBtn: $('guideNextBtn')
};

// ==================== Helpers ====================
let toastTimer = null;
function showToast(msg, type = 'info', duration = 2600) {
  els.toast.textContent = msg;
  els.toast.className = `toast ${type === 'error' ? 'toast--error' : type === 'success' ? 'toast--success' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, duration);
}

function sendRuntimeMessage(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(response || { ok: false, error: t('errBgNoResponse') });
      }
    });
  });
}

function formatShortTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
}

function formatDateTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function switchTab(tabName) {
  const prevActive = document.querySelector('.nav-tab.is-active')?.dataset?.tab || '';
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `tab-${tabName}`);
  });
  els.pinnedContextBar.classList.toggle('hidden', tabName !== 'bug');
  els.bugFooter.classList.toggle('hidden', tabName !== 'bug');

  if (tabName === 'history') {
    if (!state.historyFilterTicketInitialized) {
      state.historyFilterTicketInitialized = true;
      const defaultTicket =
        state.primaryReqKey ||
        (state.config.recentWorkItems || []).find((w) => w.kind === 'issue')?.key ||
        '';
      if (defaultTicket) {
        state.historyFilterTicket = defaultTicket;
      }
    }
    renderHistory();
    loadHistoryBugsFromJira(true);
  }

  if (tabName === 'settings') {
    renderConfiguredRecentWorkChips();
    if (state.cfgProjDefOpen && state.cfgProjDefScope) {
      renderProjectDefaultsSection();
    }
  }

  if (tabName === 'bug' && prevActive === 'settings') {
    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    if (state.allCreateFields.length > 0) {
      populateDynamicFieldValues(primaryReq);
      renderRequiredFields();
    }
    applyProjectDefaultAssignee(primaryReq, false);
    syncBugGuidelinesFromDefaults(primaryReq, false);
    applyConfiguredRecentWorkItems(false);
  }
}

function getJiraHostLabel(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    return new URL(s.startsWith('http') ? s : `https://${s}`).host;
  } catch {
    return s;
  }
}

function buildJiraLoginUrl(rawUrl, deploymentMode = 'auto') {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  const normalized = (/^https?:\/\//i.test(s) ? s : `https://${s}`).replace(/\/+$/, '');
  if (/\/login(?:\.jsp)?(?:[?#]|$)/i.test(normalized)) {
    return normalized;
  }
  const isCloud =
    deploymentMode === 'cloud' ||
    (deploymentMode !== 'server' && /\.atlassian\.net(?:\/|$)/i.test(normalized));
  if (isCloud) {
    return normalized;
  }
  return `${normalized}/login.jsp?os_destination=%2Fsecure%2FDashboard.jspa`;
}

function updateConnectionBadge() {
  const configured = Boolean(state.config.baseUrl);
  const host = getJiraHostLabel(state.config.baseUrl);
  const authState = state.authState;

  if (authState === 'checking') {
    els.connBadge.className = 'conn-badge conn-badge--warn';
    els.connBadgeText.textContent = t('authCheckingBadge');
    els.unconfiguredBanner.classList.add('hidden');
    return;
  }

  if (!configured || authState === 'unconfigured') {
    els.connBadge.className = 'conn-badge conn-badge--warn';
    els.connBadgeText.textContent = t('connNotConfigured');
    els.unconfiguredBanner.className = 'alert alert--warn';
    if (els.unconfiguredBannerTitle) {
      els.unconfiguredBannerTitle.textContent = t('authNotDetectedTitle');
    }
    if (els.unconfiguredBannerDesc) {
      els.unconfiguredBannerDesc.textContent = t('authNotDetectedDesc');
    }
    if (els.openJiraLoginBtn) {
      els.openJiraLoginBtn.classList.add('hidden');
    }
    return;
  }

  if (authState === 'unauthenticated') {
    els.connBadge.className = 'conn-badge conn-badge--err';
    els.connBadgeText.textContent = t('authNotSignedInBadge', { host });
    els.unconfiguredBanner.className = 'alert alert--danger';
    if (els.unconfiguredBannerTitle) {
      els.unconfiguredBannerTitle.textContent = t('authSessionExpiredTitle');
    }
    if (els.unconfiguredBannerDesc) {
      els.unconfiguredBannerDesc.textContent = t('authSessionExpiredDesc', { host });
    }
    if (els.openJiraLoginBtn) {
      els.openJiraLoginBtn.classList.remove('hidden');
    }
    return;
  }

  els.unconfiguredBanner.classList.add('hidden');
  els.connBadge.className = 'conn-badge conn-badge--ok';
  els.connBadgeText.textContent = state.config.lastConnectedUser
    ? `${state.config.lastConnectedUser} · ${host}`
    : host;
}

function applyLanguageUI(pref = state.config.language || 'auto', rerenderDynamic = true) {
  const lang = setCurrentLang(pref);
  applyI18nToDom(document);

  if (els.langToggleBtn) {
    els.langToggleBtn.textContent = lang === 'zh' ? 'EN' : '中文';
  }
  if (els.cfgLangAutoOpt) {
    const sysLabel = detectSystemLang() === 'zh' ? '简体中文' : 'English';
    els.cfgLangAutoOpt.textContent = t('langOptAuto', { sys: sysLabel });
  }
  if (els.cfgLanguage) {
    els.cfgLanguage.value = pref || 'auto';
  }

  // Sync collapse button labels to current open/closed state
  document.querySelectorAll('.collapse-toggle').forEach((btn) => {
    const body = $(btn.dataset.target);
    if (body) {
      btn.textContent = body.classList.contains('is-open') ? t('collapseBtn') : t('expandBtn');
    }
  });

  if (!rerenderDynamic) return;

  updateConnectionBadge();
  updateAuthFieldsVisibility();
  renderCapturedData();
  renderLinkedRequirements();
  renderReqDevSuggestions();
  renderAttachments();
  renderHistory();
  renderConfiguredRecentWorkChips();
  renderProjectDefaultsSection();
  renderBugGuidelinesBanner();
  renderDiagnosticGroups();

  if (state.allCreateFields.length > 0) {
    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    populateDynamicFieldValues(primaryReq);
    renderRequiredFields();
  } else {
    renderRequiredFields();
  }

  if (state.guideOpen) {
    renderGuideStep();
  }
  renderUpdateUI();
}

// ==================== Storage ====================
async function loadStorage() {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.CONFIG,
    STORAGE_KEYS.HISTORY,
    STORAGE_KEYS.RECENT_REQS,
    STORAGE_KEYS.DRAFT,
    STORAGE_KEYS.FIELD_MEMORY,
    STORAGE_KEYS.LEARNED_REQUIRED,
    STORAGE_KEYS.TEMPLATE_MEMORY,
    STORAGE_KEYS.ONBOARDING,
    STORAGE_KEYS.UPDATE_META
  ]);

  if (data[STORAGE_KEYS.CONFIG]) {
    const savedCfg = data[STORAGE_KEYS.CONFIG];
    state.config = {
      ...DEFAULT_CONFIG,
      ...savedCfg,
      defaultProjectKey: savedCfg.defaultProjectKey || DEFAULT_CONFIG.defaultProjectKey,
      defaultPriorityName: savedCfg.defaultPriorityName || DEFAULT_CONFIG.defaultPriorityName,
      recentWorkItems: Array.isArray(savedCfg.recentWorkItems) ? savedCfg.recentWorkItems : [],
      autoLinkRecentWork: savedCfg.autoLinkRecentWork !== false,
      projectDefaults:
        savedCfg.projectDefaults && typeof savedCfg.projectDefaults === 'object'
          ? savedCfg.projectDefaults
          : {},
      language: ['auto', 'zh', 'en'].includes(savedCfg.language) ? savedCfg.language : 'auto'
    };
    normalizeRecentWorkDefaultSelection();
  }
  if (Array.isArray(data[STORAGE_KEYS.HISTORY])) {
    state.history = data[STORAGE_KEYS.HISTORY];
  }
  if (Array.isArray(data[STORAGE_KEYS.RECENT_REQS])) {
    state.recentReqs = data[STORAGE_KEYS.RECENT_REQS];
  }
  if (data[STORAGE_KEYS.FIELD_MEMORY] && typeof data[STORAGE_KEYS.FIELD_MEMORY] === 'object') {
    state.fieldMemory = data[STORAGE_KEYS.FIELD_MEMORY];
  }
  if (data[STORAGE_KEYS.LEARNED_REQUIRED] && typeof data[STORAGE_KEYS.LEARNED_REQUIRED] === 'object') {
    state.learnedRequiredMap = data[STORAGE_KEYS.LEARNED_REQUIRED];
  }
  if (data[STORAGE_KEYS.TEMPLATE_MEMORY] && typeof data[STORAGE_KEYS.TEMPLATE_MEMORY] === 'object') {
    state.templateMemory = {
      accountInfo: String(data[STORAGE_KEYS.TEMPLATE_MEMORY].accountInfo || ''),
      tenantInfo: String(data[STORAGE_KEYS.TEMPLATE_MEMORY].tenantInfo || '')
    };
    if (state.templateMemory.accountInfo) els.tplAccountInput.value = state.templateMemory.accountInfo;
    if (state.templateMemory.tenantInfo) els.tplTenantInput.value = state.templateMemory.tenantInfo;
  }
  if (data[STORAGE_KEYS.ONBOARDING] && typeof data[STORAGE_KEYS.ONBOARDING] === 'object') {
    state.onboardingCompleted = Boolean(data[STORAGE_KEYS.ONBOARDING].completed);
  }
  if (data[STORAGE_KEYS.UPDATE_META] && typeof data[STORAGE_KEYS.UPDATE_META] === 'object') {
    state.updateCheck.dismissedVersion = String(data[STORAGE_KEYS.UPDATE_META].dismissedVersion || '');
  }
  if (data[STORAGE_KEYS.DRAFT]) {
    const draft = data[STORAGE_KEYS.DRAFT];
    if (draft.summary) els.summaryInput.value = draft.summary;
    if (draft.description) els.descriptionInput.value = draft.description;
    if (draft.labels) els.labelsInput.value = draft.labels;
    if (draft.descriptionMode === 'raw' || draft.descriptionMode === 'template') {
      setDescriptionMode(draft.descriptionMode, false);
    }
    if (draft.bugTemplate && typeof draft.bugTemplate === 'object') {
      const t = draft.bugTemplate;
      if (t.osBrowser) {
        els.tplOsBrowserInput.value = t.osBrowser;
        state.templateManualEdited.osBrowser = true;
      }
      if (t.appVersion) els.tplAppVersionInput.value = t.appVersion;
      if (t.deviceOs) els.tplDeviceOsInput.value = t.deviceOs;
      if (t.browserWebView) {
        els.tplBrowserWebViewInput.value = t.browserWebView;
        state.templateManualEdited.browserWebView = true;
      }
      if (t.accountInfo !== undefined && t.accountInfo !== '') els.tplAccountInput.value = t.accountInfo;
      if (t.tenantInfo !== undefined && t.tenantInfo !== '') els.tplTenantInput.value = t.tenantInfo;
      if (t.businessData) els.tplBusinessDataInput.value = t.businessData;
      if (t.moduleScenario) els.tplModuleInput.value = t.moduleScenario;
      if (t.affectedPageUrl) els.tplPageUrlInput.value = t.affectedPageUrl;
      if (t.stepsToReproduce) els.tplStepsInput.value = t.stepsToReproduce;
      if (t.actualResult) els.tplActualInput.value = t.actualResult;
      if (t.expectedResult) els.tplExpectedInput.value = t.expectedResult;
      if (Array.isArray(t.diagnosticGroups) && t.diagnosticGroups.length > 0) {
        state.diagnosticGroups = t.diagnosticGroups.map((g) =>
          createDiagnosticGroup({
            apiName: g.apiName || '',
            traceId: g.traceId || '',
            apiCurl: g.apiCurl || '',
            sourceNetId: ''
          })
        );
      } else if (t.traceId || t.apiCurl) {
        state.diagnosticGroups = [
          createDiagnosticGroup({
            apiName: '',
            traceId: t.traceId || '',
            apiCurl: t.apiCurl || '',
            sourceNetId: ''
          })
        ];
      }
      if (t.evidence) els.tplEvidenceInput.value = t.evidence;
    }
  }
  renderDiagnosticGroups();
  autoResizeAllTemplateTextareas();
}

async function saveConfig() {
  await chrome.storage.local.set({ [STORAGE_KEYS.CONFIG]: state.config });
}

function autoResizeTextarea(el) {
  if (!el || el.tagName !== 'TEXTAREA') return;
  const baseH = 31;
  const maxH = 140;
  if (!el.value) {
    el.style.height = `${baseH}px`;
    el.style.overflowY = 'hidden';
    return;
  }
  el.style.height = `${baseH}px`;
  const needed = el.scrollHeight + 2;
  const next = Math.min(Math.max(needed, baseH), maxH);
  el.style.height = `${next}px`;
  el.style.overflowY = needed > maxH ? 'auto' : 'hidden';
}

function autoResizeAllTemplateTextareas() {
  requestAnimationFrame(() => {
    document.querySelectorAll('.textarea-autogrow').forEach((el) => autoResizeTextarea(el));
  });
}

let diagGroupCounter = 2;
function createDiagnosticGroup(overrides = {}) {
  return {
    id: overrides.id || `diag_${diagGroupCounter++}_${Date.now()}`,
    apiName: String(overrides.apiName || ''),
    traceId: String(overrides.traceId || ''),
    apiCurl: String(overrides.apiCurl || ''),
    sourceNetId: String(overrides.sourceNetId || '')
  };
}

function isDiagnosticGroupEmpty(g) {
  return !g || (!g.apiName.trim() && !g.traceId.trim() && !g.apiCurl.trim());
}

function ensureDiagnosticGroupsNonEmpty() {
  if (!Array.isArray(state.diagnosticGroups) || state.diagnosticGroups.length === 0) {
    state.diagnosticGroups = [createDiagnosticGroup()];
  }
}

function shellSingleQuote(str) {
  return `'${String(str || '').replace(/'/g, `'\\''`)}'`;
}

function buildCurlFromNetworkRequest(req) {
  if (!req) return '';
  if (req.rawCurl) return String(req.rawCurl).trim();
  const method = String(req.method || 'GET').toUpperCase();
  const url = String(req.url || '').trim();
  if (!url) return '';
  const parts = [`curl -X ${method} ${shellSingleQuote(url)}`];
  const body = String(req.requestBody || '').trim();
  if (body && method !== 'GET' && method !== 'HEAD') {
    if (body.startsWith('{') || body.startsWith('[')) {
      parts.push(`-H 'Content-Type: application/json'`);
    }
    parts.push(`--data-raw ${shellSingleQuote(body)}`);
  }
  return parts.join(' \\\n  ');
}

function formatDiagApiLabel(req) {
  const statusTag = req?.status ? `[${req.status}] ` : req?.error ? '[ERR] ' : '';
  const method = String(req?.method || 'GET').toUpperCase();
  const shortPath = formatShortApiPath(req?.url || '');
  return `${statusTag}${method} ${shortPath}`.trim();
}

function renderDiagnosticGroups() {
  if (!els.diagGroupsContainer) return;
  ensureDiagnosticGroupsNonEmpty();
  const groups = state.diagnosticGroups;
  const multi = groups.length > 1;

  els.diagGroupsContainer.innerHTML = groups
    .map((g, idx) => {
      const syncedBadge = g.sourceNetId
        ? `<span class="trace-sync-badge">${escapeHtml(t('traceAutoSyncedBadge'))}</span>`
        : '';
      const removeTitle = multi ? t('diagGroupRemoveTitle') : t('diagGroupClearTitle');
      return `
        <div class="diag-group-card${g.sourceNetId ? ' is-synced' : ''}" data-diag-group-id="${escapeHtml(g.id)}">
          <div class="diag-group-head">
            <span class="diag-group-index">#${idx + 1}</span>
            <input
              type="text"
              class="input diag-group-api-input"
              data-diag-field="apiName"
              value="${escapeHtml(g.apiName)}"
              placeholder="${escapeHtml(t('diagGroupApiPlaceholder'))}"
              autocomplete="off"
            />
            ${syncedBadge}
            <button type="button" class="diag-group-remove-btn" data-diag-remove="${escapeHtml(g.id)}" title="${escapeHtml(removeTitle)}">✕</button>
          </div>
          <div class="form-field">
            <label class="label"><span class="tpl-emoji" aria-hidden="true">🔍</span>Trace ID <span class="tpl-cn-hint">链路追踪 ID</span><span class="tpl-tag tpl-tag--opt">If available</span></label>
            <textarea
              class="textarea textarea-autogrow"
              rows="1"
              data-diag-field="traceId"
              placeholder="${escapeHtml(t('tplTraceIdPlaceholder'))}"
            >${escapeHtml(g.traceId)}</textarea>
          </div>
          <div class="form-field">
            <label class="label"><span class="tpl-emoji" aria-hidden="true">⚡</span>API cURL <span class="tpl-cn-hint">接口 cURL</span><span class="tpl-tag tpl-tag--opt">If applicable</span></label>
            <textarea
              class="textarea textarea-xs"
              rows="2"
              data-diag-field="apiCurl"
              placeholder="${escapeHtml(t('tplApiCurlPlaceholder'))}"
            >${escapeHtml(g.apiCurl)}</textarea>
          </div>
        </div>
      `;
    })
    .join('');

  els.diagGroupsContainer.querySelectorAll('.textarea-autogrow').forEach((el) => autoResizeTextarea(el));
}

function syncDiagnosticsFromSelectedNetwork(force = false) {
  const selected = els.includeNetworkCheck?.checked ? getSelectedNetworkForSubmit() : [];
  const manualGroups = (state.diagnosticGroups || []).filter(
    (g) => !g.sourceNetId && !isDiagnosticGroupEmpty(g)
  );
  const syncedGroups = selected.map((req) =>
    createDiagnosticGroup({
      apiName: formatDiagApiLabel(req),
      traceId: String(req.traceId || '').trim(),
      apiCurl: buildCurlFromNetworkRequest(req),
      sourceNetId: req.id
    })
  );

  if (syncedGroups.length > 0) {
    state.diagnosticGroups = [...syncedGroups, ...manualGroups];
  } else if (manualGroups.length > 0) {
    state.diagnosticGroups = manualGroups;
  } else {
    state.diagnosticGroups = [createDiagnosticGroup()];
  }

  renderDiagnosticGroups();
  if (force) scheduleSaveDraft();
  return syncedGroups.length;
}

function setDiagnosticsTab(tabName) {
  const next = tabName === 'console' ? 'console' : 'network';
  document.querySelectorAll('.diag-tab[data-diag-tab]').forEach((tab) => {
    const active = tab.dataset.diagTab === next;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  els.diagPanelNetwork?.classList.toggle('is-active', next === 'network');
  els.diagPanelConsole?.classList.toggle('is-active', next === 'console');
}

function readBugTemplateFromForm() {
  const diagnosticGroups = (state.diagnosticGroups || [])
    .map((g) => ({
      apiName: String(g.apiName || '').trim(),
      traceId: String(g.traceId || '').trim(),
      apiCurl: String(g.apiCurl || '').trim()
    }))
    .filter((g) => g.apiName || g.traceId || g.apiCurl);
  const firstGroup = diagnosticGroups[0] || { traceId: '', apiCurl: '' };
  return {
    platform: getActiveTemplatePlatform(),
    osBrowser: els.tplOsBrowserInput.value.trim(),
    appVersion: els.tplAppVersionInput.value.trim(),
    deviceOs: els.tplDeviceOsInput.value.trim(),
    browserWebView: els.tplBrowserWebViewInput.value.trim(),
    accountInfo: els.tplAccountInput.value.trim(),
    tenantInfo: els.tplTenantInput.value.trim(),
    businessData: els.tplBusinessDataInput.value.trim(),
    moduleScenario: els.tplModuleInput.value.trim(),
    affectedPageUrl: els.tplPageUrlInput.value.trim(),
    stepsToReproduce: els.tplStepsInput.value,
    actualResult: els.tplActualInput.value.trim(),
    expectedResult: els.tplExpectedInput.value.trim(),
    diagnosticGroups,
    traceId: diagnosticGroups.length === 1 && !firstGroup.apiName ? firstGroup.traceId : '',
    apiCurl: diagnosticGroups.length === 1 && !firstGroup.apiName ? firstGroup.apiCurl : '',
    evidence: els.tplEvidenceInput.value.trim()
  };
}

function saveTemplateMemory() {
  state.templateMemory = {
    accountInfo: els.tplAccountInput.value.trim(),
    tenantInfo: els.tplTenantInput.value.trim()
  };
  chrome.storage.local.set({ [STORAGE_KEYS.TEMPLATE_MEMORY]: state.templateMemory });
}

function setDescriptionMode(mode, shouldSave = true) {
  const next = mode === 'raw' ? 'raw' : 'template';
  state.descriptionMode = next;
  els.templateDescWrap.classList.toggle('hidden', next !== 'template');
  els.rawDescWrap.classList.toggle('hidden', next !== 'raw');
  els.pageEnvCard?.classList.toggle('hidden', next !== 'raw');
  document.querySelectorAll('.mode-pill[data-desc-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.descMode === next);
  });
  if (next === 'template') {
    autoResizeAllTemplateTextareas();
  }
  if (shouldSave) scheduleSaveDraft();
}

let draftSaveTimer = null;
function scheduleSaveDraft() {
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    chrome.storage.local.set({
      [STORAGE_KEYS.DRAFT]: {
        summary: els.summaryInput.value,
        description: els.descriptionInput.value,
        labels: els.labelsInput.value,
        descriptionMode: state.descriptionMode,
        bugTemplate: readBugTemplateFromForm()
      }
    });
  }, 300);
}

async function clearDraft() {
  await chrome.storage.local.remove(STORAGE_KEYS.DRAFT);
}

// ==================== Page Capture ====================
async function getActiveTab() {
  const curWinTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (curWinTabs[0]) return curWinTabs[0];
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

async function refreshPageCapture(silent = false) {
  const tab = await getActiveTab();
  state.activeTab = tab;

  if (!tab) {
    els.activeTabTitle.textContent = t('noActiveTab');
    els.activeTabUrl.textContent = '-';
    return;
  }

  els.activeTabTitle.textContent = tab.title || t('untitledPage');
  els.activeTabUrl.textContent = tab.url || '-';
  els.activeTabUrl.title = tab.url || '';

  const fallbackEnv = {
    title: tab.title || '',
    url: tab.url || '',
    userAgent: navigator.userAgent,
    viewport: '-',
    screen: `${window.screen.width} x ${window.screen.height}`,
    devicePixelRatio: window.devicePixelRatio || 1,
    capturedAt: new Date().toISOString()
  };

  if (!/^https?:\/\//i.test(tab.url || '')) {
    state.pageEnv = fallbackEnv;
    state.logs = [];
    state.network = [];
    els.captureHint.textContent = t('hintInternalPage');
    els.captureHint.classList.remove('hidden');
    renderCapturedData();
    syncTemplateAndDynamicEnvFromCapture(false);
    return;
  }

  const captureRes = await sendRuntimeMessage({
    type: 'COLLECT_TAB_CAPTURE',
    tabId: tab.id,
    tabUrl: tab.url
  });

  if (!captureRes?.ok) {
    state.pageEnv = fallbackEnv;
    state.logs = [];
    state.network = [];
    els.captureHint.textContent = captureRes?.reason || captureRes?.error || t('hintRestrictedPage');
    els.captureHint.classList.remove('hidden');
    renderCapturedData();
    syncTemplateAndDynamicEnvFromCapture(false);
    return;
  }

  state.pageEnv = captureRes.env || fallbackEnv;
  state.logs = Array.isArray(captureRes.logs) ? captureRes.logs : [];
  state.network = Array.isArray(captureRes.network) ? captureRes.network : [];

  if (!captureRes.hookReady) {
    els.captureHint.textContent = t('hintHookNotReady');
    els.captureHint.classList.remove('hidden');
  } else if (
    captureRes.injectedNow ||
    (captureRes.installedLate && state.logs.length === 0 && state.network.length === 0)
  ) {
    els.captureHint.textContent = t('hintInjectedNow');
    els.captureHint.classList.remove('hidden');
  } else {
    els.captureHint.classList.add('hidden');
  }

  renderCapturedData();
  syncTemplateAndDynamicEnvFromCapture(false);
  if (!silent) {
    const allNet = getAllNetworkRequests();
    const failCnt = allNet.filter(isNetworkRequestFailed).length;
    const okCnt = allNet.length - failCnt;
    showToast(t('toastRefreshed', { logs: state.logs.length, failed: failCnt, ok: okCnt }));
  }
}

function syncTemplateAndDynamicEnvFromCapture(force = false) {
  const env = state.pageEnv;
  if (!env) return;

  if (force) {
    state.templateManualEdited.osBrowser = false;
    state.templateManualEdited.browserWebView = false;
  }

  if ((force || !state.templateManualEdited.osBrowser) && env.userAgent) {
    els.tplOsBrowserInput.value = env.userAgent;
  }

  if ((force || !state.templateManualEdited.browserWebView) && env.userAgent) {
    els.tplBrowserWebViewInput.value = env.userAgent;
  }

  // Also sync Client Terminal & Occurred At in Jira dynamic fields if loaded
  if (state.allCreateFields.length > 0) {
    const effProjDef = getEffectiveProjectDefault();
    const hasProjDefaultTerminal = Boolean(effProjDef?.clientTerminal?.value);
    let changed = false;
    for (const field of getPrimaryVisibleFields()) {
      const fid = field.fieldId;
      if (
        isClientTerminalField(field) &&
        (force || (!state.dynamicManualEdited.has(fid) && !hasProjDefaultTerminal))
      ) {
        const inferred = inferClientTerminalFromEnv(env);
        const hit =
          field.allowedValues.length > 0 ? matchOptionByToken(field.allowedValues, inferred) : null;
        const nextVal = hit ? getOptionKey(hit) : inferred;
        if (nextVal && state.dynamicFieldValues[fid] !== nextVal) {
          state.dynamicFieldValues[fid] = nextVal;
          state.fieldSourceMap[fid] = t('sourceAutoWithLabel', { label: hit?.label || inferred });
          if (force) state.dynamicManualEdited.delete(fid);
          changed = true;
        }
      } else if (isOccurredAtField(field) && (force || !state.dynamicManualEdited.has(fid))) {
        const localDt = toDateTimeLocalInputValue(env.capturedAt || new Date());
        if (localDt && state.dynamicFieldValues[fid] !== localDt) {
          state.dynamicFieldValues[fid] = localDt;
          state.fieldSourceMap[fid] = t('sourceAuto');
          if (force) state.dynamicManualEdited.delete(fid);
          changed = true;
        }
      }
    }
    if (changed) {
      renderRequiredFields();
    } else {
      syncTemplateFieldsForPlatform();
    }
  } else {
    syncTemplateFieldsForPlatform();
  }
}

function getFilteredLogs() {
  return state.logs.filter((log) => {
    if (state.logFilter === 'errwarn') return log.level === 'error' || log.level === 'warn';
    if (state.logFilter === 'error') return log.level === 'error';
    if (state.logFilter === 'warn') return log.level === 'warn';
    return true;
  });
}

function getSelectedLogsForSubmit() {
  return getFilteredLogs().filter((log) => !state.excludedLogIds.has(log.id));
}

function isNetworkRequestFailed(req) {
  if (!req) return false;
  if (req.outcome === 'failed') return true;
  if (req.outcome === 'success') return false;
  return Boolean(req.error) || !req.status || req.status >= 400;
}

function getAllNetworkRequests() {
  if (!Array.isArray(state.manualNetwork) || state.manualNetwork.length === 0) {
    return state.network;
  }
  return [...state.network, ...state.manualNetwork];
}

function isNetworkRequestSelected(req) {
  if (!req) return false;
  if (isNetworkRequestFailed(req)) {
    return state.networkTypes.failed && !state.excludedFailedNetIds.has(req.id);
  }
  return state.networkTypes.success && state.selectedSuccessNetIds.has(req.id);
}

function setNetworkRequestSelected(req, selected) {
  if (!req) return;
  if (isNetworkRequestFailed(req)) {
    if (selected) {
      state.excludedFailedNetIds.delete(req.id);
      if (!state.networkTypes.failed) {
        state.networkTypes.failed = true;
        els.netTypeFailedCheck.checked = true;
      }
      els.includeNetworkCheck.checked = true;
    } else {
      state.excludedFailedNetIds.add(req.id);
    }
  } else {
    if (selected) {
      state.selectedSuccessNetIds.add(req.id);
      if (!state.networkTypes.success) {
        state.networkTypes.success = true;
        els.netTypeSuccessCheck.checked = true;
      }
      els.includeNetworkCheck.checked = true;
    } else {
      state.selectedSuccessNetIds.delete(req.id);
    }
  }
}

function getVisibleNetworkRequests() {
  const q = String(state.networkSearchQuery || '').trim().toLowerCase();
  return getAllNetworkRequests().filter((req) => {
    const failed = isNetworkRequestFailed(req);
    if (failed && !state.networkTypes.failed) return false;
    if (!failed && !state.networkTypes.success) return false;
    if (!q) return true;
    const hay = `${req.method || ''} ${req.url || ''} ${req.status || ''} ${req.traceId || ''} ${req.responseBody || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

function getSelectedNetworkForSubmit() {
  return getAllNetworkRequests().filter(isNetworkRequestSelected);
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

function enrichNetworkWithTabHeaders(networkList, tabHeaders) {
  if (!Array.isArray(networkList) || !Array.isArray(tabHeaders) || tabHeaders.length === 0) return;
  const used = new Set();

  for (const req of networkList) {
    const reqUrl = normalizeUrlForMatch(req.url);
    const reqMethod = String(req.method || 'GET').toUpperCase();
    const reqTs = Date.parse(req.timestamp || '') || 0;
    if (!reqUrl) continue;

    let bestIdx = -1;
    let bestDiff = Infinity;

    for (let i = 0; i < tabHeaders.length; i++) {
      if (used.has(i)) continue;
      const h = tabHeaders[i];
      if (!h) continue;
      if (h.method && h.method !== reqMethod) continue;
      if (normalizeUrlForMatch(h.url) !== reqUrl) continue;
      if (req.status && h.statusCode && req.status !== h.statusCode) continue;

      const diff = reqTs && h.timeStamp ? Math.abs(reqTs - h.timeStamp) : 0;
      if (diff <= 30000 && diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      used.add(bestIdx);
      const hit = tabHeaders[bestIdx];
      if (!req.traceId && hit.traceId) req.traceId = hit.traceId;
      if (!req.responseDate && hit.responseDate) req.responseDate = hit.responseDate;
      if (!req.responseLength && hit.responseLength) req.responseLength = hit.responseLength;
    }
  }
}

function splitNetworkDisplayName(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return { name: '-', parentPath: '', host: '' };
  try {
    const u = new URL(s);
    const segments = u.pathname.split('/').filter(Boolean);
    const lastSeg = segments.length > 0 ? segments[segments.length - 1] : '/';
    const name = `${lastSeg}${u.search || ''}`;
    const parentPath = segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : u.host;
    return { name, parentPath, host: u.host };
  } catch {
    const [pathPart, queryPart] = s.split('?');
    const segments = pathPart.split('/').filter(Boolean);
    const lastSeg = segments.length > 0 ? segments[segments.length - 1] : pathPart;
    return {
      name: queryPart ? `${lastSeg}?${queryPart}` : lastSeg,
      parentPath: segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : '',
      host: ''
    };
  }
}

function formatShortApiPath(rawUrl) {
  const { name } = splitNetworkDisplayName(rawUrl);
  return name.length > 36 ? `${name.slice(0, 36)}…` : name;
}

function normalizeCompactText(str) {
  return String(str || '').replace(/\s+/g, '').toLowerCase();
}

function extractTraceFromAnyText(text) {
  const s = String(text || '');
  const headerHit = s.match(
    /(?:^|[\r\n])\s*(?:x-trace-id|trace-id|traceid|trace|x-b3-traceid|x-request-id|request-id|traceparent)\s*:\s*([^\r\n]+)/i
  );
  if (headerHit) return headerHit[1].trim();
  const jsonHit = s.match(
    /["'](?:x[-_]?trace[-_]?id|trace[-_]?id|traceId|request[-_]?id|requestId)["']\s*:\s*["']([^"'\s]{4,128})["']/i
  );
  if (jsonHit) return jsonHit[1].trim();
  return '';
}

function unescapeCmdCurl(text) {
  return String(text || '')
    .replace(/\^\r?\n/g, ' ')
    .replace(/\^"/g, '"')
    .replace(/\^([&|%<>^\\])/g, '$1');
}

function parseNetworkSyncText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // 1. Copy as cURL (bash / cmd)
  if (/^curl\b/i.test(text)) {
    const cleaned = /\^"/.test(text) ? unescapeCmdCurl(text) : text.replace(/\\\r?\n/g, ' ');
    const urlMatch = cleaned.match(/https?:\/\/[^\s'"`]+/i);
    if (!urlMatch) return null;
    const url = urlMatch[0].replace(/['"`^]+$/g, '');
    let method = '';
    const mMatch = cleaned.match(/(?:-X|--request)\s+['"]?([A-Z]+)['"]?/i);
    if (mMatch) method = mMatch[1].toUpperCase();
    const dataMatch = cleaned.match(
      /(?:--data-raw|--data-binary|--data|-d)\s+(?:\$'([^']*)'|'([^']*)'|"((?:\\.|[^"\\])*)")/
    );
    const requestBody = dataMatch
      ? (dataMatch[1] || dataMatch[2] || (dataMatch[3] || '').replace(/\\"/g, '"'))
      : '';
    if (!method) method = requestBody ? 'POST' : 'GET';
    const traceId = extractTraceFromAnyText(cleaned);
    return { kind: 'curl', url, method, requestBody, traceId };
  }

  // 2. Copy as fetch
  if (/^fetch\s*\(/i.test(text)) {
    const urlMatch = text.match(/fetch\s*\(\s*["'`](https?:\/\/[^"'`]+)["'`]/i);
    if (!urlMatch) return null;
    const methodMatch = text.match(/["']?method["']?\s*:\s*["']([A-Z]+)["']/i);
    const bodyMatch = text.match(/["']?body["']?\s*:\s*["']((?:\\.|[^"'\\])*)["']/i);
    const requestBody = bodyMatch ? bodyMatch[1].replace(/\\"/g, '"') : '';
    const method = methodMatch ? methodMatch[1].toUpperCase() : requestBody ? 'POST' : 'GET';
    return {
      kind: 'fetch',
      url: urlMatch[1],
      method,
      requestBody,
      traceId: extractTraceFromAnyText(text)
    };
  }

  // 3. Copy response headers / Copy request headers (multi-line Key: Value)
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const headerLines = lines.filter((l) => /^[a-z0-9-]+:\s*.+/i.test(l));
  if (headerLines.length >= 2 || (lines.length === 1 && /^(?:x-trace-id|trace-id|traceid|x-request-id|traceparent)\s*:/i.test(lines[0]))) {
    const headers = {};
    for (const line of headerLines) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
      }
    }
    const traceId = extractTraceFromAnyText(text);
    const responseDate = headers.date || '';
    const responseLength = headers['content-length'] || '';
    if (traceId || responseDate || responseLength) {
      return { kind: 'headers', traceId, responseDate, responseLength };
    }
  }

  // 4. Copy response (JSON payload)
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    return {
      kind: 'response',
      responseBody: text,
      traceId: extractTraceFromAnyText(text)
    };
  }

  // 5. Plain URL or API path
  const urlMatch = text.match(/https?:\/\/[^\s'"<>]+/i);
  if (urlMatch) {
    return { kind: 'url', url: urlMatch[0], method: '', requestBody: '', traceId: '' };
  }
  if (/^\/[^\s]+/.test(text)) {
    return { kind: 'url', url: text, method: '', requestBody: '', traceId: '' };
  }

  // 6. Plain Trace ID token (single token without spaces, e.g. f456913f3bb404c9)
  if (/^[a-zA-Z0-9._-]{6,128}$/.test(text)) {
    return { kind: 'trace', traceId: text };
  }

  // 7. Generic non-JSON response text fallback
  if (text.length >= 12) {
    return { kind: 'response', responseBody: text, traceId: extractTraceFromAnyText(text) };
  }

  return null;
}

function syncNetworkSelectionFromText(rawText) {
  const parsed = parseNetworkSyncText(rawText);
  if (!parsed) {
    return { ok: false, reason: t('netSyncUnrecognized') };
  }

  const all = getAllNetworkRequests();

  // Pass 1: Exact Trace ID match (100% unique per call)
  if (parsed.traceId) {
    const targetTrace = parsed.traceId.toLowerCase();
    for (let i = all.length - 1; i >= 0; i--) {
      if (String(all[i].traceId || '').toLowerCase() === targetTrace) {
        setNetworkRequestSelected(all[i], true);
        renderNetworkSection();
        return { ok: true, matched: all[i], matchBy: 'Trace ID' };
      }
    }
    if (parsed.kind === 'trace') {
      return { ok: false, reason: t('netSyncTraceNotFound', { trace: parsed.traceId }) };
    }
  }

  // Pass 2: Copy response headers match (Date + Content-Length)
  if (parsed.kind === 'headers') {
    const matches = all.filter((req) => {
      const dateOk = parsed.responseDate && req.responseDate === parsed.responseDate;
      const lenOk = parsed.responseLength && req.responseLength === parsed.responseLength;
      if (parsed.responseDate && parsed.responseLength) return dateOk && lenOk;
      if (parsed.responseDate) return dateOk;
      if (parsed.responseLength) return lenOk;
      return false;
    });
    if (matches.length === 1) {
      setNetworkRequestSelected(matches[0], true);
      renderNetworkSection();
      return { ok: true, matched: matches[0], matchBy: 'Response Headers' };
    }
    if (matches.length > 1) {
      const latest = matches[matches.length - 1];
      setNetworkRequestSelected(latest, true);
      renderNetworkSection();
      return { ok: true, matched: latest, matchBy: t('netSyncHeadersLatest') };
    }
    return { ok: false, reason: t('netSyncHeadersNotFound') };
  }

  // Pass 3: Copy response match (unique response body)
  if (parsed.kind === 'response' && parsed.responseBody) {
    const targetCompact = normalizeCompactText(parsed.responseBody).slice(0, 1200);
    const matches = all.filter((req) => {
      const reqCompact = normalizeCompactText(req.responseBody || '');
      if (!reqCompact || !targetCompact) return false;
      const cmpLen = Math.min(reqCompact.length, targetCompact.length, 800);
      return cmpLen >= 10 && (reqCompact.includes(targetCompact.slice(0, cmpLen)) || targetCompact.includes(reqCompact.slice(0, cmpLen)));
    });
    if (matches.length >= 1) {
      const picked = matches[matches.length - 1];
      setNetworkRequestSelected(picked, true);
      renderNetworkSection();
      return { ok: true, matched: picked, matchBy: t('netSyncResponseBody') };
    }
    return { ok: false, reason: t('netSyncResponseNotFound') };
  }

  // Pass 4: URL / cURL / fetch match (score with Method + Request Body to disambiguate repeated calls)
  if (parsed.url) {
    const targetUrl = parsed.url.trim();
    const targetUrlNoQuery = targetUrl.split('?')[0];
    let targetPath = targetUrl;
    try {
      const u = new URL(targetUrl);
      targetPath = `${u.pathname}${u.search}`;
    } catch {
      // Keep raw
    }
    const targetBodyCompact = normalizeCompactText(parsed.requestBody || '');

    const candidates = all.filter((req) => {
      if (parsed.method && req.method && req.method.toUpperCase() !== parsed.method.toUpperCase()) {
        return false;
      }
      const reqUrl = String(req.url || '');
      return (
        reqUrl === targetUrl ||
        reqUrl.endsWith(targetPath) ||
        reqUrl.split('?')[0] === targetUrlNoQuery
      );
    });

    if (candidates.length === 1) {
      setNetworkRequestSelected(candidates[0], true);
      renderNetworkSection();
      return { ok: true, matched: candidates[0], matchBy: parsed.kind === 'url' ? 'URL' : 'cURL/Fetch' };
    }

    if (candidates.length > 1) {
      // Disambiguate by exact URL (including query params like ?_=timestamp)
      const exactUrlHits = candidates.filter((req) => String(req.url || '') === targetUrl);
      if (exactUrlHits.length === 1) {
        setNetworkRequestSelected(exactUrlHits[0], true);
        renderNetworkSection();
        return { ok: true, matched: exactUrlHits[0], matchBy: t('netSyncExactUrl') };
      }

      // Disambiguate by Request Body (for repeated POST/PUT calls with different payloads)
      if (targetBodyCompact) {
        const pool = exactUrlHits.length > 0 ? exactUrlHits : candidates;
        const bodyHits = pool.filter((req) => {
          const reqBodyCompact = normalizeCompactText(req.requestBody || '');
          return reqBodyCompact && (reqBodyCompact === targetBodyCompact || reqBodyCompact.includes(targetBodyCompact.slice(0, 300)));
        });
        if (bodyHits.length >= 1) {
          const picked = bodyHits[bodyHits.length - 1];
          setNetworkRequestSelected(picked, true);
          renderNetworkSection();
          return { ok: true, matched: picked, matchBy: t('netSyncUrlPayload') };
        }
      }

      // Still ambiguous (multiple identical calls): filter list so user can pick exact one by Time / Trace ID
      const filterKeyword = targetPath.split('?')[0] || targetUrlNoQuery;
      els.networkSearchInput.value = filterKeyword;
      state.networkSearchQuery = filterKeyword;
      renderNetworkSection();
      return {
        ok: false,
        ambiguousCount: candidates.length,
        reason: t('netSyncAmbiguous', { n: candidates.length })
      };
    }

    // Not in captured buffer -> add as manually synced request & select it
    const syncedEntry = {
      id: `net_sync_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: parsed.kind === 'curl' ? 'curl' : parsed.kind === 'fetch' ? 'fetch' : 'network',
      method: parsed.method || 'GET',
      url: targetUrl,
      status: 200,
      statusText: 'Synced from Network',
      outcome: 'success',
      traceId: parsed.traceId || '',
      responseDate: '',
      responseLength: '',
      durationMs: 0,
      requestBody: parsed.requestBody || '',
      responseBody: '',
      error: '',
      timestamp: new Date().toISOString()
    };
    state.manualNetwork.push(syncedEntry);
    setNetworkRequestSelected(syncedEntry, true);
    renderNetworkSection();
    return { ok: true, matched: syncedEntry, created: true, matchBy: t('netSyncManualImport') };
  }

  return { ok: false, reason: t('netSyncNoMatch') };
}

function renderSelectedNetworkChips() {
  const selected = getSelectedNetworkForSubmit();
  els.networkSelectedBadge.textContent = String(selected.length);
  syncDiagnosticsFromSelectedNetwork(false);

  if (selected.length === 0) {
    els.selectedNetworkChips.innerHTML = '';
    return;
  }

  els.selectedNetworkChips.innerHTML = selected
    .map((req) => {
      const failed = isNetworkRequestFailed(req);
      const statusLabel = req.status ? `${req.status}` : 'ERR';
      const shortPath = formatShortApiPath(req.url);
      return `
        <span class="chip ${failed ? 'chip--net-failed' : 'chip--net-success'}" title="${escapeHtml(`${req.method} ${req.url}`)}">
          <span class="chip-text">[${escapeHtml(statusLabel)}] ${escapeHtml(req.method)} ${escapeHtml(shortPath)}</span>
          <button type="button" class="chip-remove" data-net-chip-remove="${escapeHtml(req.id)}" title="${escapeHtml(t('netDeselectTitle'))}">✕</button>
        </span>
      `;
    })
    .join('');
}


function renderNetworkSection() {
  const allNet = getAllNetworkRequests();
  const failedList = allNet.filter(isNetworkRequestFailed);
  const successList = allNet.filter((r) => !isNetworkRequestFailed(r));

  els.statNetwork.textContent = t('statFailedApis', { n: failedList.length });
  els.statNetwork.className = `stat-pill ${failedList.length > 0 ? 'stat-pill--error' : 'stat-pill--neutral'}`;
  els.statNetworkSuccess.textContent = t('statOkApis', { n: successList.length });
  els.statNetworkSuccess.className = `stat-pill ${successList.length > 0 ? 'stat-pill--success' : 'stat-pill--neutral'}`;

  els.netFailedCount.textContent = String(failedList.length);
  els.netSuccessCount.textContent = String(successList.length);
  els.netTypeFailedCheck.checked = state.networkTypes.failed;
  els.netTypeSuccessCheck.checked = state.networkTypes.success;
  document
    .querySelector('[data-net-type-pill="failed"]')
    ?.classList.toggle('is-checked', state.networkTypes.failed);
  document
    .querySelector('[data-net-type-pill="success"]')
    ?.classList.toggle('is-checked', state.networkTypes.success);

  renderSelectedNetworkChips();

  const visibleNet = getVisibleNetworkRequests();
  if (visibleNet.length === 0) {
    const emptyMsg =
      allNet.length === 0
        ? t('netEmptyInitial')
        : !state.networkTypes.failed && !state.networkTypes.success
          ? t('netEmptyNoType')
          : state.networkSearchQuery
            ? t('netEmptyNoFilter')
            : t('netEmptyNone');
    els.networkList.innerHTML = `<div class="empty-hint">${escapeHtml(emptyMsg)}</div>`;
    return;
  }

  const rowsHtml = visibleNet
    .slice()
    .reverse()
    .map((req) => {
      const failed = isNetworkRequestFailed(req);
      const checked = isNetworkRequestSelected(req);
      const expanded = state.expandedNetIds.has(req.id);
      const statusLabel = req.status ? `${req.status}` : 'ERR';
      const { name, parentPath } = splitNetworkDisplayName(req.url);
      const detailLines = [`URL: ${req.url}`];
      if (!req.isTopFrame && req.frameUrl) detailLines.push(`Frame: ${req.frameUrl}`);
      if (req.type === 'webRequest') detailLines.push('Source: webRequest (captured outside page hook)');
      if (req.traceId) detailLines.push(`Trace: ${req.traceId}`);
      if (req.error) detailLines.push(`Error: ${req.error}`);
      if (req.requestBody) detailLines.push(`Request: ${req.requestBody}`);
      if (req.responseBody) detailLines.push(`Response: ${req.responseBody}`);

      return `
        <div class="net-row capture-item--selectable ${checked ? 'capture-item--selected' : ''}" data-net-row="${escapeHtml(req.id)}">
          <div class="net-row-main">
            <input type="checkbox" class="net-item-check" data-net-id="${escapeHtml(req.id)}" ${checked ? 'checked' : ''} />
            <span class="level-tag ${failed ? 'level-error' : 'level-success'}">${escapeHtml(statusLabel)}</span>
            <span class="net-method">${escapeHtml(req.method || 'GET')}</span>
            <span class="net-name" title="${escapeHtml(req.url)}">${escapeHtml(name)}</span>
            <span class="net-time">${req.durationMs || 0}ms</span>
            <button type="button" class="net-detail-toggle" data-net-detail-toggle="${escapeHtml(req.id)}" title="${escapeHtml(t('netDetailTitle'))}">
              ${expanded ? `${escapeHtml(t('netHideDetail'))} ▴` : `${escapeHtml(t('netViewDetail'))} ▾`}
            </button>
          </div>
          <div class="net-row-sub">
            <span class="net-parent-path" title="${escapeHtml(req.url)}">${escapeHtml(parentPath)}</span>
            <span class="net-sub-right">
              <span class="net-trace-pill ${req.traceId ? '' : 'net-trace-pill--empty'}">Trace: ${escapeHtml(req.traceId || '-')}</span>
              ${req.traceId ? `<button type="button" class="net-trace-copy" data-copy-trace="${escapeHtml(req.traceId)}" title="${escapeHtml(t('netCopyTraceTitle'))}">Copy</button>` : ''}
              <span class="net-clock">${escapeHtml(formatShortTime(req.timestamp))}</span>
            </span>
          </div>
          ${expanded ? `<div class="capture-detail net-row-detail">${escapeHtml(detailLines.join('\n'))}</div>` : ''}
        </div>
      `;
    })
    .join('');

  els.networkList.innerHTML =
    `<div class="net-table-head"><span>Name (DevTools Network)</span><span>Time</span></div>` +
    rowsHtml;
}

function renderCapturedData() {
  // Stats
  const errCount = state.logs.filter((l) => l.level === 'error').length;
  const warnCount = state.logs.filter((l) => l.level === 'warn').length;
  const logCount = state.logs.length;

  els.statErrors.textContent = t('statErrors', { n: errCount });
  els.statErrors.className = `stat-pill ${errCount > 0 ? 'stat-pill--error' : 'stat-pill--neutral'}`;

  els.statWarns.textContent = t('statWarns', { n: warnCount });
  els.statWarns.className = `stat-pill ${warnCount > 0 ? 'stat-pill--warn' : 'stat-pill--neutral'}`;

  els.statLogs.textContent = t('statLogs', { n: logCount });
  els.statLogs.className = 'stat-pill stat-pill--neutral';

  // Shortcut to fill summary from first console error
  els.fillTitleFromErrorBtn.classList.toggle('hidden', errCount === 0);

  // Environment preview
  const env = state.pageEnv;
  els.envUrl.textContent = env?.url || '-';
  els.envUa.textContent = env?.userAgent || '-';
  els.envViewport.textContent = env ? `${env.viewport || '-'} / ${t('envScreenLabel')} ${env.screen || '-'}` : '-';
  els.envTime.textContent = env?.capturedAt ? formatDateTime(env.capturedAt) : '-';

  // Console list
  const filteredLogs = getFilteredLogs();
  const selectedLogs = getSelectedLogsForSubmit();
  els.logsSelectedBadge.textContent = String(selectedLogs.length);

  if (filteredLogs.length === 0) {
    els.consoleList.innerHTML = `<div class="empty-hint">${escapeHtml(
      state.logs.length > 0 ? t('consoleEmptyFiltered') : t('consoleEmptyInitial')
    )}</div>`;
  } else {
    els.consoleList.innerHTML = filteredLogs
      .slice()
      .reverse()
      .map((log) => {
        const checked = !state.excludedLogIds.has(log.id);
        return `
          <div class="capture-item">
            <div class="capture-item-top">
              <input type="checkbox" class="log-item-check" data-log-id="${escapeHtml(log.id)}" ${checked ? 'checked' : ''} />
              <span class="level-tag level-${escapeHtml(log.level)}">${escapeHtml(log.level)}</span>
              <div class="capture-item-main">
                <div class="capture-msg">${escapeHtml(log.message)}</div>
                <div class="capture-meta">${escapeHtml(formatShortTime(log.timestamp))}${log.source ? ` · ${escapeHtml(log.source)}` : ''}</div>
                ${log.stack ? `<div class="capture-detail">${escapeHtml(log.stack)}</div>` : ''}
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Network section (failed + success); both modules stay collapsed until user explicitly expands them
  renderNetworkSection();
}

function setCollapseState(targetId, open) {
  const body = $(targetId);
  const btn = document.querySelector(`.collapse-toggle[data-target="${targetId}"]`);
  if (!body || !btn) return;
  body.classList.toggle('is-open', open);
  btn.textContent = open ? t('collapseBtn') : t('expandBtn');
}

// ==================== Jira Metadata ====================
async function loadJiraProjectsAndMeta(silent = true, preferConfigDefault = false) {
  if (!state.config.baseUrl) return;

  const projRes = await sendRuntimeMessage({
    type: 'JIRA_GET_PROJECTS',
    config: state.config
  });

  if (!projRes.ok) {
    if (!silent) showToast(projRes.error || t('toastLoadProjectsFailed'), 'error', 3600);
    return;
  }

  state.projects = projRes.projects || [];
  renderProjectSelects(preferConfigDefault);

  const chosenProject = els.projectSelect.value;
  if (chosenProject) {
    await loadProjectMeta(chosenProject, silent);
  }
}

function renderProjectSelects(preferConfigDefault = false) {
  const prefKey = (state.config.defaultProjectKey || 'CS').trim();
  const currentVal = preferConfigDefault ? prefKey : els.projectSelect.value || prefKey;

  if (state.projects.length === 0) {
    const fallbackOpt = prefKey
      ? `<option value="${escapeHtml(prefKey)}">${escapeHtml(prefKey)} ${escapeHtml(t('defaultTag'))}</option>`
      : `<option value="">${escapeHtml(t('noProjectsLoaded'))}</option>`;
    els.projectSelect.innerHTML = fallbackOpt;
    els.cfgDefaultProject.innerHTML = fallbackOpt;
    return;
  }

  const optionsHtml = state.projects
    .map((p) => `<option value="${escapeHtml(p.key)}">${escapeHtml(p.key)} - ${escapeHtml(p.name)}</option>`)
    .join('');

  els.projectSelect.innerHTML = optionsHtml;
  els.cfgDefaultProject.innerHTML = `<option value="">(None)</option>${optionsHtml}`;

  const matchKey = (key) => {
    if (!key) return '';
    const exact = state.projects.find((p) => p.key.toUpperCase() === key.toUpperCase());
    return exact ? exact.key : '';
  };

  const matchedCurrent = matchKey(currentVal);
  const matchedPref = matchKey(prefKey);

  if (matchedCurrent) {
    els.projectSelect.value = matchedCurrent;
  } else if (matchedPref) {
    els.projectSelect.value = matchedPref;
  } else {
    els.projectSelect.value = state.projects[0].key;
  }

  if (matchedPref) {
    els.cfgDefaultProject.value = matchedPref;
  } else if (prefKey) {
    // Keep configured default visible even if not in project list yet
    els.cfgDefaultProject.insertAdjacentHTML(
      'afterbegin',
      `<option value="${escapeHtml(prefKey)}">${escapeHtml(prefKey)} ${escapeHtml(t('presetDefault'))}</option>`
    );
    els.cfgDefaultProject.value = prefKey;
  }
}

async function loadProjectMeta(projectKey, silent = true) {
  if (!state.config.baseUrl || !projectKey) return;

  const res = await sendRuntimeMessage({
    type: 'JIRA_GET_PROJECT_META',
    config: state.config,
    projectKey
  });

  if (!res.ok) {
    if (!silent) showToast(res.error || t('toastLoadFieldsFailed'), 'error');
    return;
  }

  state.projectMeta = res.meta;

  // Issue Types (auto select Bug)
  const issueTypes = res.meta.issueTypes || [];
  if (issueTypes.length > 0) {
    els.issueTypeSelect.innerHTML = issueTypes
      .map((t) => `<option value="${escapeHtml(t.id)}" data-name="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`)
      .join('');

    const preferredName = (state.config.defaultIssueTypeName || '').trim().toLowerCase();
    const matchConfigured = preferredName
      ? issueTypes.find((t) => t.name.toLowerCase() === preferredName)
      : null;
    const picked = matchConfigured || res.meta.defaultBugIssueType || issueTypes[0];
    if (picked) {
      els.issueTypeSelect.value = picked.id;
    }
  }

  // Priorities (default P2 or user configured priority)
  const priorities = res.meta.priorities || [];
  els.prioritySelect.innerHTML =
    `<option value="">${escapeHtml(t('defaultPriorityOpt'))}</option>` +
    priorities
      .map((p) => `<option value="${escapeHtml(p.id)}" data-name="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`)
      .join('');

  const preferredPriority = pickPreferredPriority(
    priorities,
    state.config.defaultPriorityName || 'P2'
  );
  if (preferredPriority) {
    els.prioritySelect.value = preferredPriority.id;
  }

  // Link Types
  const linkTypes = res.meta.linkTypes || [];
  if (linkTypes.length > 0) {
    els.linkTypeSelect.innerHTML = linkTypes
      .map((l) => {
        const label = l.outward && l.outward !== l.name ? `${l.name} (${l.outward})` : l.name;
        return `<option value="${escapeHtml(l.name)}">${escapeHtml(label)}</option>`;
      })
      .join('');

    const preferredLink = (state.config.defaultLinkTypeName || '').trim().toLowerCase();
    const matchLink = preferredLink
      ? linkTypes.find((l) => l.name.toLowerCase() === preferredLink)
      : null;
    const pickedLink = matchLink || res.meta.defaultLinkType || linkTypes[0];
    if (pickedLink) {
      els.linkTypeSelect.value = pickedLink.name;
    }
  }

  // Fetch required create fields for the active project + issueType
  const issueTypeId = els.issueTypeSelect.value;
  if (projectKey && issueTypeId) {
    await loadCreateFields(projectKey, issueTypeId);
  }
}

// ==================== Dynamic Required & Inherited Create Fields ====================
function getFieldMemoryKey(projectKey, issueTypeId) {
  return `${projectKey}::${issueTypeId}`;
}

function getOptionKey(opt) {
  return opt.id || opt.value || opt.name || opt.label || '';
}

function extractPlainTextFromAdf(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text' && typeof node.text === 'string') return node.text;
  if (Array.isArray(node.content)) {
    return node.content.map(extractPlainTextFromAdf).filter(Boolean).join('\n');
  }
  return '';
}

function extractJiraDefaultValue(field) {
  const def = field.defaultValue;
  if (def === null || def === undefined) return undefined;
  const isCascading = /cascadingselect/i.test(field.schemaCustom || '');
  if (isCascading && typeof def === 'object') {
    return {
      parentId: String(def.id || ''),
      childId: String(def.child?.id || '')
    };
  }
  if (field.schemaType === 'array') {
    if (!Array.isArray(def)) return [];
    return def
      .map((item) => (typeof item === 'object' && item ? String(item.id || item.value || item.name || '') : String(item)))
      .filter(Boolean);
  }
  if (field.schemaType === 'datetime') {
    const dt = toDateTimeLocalInputValue(def);
    return dt || undefined;
  }
  if (typeof def === 'object') {
    return String(def.id || def.value || def.name || def.accountId || '');
  }
  return String(def);
}

function matchAllowedOptionKey(field, rawItem) {
  const allowed = field.allowedValues || [];
  if (rawItem === null || rawItem === undefined) return '';

  const candIds = [];
  const candTexts = [];
  if (typeof rawItem === 'object') {
    if (rawItem.id !== undefined && rawItem.id !== null) candIds.push(String(rawItem.id));
    if (rawItem.value !== undefined && rawItem.value !== null) candTexts.push(String(rawItem.value));
    if (rawItem.name !== undefined && rawItem.name !== null) candTexts.push(String(rawItem.name));
    if (rawItem.label !== undefined && rawItem.label !== null) candTexts.push(String(rawItem.label));
  } else {
    candIds.push(String(rawItem));
    candTexts.push(String(rawItem));
  }

  if (allowed.length > 0) {
    for (const id of candIds) {
      const hit = allowed.find((opt) => opt.id && opt.id === id);
      if (hit) return getOptionKey(hit);
    }
    for (const txt of candTexts) {
      const low = txt.toLowerCase();
      const hit = allowed.find(
        (opt) =>
          (opt.value && opt.value.toLowerCase() === low) ||
          (opt.name && opt.name.toLowerCase() === low) ||
          (opt.label && opt.label.toLowerCase() === low)
      );
      if (hit) return getOptionKey(hit);
    }
    return '';
  }

  return candIds[0] || candTexts[0] || '';
}

function extractValueFromRequirement(field, reqIssue) {
  if (!reqIssue || !reqIssue.fields) return undefined;
  const reqFields = reqIssue.fields;
  const reqNames = reqIssue.names || {};

  let rawVal = reqFields[field.fieldId];

  // Fallback for Affects Version/s: Stories typically store target version in fixVersions
  if (
    field.fieldId === 'versions' &&
    (!rawVal || (Array.isArray(rawVal) && rawVal.length === 0)) &&
    Array.isArray(reqFields.fixVersions) &&
    reqFields.fixVersions.length > 0
  ) {
    rawVal = reqFields.fixVersions;
  }

  // Fallback by matching display name if requirement uses a different customfield id with same name
  if (
    (rawVal === undefined || rawVal === null || (Array.isArray(rawVal) && rawVal.length === 0)) &&
    field.name
  ) {
    const targetName = field.name.trim().toLowerCase();
    for (const [k, label] of Object.entries(reqNames)) {
      if (String(label || '').trim().toLowerCase() === targetName && reqFields[k] !== undefined && reqFields[k] !== null) {
        rawVal = reqFields[k];
        break;
      }
    }
  }

  if (rawVal === undefined || rawVal === null) return undefined;

  const isCascading = /cascadingselect/i.test(field.schemaCustom || '');
  if (isCascading && typeof rawVal === 'object') {
    const parentId = matchAllowedOptionKey(field, rawVal);
    if (!parentId) return undefined;
    const parentOpt = (field.allowedValues || []).find((o) => getOptionKey(o) === parentId);
    let childId = '';
    if (rawVal.child) {
      if (parentOpt?.children?.length) {
        childId = matchAllowedOptionKey({ allowedValues: parentOpt.children }, rawVal.child);
      } else if (rawVal.child.id) {
        childId = String(rawVal.child.id);
      }
    }
    return { parentId, childId };
  }

  if (field.schemaType === 'array') {
    const list = Array.isArray(rawVal) ? rawVal : [rawVal];
    const mapped = list.map((item) => matchAllowedOptionKey(field, item)).filter(Boolean);
    return mapped.length > 0 ? Array.from(new Set(mapped)) : undefined;
  }

  if (field.allowedValues && field.allowedValues.length > 0) {
    const matched = matchAllowedOptionKey(field, rawVal);
    return matched || undefined;
  }

  if (field.schemaType === 'user' && typeof rawVal === 'object') {
    return String(rawVal.accountId || rawVal.name || rawVal.key || '');
  }

  if (typeof rawVal === 'object' && rawVal.type === 'doc') {
    const txt = extractPlainTextFromAdf(rawVal).trim();
    return txt || undefined;
  }

  if (typeof rawVal === 'object') {
    return String(rawVal.value || rawVal.name || rawVal.id || '');
  }

  if (field.schemaType === 'datetime') {
    const dt = toDateTimeLocalInputValue(rawVal);
    return dt || undefined;
  }

  const str = String(rawVal).trim();
  return str || undefined;
}

function getLearnedRequiredSet() {
  const memKey = getFieldMemoryKey(els.projectSelect.value, els.issueTypeSelect.value);
  const arr = state.learnedRequiredMap[memKey];
  return new Set(Array.isArray(arr) ? arr : []);
}

function getPrimaryVisibleFields() {
  const learnedSet = getLearnedRequiredSet();
  const promotedSet = new Set(state.promotedFields.map((f) => f.fieldId));
  return state.allCreateFields.filter(
    (f) => f.required || promotedSet.has(f.fieldId) || learnedSet.has(f.fieldId)
  );
}

function getVisibleDynamicFields() {
  const primary = getPrimaryVisibleFields();
  if (!state.showOptionalFields) return primary;
  const primaryIds = new Set(primary.map((f) => f.fieldId));
  const rest = state.allCreateFields.filter((f) => !primaryIds.has(f.fieldId));
  return [...primary, ...rest];
}

function saveCurrentFieldMemory() {
  const projectKey = els.projectSelect.value;
  const issueTypeId = els.issueTypeSelect.value;
  if (!projectKey || !issueTypeId) return;
  const memKey = getFieldMemoryKey(projectKey, issueTypeId);
  state.fieldMemory[memKey] = { ...state.dynamicFieldValues };
  chrome.storage.local.set({ [STORAGE_KEYS.FIELD_MEMORY]: state.fieldMemory });
}

function isAffectsVersionField(field) {
  return (
    field?.fieldId === 'versions' ||
    /(affects\s*version|影响版本)/i.test(String(field?.name || ''))
  );
}

function isEnvField(field) {
  return /(^env$|environment|环境)/i.test(String(field?.name || ''));
}

function isCountryField(field) {
  return /(applicable\s*countr|国家|country|countries|region|地区)/i.test(String(field?.name || ''));
}

function isClientTerminalField(field) {
  const name = String(field?.name || '');
  return /(^platform$|平台|client\s*terminal|终端)/i.test(name) && !/\(old\)|（旧）|deprecated|废弃/i.test(name);
}

function getSelectedPlatformDisplayLabel() {
  const field = state.allCreateFields.find(isClientTerminalField);
  if (!field) return '';
  const rawVal = state.dynamicFieldValues[field.fieldId];
  if (!rawVal) return '';
  const firstKey = Array.isArray(rawVal) ? rawVal[0] : typeof rawVal === 'object' ? rawVal.parentId : rawVal;
  if (!firstKey) return '';
  const matched = (field.allowedValues || []).find((opt) => getOptionKey(opt) === String(firstKey));
  return matched ? matched.label : String(firstKey);
}

function getActiveTemplatePlatform() {
  const label = getSelectedPlatformDisplayLabel();
  if (label) return normalizeTemplatePlatform(label);
  if (state.pageEnv) return normalizeTemplatePlatform(inferClientTerminalFromEnv(state.pageEnv));
  return 'pc-web';
}

function syncTemplateFieldsForPlatform() {
  const platform = getActiveTemplatePlatform();
  const displayName =
    getSelectedPlatformDisplayLabel() ||
    (platform === 'app' ? 'app' : platform === 'mobile-web' ? 'mobile-web' : 'PC-web');

  if (els.tplPlatformBadge) {
    els.tplPlatformBadge.textContent = displayName;
  }

  if (els.templateDescWrap) {
    els.templateDescWrap.querySelectorAll('[data-tpl-platforms]').forEach((node) => {
      const allowed = String(node.dataset.tplPlatforms || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      node.classList.toggle('hidden', !allowed.includes(platform));
    });
  }

  if (els.tplPageUrlLabelText) {
    els.tplPageUrlLabelText.textContent = platform === 'app' ? 'Page URL' : 'Affected Page URL';
  }
  if (els.tplPageUrlTag) {
    els.tplPageUrlTag.textContent = platform === 'app' ? 'If link available' : 'If available';
  }
}

function isReproRateField(field) {
  return /(repro(\s*rate|ducibility)?|复现(率|频率|情况))/i.test(String(field?.name || ''));
}

function isOccurredAtField(field) {
  return (
    field?.schemaType === 'datetime' ||
    /(occurred\s*at|发生时间|发现时间)/i.test(String(field?.name || ''))
  );
}

function getEnvFieldMeta() {
  return state.allCreateFields.find(isEnvField) || null;
}

function getCountryFieldMeta() {
  return state.allCreateFields.find(isCountryField) || null;
}

function getConfiguredDefaultEnvForContext(reqIssue = null) {
  const recentList = state.config.recentWorkItems || [];
  if (reqIssue?.key) {
    const matched = recentList.find((w) => w.key === reqIssue.key && String(w.defaultEnv || '').trim());
    if (matched) return { envToken: String(matched.defaultEnv).trim(), itemKey: matched.key };
  }
  // Also check any linked requirement that is configured in recentWorkItems with a defaultEnv
  for (const linked of state.linkedRequirements) {
    const matched = recentList.find((w) => w.key === linked.key && String(w.defaultEnv || '').trim());
    if (matched) return { envToken: String(matched.defaultEnv).trim(), itemKey: matched.key };
  }
  // Or if current project key itself is configured in recentWorkItems with a defaultEnv
  const curProj = els.projectSelect.value;
  if (curProj) {
    const matchedProj = recentList.find(
      (w) => w.kind === 'project' && w.key === curProj && String(w.defaultEnv || '').trim()
    );
    if (matchedProj) return { envToken: String(matchedProj.defaultEnv).trim(), itemKey: matchedProj.key };
  }
  return null;
}

function isTicketKey(key) {
  return /^[A-Z][A-Z0-9_]*-\d+$/i.test(String(key || '').trim());
}

function getActiveDefaultTargetKey() {
  if (state.primaryReqKey) return String(state.primaryReqKey).trim().toUpperCase();
  if (state.linkedRequirements.length > 0 && state.linkedRequirements[0]?.key) {
    return String(state.linkedRequirements[0].key).trim().toUpperCase();
  }
  return String(els.projectSelect.value || '').trim().toUpperCase();
}

function formatDefaultSourceTag(scope) {
  return isTicketKey(scope)
    ? t('sourceTicketDefault', { scope })
    : t('sourceProjectDefault', { scope });
}

function formatProjectDefaultSummary(def) {
  if (!def || typeof def !== 'object') return '';
  const parts = [];
  if (def.assignee?.displayName) parts.push(t('projDefMetaAssignee', { v: def.assignee.displayName }));
  if (def.versions) parts.push(t('projDefMetaVersion', { v: def.versions }));
  if (def.countries) parts.push(t('projDefMetaCountry', { v: def.countries }));
  if (def.clientTerminal) parts.push(t('projDefMetaTerminal', { v: def.clientTerminal }));
  if (def.env) parts.push(t('projDefMetaEnv', { v: def.env }));
  if (def.reproRate) parts.push(t('projDefMetaRepro', { v: def.reproRate }));
  if (def.bugHandlingGuidelines) parts.push(t('projDefMetaGuidelines'));
  return parts.join(' · ');
}

function getEffectiveProjectDefault(reqIssue = null) {
  const map = state.config.projectDefaults || {};
  const projectKey = String(els.projectSelect.value || state.config.defaultProjectKey || '').trim().toUpperCase();

  // Gather candidate Ticket keys in priority order: explicit reqIssue -> primaryReqKey -> other linked tickets
  const ticketKeys = [];
  const pushTicket = (k) => {
    const up = String(k || '').trim().toUpperCase();
    if (up && !ticketKeys.includes(up)) ticketKeys.push(up);
  };
  if (reqIssue?.key) pushTicket(reqIssue.key);
  if (state.primaryReqKey) pushTicket(state.primaryReqKey);
  for (const linked of state.linkedRequirements || []) {
    pushTicket(linked.key);
  }

  const ticketEntries = ticketKeys
    .filter((k) => map[k] && typeof map[k] === 'object')
    .map((k) => ({ scope: k, entry: map[k] }));
  const projEntry = projectKey && map[projectKey] ? map[projectKey] : null;

  if (ticketEntries.length === 0 && !projEntry) return null;

  const hasVal = (v) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

  const pick = (key) => {
    for (const item of ticketEntries) {
      if (hasVal(item.entry[key])) {
        return { value: item.entry[key], scope: item.scope };
      }
    }
    if (projEntry && hasVal(projEntry[key])) {
      return { value: projEntry[key], scope: projectKey };
    }
    return null;
  };

  return {
    assignee: pick('assignee'),
    versions: pick('versions'),
    countries: pick('countries'),
    clientTerminal: pick('clientTerminal'),
    env: pick('env'),
    reproRate: pick('reproRate'),
    bugHandlingGuidelines: pick('bugHandlingGuidelines')
  };
}

function renderBugGuidelinesBanner() {
  if (!els.bugGuidelinesBanner || !els.includeGuidelinesCheck || !els.bugGuidelinesInput) return;
  const currentText = els.bugGuidelinesInput.value.trim();
  const hasAny = Boolean(state.guidelinesDefaultText || currentText);
  els.bugGuidelinesBanner.classList.toggle('hidden', !hasAny);
  if (!hasAny) return;

  const checked = Boolean(els.includeGuidelinesCheck.checked);
  els.bugGuidelinesBanner.classList.toggle('is-disabled', !checked);

  if (els.bugGuidelinesSourceBadge) {
    if (state.guidelinesSourceScope) {
      els.bugGuidelinesSourceBadge.textContent = formatDefaultSourceTag(state.guidelinesSourceScope);
      els.bugGuidelinesSourceBadge.classList.remove('hidden');
    } else {
      els.bugGuidelinesSourceBadge.classList.add('hidden');
    }
  }

  if (els.toggleGuidelinesEditorBtn) {
    els.toggleGuidelinesEditorBtn.textContent = state.guidelinesEditorOpen
      ? t('guidelinesHideBtn')
      : t('guidelinesEditBtn');
  }
  if (els.bugGuidelinesEditorWrap) {
    els.bugGuidelinesEditorWrap.classList.toggle('hidden', !state.guidelinesEditorOpen);
  }
  if (els.bugGuidelinesPreview) {
    els.bugGuidelinesPreview.classList.toggle('hidden', state.guidelinesEditorOpen);
    if (!checked) {
      els.bugGuidelinesPreview.textContent = t('guidelinesDisabledPreview');
    } else {
      els.bugGuidelinesPreview.textContent = currentText || state.guidelinesDefaultText;
    }
  }
  if (els.resetGuidelinesBtn) {
    const isDirty =
      Boolean(state.guidelinesDefaultText) &&
      (currentText !== state.guidelinesDefaultText || !checked);
    els.resetGuidelinesBtn.classList.toggle('hidden', !isDirty);
  }
}

function syncBugGuidelinesFromDefaults(reqIssue = null, force = false) {
  if (!els.bugGuidelinesInput || !els.includeGuidelinesCheck) return;
  const eff = getEffectiveProjectDefault(reqIssue);
  const defaultText = String(eff?.bugHandlingGuidelines?.value || '').trim();
  const scope = eff?.bugHandlingGuidelines?.scope || '';
  state.guidelinesDefaultText = defaultText;
  state.guidelinesSourceScope = scope;

  if (force || !state.guidelinesManualEdited) {
    els.bugGuidelinesInput.value = defaultText;
    els.includeGuidelinesCheck.checked = Boolean(defaultText);
    if (force) {
      state.guidelinesManualEdited = false;
      state.guidelinesEditorOpen = false;
    }
  }
  renderBugGuidelinesBanner();
}

function applyProjectDefaultAssignee(reqIssue = null, force = false) {
  const eff = getEffectiveProjectDefault(reqIssue);
  if (!eff?.assignee?.value) return false;
  if (force || !state.selectedAssignee) {
    setSelectedAssignee(eff.assignee.value);
    return true;
  }
  return false;
}

function getDynamicFieldDisplayLabels(field) {
  if (!field) return [];
  const raw = state.dynamicFieldValues[field.fieldId];
  if (raw === undefined || raw === null || raw === '') return [];
  const allowed = field.allowedValues || [];
  const toLabel = (k) => {
    const str = String(k || '').trim();
    if (!str) return '';
    const hit = allowed.find((opt) => getOptionKey(opt) === str || opt.id === str || opt.label === str);
    return hit ? hit.label : str;
  };
  if (Array.isArray(raw)) return raw.map(toLabel).filter(Boolean);
  if (typeof raw === 'object') return raw.parentId ? [toLabel(raw.parentId)] : [];
  const one = toLabel(raw);
  return one ? [one] : [];
}

async function saveCurrentFormAsProjectDefault() {
  const targetKey = getActiveDefaultTargetKey();
  if (!targetKey) {
    showToast(t('toastSelectScope'), 'error');
    return;
  }

  const verField = state.allCreateFields.find(isAffectsVersionField);
  const countryField = getCountryFieldMeta();
  const termField = state.allCreateFields.find(isClientTerminalField);
  const envField = getEnvFieldMeta();
  const reproField = state.allCreateFields.find(isReproRateField);

  const existingDef = (state.config.projectDefaults && state.config.projectDefaults[targetKey]) || {};
  const entry = {
    assignee: state.selectedAssignee ? { ...state.selectedAssignee } : null,
    versions: getDynamicFieldDisplayLabels(verField).join(', '),
    countries: getDynamicFieldDisplayLabels(countryField).join(', '),
    clientTerminal: getDynamicFieldDisplayLabels(termField)[0] || '',
    env: getDynamicFieldDisplayLabels(envField)[0] || '',
    reproRate: getDynamicFieldDisplayLabels(reproField)[0] || '',
    bugHandlingGuidelines: String(existingDef.bugHandlingGuidelines || '').trim()
  };

  if (!state.config.projectDefaults || typeof state.config.projectDefaults !== 'object') {
    state.config.projectDefaults = {};
  }
  state.config.projectDefaults[targetKey] = entry;

  // Keep pinned recentWorkItems defaultEnv in sync for this Ticket
  if (Array.isArray(state.config.recentWorkItems)) {
    state.config.recentWorkItems = state.config.recentWorkItems.map((w) =>
      w.key === targetKey ? { ...w, defaultEnv: entry.env || '' } : w
    );
  }

  await saveConfig();

  const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
  state.dynamicManualEdited.clear();
  populateDynamicFieldValues(primaryReq);
  renderRequiredFields();
  renderConfiguredRecentWorkChips();
  renderProjectDefaultsSection(targetKey);

  showToast(t('toastSavedProjectDefaults', { project: targetKey }), 'success', 3200);
}

function populateDynamicFieldValues(reqIssue = null) {
  const projectKey = els.projectSelect.value;
  const issueTypeId = els.issueTypeSelect.value;
  const saved = state.fieldMemory[getFieldMemoryKey(projectKey, issueTypeId)] || {};
  const nextVals = {};
  const nextSources = {};
  let inheritedCount = 0;

  const effProjDef = getEffectiveProjectDefault(reqIssue);
  const configuredCountries = String(state.config.defaultCountries || '').trim();
  const configuredRecentEnv = getConfiguredDefaultEnvForContext(reqIssue);

  // IMPORTANT: Only populate primary visible fields (required / promoted / learned),
  // NEVER copy hidden optional Story fields (e.g. Sprint, Epic Link, Story Points, plugins)
  // onto a Bug — Jira Server rejects malformed hidden plugin fields with a generic 400 error.
  const targetFields = getPrimaryVisibleFields();

  for (const field of targetFields) {
    const validKeys = new Set((field.allowedValues || []).map(getOptionKey));
    let val;
    let sourceTag = '';

    // Preserve user's manual edits during current session (cleared on project switch / reset / saving defaults)
    if (
      state.dynamicManualEdited.has(field.fieldId) &&
      state.dynamicFieldValues[field.fieldId] !== undefined
    ) {
      val = state.dynamicFieldValues[field.fieldId];
    }

    // Priority 0: Per-Project / Per-Work-Item Bug Defaults
    if (val === undefined && effProjDef) {
      if (isAffectsVersionField(field) && effProjDef.versions?.value) {
        const rawVer = effProjDef.versions.value;
        if (field.allowedValues.length > 0) {
          const hits = matchOptionListByTokens(field.allowedValues, rawVer);
          if (hits.length > 0) {
            val = field.schemaType === 'array' ? hits.map(getOptionKey) : getOptionKey(hits[0]);
            sourceTag = formatDefaultSourceTag(effProjDef.versions.scope);
          }
        }
      } else if (isCountryField(field) && effProjDef.countries?.value) {
        const rawC = effProjDef.countries.value;
        if (field.allowedValues.length > 0) {
          const hits = matchOptionListByTokens(field.allowedValues, rawC);
          if (hits.length > 0) {
            val = field.schemaType === 'array' ? hits.map(getOptionKey) : getOptionKey(hits[0]);
            sourceTag = formatDefaultSourceTag(effProjDef.countries.scope);
          }
        } else {
          val = field.schemaType === 'array'
            ? String(rawC).split(/[,，;；\n]+/).map((s) => s.trim()).filter(Boolean)
            : String(rawC);
          sourceTag = formatDefaultSourceTag(effProjDef.countries.scope);
        }
      } else if (isClientTerminalField(field) && effProjDef.clientTerminal?.value) {
        const rawT = effProjDef.clientTerminal.value;
        if (field.allowedValues.length > 0) {
          const hit = matchOptionByToken(field.allowedValues, rawT);
          if (hit) {
            val = getOptionKey(hit);
            sourceTag = formatDefaultSourceTag(effProjDef.clientTerminal.scope);
          }
        } else {
          val = String(rawT);
          sourceTag = formatDefaultSourceTag(effProjDef.clientTerminal.scope);
        }
      } else if (isEnvField(field) && effProjDef.env?.value) {
        const rawE = effProjDef.env.value;
        if (field.allowedValues.length > 0) {
          const hit = matchOptionByToken(field.allowedValues, rawE);
          if (hit) {
            val = field.schemaType === 'array' ? [getOptionKey(hit)] : getOptionKey(hit);
            sourceTag = formatDefaultSourceTag(effProjDef.env.scope);
          }
        } else {
          val = field.schemaType === 'array' ? [String(rawE)] : String(rawE);
          sourceTag = formatDefaultSourceTag(effProjDef.env.scope);
        }
      } else if (isReproRateField(field) && effProjDef.reproRate?.value) {
        const rawR = effProjDef.reproRate.value;
        if (field.allowedValues.length > 0) {
          const hit = matchOptionByToken(field.allowedValues, rawR);
          if (hit) {
            val = getOptionKey(hit);
            sourceTag = formatDefaultSourceTag(effProjDef.reproRate.scope);
          }
        }
      }
    }

    // Special Priority: User-configured Global Default Country (only when user explicitly configured it)
    if (val === undefined && isCountryField(field) && configuredCountries) {
      const isCascadingCountry = /cascadingselect/i.test(field.schemaCustom || '');
      if (isCascadingCountry && field.allowedValues.length > 0) {
        const hit = matchOptionByToken(field.allowedValues, configuredCountries.split(/[,，;；\n]+/)[0]);
        if (hit) {
          val = { parentId: getOptionKey(hit), childId: '' };
          sourceTag = t('sourceDefaultCountry');
        }
      } else if (field.schemaType === 'array') {
        if (field.allowedValues.length > 0) {
          const hits = matchOptionListByTokens(field.allowedValues, configuredCountries);
          if (hits.length > 0) {
            val = hits.map(getOptionKey);
            sourceTag = t('sourceDefaultCountry');
          }
        } else {
          val = configuredCountries
            .split(/[,，;；\n]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (val.length > 0) sourceTag = t('sourceDefaultCountry');
        }
      } else if (field.allowedValues.length > 0) {
        const hit = matchOptionByToken(field.allowedValues, configuredCountries.split(/[,，;；\n]+/)[0]);
        if (hit) {
          val = getOptionKey(hit);
          sourceTag = t('sourceDefaultCountry');
        }
      } else {
        val = configuredCountries;
        sourceTag = t('sourceDefaultCountry');
      }
    }

    // Special Priority: Per-recent-project configured Default Env (only when user explicitly configured it)
    if (val === undefined && isEnvField(field) && configuredRecentEnv?.envToken) {
      if (field.allowedValues.length > 0) {
        const hit = matchOptionByToken(field.allowedValues, configuredRecentEnv.envToken);
        if (hit) {
          val = field.schemaType === 'array' ? [getOptionKey(hit)] : getOptionKey(hit);
          sourceTag = t('sourceDefaultEnv', { env: configuredRecentEnv.envToken });
        }
      } else {
        val = field.schemaType === 'array' ? [configuredRecentEnv.envToken] : configuredRecentEnv.envToken;
        sourceTag = t('sourceDefaultEnv', { env: configuredRecentEnv.envToken });
      }
    }

    // Special Priority: Auto-detect Client Terminal from captured browser UA
    if (val === undefined && isClientTerminalField(field)) {
      const inferred = inferClientTerminalFromEnv(state.pageEnv);
      if (field.allowedValues.length > 0) {
        const hit = matchOptionByToken(field.allowedValues, inferred);
        if (hit) {
          val = getOptionKey(hit);
          sourceTag = t('sourceAutoWithLabel', { label: hit.label });
        }
      } else if (inferred) {
        val = inferred;
        sourceTag = t('sourceAuto');
      }
    }

    // Special Priority: Auto-fill Occurred At from captured page time (or now)
    if (val === undefined && isOccurredAtField(field)) {
      const localDt = toDateTimeLocalInputValue(state.pageEnv?.capturedAt || new Date());
      if (localDt) {
        val = localDt;
        sourceTag = t('sourceAuto');
      }
    }

    // Priority 1: Inherit from linked requirement
    if (val === undefined && reqIssue) {
      const fromReq = extractValueFromRequirement(field, reqIssue);
      if (fromReq !== undefined) {
        val = fromReq;
        sourceTag = t('sourceFromReq', { key: reqIssue.key });
        inheritedCount++;
      }
    }

    // Priority 2: User's remembered value for this project+issueType (ignore empty string)
    if (
      val === undefined &&
      saved[field.fieldId] !== undefined &&
      saved[field.fieldId] !== '' &&
      !(Array.isArray(saved[field.fieldId]) && saved[field.fieldId].length === 0)
    ) {
      val = field.schemaType === 'datetime' ? toDateTimeLocalInputValue(saved[field.fieldId]) : saved[field.fieldId];
    }

    // Priority 3: Jira field default value
    if (val === undefined) {
      val = extractJiraDefaultValue(field);
    }

    // Priority 4: Helpful default for Repro Rate (Always) so it isn't left blank
    if ((val === undefined || val === '') && isReproRateField(field) && field.allowedValues.length > 0) {
      const hit = matchOptionByToken(field.allowedValues, 'Always') || field.allowedValues[0];
      if (hit) {
        val = getOptionKey(hit);
        sourceTag = t('sourceDefault');
      }
    }

    // Sanitize against current allowedValues
    if (field.schemaType === 'array' && field.allowedValues.length > 0) {
      val = Array.isArray(val) ? val.filter((k) => validKeys.has(String(k))) : [];
    } else if (
      !/cascadingselect/i.test(field.schemaCustom || '') &&
      field.allowedValues.length > 0 &&
      val &&
      !validKeys.has(String(val))
    ) {
      val = '';
    }

    if (val !== undefined) {
      nextVals[field.fieldId] = val;
    } else if (field.schemaType === 'array') {
      nextVals[field.fieldId] = [];
    } else if (/cascadingselect/i.test(field.schemaCustom || '')) {
      nextVals[field.fieldId] = { parentId: '', childId: '' };
    } else {
      nextVals[field.fieldId] = '';
    }

    if (sourceTag) {
      nextSources[field.fieldId] = sourceTag;
    }
  }

  state.dynamicFieldValues = nextVals;
  state.fieldSourceMap = nextSources;
  return inheritedCount;
}

async function loadCreateFields(projectKey, issueTypeId) {
  if (!state.config.baseUrl || !projectKey || !issueTypeId) {
    state.requiredFields = [];
    state.promotedFields = [];
    state.optionalFields = [];
    state.allCreateFields = [];
    state.dynamicFieldValues = {};
    state.fieldSourceMap = {};
    renderRequiredFields();
    return;
  }

  els.requiredFieldsLoading.classList.remove('hidden');

  const res = await sendRuntimeMessage({
    type: 'JIRA_GET_CREATE_FIELDS',
    config: state.config,
    projectKey,
    issueTypeId
  });

  els.requiredFieldsLoading.classList.add('hidden');

  if (!res.ok) {
    state.requiredFields = [];
    state.promotedFields = [];
    state.optionalFields = [];
    state.allCreateFields = [];
    state.dynamicFieldValues = {};
    state.fieldSourceMap = {};
    renderRequiredFields();
    return;
  }

  state.requiredFields = Array.isArray(res.requiredFields) ? res.requiredFields : [];
  state.promotedFields = Array.isArray(res.promotedFields) ? res.promotedFields : [];
  state.optionalFields = Array.isArray(res.optionalFields) ? res.optionalFields : [];
  state.allCreateFields = Array.isArray(res.allFields)
    ? res.allFields
    : [...state.requiredFields, ...state.promotedFields, ...state.optionalFields];

  const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
  populateDynamicFieldValues(primaryReq);
  applyProjectDefaultAssignee(primaryReq, false);
  syncBugGuidelinesFromDefaults(primaryReq, false);
  renderRequiredFields();
  renderCountryQuickChips();
  renderConfiguredRecentWorkChips();
  renderProjectDefaultsSection();
}

function renderMultiSelectedChips(field) {
  const selected = Array.isArray(state.dynamicFieldValues[field.fieldId])
    ? state.dynamicFieldValues[field.fieldId]
    : [];
  if (selected.length === 0) return '';
  const map = new Map(field.allowedValues.map((opt) => [getOptionKey(opt), opt.label]));
  return selected
    .map((key) => {
      const label = map.get(key) || key;
      return `
        <span class="chip">
          <span class="chip-text">${escapeHtml(label)}</span>
          <button type="button" class="chip-remove" data-dyn-chip-remove="${escapeHtml(field.fieldId)}" data-dyn-val="${escapeHtml(key)}">✕</button>
        </span>
      `;
    })
    .join('');
}


function isGroupedVersionField(field) {
  if (!field || !Array.isArray(field.allowedValues) || field.allowedValues.length === 0) return false;
  const isVer =
    field.fieldId === 'versions' ||
    field.fieldId === 'fixVersions' ||
    field.schemaItems === 'version';
  if (!isVer) return false;
  return field.allowedValues.some(
    (opt) => typeof opt.released === 'boolean' || typeof opt.archived === 'boolean'
  );
}

function renderVersionOptionItem(fid, opt, selectedSet) {
  const k = getOptionKey(opt);
  const checked = selectedSet.has(k);
  return `
    <label class="multi-picker-option" data-opt-label="${escapeHtml(opt.label.toLowerCase())}">
      <input type="checkbox" data-dyn-check="${fid}" value="${escapeHtml(k)}" ${checked ? 'checked' : ''} />
      <span>${escapeHtml(opt.label)}</span>
    </label>
  `;
}

function renderGroupedVersionOptions(field, selectedSet, query = '') {
  const fid = escapeHtml(field.fieldId);
  const q = String(query || '').trim().toLowerCase();
  const cmp = (a, b) =>
    String(a.label || '').localeCompare(String(b.label || ''), undefined, {
      numeric: true,
      sensitivity: 'base'
    });

  const released = [];
  const unreleased = [];
  const archived = [];

  for (const opt of field.allowedValues || []) {
    if (opt.archived === true) {
      archived.push(opt);
    } else if (opt.released === true) {
      released.push(opt);
    } else {
      unreleased.push(opt);
    }
  }

  released.sort(cmp);
  unreleased.sort(cmp);
  archived.sort(cmp);

  const filterFn = (opt) => !q || String(opt.label || '').toLowerCase().includes(q);
  const matchedReleased = released.filter(filterFn);
  const matchedUnreleased = unreleased.filter(filterFn);
  const matchedArchived = q ? archived.filter(filterFn) : [];

  const blocks = [];
  if (matchedUnreleased.length > 0) {
    blocks.push(
      `<div class="multi-picker-group-title">Unreleased Versions</div>` +
        matchedUnreleased.map((opt) => renderVersionOptionItem(fid, opt, selectedSet)).join('')
    );
  }
  if (matchedReleased.length > 0) {
    blocks.push(
      `<div class="multi-picker-group-title">Released Versions</div>` +
        matchedReleased.map((opt) => renderVersionOptionItem(fid, opt, selectedSet)).join('')
    );
  }
  if (q && matchedArchived.length > 0) {
    blocks.push(
      `<div class="multi-picker-group-title">Archived Versions</div>` +
        matchedArchived.map((opt) => renderVersionOptionItem(fid, opt, selectedSet)).join('')
    );
  }

  if (blocks.length === 0) {
    return `<div class="empty-hint">${escapeHtml(t('noMatchingVersions'))}</div>`;
  }

  if (!q && archived.length > 0) {
    blocks.push(
      `<div class="multi-picker-more-hint">${escapeHtml(t('archivedHiddenHint', { n: archived.length }))}</div>`
    );
  }

  return blocks.join('');
}

function renderSingleDynamicField(field, learnedSet, options = {}) {
  const { compact = false, deferEnvAlert = false, hideFieldId = false } = options;
  const fid = escapeHtml(field.fieldId);
  const val = state.dynamicFieldValues[field.fieldId];
  const isStrictReq = field.required || learnedSet.has(field.fieldId);
  const sourceReqKey = state.fieldSourceMap[field.fieldId];
  const isCascading = /cascadingselect/i.test(field.schemaCustom || '');
  let controlHtml = '';

  if (isCascading && field.allowedValues.length > 0) {
    const parentVal = val?.parentId || '';
    const childVal = val?.childId || '';
    const parentOpt = field.allowedValues.find((o) => getOptionKey(o) === parentVal);
    const children = parentOpt?.children || [];
    controlHtml = `
      <div class="form-grid-2">
        <select class="select" data-dyn-cascade-parent="${fid}">
          <option value="">${escapeHtml(t('selectPlaceholder'))}</option>
          ${field.allowedValues
            .map((opt) => {
              const k = getOptionKey(opt);
              return `<option value="${escapeHtml(k)}" ${k === parentVal ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`;
            })
            .join('')}
        </select>
        <select class="select" data-dyn-cascade-child="${fid}" ${children.length === 0 ? 'disabled' : ''}>
          <option value="">${escapeHtml(children.length ? t('selectChildPlaceholder') : t('noneOption'))}</option>
          ${children
            .map((opt) => {
              const k = getOptionKey(opt);
              return `<option value="${escapeHtml(k)}" ${k === childVal ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`;
            })
            .join('')}
        </select>
      </div>
    `;
  } else if (field.schemaType === 'array' && field.allowedValues.length > 0) {
    const selectedSet = new Set(Array.isArray(val) ? val : []);
    const groupedVersions = isGroupedVersionField(field);
    const emptyPlaceholder = groupedVersions
      ? t('clickSelectVersions', { n: field.allowedValues.length })
      : t('filterFieldTotal', { name: field.name, n: field.allowedValues.length });
    const searchPlaceholder = selectedSet.size > 0 ? '' : emptyPlaceholder;
    const listInnerHtml = groupedVersions
      ? renderGroupedVersionOptions(field, selectedSet, '')
      : field.allowedValues
          .map((opt) => renderVersionOptionItem(fid, opt, selectedSet))
          .join('');
    controlHtml = `
      <div class="multi-picker is-collapsible multi-picker--inline" data-dyn-multi="${fid}">
        <div class="multi-picker-inline-box" data-dyn-inline-box="${fid}">
          <span class="multi-picker-inline-chips" data-dyn-chips="${fid}">${renderMultiSelectedChips(field)}</span>
          <input
            type="text"
            class="multi-picker-inline-input"
            data-dyn-search="${fid}"
            data-dyn-empty-placeholder="${escapeHtml(emptyPlaceholder)}"
            placeholder="${escapeHtml(searchPlaceholder)}"
            autocomplete="off"
          />
          <span class="multi-picker-caret" aria-hidden="true">▾</span>
        </div>
        <div class="multi-picker-list" data-dyn-list="${fid}">
          ${listInnerHtml}
        </div>
      </div>
    `;
  } else if (field.allowedValues.length > 0) {
    const cur = String(val || '');
    controlHtml = `
      <select class="select" data-dyn-input="${fid}">
        <option value="">${escapeHtml(t('selectFieldOpt', { name: field.name }))}</option>
        ${field.allowedValues
          .map((opt) => {
            const k = getOptionKey(opt);
            return `<option value="${escapeHtml(k)}" ${k === cur ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`;
          })
          .join('')}
      </select>
    `;
  } else if (/textarea/i.test(field.schemaCustom || '')) {
    controlHtml = `<textarea class="textarea" rows="3" data-dyn-input="${fid}" placeholder="${escapeHtml(t('enterFieldPlaceholder', { name: field.name }))}">${escapeHtml(val || '')}</textarea>`;
  } else if (field.schemaType === 'number') {
    controlHtml = `<input type="number" class="input" data-dyn-input="${fid}" value="${escapeHtml(val || '')}" placeholder="${escapeHtml(t('enterNumberPlaceholder'))}" />`;
  } else if (field.schemaType === 'date') {
    controlHtml = `<input type="date" class="input" data-dyn-input="${fid}" value="${escapeHtml(val || '')}" />`;
  } else if (field.schemaType === 'datetime') {
    const dtVal = toDateTimeLocalInputValue(val || '');
    controlHtml = `<input type="datetime-local" class="input" data-dyn-input="${fid}" value="${escapeHtml(dtVal)}" />`;
  } else if (field.schemaType === 'array') {
    const strVal = Array.isArray(val) ? val.join(', ') : String(val || '');
    controlHtml = `<input type="text" class="input" data-dyn-input="${fid}" value="${escapeHtml(strVal)}" placeholder="${escapeHtml(t('commaSeparatedPlaceholder'))}" />`;
  } else {
    controlHtml = `<input type="text" class="input" data-dyn-input="${fid}" value="${escapeHtml(val || '')}" placeholder="${escapeHtml(t('enterFieldPlaceholder', { name: field.name }))}" />`;
  }

  const nowActionHtml =
    field.schemaType === 'datetime'
      ? `<button type="button" class="btn-link dyn-now-link" data-dyn-now="${fid}" title="${escapeHtml(t('nowBtnTitle'))}">${escapeHtml(t('nowBtn'))}</button>`
      : '';

  return `
    <div class="form-field ${compact ? 'dyn-field--compact' : ''}" data-dyn-wrap="${fid}">
      <div class="label-row dyn-label-row">
        <label class="label" title="${fid}">
          ${escapeHtml(field.name)}${isStrictReq ? ' <span class="req">*</span>' : ''}
          ${compact || hideFieldId ? '' : `<span class="field-id-hint">${fid}</span>`}
          ${sourceReqKey ? `<span class="field-source-tag" data-dyn-source="${fid}">${escapeHtml(sourceReqKey)}</span>` : ''}
        </label>
        ${nowActionHtml}
      </div>
      ${controlHtml}
      ${!deferEnvAlert && isEnvField(field) ? `<div class="env-mismatch-alert hidden" data-env-mismatch-box="${fid}"></div>` : ''}
    </div>
  `;
}

function renderRequiredFields() {
  const primaryFields = getPrimaryVisibleFields();
  const visibleFields = getVisibleDynamicFields();
  const learnedSet = getLearnedRequiredSet();
  const extraOptionalCount = state.allCreateFields.length - primaryFields.length;

  els.requiredFieldsCount.textContent = String(visibleFields.length);
  const targetDefaultKey = getActiveDefaultTargetKey();
  if (els.saveProjectDefaultBtn) {
    els.saveProjectDefaultBtn.textContent = targetDefaultKey
      ? t('saveForProjectBtn', { project: targetDefaultKey })
      : t('saveAsDefaultBtn');
  }

  if (extraOptionalCount > 0) {
    els.toggleOptionalFieldsBtn.classList.remove('hidden');
    els.toggleOptionalFieldsBtn.textContent = state.showOptionalFields
      ? t('hideOptionalBtn')
      : t('moreFieldsCountBtn', { n: extraOptionalCount });
  } else {
    els.toggleOptionalFieldsBtn.classList.add('hidden');
  }

  if (state.allCreateFields.length === 0) {
    els.requiredFieldsCard.classList.add('hidden');
    els.requiredFieldsContainer.innerHTML = '';
    return;
  }

  els.requiredFieldsCard.classList.remove('hidden');

  if (visibleFields.length === 0) {
    els.requiredFieldsContainer.innerHTML =
      `<div class="empty-hint">${escapeHtml(t('noExtraRequiredFields'))}</div>`;
    return;
  }

  // Group 1 (Row 1): Affects Version/s + Applicable Countries
  // Group 2 (Row 2): Client Terminal + Env + Repro Rate + Occurred At
  const group1Rank = (f) => {
    if (isAffectsVersionField(f)) return 1;
    if (isCountryField(f)) return 2;
    return 0;
  };
  const group2Rank = (f) => {
    if (isClientTerminalField(f)) return 1;
    if (isEnvField(f)) return 2;
    if (isReproRateField(f)) return 3;
    if (isOccurredAtField(f)) return 4;
    return 0;
  };

  const group1Fields = [];
  const group2Fields = [];
  const restFields = [];

  for (const field of visibleFields) {
    if (group1Rank(field) > 0) group1Fields.push(field);
    else if (group2Rank(field) > 0) group2Fields.push(field);
    else restFields.push(field);
  }

  group1Fields.sort((a, b) => group1Rank(a) - group1Rank(b));
  group2Fields.sort((a, b) => group2Rank(a) - group2Rank(b));

  const sections = [];

  if (group1Fields.length > 0) {
    const colsClass = group1Fields.length > 1 ? 'dyn-group-row--2' : 'dyn-group-row--1';
    sections.push(
      `<div class="dyn-group-row ${colsClass}">${group1Fields
        .map((f) => renderSingleDynamicField(f, learnedSet, { compact: false, hideFieldId: true }))
        .join('')}</div>`
    );
  }

  if (group2Fields.length > 0) {
    const envInGroup2 = group2Fields.find(isEnvField);
    const colsClass = `dyn-group-row--${Math.min(group2Fields.length, 4)}`;
    sections.push(
      `<div class="dyn-group-block">
        <div class="dyn-group-row ${colsClass}">${group2Fields
          .map((f) => renderSingleDynamicField(f, learnedSet, { compact: true, deferEnvAlert: true }))
          .join('')}</div>
        ${envInGroup2 ? `<div class="env-mismatch-alert hidden" data-env-mismatch-box="${escapeHtml(envInGroup2.fieldId)}"></div>` : ''}
      </div>`
    );
  }

  if (restFields.length > 0) {
    sections.push(
      `<div class="dyn-group-rest">${restFields
        .map((f) => renderSingleDynamicField(f, learnedSet, { compact: false }))
        .join('')}</div>`
    );
  }

  els.requiredFieldsContainer.innerHTML = sections.join('');

  updateEnvMismatchAlert();
  syncTemplateFieldsForPlatform();
}

function getSelectedEnvDisplayLabel(envField) {
  if (!envField) return '';
  const rawVal = state.dynamicFieldValues[envField.fieldId];
  if (!rawVal) return '';
  const firstKey = Array.isArray(rawVal) ? rawVal[0] : typeof rawVal === 'object' ? rawVal.parentId : rawVal;
  if (!firstKey) return '';
  const matched = (envField.allowedValues || []).find((opt) => getOptionKey(opt) === String(firstKey));
  return matched ? matched.label : String(firstKey);
}

function updateEnvMismatchAlert() {
  const envField = getEnvFieldMeta();
  if (!envField) return;
  const alertBox = els.requiredFieldsContainer.querySelector(
    `[data-env-mismatch-box="${CSS.escape(envField.fieldId)}"]`
  );
  if (!alertBox) return;

  const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
  const reqStatus = primaryReq?.status || '';
  const selectedEnvLabel = getSelectedEnvDisplayLabel(envField);

  const check = checkRequirementEnvMismatch(reqStatus, selectedEnvLabel, envField.allowedValues || []);
  if (!check.mismatch) {
    alertBox.classList.add('hidden');
    alertBox.innerHTML = '';
    return;
  }

  const tip =
    check.direction === 'env_behind_status'
      ? t('envMismatchBehind', {
          key: primaryReq.key,
          status: check.reqStatus,
          env: check.selectedEnvLabel,
          stage: check.reqStage
        })
      : t('envMismatchDiff', {
          key: primaryReq.key,
          status: check.reqStatus,
          env: check.selectedEnvLabel
        });

  const sugOpt = check.suggestedOption;
  const switchBtnHtml = sugOpt
    ? `<div class="env-mismatch-actions"><button type="button" class="btn btn-xs btn-warn-switch" data-switch-env-field="${escapeHtml(envField.fieldId)}" data-switch-env-val="${escapeHtml(getOptionKey(sugOpt))}">${escapeHtml(t('switchToEnvBtn', { label: sugOpt.label }))}</button></div>`
    : '';

  alertBox.innerHTML = `<div>⚠ ${escapeHtml(tip)}</div>${switchBtnHtml}`;
  alertBox.classList.remove('hidden');
}

function validateDynamicRequiredFields() {
  const missing = [];
  const learnedSet = getLearnedRequiredSet();
  els.requiredFieldsContainer
    .querySelectorAll('.dyn-field-missing')
    .forEach((el) => el.classList.remove('dyn-field-missing'));

  const strictRequired = state.allCreateFields.filter(
    (f) => f.required || learnedSet.has(f.fieldId)
  );

  for (const field of strictRequired) {
    const val = state.dynamicFieldValues[field.fieldId];
    const isCascading = /cascadingselect/i.test(field.schemaCustom || '');
    let empty = false;
    if (isCascading) {
      empty = !val || !String(val.parentId || '').trim();
    } else if (field.schemaType === 'array') {
      empty = !Array.isArray(val) || val.length === 0;
    } else {
      empty = val === undefined || val === null || String(val).trim() === '';
    }

    if (empty) {
      missing.push(field.name);
      const wrap = els.requiredFieldsContainer.querySelector(`[data-dyn-wrap="${CSS.escape(field.fieldId)}"]`);
      if (wrap) wrap.classList.add('dyn-field-missing');
    }
  }

  return missing;
}

function learnRequiredFieldsFromJiraError(errorFields) {
  if (!errorFields || typeof errorFields !== 'object') return false;
  const projectKey = els.projectSelect.value;
  const issueTypeId = els.issueTypeSelect.value;
  if (!projectKey || !issueTypeId) return false;

  const memKey = getFieldMemoryKey(projectKey, issueTypeId);
  const existing = new Set(Array.isArray(state.learnedRequiredMap[memKey]) ? state.learnedRequiredMap[memKey] : []);
  const newlyFlagged = [];

  for (const fieldId of Object.keys(errorFields)) {
    const lowId = String(fieldId || '').toLowerCase();
    if (
      !fieldId ||
      ['summary', 'description', 'project', 'issuetype', 'priority', 'assignee', 'issuelinks', 'issuelink', 'linkedissues'].includes(lowId)
    ) {
      continue;
    }
    existing.add(fieldId);
    newlyFlagged.push(fieldId);

    // Ensure a fallback descriptor exists even if createmeta omitted this field
    if (!state.allCreateFields.some((f) => f.fieldId === fieldId)) {
      const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
      const inferredName = primaryReq?.names?.[fieldId] || fieldId;
      state.allCreateFields.push({
        fieldId,
        name: inferredName,
        required: true,
        schemaType: fieldId === 'versions' || fieldId === 'fixVersions' ? 'array' : 'string',
        schemaItems: fieldId === 'versions' || fieldId === 'fixVersions' ? 'version' : '',
        schemaSystem: '',
        schemaCustom: '',
        hasDefaultValue: false,
        defaultValue: null,
        allowedValues: []
      });
    }
  }

  if (newlyFlagged.length === 0) return false;

  state.learnedRequiredMap[memKey] = Array.from(existing);
  chrome.storage.local.set({ [STORAGE_KEYS.LEARNED_REQUIRED]: state.learnedRequiredMap });

  // Try auto-filling newly revealed fields from linked requirement if available
  const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
  if (primaryReq) {
    for (const fid of newlyFlagged) {
      const fieldMeta = state.allCreateFields.find((f) => f.fieldId === fid);
      if (!fieldMeta) continue;
      const inherited = extractValueFromRequirement(fieldMeta, primaryReq);
      if (inherited !== undefined) {
        state.dynamicFieldValues[fid] = inherited;
        state.fieldSourceMap[fid] = t('sourceFromReq', { key: primaryReq.key });
      }
    }
  }

  renderRequiredFields();
  validateDynamicRequiredFields();
  els.requiredFieldsCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return true;
}

// ==================== Requirement Search & Linking ====================
let reqSearchTimer = null;

function setSelectedAssignee(user) {
  if (!user) {
    state.selectedAssignee = null;
    els.assigneeInput.value = '';
    els.clearAssigneeBtn.classList.add('hidden');
  } else {
    state.selectedAssignee = {
      accountId: user.accountId || '',
      name: user.name || '',
      displayName: user.displayName || user.name || ''
    };
    els.assigneeInput.value = state.selectedAssignee.displayName;
    els.clearAssigneeBtn.classList.remove('hidden');
  }
  renderReqDevSuggestions();
}

function renderReqDevSuggestions() {
  const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
  const devs = Array.isArray(primaryReq?.developers) ? primaryReq.developers : [];
  if (!primaryReq || devs.length === 0) {
    els.reqDevSuggestions.classList.add('hidden');
    els.reqDevSuggestions.innerHTML = '';
    return;
  }

  const activeId = state.selectedAssignee?.accountId || state.selectedAssignee?.name || '';
  els.reqDevSuggestions.classList.remove('hidden');
  els.reqDevSuggestions.innerHTML =
    `<span>${escapeHtml(t('reqDevsLabel', { key: primaryReq.key }))}</span>` +
    devs
      .map((dev, idx) => {
        const id = dev.accountId || dev.name || '';
        const isSelected = Boolean(activeId && id && activeId === id);
        const tag = dev.sourceLabel ? ` (${dev.sourceLabel})` : '';
        return `<button type="button" class="dev-chip ${isSelected ? 'is-selected' : ''}" data-pick-req-dev="${idx}">${escapeHtml(dev.displayName)}${escapeHtml(tag)}</button>`;
      })
      .join('');
}


async function syncFromLinkedRequirement(reqKey) {
  if (!state.config.baseUrl || !reqKey) return;

  let issue = state.linkedReqDetailsMap[reqKey];
  if (!issue) {
    const res = await sendRuntimeMessage({
      type: 'JIRA_GET_ISSUE_DETAILS',
      config: state.config,
      issueKey: reqKey
    });
    if (!res.ok || !res.issue) return;
    issue = res.issue;
    state.linkedReqDetailsMap[reqKey] = issue;
  }

  state.primaryReqKey = reqKey;

  // Backfill summary & live status on linked requirement chip
  const linked = state.linkedRequirements.find((r) => r.key === reqKey);
  if (linked) {
    if (!linked.summary && issue.summary) linked.summary = issue.summary;
    if (issue.issueType) linked.issueType = issue.issueType;
    if (issue.status) linked.status = issue.status;
    if (issue.browseUrl) linked.browseUrl = issue.browseUrl;
    renderLinkedRequirements();
  }

  const hints = [];

  // 1. Auto-fill Assignee: Project/Issue Default takes precedence over requirement developer
  const effProjDef = getEffectiveProjectDefault(issue);
  if (effProjDef?.assignee?.value) {
    setSelectedAssignee(effProjDef.assignee.value);
    hints.push(t('toastAutoFilledAssigneeDef', { name: effProjDef.assignee.value.displayName }));
  } else if (Array.isArray(issue.developers) && issue.developers.length > 0) {
    const primaryDev = issue.developers[0];
    setSelectedAssignee(primaryDev);
    hints.push(t('toastAutoFilledAssignee', { name: primaryDev.displayName }));
  } else {
    renderReqDevSuggestions();
  }

  // 2. Auto-fill project fields (Env, Affects Version/s, Applicable Countries, etc.)
  if (state.allCreateFields.length > 0) {
    const inheritedCount = populateDynamicFieldValues(issue);
    renderRequiredFields();
    if (inheritedCount > 0) {
      hints.push(t('toastAutoFilledFields', { n: inheritedCount }));
    }
  }

  // 3. Sync Bug Handling Guidelines from Ticket/Project defaults
  syncBugGuidelinesFromDefaults(issue, false);

  if (hints.length > 0) {
    showToast(t('toastAutoFilledFromReq', { key: reqKey, hints: hints.join(', ') }), 'success', 3200);
  }
}

function addLinkedRequirement(item) {
  const key = String(item?.key || '').trim().toUpperCase();
  if (!key) return;
  if (state.linkedRequirements.some((r) => r.key === key)) {
    state.dynamicManualEdited.clear();
    syncFromLinkedRequirement(key);
    return;
  }
  state.linkedRequirements.push({
    key,
    summary: item.summary || '',
    issueType: item.issueType || '',
    browseUrl: item.browseUrl || ''
  });
  state.primaryReqKey = key;
  state.dynamicManualEdited.clear();
  renderLinkedRequirements();
  if (state.allCreateFields.length > 0) {
    populateDynamicFieldValues(null);
    renderRequiredFields();
  }
  applyProjectDefaultAssignee(null, true);
  syncBugGuidelinesFromDefaults(null, true);
  syncFromLinkedRequirement(key);
}

function removeLinkedRequirement(key) {
  state.linkedRequirements = state.linkedRequirements.filter((r) => r.key !== key);
  renderLinkedRequirements();
  if (state.primaryReqKey === key) {
    const next = state.linkedRequirements[state.linkedRequirements.length - 1];
    state.primaryReqKey = next ? next.key : '';
    state.dynamicManualEdited.clear();
    const nextIssue = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    if (state.allCreateFields.length > 0) {
      populateDynamicFieldValues(nextIssue);
      renderRequiredFields();
    }
    applyProjectDefaultAssignee(nextIssue, true);
    syncBugGuidelinesFromDefaults(nextIssue, true);
    renderReqDevSuggestions();
    updateEnvMismatchAlert();
  }
}

function isPinnedRecentWork(key) {
  return (state.config.recentWorkItems || []).some((w) => w.key === key);
}

function renderLinkedRequirements() {
  els.selectedReqs.innerHTML = state.linkedRequirements
    .map((r) => {
      const pinned = isPinnedRecentWork(r.key);
      const liveStatus = state.linkedReqDetailsMap[r.key]?.status || r.status || '';
      return `
        <span class="chip" title="${escapeHtml(`${r.key} ${liveStatus ? `[${liveStatus}] ` : ''}${r.summary}`)}">
          <span class="chip-text">${escapeHtml(r.key)}${r.summary ? ` · ${escapeHtml(r.summary)}` : ''}</span>
          ${liveStatus ? `<span class="chip-status">${escapeHtml(liveStatus)}</span>` : ''}
          <button type="button" class="chip-pin ${pinned ? 'chip-pin--active' : ''}" data-req-pin="${escapeHtml(r.key)}" title="${escapeHtml(pinned ? t('pinTitlePinned') : t('pinTitleUnpinned'))}">📌</button>
          <button type="button" class="chip-remove" data-req-remove="${escapeHtml(r.key)}" title="${escapeHtml(t('removeTitle'))}">✕</button>
        </span>
      `;
    })
    .join('');
}


// ==================== Recent Working Items & Default Countries ====================
function classifyWorkItemKey(rawKey) {
  const key = String(rawKey || '').trim().toUpperCase();
  if (!key) return null;
  if (/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) return { key, kind: 'issue' };
  if (/^[A-Z][A-Z0-9_]+$/.test(key)) return { key, kind: 'project' };
  return null;
}

function getEnvPresetOptions() {
  const envField = getEnvFieldMeta();
  if (envField && envField.allowedValues.length > 0) {
    return envField.allowedValues.map((opt) => opt.label);
  }
  return ['SIT', 'UAT', 'FAT', 'DEV', 'STG', 'PROD'];
}

function renderCountryQuickChips() {
  const countryField = getCountryFieldMeta();
  if (!countryField || countryField.allowedValues.length === 0) {
    els.cfgCountryQuickChips.classList.add('hidden');
    els.cfgCountryQuickChips.innerHTML = '';
    return;
  }

  const matchedKeys = new Set(
    matchOptionListByTokens(countryField.allowedValues, els.cfgDefaultCountries.value || '').map(getOptionKey)
  );

  els.cfgCountryQuickChips.classList.remove('hidden');
  els.cfgCountryQuickChips.innerHTML = countryField.allowedValues
    .map((opt) => {
      const active = matchedKeys.has(getOptionKey(opt));
      return `<button type="button" class="recent-chip ${active ? 'is-active' : ''}" data-cfg-country-toggle="${escapeHtml(opt.label)}">${escapeHtml(opt.label)}</button>`;
    })
    .join('');
}


async function applyAndSaveDefaultCountries(rawValue) {
  state.config.defaultCountries = String(rawValue || '').trim();
  await saveConfig();
  renderCountryQuickChips();
  if (state.allCreateFields.length > 0) {
    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    populateDynamicFieldValues(primaryReq);
    renderRequiredFields();
  }
}

function getDefaultAutoLinkTicketItem() {
  const issues = (state.config.recentWorkItems || []).filter((i) => i.kind === 'issue');
  if (issues.length === 0) return null;
  if (issues.length === 1) return issues[0];
  return issues.find((i) => i.autoLink === true) || issues[0];
}

function normalizeRecentWorkDefaultSelection(preferredKey = '') {
  const list = Array.isArray(state.config.recentWorkItems) ? state.config.recentWorkItems : [];
  const issues = list.filter((i) => i.kind === 'issue');
  if (issues.length === 0) return null;

  let chosenKey = '';
  const upPref = String(preferredKey || '').trim().toUpperCase();
  if (issues.length === 1) {
    chosenKey = issues[0].key;
  } else if (upPref && issues.some((i) => i.key === upPref)) {
    chosenKey = upPref;
  } else {
    const existingDefault = issues.find((i) => i.autoLink === true);
    chosenKey = existingDefault ? existingDefault.key : issues[0].key;
  }

  state.config.recentWorkItems = list.map((w) =>
    w.kind === 'issue' ? { ...w, autoLink: w.key === chosenKey } : w
  );
  return chosenKey;
}

function renderConfiguredRecentWorkChips() {
  const list = state.config.recentWorkItems || [];
  if (list.length === 0) {
    els.cfgRecentWorkChips.innerHTML = '';
    return;
  }
  const envPresets = getEnvPresetOptions();
  const defaultTicketKey = getDefaultAutoLinkTicketItem()?.key || '';

  els.cfgRecentWorkChips.innerHTML = list
    .map((item) => {
      const savedDef = (state.config.projectDefaults || {})[item.key];
      const curEnv = String(savedDef?.env || item.defaultEnv || '').trim();
      const defSummary = formatProjectDefaultSummary(savedDef);
      const options = [...envPresets];
      if (curEnv && !options.some((o) => o.toLowerCase() === curEnv.toLowerCase())) {
        options.unshift(curEnv);
      }
      const isEditingThis = state.cfgProjDefOpen && state.cfgProjDefScope === item.key;
      const isDefaultTicket = item.kind === 'issue' && item.key === defaultTicketKey;
      return `
        <div class="recent-work-row">
          <div class="recent-work-info">
            <div class="recent-work-key" title="${escapeHtml(`${item.key} ${item.summary || ''}`)}">
              ${item.kind === 'project' ? '📁 ' : '🔗 '}${escapeHtml(item.key)}${item.summary ? ` · ${escapeHtml(item.summary)}` : ''}
            </div>
            ${defSummary ? `<div class="proj-def-meta">${escapeHtml(defSummary)}</div>` : ''}
          </div>
          <div class="recent-work-controls">
            ${
              item.kind === 'issue'
                ? `<label class="recent-auto-link ${isDefaultTicket ? 'recent-auto-link--active' : ''}" title="${escapeHtml(t('autoLinkTicketTitle'))}">
                    <input type="radio" name="cfgDefaultTicket" data-cfg-recent-default-ticket="${escapeHtml(item.key)}" ${isDefaultTicket ? 'checked' : ''} />
                    <span>${escapeHtml(t('autoLinkTicketLabel'))}</span>
                  </label>`
                : ''
            }
            <button type="button" class="btn btn-xs ${isEditingThis ? 'btn-primary' : 'btn-outline'}" data-cfg-recent-defaults="${escapeHtml(item.key)}" title="${escapeHtml(t('cfgDefaultsBtnTitle'))}">${escapeHtml(t('cfgDefaultsBtn'))}</button>
            <select class="select select-xs" data-cfg-recent-env="${escapeHtml(item.key)}" title="${escapeHtml(t('recentEnvTitle'))}">
              <option value="">${escapeHtml(t('recentEnvNone'))}</option>
              ${options
                .map((envOpt) => {
                  const sel = curEnv && envOpt.toLowerCase() === curEnv.toLowerCase();
                  return `<option value="${escapeHtml(envOpt)}" ${sel ? 'selected' : ''}>Env: ${escapeHtml(envOpt)}</option>`;
                })
                .join('')}
            </select>
            <button type="button" class="icon-btn" data-cfg-recent-remove="${escapeHtml(item.key)}" title="${escapeHtml(t('removeTitle'))}">✕</button>
          </div>
        </div>
      `;
    })
    .join('');
}


async function addConfiguredRecentWorkItem(item) {
  const parsed = classifyWorkItemKey(item?.key);
  if (!parsed) {
    showToast(t('toastInvalidWorkKey'), 'error');
    return false;
  }
  const list = state.config.recentWorkItems || [];
  const existing = list.find((w) => w.key === parsed.key);
  const hadOtherIssueDefault = list.some((w) => w.kind === 'issue' && w.key !== parsed.key && w.autoLink === true);
  const nextAutoLink =
    parsed.kind === 'issue'
      ? item.autoLink !== undefined
        ? Boolean(item.autoLink)
        : existing
          ? Boolean(existing.autoLink)
          : !hadOtherIssueDefault
      : true;
  const next = [
    {
      key: parsed.key,
      kind: parsed.kind,
      summary: item.summary || existing?.summary || '',
      defaultEnv: item.defaultEnv !== undefined ? String(item.defaultEnv) : String(existing?.defaultEnv || ''),
      autoLink: nextAutoLink
    },
    ...list.filter((w) => w.key !== parsed.key)
  ].slice(0, 6);
  state.config.recentWorkItems = next;
  normalizeRecentWorkDefaultSelection(nextAutoLink && parsed.kind === 'issue' ? parsed.key : '');
  await saveConfig();
  renderConfiguredRecentWorkChips();
  renderLinkedRequirements();

  if (getDefaultAutoLinkTicketItem()?.key === parsed.key) {
    await applyConfiguredRecentWorkItems(true);
  }
  return true;
}

async function setDefaultRecentWorkTicket(key) {
  const chosenKey = normalizeRecentWorkDefaultSelection(key);
  if (!chosenKey) return;
  await saveConfig();
  renderConfiguredRecentWorkChips();

  // Switch Bug tab's linked Ticket strictly to this single chosen default Ticket
  const chosenItem = (state.config.recentWorkItems || []).find((w) => w.key === chosenKey);
  state.linkedRequirements = [
    {
      key: chosenKey,
      summary: chosenItem?.summary || state.linkedReqDetailsMap[chosenKey]?.summary || '',
      issueType: state.linkedReqDetailsMap[chosenKey]?.issueType || '',
      status: state.linkedReqDetailsMap[chosenKey]?.status || '',
      browseUrl: state.linkedReqDetailsMap[chosenKey]?.browseUrl || ''
    }
  ];
  state.primaryReqKey = chosenKey;
  state.dynamicManualEdited.clear();
  renderLinkedRequirements();

  if (state.allCreateFields.length > 0) {
    populateDynamicFieldValues(state.linkedReqDetailsMap[chosenKey] || null);
    renderRequiredFields();
  }
  applyProjectDefaultAssignee(state.linkedReqDetailsMap[chosenKey] || null, true);
  syncBugGuidelinesFromDefaults(state.linkedReqDetailsMap[chosenKey] || null, true);
  if (state.config.baseUrl) {
    await syncFromLinkedRequirement(chosenKey);
  }
}

async function updateConfiguredRecentWorkEnv(key, defaultEnv) {
  const cleanEnv = String(defaultEnv || '').trim();
  state.config.recentWorkItems = (state.config.recentWorkItems || []).map((w) =>
    w.key === key ? { ...w, defaultEnv: cleanEnv } : w
  );
  // Keep ticket defaults Env in sync if a defaults entry exists for this Ticket
  if (state.config.projectDefaults && state.config.projectDefaults[key]) {
    state.config.projectDefaults[key] = {
      ...state.config.projectDefaults[key],
      env: cleanEnv
    };
  }
  await saveConfig();
  renderConfiguredRecentWorkChips();
  renderProjectDefaultsSection();
  if (state.allCreateFields.length > 0) {
    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    populateDynamicFieldValues(primaryReq);
    renderRequiredFields();
  }
}

async function removeConfiguredRecentWorkItem(key) {
  state.config.recentWorkItems = (state.config.recentWorkItems || []).filter((w) => w.key !== key);
  normalizeRecentWorkDefaultSelection();
  if (state.cfgProjDefOpen && state.cfgProjDefScope === key) {
    closeTicketDefaultsEditor();
  }
  await saveConfig();
  renderConfiguredRecentWorkChips();
  renderLinkedRequirements();
}

function prefillConfiguredRecentWorkChips() {
  const defaultItem = getDefaultAutoLinkTicketItem();
  if (!defaultItem || state.linkedRequirements.length > 0) return;

  state.linkedRequirements.push({
    key: defaultItem.key,
    summary: defaultItem.summary || '',
    issueType: '',
    status: '',
    browseUrl: ''
  });
  state.primaryReqKey = defaultItem.key;
  renderLinkedRequirements();
}

async function applyConfiguredRecentWorkItems(force = false) {
  const items = state.config.recentWorkItems || [];
  if (items.length === 0) return;

  // 1. If a project key was explicitly configured in recentWorkItems
  const projectItem = items.find((i) => i.kind === 'project');
  if (projectItem && state.projects.length > 0) {
    const matchedProj = state.projects.find((p) => p.key.toUpperCase() === projectItem.key.toUpperCase());
    if (matchedProj && els.projectSelect.value !== matchedProj.key) {
      els.projectSelect.value = matchedProj.key;
      await loadProjectMeta(matchedProj.key, true);
    }
  }

  // 2. Auto-link ONLY the single default Ticket (if only 1 Ticket exists it is used automatically; if multiple, only the selected Default Use Ticket is used)
  const defaultItem = getDefaultAutoLinkTicketItem();
  if (!defaultItem) return;

  const shouldLink = force || state.linkedRequirements.length === 0;
  if (shouldLink) {
    const alreadyOnlyThis =
      state.linkedRequirements.length === 1 && state.linkedRequirements[0].key === defaultItem.key;
    if (!alreadyOnlyThis && (force || state.linkedRequirements.length === 0)) {
      if (force) {
        state.linkedRequirements = [
          {
            key: defaultItem.key,
            summary: defaultItem.summary || '',
            issueType: '',
            status: '',
            browseUrl: ''
          }
        ];
      } else if (!state.linkedRequirements.some((r) => r.key === defaultItem.key)) {
        state.linkedRequirements.push({
          key: defaultItem.key,
          summary: defaultItem.summary || '',
          issueType: '',
          status: '',
          browseUrl: ''
        });
      }
      renderLinkedRequirements();
    }
  }

  // 3. Ensure developer & required fields are synced from the single default Ticket
  const primaryKey = defaultItem.key;
  const isLinkedNow = state.linkedRequirements.some((r) => r.key === primaryKey);
  if (isLinkedNow && state.config.baseUrl) {
    if (force || !state.linkedReqDetailsMap[primaryKey] || state.primaryReqKey !== primaryKey) {
      await syncFromLinkedRequirement(primaryKey);
    } else if (state.allCreateFields.length > 0) {
      populateDynamicFieldValues(state.linkedReqDetailsMap[primaryKey]);
      renderRequiredFields();
    }
  }
}

let cfgRecentSearchTimer = null;
async function performSettingsRecentWorkSearch(query) {
  const cfg = readConfigFromSettingsForm();
  if (!cfg.baseUrl) {
    els.cfgRecentWorkDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddEnterUrlFirst'))}</div>`;
    els.cfgRecentWorkDropdown.classList.remove('hidden');
    return;
  }

  els.cfgRecentWorkDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddSearchingWork'))}</div>`;
  els.cfgRecentWorkDropdown.classList.remove('hidden');

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_REQUIREMENTS',
    config: cfg,
    query,
    projectKey: cfg.defaultProjectKey || ''
  });

  if (!res.ok) {
    els.cfgRecentWorkDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(res.error || t('ddSearchFailed'))}</div>`;
    return;
  }

  const items = res.items || [];
  if (items.length === 0) {
    els.cfgRecentWorkDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddNoWorkFound'))}</div>`;
    return;
  }

  els.cfgRecentWorkDropdown.innerHTML = items
    .map(
      (item) => `
        <div class="dropdown-item" data-cfg-recent-pick="${escapeHtml(item.key)}" data-cfg-recent-summary="${escapeHtml(item.summary)}">
          <div class="dropdown-item-head">
            <span class="dropdown-key">${escapeHtml(item.key)}</span>
            ${item.issueType ? `<span class="dropdown-tag">${escapeHtml(item.issueType)}</span>` : ''}
            ${item.status ? `<span class="dropdown-tag">${escapeHtml(item.status)}</span>` : ''}
          </div>
          <div class="dropdown-summary">${escapeHtml(item.summary || t('ddNoSummary'))}</div>
        </div>
      `
    )
    .join('');
}


async function detectJiraUrlFromOpenTabs(autoApply = false) {
  const res = await sendRuntimeMessage({ type: 'DETECT_JIRA_CONTEXT' });
  if (!res.ok || !res.baseUrl) {
    if (!autoApply) {
      showToast(t('toastNoJiraTab'), 'error', 3400);
    }
    return false;
  }

  const candidates = Array.isArray(res.candidates) ? res.candidates : [res.baseUrl];
  if (candidates.length > 1) {
    els.detectedUrlCandidates.innerHTML = candidates
      .map(
        (u) => `<button type="button" class="recent-chip" data-pick-jira-url="${escapeHtml(u)}">${escapeHtml(u)}</button>`
      )
      .join('');
    els.detectedUrlCandidates.classList.remove('hidden');
  } else {
    els.detectedUrlCandidates.classList.add('hidden');
  }

  els.cfgBaseUrl.value = res.baseUrl;

  // Prefer browser session cookie auth automatically if no token was configured
  if (!els.cfgToken.value.trim()) {
    els.cfgAuthMode.value = 'cookie';
    updateAuthFieldsVisibility();
  }

  // Automatically test login session & load projects and fields right away
  const connected = await handleTestConnection({
    silent: autoApply,
    autoDetectedUrl: res.baseUrl
  });

  if (!connected && autoApply) {
    // Still save detected baseUrl so user doesn't have to retype it
    state.config.baseUrl = res.baseUrl;
    state.authState = 'unauthenticated';
    await saveConfig();
    updateConnectionBadge();
  }
  return connected;
}

function renderRecentRequirements() {
  if (state.recentReqs.length === 0) {
    els.recentReqsWrap.classList.add('hidden');
    return;
  }
  els.recentReqsWrap.classList.remove('hidden');
  els.recentReqsList.innerHTML = state.recentReqs
    .slice(0, 6)
    .map(
      (r) => `
        <button type="button" class="recent-chip" data-recent-req="${escapeHtml(r.key)}" title="${escapeHtml(r.summary || r.key)}">
          ${escapeHtml(r.key)}
        </button>
      `
    )
    .join('');
}


async function performRequirementSearch(query) {
  if (!state.config.baseUrl) {
    els.reqDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddConfigJiraFirst'))}</div>`;
    els.reqDropdown.classList.remove('hidden');
    return;
  }

  els.reqDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddSearchingReqs'))}</div>`;
  els.reqDropdown.classList.remove('hidden');

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_REQUIREMENTS',
    config: state.config,
    query,
    projectKey: els.projectSelect.value
  });

  if (!res.ok) {
    els.reqDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(res.error || t('ddSearchFailed'))}</div>`;
    return;
  }

  const items = res.items || [];
  if (items.length === 0) {
    els.reqDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddNoReqFound'))}</div>`;
    return;
  }

  els.reqDropdown.innerHTML = items
    .map(
      (item) => `
        <div class="dropdown-item" data-req-pick="${escapeHtml(item.key)}"
             data-req-summary="${escapeHtml(item.summary)}"
             data-req-type="${escapeHtml(item.issueType)}"
             data-req-url="${escapeHtml(item.browseUrl)}">
          <div class="dropdown-item-head">
            <span class="dropdown-key">${escapeHtml(item.key)}</span>
            ${item.issueType ? `<span class="dropdown-tag">${escapeHtml(item.issueType)}</span>` : ''}
            ${item.status ? `<span class="dropdown-tag">${escapeHtml(item.status)}</span>` : ''}
          </div>
          <div class="dropdown-summary">${escapeHtml(item.summary || t('ddNoSummary'))}</div>
        </div>
      `
    )
    .join('');
}


// ==================== Assignee Search ====================
let assigneeTimer = null;

async function performAssigneeSearch(query) {
  if (!state.config.baseUrl || !els.projectSelect.value) {
    els.assigneeDropdown.classList.add('hidden');
    return;
  }

  els.assigneeDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddSearchingUsers'))}</div>`;
  els.assigneeDropdown.classList.remove('hidden');

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_USERS',
    config: state.config,
    projectKey: els.projectSelect.value,
    query
  });

  if (!res.ok || !Array.isArray(res.users) || res.users.length === 0) {
    els.assigneeDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddNoUsersFound'))}</div>`;
    return;
  }

  els.assigneeDropdown.innerHTML = res.users
    .map(
      (u) => `
        <div class="dropdown-item" data-user-account="${escapeHtml(u.accountId)}"
             data-user-name="${escapeHtml(u.name)}"
             data-user-display="${escapeHtml(u.displayName)}">
          <div class="dropdown-summary"><strong>${escapeHtml(u.displayName)}</strong>${u.name ? ` (${escapeHtml(u.name)})` : ''}</div>
          ${u.emailAddress ? `<div class="capture-meta">${escapeHtml(u.emailAddress)}</div>` : ''}
        </div>
      `
    )
    .join('');
}


// ==================== Screenshots & Attachments (Images, Videos, Files) ====================
let attCounter = 1;

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function dataUrlToBlob(dataUrl, fallbackMime = 'image/png') {
  const parts = String(dataUrl || '').split(',');
  if (parts.length < 2) throw new Error(t('errInvalidAttachment'));
  const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = atob(parts[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function detectAttachmentKind(name = '', mimeType = '') {
  const mime = String(mimeType || '').toLowerCase();
  const extMatch = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';
  const imageExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);
  const videoExts = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'ogv', 'flv', 'wmv']);
  const isImage = mime.startsWith('image/') || imageExts.has(ext);
  const isVideo = mime.startsWith('video/') || videoExts.has(ext);
  return { isImage, isVideo };
}

function revokeAttachmentUrl(att) {
  if (att?.isObjectUrl && att.previewUrl) {
    try {
      URL.revokeObjectURL(att.previewUrl);
    } catch {
      // Ignore
    }
  }
}

function clearAllAttachments() {
  for (const att of state.attachments) {
    revokeAttachmentUrl(att);
  }
  state.attachments = [];
  renderAttachments();
}

function createAttachmentEntry(file, customName = '') {
  if (!file) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const mimeType = file.type || 'application/octet-stream';
  let name = customName || file.name || '';
  if (!name) {
    const ext = mimeType.includes('/') ? mimeType.split('/')[1].split(';')[0] : 'bin';
    const prefix = mimeType.startsWith('video/') ? 'video' : mimeType.startsWith('image/') ? 'paste' : 'file';
    name = `${prefix}-${stamp}.${ext}`;
  }

  const { isImage, isVideo } = detectAttachmentKind(name, mimeType);
  const previewUrl = isImage || isVideo ? URL.createObjectURL(file) : '';

  return {
    id: `att_${attCounter++}_${Date.now()}`,
    name,
    mimeType,
    size: file.size || 0,
    file,
    previewUrl,
    isObjectUrl: Boolean(previewUrl),
    isImage,
    isVideo
  };
}

function addAttachmentFromFile(file, customName = '') {
  const entry = createAttachmentEntry(file, customName);
  if (!entry) return null;
  state.attachments.push(entry);
  renderAttachments();
  return entry;
}

function splitFilenameExt(filename = '') {
  const str = String(filename || '').trim();
  const lastDot = str.lastIndexOf('.');
  if (lastDot > 0 && lastDot < str.length - 1 && str.length - lastDot <= 10) {
    return { stem: str.slice(0, lastDot), ext: str.slice(lastDot) };
  }
  return { stem: str, ext: '' };
}

function sanitizeAttachmentStem(raw = '') {
  return String(raw || '')
    .replace(/[\\/:*?"<>|\r\n]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function startInlineAttachmentRename(attId, nameRowEl) {
  const att = state.attachments.find((a) => a.id === attId);
  if (!att || !nameRowEl) return;
  const { stem, ext } = splitFilenameExt(att.name);
  const wrap = document.createElement('div');
  wrap.className = 'att-name-edit-wrap';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'att-name-input';
  input.value = stem;
  input.placeholder = t('attRenamePlaceholder');
  wrap.appendChild(input);

  if (ext) {
    const extSpan = document.createElement('span');
    extSpan.className = 'att-name-ext';
    extSpan.textContent = ext;
    wrap.appendChild(extSpan);
  }

  nameRowEl.replaceWith(wrap);
  input.focus();
  input.select();

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (commit) {
      let cleaned = sanitizeAttachmentStem(input.value);
      if (cleaned) {
        if (ext && cleaned.toLowerCase().endsWith(ext.toLowerCase())) {
          cleaned = cleaned.slice(0, -ext.length).trim();
        }
        const nextName = cleaned ? `${cleaned}${ext}` : att.name;
        if (nextName !== att.name) {
          att.name = nextName;
          showToast(t('toastAttRenamed', { name: nextName }), 'success', 2000);
        }
      }
    }
    renderAttachments();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
}

function renderAttachments() {
  els.attachmentCountBadge.textContent = String(state.attachments.length);
  els.attachmentGrid.innerHTML = state.attachments
    .map((att) => {
      const sizeStr = formatFileSize(att.size);
      let thumbHtml = '<span class="att-file-icon">📄</span>';
      let actionBtnHtml = '<span></span>';

      if (att.isImage) {
        thumbHtml = `<img class="att-thumb" src="${att.previewUrl}" alt="${escapeHtml(att.name)}" />`;
        actionBtnHtml = `<button type="button" class="btn-link" data-att-annotate="${escapeHtml(att.id)}">${escapeHtml(t('attAnnotateBtn'))}</button>`;
      } else if (att.isVideo) {
        thumbHtml = `
          <video class="att-thumb att-video" src="${att.previewUrl}" muted playsinline preload="metadata"></video>
          <span class="att-badge">${escapeHtml(t('attVideoBadge'))}</span>
        `;
        actionBtnHtml = `<button type="button" class="btn-link" data-att-preview-video="${escapeHtml(att.id)}">${escapeHtml(t('attPreviewBtn'))}</button>`;
      }

      const failedBadgeHtml = att.uploadError
        ? `<span class="att-badge att-badge--error" title="${escapeHtml(att.uploadError)}">${escapeHtml(t('attFailedBadge'))}</span>`
        : '';
      const retryBtnHtml = att.failedIssueKey
        ? `<button type="button" class="btn-link" data-att-retry="${escapeHtml(att.id)}" title="${escapeHtml(att.uploadError || '')}">${escapeHtml(t('attRetryBtn'))}</button>`
        : '';

      return `
        <div class="att-card${att.uploadError ? ' att-card--failed' : ''}">
          <div class="att-thumb-wrap">
            ${thumbHtml}
            ${failedBadgeHtml}
            ${sizeStr ? `<span class="att-size">${escapeHtml(sizeStr)}</span>` : ''}
          </div>
          <div class="att-foot">
            <div class="att-name-row" data-att-rename="${escapeHtml(att.id)}" title="${escapeHtml(att.uploadError ? `${att.name} — ${att.uploadError}` : `${att.name} (${t('attRenameTitle')})`)}">
              <span class="att-name">${escapeHtml(att.name)}</span>
              <span class="att-name-edit-icon" aria-hidden="true">✎</span>
            </div>
            <div class="att-btns">
              ${actionBtnHtml}
              ${retryBtnHtml}
              <button type="button" class="btn-link" data-att-download="${escapeHtml(att.id)}">${escapeHtml(t('attDownloadBtn'))}</button>
              <button type="button" class="btn-link btn-link--muted" data-att-remove="${escapeHtml(att.id)}">${escapeHtml(t('attRemoveBtn'))}</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}


async function captureCurrentTabScreenshot() {
  const tab = await getActiveTab();
  els.captureScreenshotBtn.disabled = true;
  const res = await sendRuntimeMessage({
    type: 'CAPTURE_SCREENSHOT',
    windowId: tab?.windowId
  });
  els.captureScreenshotBtn.disabled = false;

  if (!res.ok) {
    showToast(res.error || t('toastScreenshotFailed'), 'error', 3200);
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const blob = dataUrlToBlob(res.dataUrl, 'image/png');
  addAttachmentFromFile(blob, `screenshot-${stamp}.png`);
  showToast(t('toastScreenshotCaptured'), 'success');
}

// ==================== Built-in Screen Recording ====================
const screenRec = {
  active: false,
  stream: null,
  recorder: null,
  chunks: [],
  bytes: 0,
  startedAt: 0,
  timer: null,
  mimeType: '',
  ext: 'webm'
};

function pickSupportedVideoMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' }
  ];
  for (const item of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(item.mimeType)) return item;
    } catch {
      // Try next codec
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function formatRecordingDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function updateRecordButtonUI() {
  if (!els.recordScreenBtn) return;
  if (!screenRec.active) {
    els.recordScreenBtn.classList.remove('is-recording');
    els.recordScreenBtn.textContent = t('recordScreenBtn');
    els.recordScreenMonitorBtn?.classList.remove('hidden');
    return;
  }
  const time = formatRecordingDuration(Date.now() - screenRec.startedAt);
  const size = formatFileSize(screenRec.bytes) || '0 B';
  els.recordScreenBtn.classList.add('is-recording');
  els.recordScreenBtn.textContent = t('stopRecordingBtn', { time, size });
  els.recordScreenMonitorBtn?.classList.add('hidden');
}

function cleanupScreenRecorderState() {
  clearInterval(screenRec.timer);
  screenRec.timer = null;
  if (screenRec.stream) {
    screenRec.stream.getTracks().forEach((tr) => {
      try {
        tr.stop();
      } catch {
        // Ignore
      }
    });
  }
  screenRec.active = false;
  screenRec.stream = null;
  screenRec.recorder = null;
  screenRec.chunks = [];
  screenRec.bytes = 0;
  screenRec.startedAt = 0;
  updateRecordButtonUI();
}

function stopScreenRecording() {
  if (!screenRec.active) return;
  if (screenRec.recorder && screenRec.recorder.state !== 'inactive') {
    try {
      screenRec.recorder.stop();
    } catch {
      cleanupScreenRecorderState();
    }
  } else {
    cleanupScreenRecorderState();
  }
}

async function acquireDisplayMediaStream(preferSurface = 'monitor') {
  return navigator.mediaDevices.getDisplayMedia({
    video: {
      displaySurface: preferSurface,
      frameRate: { ideal: 24, max: 30 }
    },
    audio: false
  });
}

async function acquireCurrentTabStream() {
  const tab = await getActiveTab();
  if (!tab?.id) throw new Error('No active tab');
  const res = await sendRuntimeMessage({
    type: 'GET_TAB_CAPTURE_STREAM_ID',
    tabId: tab.id
  });
  if (!res?.ok || !res.streamId) {
    throw new Error(res?.error || 'tabCapture failed');
  }
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: res.streamId,
        maxFrameRate: 30
      }
    }
  });
}

async function startScreenRecording(mode = 'tab') {
  if (screenRec.active) {
    stopScreenRecording();
    return;
  }
  if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
    showToast(t('toastRecordingUnsupported'), 'error');
    return;
  }

  let stream;
  if (mode === 'tab') {
    try {
      stream = await acquireCurrentTabStream();
    } catch {
      // Fallback gracefully to Entire Screen picker if Chrome activeTab isn't invoked on a newly switched tab
      try {
        showToast(t('toastRecordingTabFallback'), 'info', 2600);
        stream = await acquireDisplayMediaStream('monitor');
      } catch (err) {
        if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
          showToast(t('toastRecordingCancelled'), 'info', 2000);
        } else {
          showToast(t('toastRecordingFailed', { err: err?.message || String(err) }), 'error', 3600);
        }
        return;
      }
    }
  } else {
    try {
      stream = await acquireDisplayMediaStream('monitor');
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
        showToast(t('toastRecordingCancelled'), 'info', 2000);
      } else {
        showToast(t('toastRecordingFailed', { err: err?.message || String(err) }), 'error', 3600);
      }
      return;
    }
  }

  const picked = pickSupportedVideoMimeType() || { mimeType: '', ext: 'webm' };
  const options = { videoBitsPerSecond: 1800000 };
  if (picked.mimeType) options.mimeType = picked.mimeType;

  let recorder;
  try {
    recorder = new MediaRecorder(stream, options);
  } catch {
    try {
      recorder = new MediaRecorder(stream);
    } catch (err) {
      stream.getTracks().forEach((tr) => tr.stop());
      showToast(t('toastRecordingFailed', { err: err?.message || String(err) }), 'error', 3600);
      return;
    }
  }

  screenRec.active = true;
  screenRec.stream = stream;
  screenRec.recorder = recorder;
  screenRec.chunks = [];
  screenRec.bytes = 0;
  screenRec.startedAt = Date.now();
  screenRec.mimeType = recorder.mimeType || picked.mimeType || 'video/webm';
  screenRec.ext = screenRec.mimeType.includes('mp4') ? 'mp4' : 'webm';

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      screenRec.chunks.push(ev.data);
      screenRec.bytes += ev.data.size;
      updateRecordButtonUI();
    }
  };

  recorder.onstop = () => {
    const chunks = screenRec.chunks.slice();
    const mimeType = screenRec.mimeType || 'video/webm';
    const ext = screenRec.ext || 'webm';
    cleanupScreenRecorderState();

    if (chunks.length === 0) return;
    const blob = new Blob(chunks, { type: mimeType });
    if (blob.size === 0) return;

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = new File([blob], `recording-${stamp}.${ext}`, { type: mimeType });
    addAttachmentFromFile(file, file.name);
    showToast(t('toastRecordingSaved', { name: file.name, size: formatFileSize(file.size) }), 'success', 3200);
  };

  recorder.onerror = (ev) => {
    const msg = ev?.error?.message || 'Recorder error';
    cleanupScreenRecorderState();
    showToast(t('toastRecordingFailed', { err: msg }), 'error', 3600);
  };

  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.addEventListener('ended', () => {
      if (screenRec.active) stopScreenRecording();
    });
  }

  try {
    recorder.start(1000);
  } catch (err) {
    cleanupScreenRecorderState();
    showToast(t('toastRecordingFailed', { err: err?.message || String(err) }), 'error', 3600);
    return;
  }

  updateRecordButtonUI();
  screenRec.timer = setInterval(updateRecordButtonUI, 500);
  showToast(t('toastRecordingStarted'), 'info', 3000);
}

function openVideoPreview(attId) {
  const att = state.attachments.find((a) => a.id === attId && a.isVideo);
  if (!att) return;
  els.videoPreviewTitle.textContent = `${att.name}${att.size ? ` (${formatFileSize(att.size)})` : ''}`;
  els.videoPreviewPlayer.src = att.previewUrl;
  els.videoPreviewModal.classList.remove('hidden');
  els.videoPreviewPlayer.play().catch(() => {});
}

function closeVideoPreview() {
  els.videoPreviewPlayer.pause();
  els.videoPreviewPlayer.removeAttribute('src');
  els.videoPreviewPlayer.load();
  els.videoPreviewModal.classList.add('hidden');
}

// ==================== Screenshot Annotator ====================
const annotator = {
  attId: null,
  tool: 'rect', // 'rect' | 'pen'
  baseImage: null,
  shapes: [],
  drawing: false,
  currentShape: null
};

function openAnnotator(attId) {
  const att = state.attachments.find((a) => a.id === attId);
  if (!att || !att.isImage) return;

  annotator.attId = attId;
  annotator.shapes = [];
  annotator.drawing = false;
  annotator.currentShape = null;

  const img = new Image();
  img.onload = () => {
    annotator.baseImage = img;
    const canvas = els.annotatorCanvas;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    redrawAnnotator();
    els.annotatorModal.classList.remove('hidden');
  };
  img.src = att.previewUrl;
}

function redrawAnnotator() {
  const canvas = els.annotatorCanvas;
  const ctx = canvas.getContext('2d');
  if (!annotator.baseImage) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(annotator.baseImage, 0, 0);

  const lineWidth = Math.max(3, Math.round(canvas.width / 260));
  ctx.strokeStyle = '#ff2a2a';
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const list = annotator.currentShape
    ? [...annotator.shapes, annotator.currentShape]
    : annotator.shapes;

  for (const shape of list) {
    if (shape.type === 'rect') {
      ctx.strokeRect(shape.x, shape.y, shape.w, shape.h);
    } else if (shape.type === 'pen' && shape.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(shape.points[0].x, shape.points[0].y);
      for (let i = 1; i < shape.points.length; i++) {
        ctx.lineTo(shape.points[i].x, shape.points[i].y);
      }
      ctx.stroke();
    }
  }
}

function getCanvasPoint(evt) {
  const rect = els.annotatorCanvas.getBoundingClientRect();
  const scaleX = els.annotatorCanvas.width / rect.width;
  const scaleY = els.annotatorCanvas.height / rect.height;
  return {
    x: (evt.clientX - rect.left) * scaleX,
    y: (evt.clientY - rect.top) * scaleY
  };
}

function setAnnotatorTool(tool) {
  annotator.tool = tool;
  els.toolRectBtn.className = `btn btn-xs ${tool === 'rect' ? 'btn-primary' : 'btn-outline'}`;
  els.toolPenBtn.className = `btn btn-xs ${tool === 'pen' ? 'btn-primary' : 'btn-outline'}`;
}

// ==================== Submit Bug ====================
async function submitBug() {
  if (state.submitting) return;

  if (!state.config.baseUrl) {
    showToast(t('toastConfigJiraBeforeSubmit'), 'error', 3200);
    switchTab('settings');
    return;
  }

  const projectKey = els.projectSelect.value;
  const summary = els.summaryInput.value.trim();

  if (!projectKey) {
    showToast(t('toastSelectProjectFirst'), 'error');
    return;
  }
  if (!summary) {
    showToast(t('toastEnterSummary'), 'error');
    els.summaryInput.focus();
    return;
  }

  const missingDyn = validateDynamicRequiredFields();
  if (missingDyn.length > 0) {
    showToast(t('toastFillRequired', { fields: missingDyn.join(', ') }), 'error', 3600);
    els.requiredFieldsCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const selectedIssueTypeOpt = els.issueTypeSelect.selectedOptions[0];
  const selectedPriorityOpt = els.prioritySelect.selectedOptions[0];
  const labels = els.labelsInput.value
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const selectedLogs = els.includeLogsCheck.checked ? getSelectedLogsForSubmit() : [];
  const selectedNetwork = els.includeNetworkCheck.checked ? getSelectedNetworkForSubmit() : [];

  // Only submit dynamic fields that are actually visible in the form
  const visibleFields = getVisibleDynamicFields();
  const filteredDynamicFields = {};
  for (const field of visibleFields) {
    const val = state.dynamicFieldValues[field.fieldId];
    if (val !== undefined && val !== '' && !(Array.isArray(val) && val.length === 0)) {
      filteredDynamicFields[field.fieldId] = val;
    }
  }

  const bugTemplate = readBugTemplateFromForm();
  const attachmentNames = state.attachments.map((a) => a.name).filter(Boolean);

  if (state.descriptionMode === 'template') {
    saveTemplateMemory();
  }

  const payload = {
    projectKey,
    issueTypeId: /^\d+$/.test(els.issueTypeSelect.value) ? els.issueTypeSelect.value : '',
    issueTypeName: selectedIssueTypeOpt?.dataset?.name || selectedIssueTypeOpt?.textContent || 'Bug',
    priorityId: /^\d+$/.test(els.prioritySelect.value) ? els.prioritySelect.value : '',
    priorityName: selectedPriorityOpt?.dataset?.name || '',
    summary,
    descriptionMode: state.descriptionMode,
    bugTemplate: state.descriptionMode === 'template' ? bugTemplate : null,
    description: els.descriptionInput.value,
    bugHandlingGuidelines:
      els.includeGuidelinesCheck?.checked && els.bugGuidelinesInput?.value.trim()
        ? els.bugGuidelinesInput.value.trim()
        : '',
    attachmentNames,
    assignee: state.selectedAssignee,
    labels,
    dynamicFields: filteredDynamicFields,
    dynamicFieldMetas: visibleFields,
    includeEnv: state.descriptionMode === 'raw' ? els.includeEnvCheck.checked : false,
    env: state.pageEnv,
    includeLogs: els.includeLogsCheck.checked,
    logs: selectedLogs,
    includeNetwork: els.includeNetworkCheck.checked,
    network: selectedNetwork,
    attachFullLogFile: els.attachFullLogCheck.checked,
    linkedRequirements: state.linkedRequirements,
    linkTypeName: els.linkTypeSelect.value || state.config.defaultLinkTypeName || 'Relates',
    linkDirection: state.config.linkDirection || 'inward',
    // Attachments are uploaded directly as raw File/Blob from sidepanel to support large videos
    attachments: []
  };

  els.submitErrorCard.classList.add('hidden');
  state.submitting = true;
  els.submitBugBtn.disabled = true;
  els.submitBugBtn.textContent = t('creatingBugBtn');

  const res = await sendRuntimeMessage({
    type: 'JIRA_SUBMIT_BUG',
    config: state.config,
    payload
  });

  if (!res.ok) {
    state.submitting = false;
    els.submitBugBtn.disabled = false;
    els.submitBugBtn.textContent = t('createBugBtn');

    if (res.debugRequestBody) {
      console.warn('[JiraBugHelper] Failed POST /issue payload:', res.debugRequestBody);
      els.copyDebugPayloadBtn.dataset.debugJson = JSON.stringify(res.debugRequestBody, null, 2);
      els.copyDebugPayloadBtn.classList.remove('hidden');
    } else {
      els.copyDebugPayloadBtn.classList.add('hidden');
    }

    els.submitErrorMsg.textContent = res.error || t('toastCreateFailed');
    els.submitErrorCard.classList.remove('hidden');

    const issueLinksErr = res.errorFields?.issuelinks || res.errorFields?.issuelink;
    const learned = learnRequiredFieldsFromJiraError(res.errorFields);

    if (issueLinksErr && !learned) {
      els.reqSearchInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      els.reqSearchInput.focus();
      showToast(t('toastLinkReqFirst', { err: issueLinksErr }), 'error', 5000);
    } else if (learned) {
      showToast(t('toastExtraRequiredLearned'), 'error', 4500);
    } else {
      els.submitErrorCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      showToast(res.error || t('toastCreateFailed'), 'error', 4500);
    }
    return;
  }

  // Upload screenshots, videos, and local files directly as raw File/Blob (no Base64 or IPC limit)
  const issue = res.issue;
  const attachmentResults = Array.isArray(res.attachments) ? [...res.attachments] : [];
  const warnings = Array.isArray(res.warnings) ? [...res.warnings] : [];
  const pendingAttachments = state.attachments.slice();

  const failedAttachmentIds = new Set();
  for (let i = 0; i < pendingAttachments.length; i++) {
    const att = pendingAttachments[i];
    els.submitBugBtn.textContent = t('uploadingAttBtn', { i: i + 1, total: pendingAttachments.length });
    try {
      await uploadAttachment(state.config, issue.key, att.file, att.name);
      delete att.uploadError;
      delete att.failedIssueKey;
      attachmentResults.push({ ok: true, name: att.name });
    } catch (err) {
      failedAttachmentIds.add(att.id);
      att.uploadError = err.message;
      att.failedIssueKey = issue.key;
      attachmentResults.push({ ok: false, name: att.name, error: err.message });
      warnings.push(t('toastUploadAttFailed', { name: att.name, err: err.message }));
    }
  }

  state.submitting = false;
  els.submitBugBtn.disabled = false;
  els.submitBugBtn.textContent = t('createBugBtn');

  // Show result banner
  els.resultIssueLink.textContent = issue.key;
  els.resultIssueLink.href = issue.browseUrl;
  els.resultIssueLink.dataset.key = issue.key;
  els.resultIssueLink.dataset.url = issue.browseUrl;

  const okLinks = (res.links || []).filter((l) => l.ok).map((l) => l.requirementKey);
  const okAtts = attachmentResults.filter((a) => a.ok).length;
  const metaParts = [t('resultMetaProject', { key: projectKey })];
  if (okLinks.length > 0) metaParts.push(t('resultMetaLinked', { keys: okLinks.join(', ') }));
  if (okAtts > 0) metaParts.push(t('resultMetaAtts', { n: okAtts }));
  els.resultSummaryMeta.textContent = metaParts.join(' · ');

  if (warnings.length > 0) {
    els.resultWarnings.innerHTML = warnings.map((w) => `<div>⚠ ${escapeHtml(w)}</div>`).join('');
    els.resultWarnings.classList.remove('hidden');
  } else {
    els.resultWarnings.classList.add('hidden');
  }

  els.submitResultCard.classList.remove('hidden');
  els.submitResultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  // Save to history & recent requirements (with snapshot of Basic Info, Bug Fields & Description for Clone Bug)
  const cloneData = {
    projectKey,
    issueTypeId: payload.issueTypeId,
    issueTypeName: payload.issueTypeName,
    priorityId: payload.priorityId,
    priorityName: payload.priorityName,
    summary,
    linkedRequirements: (state.linkedRequirements || []).map((r) => ({
      key: r.key,
      summary: r.summary || '',
      issueType: r.issueType || '',
      status: state.linkedReqDetailsMap[r.key]?.status || r.status || '',
      browseUrl: r.browseUrl || ''
    })),
    linkTypeName: payload.linkTypeName,
    assignee: state.selectedAssignee ? { ...state.selectedAssignee } : null,
    labels: [...labels],
    dynamicFields: JSON.parse(JSON.stringify(filteredDynamicFields || {})),
    descriptionMode: state.descriptionMode,
    bugTemplate: state.descriptionMode === 'template' ? { ...bugTemplate } : null,
    description: state.descriptionMode === 'raw' ? els.descriptionInput.value : '',
    includeEnv: payload.includeEnv
  };

  const record = {
    key: issue.key,
    browseUrl: issue.browseUrl,
    summary,
    projectKey,
    linkedRequirements: okLinks,
    attachmentCount: okAtts,
    createdAt: new Date().toISOString(),
    cloneData
  };
  state.lastSubmittedRecord = record;
  state.history = [record, ...state.history].slice(0, 50);

  for (const req of state.linkedRequirements) {
    state.recentReqs = [
      { key: req.key, summary: req.summary },
      ...state.recentReqs.filter((r) => r.key !== req.key)
    ].slice(0, 8);
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.HISTORY]: state.history,
    [STORAGE_KEYS.RECENT_REQS]: state.recentReqs
  });
  await clearDraft();

  renderHistory();
  renderRecentRequirements();

  // Reset core inputs for next bug while keeping project, account/tenant memory & recent context
  els.summaryInput.value = '';
  els.descriptionInput.value = '';
  els.tplBusinessDataInput.value = '';
  els.tplModuleInput.value = '';
  els.tplPageUrlInput.value = '';
  els.tplStepsInput.value = '';
  els.tplActualInput.value = '';
  els.tplExpectedInput.value = '';
  state.diagnosticGroups = [createDiagnosticGroup()];
  els.tplEvidenceInput.value = '';
  renderDiagnosticGroups();
  autoResizeAllTemplateTextareas();
  state.dynamicManualEdited.clear();
  state.selectedSuccessNetIds.clear();
  state.manualNetwork = [];
  renderNetworkSection();
  syncTemplateAndDynamicEnvFromCapture(false);
  if (failedAttachmentIds.size > 0) {
    const kept = [];
    for (const att of state.attachments) {
      if (failedAttachmentIds.has(att.id)) {
        kept.push(att);
      } else {
        revokeAttachmentUrl(att);
      }
    }
    state.attachments = kept;
    renderAttachments();
    showToast(t('toastBugCreatedAttKept', { key: issue.key, n: failedAttachmentIds.size }), 'info', 4500);
  } else {
    clearAllAttachments();
    showToast(t('toastBugCreated', { key: issue.key }), 'success');
  }
}

// ==================== Clone Bug (Basic Info + Bug Fields + Description only) ====================
function cleanClonedFieldValue(val) {
  const s = String(val || '').trim();
  return s === '-' ? '' : s;
}

function parseTemplateFromJiraDescription(rawDesc) {
  let text = '';
  if (typeof rawDesc === 'string') {
    text = rawDesc;
  } else if (rawDesc && typeof rawDesc === 'object' && rawDesc.type === 'doc') {
    text = extractPlainTextFromAdf(rawDesc);
  }
  text = String(text || '').replace(/\r\n/g, '\n');
  if (!text.trim()) {
    return { descriptionMode: 'template', bugTemplate: null, description: '' };
  }

  // Strip diagnostic sections (Console Logs / Network Data) so they are never cloned
  const diagIdx = text.search(/\n?h[23]\.\s*(?:控制台信息|接口数据|Console Logs|Network Requests)/i);
  let body = (diagIdx >= 0 ? text.slice(0, diagIdx) : text).trim();
  // Strip prepended Bug Handling Guidelines section/panel so cloned bugs stay clean
  body = body
    .replace(/^\{panel:title=[^}]*Bug Handling Guidelines[^}]*\}\s*[\s\S]*?\{panel\}\s*/i, '')
    .replace(/^(?:h[23]\.\s*)?(?:0\.\s*)?Bug Handling Guidelines[^\n]*\n[\s\S]*?(?:\n-{3,}\s*|\n(?=h[23]\.\s*(?:1\.\s*Environment|Bug\s*描述)|1\.\s*Environment))/i, '')
    .trim();

  const isTemplate =
    /OS\s*&\s*Browser\s*Version/i.test(body) ||
    /App\s*Name,\s*Version\s*&\s*Build/i.test(body) ||
    /Device\s*&\s*OS\s*Version/i.test(body) ||
    /Steps\s*to\s*Reproduce/i.test(body) ||
    /Actual\s*Result/i.test(body);

  if (!isTemplate) {
    const cleanedRaw = body.replace(/^h3\.\s*Bug\s*描述\s*\n+/i, '').trim();
    return { descriptionMode: 'raw', bugTemplate: null, description: cleanedRaw };
  }

  const labelTail = '(?:[^:\\n]|\\{color:[^}]+\\})*:\\s*(.*)$';
  const fieldDefs = [
    { key: 'osBrowser', re: new RegExp(`^OS\\s*&\\s*Browser\\s*Version${labelTail}`, 'i') },
    { key: 'appVersion', re: new RegExp(`^App\\s*Name,\\s*Version\\s*&\\s*Build${labelTail}`, 'i') },
    { key: 'deviceOs', re: new RegExp(`^Device\\s*&\\s*OS\\s*Version${labelTail}`, 'i') },
    { key: 'browserWebView', re: new RegExp(`^Browser\\s*/\\s*WebView\\s*&\\s*Version${labelTail}`, 'i') },
    { key: 'accountInfo', re: new RegExp(`^Account\\s*Information${labelTail}`, 'i') },
    { key: 'tenantInfo', re: new RegExp(`^Tenant\\s*Information${labelTail}`, 'i') },
    { key: 'businessData', re: new RegExp(`^Business\\s*Data(?:\\s*/\\s*Reference\\s*IDs)?${labelTail}`, 'i') },
    { key: 'moduleScenario', re: new RegExp(`^Module\\s*or\\s*Business\\s*Scenario${labelTail}`, 'i') },
    { key: 'affectedPageUrl', re: new RegExp(`^(?:Affected\\s*)?Page\\s*URL${labelTail}`, 'i') },
    { key: 'stepsToReproduce', re: new RegExp(`^Steps\\s*to\\s*Reproduce${labelTail}`, 'i') },
    { key: 'actualResult', re: new RegExp(`^Actual\\s*Result${labelTail}`, 'i') },
    { key: 'expectedResult', re: new RegExp(`^Expected\\s*Result${labelTail}`, 'i') },
    { key: 'traceId', re: new RegExp(`^Trace\\s*ID${labelTail}`, 'i') },
    { key: 'apiCurl', re: new RegExp(`^API\\s*cURL${labelTail}`, 'i') },
    { key: 'evidence', re: new RegExp(`^(?:Screenshot\\s*/\\s*Video\\s*/\\s*Log|Evidence)${labelTail}`, 'i') }
  ];

  const tpl = {
    osBrowser: '',
    appVersion: '',
    deviceOs: '',
    browserWebView: '',
    accountInfo: '',
    tenantInfo: '',
    businessData: '',
    moduleScenario: '',
    affectedPageUrl: '',
    stepsToReproduce: '',
    actualResult: '',
    expectedResult: '',
    traceId: '',
    apiCurl: '',
    evidence: ''
  };

  let activeKey = '';
  const buckets = {};
  for (const line of body.split('\n')) {
    if (/^h[1-6]\.\s*/i.test(line.trim())) {
      activeKey = '';
      continue;
    }
    let matched = false;
    for (const def of fieldDefs) {
      const m = line.match(def.re);
      if (m) {
        activeKey = def.key;
        buckets[activeKey] = [];
        if (m[1] !== undefined && m[1].trim() !== '') {
          buckets[activeKey].push(m[1].trim());
        }
        matched = true;
        break;
      }
    }
    if (!matched && activeKey) {
      buckets[activeKey].push(line);
    }
  }

  for (const def of fieldDefs) {
    const rawLines = buckets[def.key] || [];
    let joined = rawLines.join('\n').trim();
    if (def.key === 'stepsToReproduce') {
      const stepLines = joined
        .split('\n')
        .map((l) => l.replace(/^\s*(?:#|\d+[.)、])\s*/, '').trim())
        .filter((l) => l && l !== '-');
      joined = stepLines.join('\n');
    } else if (def.key === 'apiCurl') {
      joined = joined
        .replace(/^\{code(?::[^}]*)?\}\s*/i, '')
        .replace(/\s*\{code\}\s*$/i, '')
        .trim();
    } else if (def.key === 'evidence') {
      // Remove auto-appended attachment notes since attachments are not copied
      joined = joined
        .replace(/\n?附件\s*[:：][^\n]*$/i, '')
        .replace(/^见附件\s*[:：][^\n]*$/i, '')
        .trim();
    }
    tpl[def.key] = cleanClonedFieldValue(joined);
  }

  return { descriptionMode: 'template', bugTemplate: tpl, description: '' };
}

function buildCloneDataFromJiraIssue(issue, fallbackRecord = null) {
  const fields = issue?.fields || {};
  const projectKey = String(fields.project?.key || fallbackRecord?.projectKey || (issue?.key || '').split('-')[0] || '');
  const issueTypeId = String(fields.issuetype?.id || '');
  const issueTypeName = String(fields.issuetype?.name || 'Bug');
  const priorityId = String(fields.priority?.id || '');
  const priorityName = String(fields.priority?.name || '');
  const summary = String(fields.summary || fallbackRecord?.summary || '');
  const labels = Array.isArray(fields.labels) ? fields.labels.map((s) => String(s || '').trim()).filter(Boolean) : [];

  const assigneeObj = fields.assignee
    ? {
        accountId: fields.assignee.accountId || '',
        name: fields.assignee.name || fields.assignee.key || '',
        displayName: fields.assignee.displayName || fields.assignee.name || ''
      }
    : null;

  const linkedMap = new Map();
  let linkTypeName = '';
  if (Array.isArray(fields.issuelinks)) {
    for (const link of fields.issuelinks) {
      const target = link.inwardIssue || link.outwardIssue;
      if (target?.key && !linkedMap.has(target.key)) {
        if (!linkTypeName && link.type?.name) linkTypeName = link.type.name;
        linkedMap.set(target.key, {
          key: target.key,
          summary: target.fields?.summary || '',
          issueType: target.fields?.issuetype?.name || '',
          status: target.fields?.status?.name || '',
          browseUrl: state.config.baseUrl ? `${state.config.baseUrl}/browse/${target.key}` : ''
        });
      }
    }
  }
  if (linkedMap.size === 0 && Array.isArray(fallbackRecord?.linkedRequirements)) {
    for (const reqKey of fallbackRecord.linkedRequirements) {
      if (reqKey && !linkedMap.has(reqKey)) {
        linkedMap.set(reqKey, { key: reqKey, summary: '', issueType: '', status: '', browseUrl: '' });
      }
    }
  }

  const parsedDesc = parseTemplateFromJiraDescription(fields.description);

  return {
    projectKey,
    issueTypeId,
    issueTypeName,
    priorityId,
    priorityName,
    summary,
    linkedRequirements: Array.from(linkedMap.values()),
    linkTypeName,
    assignee: assigneeObj,
    labels,
    dynamicFields: null, // Will be extracted from _rawJiraIssue once project create fields are loaded
    _rawJiraIssue: issue,
    descriptionMode: parsedDesc.descriptionMode,
    bugTemplate: parsedDesc.bugTemplate,
    description: parsedDesc.description,
    includeEnv: false
  };
}

async function cloneBugRecordToForm(record) {
  if (!record) return;
  const sourceKey = record.key || '';
  let cloneData = record.cloneData ? JSON.parse(JSON.stringify(record.cloneData)) : null;

  // Fallback for older history items created before clone snapshots: fetch live from Jira
  if (!cloneData && sourceKey) {
    if (!state.config.baseUrl) {
      showToast(t('toastConfigJiraBeforeSubmit'), 'error', 3200);
      return;
    }
    showToast(t('toastCloningBug', { key: sourceKey }), 'info', 2000);
    const res = await sendRuntimeMessage({
      type: 'JIRA_GET_ISSUE_DETAILS',
      config: state.config,
      issueKey: sourceKey
    });
    if (!res.ok || !res.issue) {
      showToast(t('toastCloneBugFailed', { key: sourceKey, err: res.error || t('unknownError') }), 'error', 3600);
      return;
    }
    cloneData = buildCloneDataFromJiraIssue(res.issue, record);
  }

  if (!cloneData) return;

  // Switch to Report Bug tab
  switchTab('bug');

  // 1. Ensure Project & Issue Type metadata are loaded
  const targetProject = cloneData.projectKey || els.projectSelect.value;
  if (targetProject && state.projects.some((p) => p.key === targetProject)) {
    const needProjectReload = els.projectSelect.value !== targetProject || state.allCreateFields.length === 0;
    els.projectSelect.value = targetProject;
    if (needProjectReload) {
      await loadProjectMeta(targetProject, true);
    }
  }

  if (cloneData.issueTypeId || cloneData.issueTypeName) {
    const opts = Array.from(els.issueTypeSelect.options || []);
    const matchedType =
      (cloneData.issueTypeId && opts.find((o) => o.value === cloneData.issueTypeId)) ||
      (cloneData.issueTypeName &&
        opts.find((o) => (o.dataset?.name || o.textContent || '').toLowerCase() === cloneData.issueTypeName.toLowerCase()));
    if (matchedType && els.issueTypeSelect.value !== matchedType.value) {
      els.issueTypeSelect.value = matchedType.value;
      await loadCreateFields(els.projectSelect.value, matchedType.value);
    }
  }

  // 2. Apply Bug Basic Info (Priority, Summary, Link Issues, Assignee, Labels)
  if (cloneData.priorityId || cloneData.priorityName) {
    const pOpts = Array.from(els.prioritySelect.options || []);
    const matchedP =
      (cloneData.priorityId && pOpts.find((o) => o.value === cloneData.priorityId)) ||
      (cloneData.priorityName &&
        pOpts.find((o) => (o.dataset?.name || o.textContent || '').toLowerCase() === cloneData.priorityName.toLowerCase()));
    if (matchedP) els.prioritySelect.value = matchedP.value;
  }

  els.summaryInput.value = cloneData.summary || '';
  els.labelsInput.value = Array.isArray(cloneData.labels) ? cloneData.labels.join(', ') : '';

  if (cloneData.linkTypeName) {
    const lOpts = Array.from(els.linkTypeSelect.options || []);
    const matchedL = lOpts.find((o) => o.value.toLowerCase() === cloneData.linkTypeName.toLowerCase());
    if (matchedL) els.linkTypeSelect.value = matchedL.value;
  }

  const clonedLinks = Array.isArray(cloneData.linkedRequirements) ? cloneData.linkedRequirements : [];
  state.linkedRequirements = clonedLinks.map((r) => ({
    key: r.key,
    summary: r.summary || '',
    issueType: r.issueType || '',
    status: r.status || '',
    browseUrl: r.browseUrl || ''
  }));
  state.primaryReqKey = state.linkedRequirements[0]?.key || '';
  renderLinkedRequirements();
  setSelectedAssignee(cloneData.assignee || null);

  // Quietly fetch linked requirement details for dev suggestions & status badge (without overwriting cloned fields)
  if (state.primaryReqKey && !state.linkedReqDetailsMap[state.primaryReqKey] && state.config.baseUrl) {
    const reqKeyForMeta = state.primaryReqKey;
    sendRuntimeMessage({
      type: 'JIRA_GET_ISSUE_DETAILS',
      config: state.config,
      issueKey: reqKeyForMeta
    }).then((r) => {
      if (r?.ok && r.issue) {
        state.linkedReqDetailsMap[reqKeyForMeta] = r.issue;
        renderLinkedRequirements();
        renderReqDevSuggestions();
        updateEnvMismatchAlert();
      }
    });
  } else {
    renderReqDevSuggestions();
  }

  // 3. Apply Bug Fields (对应 Jira 表单字段)
  if (state.allCreateFields.length > 0) {
    let dynamicToApply = cloneData.dynamicFields;
    if (!dynamicToApply && cloneData._rawJiraIssue) {
      dynamicToApply = {};
      for (const field of getPrimaryVisibleFields()) {
        const extracted = extractValueFromRequirement(field, cloneData._rawJiraIssue);
        if (extracted !== undefined && extracted !== '' && !(Array.isArray(extracted) && extracted.length === 0)) {
          dynamicToApply[field.fieldId] = extracted;
        }
      }
    }

    const primaryIds = new Set(getPrimaryVisibleFields().map((f) => f.fieldId));
    state.dynamicManualEdited.clear();
    state.fieldSourceMap = {};

    // Start from clean values for all fields, then overlay cloned dynamicFields
    for (const field of state.allCreateFields) {
      if (field.schemaType === 'array') state.dynamicFieldValues[field.fieldId] = [];
      else if (/cascadingselect/i.test(field.schemaCustom || '')) state.dynamicFieldValues[field.fieldId] = { parentId: '', childId: '' };
      else state.dynamicFieldValues[field.fieldId] = '';
    }

    if (dynamicToApply && typeof dynamicToApply === 'object') {
      let hasOptionalCloned = false;
      for (const [fid, val] of Object.entries(dynamicToApply)) {
        const fieldMeta = state.allCreateFields.find((f) => f.fieldId === fid);
        if (!fieldMeta) continue;
        state.dynamicFieldValues[fid] = Array.isArray(val) ? [...val] : val && typeof val === 'object' ? { ...val } : val;
        state.dynamicManualEdited.add(fid);
        if (sourceKey) {
          state.fieldSourceMap[fid] = t('sourceCloned', { key: sourceKey });
        }
        if (!primaryIds.has(fid)) hasOptionalCloned = true;
      }
      if (hasOptionalCloned) state.showOptionalFields = true;
    }

    renderRequiredFields();
    saveCurrentFieldMemory();
  }

  // 4. Apply Bug Description (模板字段 / 自由文本)
  const descMode = cloneData.descriptionMode === 'raw' ? 'raw' : 'template';
  setDescriptionMode(descMode, false);
  if (descMode === 'template' && cloneData.bugTemplate) {
    const tpl = cloneData.bugTemplate;
    els.tplOsBrowserInput.value = tpl.osBrowser || '';
    els.tplAppVersionInput.value = tpl.appVersion || '';
    els.tplDeviceOsInput.value = tpl.deviceOs || '';
    els.tplBrowserWebViewInput.value = tpl.browserWebView || '';
    els.tplAccountInput.value = tpl.accountInfo || '';
    els.tplTenantInput.value = tpl.tenantInfo || '';
    els.tplBusinessDataInput.value = tpl.businessData || '';
    els.tplModuleInput.value = tpl.moduleScenario || '';
    els.tplPageUrlInput.value = tpl.affectedPageUrl || '';
    els.tplStepsInput.value = tpl.stepsToReproduce || '';
    els.tplActualInput.value = tpl.actualResult || '';
    els.tplExpectedInput.value = tpl.expectedResult || '';
    if (Array.isArray(tpl.diagnosticGroups) && tpl.diagnosticGroups.length > 0) {
      state.diagnosticGroups = tpl.diagnosticGroups.map((g) =>
        createDiagnosticGroup({
          apiName: g.apiName || '',
          traceId: g.traceId || '',
          apiCurl: g.apiCurl || '',
          sourceNetId: ''
        })
      );
    } else if (tpl.traceId || tpl.apiCurl) {
      state.diagnosticGroups = [
        createDiagnosticGroup({
          apiName: '',
          traceId: tpl.traceId || '',
          apiCurl: tpl.apiCurl || '',
          sourceNetId: ''
        })
      ];
    } else {
      state.diagnosticGroups = [createDiagnosticGroup()];
    }
    els.tplEvidenceInput.value = tpl.evidence || '';
    state.templateManualEdited = {
      osBrowser: Boolean(tpl.osBrowser),
      browserWebView: Boolean(tpl.browserWebView)
    };
    syncTemplateFieldsForPlatform();
    renderDiagnosticGroups();
    autoResizeAllTemplateTextareas();
  } else {
    els.descriptionInput.value = cloneData.description || '';
    els.includeEnvCheck.checked = Boolean(cloneData.includeEnv);
  }

  // 5. Explicitly do NOT copy Attachments, Network Data, or Console Logs
  clearAllAttachments();
  els.includeNetworkCheck.checked = false;
  setCollapseState('networkBody', false);
  state.selectedSuccessNetIds.clear();
  state.manualNetwork = [];
  renderNetworkSection();
  els.includeLogsCheck.checked = false;
  setCollapseState('consoleBody', false);

  scheduleSaveDraft();
  document.querySelector('.main')?.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(t('toastClonedBug', { key: sourceKey }), 'success', 3200);
}

// ==================== History & Ticket Bugs ====================
function getHistoryQuickTicketCandidates() {
  const list = [];
  const seen = new Set();
  const push = (key, summary = '') => {
    const k = String(key || '').trim().toUpperCase();
    if (!k || !isTicketKey(k) || seen.has(k)) return;
    seen.add(k);
    list.push({ key: k, summary: summary || '' });
  };

  // Keep a fixed, stable order so clicking a chip never jumps its position
  for (const r of state.linkedRequirements || []) {
    push(r.key, r.summary || '');
  }
  for (const w of state.config.recentWorkItems || []) {
    if (w.kind === 'issue') push(w.key, w.summary || '');
  }
  for (const r of state.recentReqs || []) {
    push(r.key, r.summary || '');
  }
  for (const h of state.history || []) {
    for (const rk of h.linkedRequirements || []) {
      push(rk, '');
    }
  }
  // Any ad-hoc Ticket searched via Related Ticket dropdown is appended at the END
  for (const c of state.historyCustomTickets || []) {
    push(c.key, c.summary || '');
  }
  if (state.historyFilterTicket) {
    push(state.historyFilterTicket, getScopeDisplayInfo(state.historyFilterTicket)?.summary || '');
  }
  return list;
}

function getBugStatusClass(statusName = '', statusCategory = '') {
  const cat = String(statusCategory || '').toLowerCase();
  const st = String(statusName || '').toLowerCase();
  if (cat === 'done' || /(done|closed|resolved|verified|fixed|rejected|won'?t\s*fix|已关闭|已解决|已完成)/i.test(st)) {
    return 'bug-status-badge--done';
  }
  if (cat === 'indeterminate' || /(progress|sit|uat|testing|review|fixing|dev|处理中|修复中|测试中)/i.test(st)) {
    return 'bug-status-badge--progress';
  }
  return 'bug-status-badge--todo';
}

function getBugAssigneeLabel(item) {
  return String(item?.assignee?.displayName || item?.assignee?.name || '').trim();
}

function getBugReporterLabel(item) {
  const explicit = String(item?.reporter?.displayName || item?.reporter?.name || '').trim();
  if (explicit) return explicit;
  if (item?.isLocal && state.config.lastConnectedUser) return state.config.lastConnectedUser;
  return '';
}

function isCurrentUserReporter(item) {
  const rep = item?.reporter;
  const myDisplay = String(state.config.lastConnectedUser || '').trim().toLowerCase();
  const myUsername = String(state.config.lastConnectedUsername || state.config.username || '').trim().toLowerCase();
  const myAccountId = String(state.config.lastConnectedAccountId || '').trim();

  if (rep) {
    if (myAccountId && rep.accountId && rep.accountId === myAccountId) return true;
    if (myUsername && rep.name && rep.name.trim().toLowerCase() === myUsername) return true;
    if (myDisplay && rep.displayName && rep.displayName.trim().toLowerCase() === myDisplay) return true;
    return false;
  }
  return Boolean(item?.isLocal);
}

function syncHistRelatedTicketInputDisplay() {
  if (!els.histRelatedTicketInput) return;
  const key = String(state.historyFilterTicket || '').trim().toUpperCase();
  if (!key) {
    els.histRelatedTicketInput.value = '';
    els.clearHistRelatedTicketBtn?.classList.add('hidden');
    return;
  }
  const info = getScopeDisplayInfo(key);
  const custom = (state.historyCustomTickets || []).find((c) => c.key === key);
  const sum = info?.summary || custom?.summary || '';
  els.histRelatedTicketInput.value = sum ? `${key} · ${sum}` : key;
  els.clearHistRelatedTicketBtn?.classList.remove('hidden');
}

function syncHistBugSearchClearBtn() {
  if (!els.clearHistBugSearchBtn) return;
  const hasVal = Boolean(els.histBugSearchInput?.value.trim());
  els.clearHistBugSearchBtn.classList.toggle('hidden', !hasVal);
}

function getMergedHistoryBugList() {
  const byKey = new Map();

  // 1. Seed with live Jira bugs (plus any exact-search results)
  const remotePool =
    state.historyExactSearchBugs.length > 0
      ? [...state.historyExactSearchBugs, ...(state.historyRemoteBugs || [])]
      : state.historyRemoteBugs || [];

  for (const remote of remotePool) {
    const key = String(remote?.key || '').trim().toUpperCase();
    if (!key || byKey.has(key)) continue;
    byKey.set(key, {
      ...remote,
      key,
      isLocal: false,
      attachmentCount: 0,
      cloneData: null
    });
  }

  // 2. Merge local submission history metadata (cloneData & attachmentCount).
  // When Jira is configured and live data has been loaded, treat API response as source of truth
  // and do NOT display deleted / non-existent local-only records.
  const useRemoteAsSourceOfTruth = Boolean(state.config.baseUrl) && state.historyRemoteLoaded;
  for (const local of state.history || []) {
    const key = String(local?.key || '').trim().toUpperCase();
    if (!key) continue;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        ...existing,
        isLocal: true,
        attachmentCount: local.attachmentCount || existing.attachmentCount || 0,
        cloneData: local.cloneData || null,
        linkedRequirements: Array.from(
          new Set([...(existing.linkedRequirements || []), ...(local.linkedRequirements || [])])
        )
      });
    } else if (!useRemoteAsSourceOfTruth) {
      byKey.set(key, {
        key,
        browseUrl: local.browseUrl || (state.config.baseUrl ? `${state.config.baseUrl}/browse/${key}` : ''),
        summary: local.summary || '',
        projectKey: local.projectKey || key.split('-')[0] || '',
        issueType: local.cloneData?.issueTypeName || 'Bug',
        status: '',
        statusCategory: '',
        priority: local.cloneData?.priorityName || '',
        assignee: local.cloneData?.assignee || null,
        reporter: state.config.lastConnectedUser
          ? {
              accountId: state.config.lastConnectedAccountId || '',
              name: state.config.lastConnectedUsername || '',
              displayName: state.config.lastConnectedUser
            }
          : null,
        linkedRequirements: Array.isArray(local.linkedRequirements) ? [...local.linkedRequirements] : [],
        attachmentCount: local.attachmentCount || 0,
        createdAt: local.createdAt || '',
        updatedAt: local.createdAt || '',
        cloneData: local.cloneData || null,
        isLocal: true,
        source: 'local'
      });
    }
  }

  let merged = Array.from(byKey.values());

  // When an exact ticket key search is active, bypass Related Ticket filter so the searched ticket always shows
  const exactQueryKey = String(state.historyBugQuery || '').trim().toUpperCase();
  const isExactTicketSearch = isTicketKey(exactQueryKey);

  if (!isExactTicketSearch) {
    const ticketFilter = String(state.historyFilterTicket || '').trim().toUpperCase();
    if (ticketFilter) {
      merged = merged.filter((item) =>
        (item.linkedRequirements || []).some((k) => String(k || '').trim().toUpperCase() === ticketFilter)
      );
    }
  }

  // Sort newest first
  merged.sort((a, b) => {
    const ta = Date.parse(a.createdAt || a.updatedAt || '') || 0;
    const tb = Date.parse(b.createdAt || b.updatedAt || '') || 0;
    if (tb !== ta) return tb - ta;
    return String(b.key || '').localeCompare(String(a.key || ''), undefined, { numeric: true });
  });

  return merged;
}

let historyFilterRefreshTimer = null;

function setHistoryLoading(loading) {
  state.historyLoading = Boolean(loading);
  if (els.historyLoadingHint) {
    els.historyLoadingHint.classList.toggle('hidden', !state.historyLoading);
  }
  if (els.refreshHistoryBtn) {
    els.refreshHistoryBtn.disabled = state.historyLoading;
    els.refreshHistoryBtn.classList.toggle('is-loading', state.historyLoading);
  }
  if (els.refreshHistoryBtnLabel) {
    els.refreshHistoryBtnLabel.textContent = state.historyLoading
      ? t('refreshingBugsBtn')
      : t('refreshBugsBtn');
  }
}

function pruneDeletedHistoryKeys(deletedKeys) {
  if (!Array.isArray(deletedKeys) || deletedKeys.length === 0) return;
  const deadSet = new Set(deletedKeys.map((k) => String(k || '').trim().toUpperCase()).filter(Boolean));
  if (deadSet.size === 0) return;
  const before = state.history.length;
  state.history = (state.history || []).filter(
    (h) => !deadSet.has(String(h?.key || '').trim().toUpperCase())
  );
  if (state.history.length !== before) {
    chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: state.history });
  }
}

function scheduleHistoryFilterRefresh() {
  if (!state.config.baseUrl) return;
  clearTimeout(historyFilterRefreshTimer);
  historyFilterRefreshTimer = setTimeout(() => {
    if (state.historyBugQuery) {
      executeHistoryBugSearch(false);
    } else {
      loadHistoryBugsFromJira(true);
    }
  }, 250);
}

async function loadHistoryBugsFromJira(silent = true) {
  if (!state.config.baseUrl) {
    if (!silent) {
      showToast(t('ddConfigJiraFirst'), 'error', 2600);
    }
    renderHistory();
    return;
  }

  const ticketFilter = String(state.historyFilterTicket || '').trim().toUpperCase();
  let ticketKeys = [];
  let extraKeys = [];

  if (ticketFilter) {
    ticketKeys = [ticketFilter];
    extraKeys = (state.history || [])
      .filter((h) =>
        (h.linkedRequirements || []).some((k) => String(k || '').trim().toUpperCase() === ticketFilter)
      )
      .map((h) => h.key)
      .filter(Boolean);
  } else {
    ticketKeys = getHistoryQuickTicketCandidates()
      .slice(0, 6)
      .map((c) => c.key);
    extraKeys = Array.from(
      new Set([
        ...(state.history || []).map((h) => h.key).filter(Boolean),
        ...(state.historyRemoteBugs || []).map((b) => b.key).filter(Boolean)
      ])
    );
  }

  if (ticketKeys.length === 0 && extraKeys.length === 0) {
    state.historyRemoteBugs = [];
    state.historyRemoteLoaded = true;
    renderHistory();
    if (!silent) {
      showToast(t('histRefreshedToast', { n: 0 }), 'info', 2200);
    }
    return;
  }

  const reqSeq = ++state.historyLoadSeq;
  setHistoryLoading(true);

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_TICKET_BUGS',
    config: state.config,
    options: { ticketKeys, extraKeys, maxResults: 100 }
  });

  if (reqSeq !== state.historyLoadSeq) return;
  setHistoryLoading(false);

  if (!res.ok) {
    console.warn('[JiraBugHelper] loadHistoryBugsFromJira failed:', res.error);
    if (!silent) {
      showToast(t('histLoadBugsFailed', { err: res.error || t('unknownError') }), 'error', 3600);
    }
    renderHistory();
    return;
  }

  if (Array.isArray(res.deletedKeys) && res.deletedKeys.length > 0) {
    pruneDeletedHistoryKeys(res.deletedKeys);
  }
  state.historyRemoteLoaded = true;
  state.historyRemoteBugs = Array.isArray(res.items) ? res.items : [];
  // Clear stale '__UNKNOWN__' status filter once live statuses are loaded
  if (
    Array.isArray(state.historyFilterStatus) &&
    state.historyFilterStatus.includes('__UNKNOWN__') &&
    state.historyRemoteBugs.length > 0 &&
    state.historyRemoteBugs.every((item) => Boolean(String(item?.status || '').trim()))
  ) {
    state.historyFilterStatus = state.historyFilterStatus.filter((v) => v !== '__UNKNOWN__');
  }
  renderHistory();
  if (!silent) {
    showToast(t('histRefreshedToast', { n: state.historyRemoteBugs.length }), 'success', 2200);
  }
}

async function executeHistoryBugSearch(showRefreshedToast = false) {
  const q = String(els.histBugSearchInput?.value || '').trim();
  state.historyBugQuery = q;

  if (!q) {
    state.historyExactSearchBugs = [];
    renderHistory();
    return;
  }

  if (!state.config.baseUrl) {
    if (showRefreshedToast) {
      showToast(t('ddConfigJiraFirst'), 'error', 2600);
    }
    renderHistory();
    return;
  }

  const upper = q.toUpperCase();
  const isExact = isTicketKey(upper);

  const reqSeq = ++state.historyLoadSeq;
  setHistoryLoading(true);

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_TICKET_BUGS',
    config: state.config,
    options: isExact
      ? { exactKey: upper, maxResults: 10 }
      : {
          searchQuery: q,
          ticketKeys: state.historyFilterTicket ? [state.historyFilterTicket] : [],
          projectKey: els.projectSelect.value || state.config.defaultProjectKey || '',
          maxResults: 50
        }
  });

  if (reqSeq !== state.historyLoadSeq) return;
  setHistoryLoading(false);

  if (!res.ok) {
    showToast(t('histLoadBugsFailed', { err: res.error || t('unknownError') }), 'error', 3200);
    renderHistory();
    return;
  }

  if (Array.isArray(res.deletedKeys) && res.deletedKeys.length > 0) {
    pruneDeletedHistoryKeys(res.deletedKeys);
  }
  const items = Array.isArray(res.items) ? res.items : [];
  state.historyExactSearchBugs = items;
  renderHistory();
  if (isExact && items.length === 0) {
    showToast(t('histExactNotFoundToast', { key: upper }), 'error', 2800);
  } else if (showRefreshedToast) {
    showToast(t('histRefreshedToast', { n: items.length }), 'success', 2200);
  }
}

function renderHistRelatedTicketRecentDropdown() {
  if (!els.histRelatedTicketDropdown) return;
  const candidates = getHistoryQuickTicketCandidates();
  const active = String(state.historyFilterTicket || '').trim().toUpperCase();

  const allRow = `
    <div class="dropdown-item" data-hist-related-pick="" data-hist-related-summary="">
      <div class="dropdown-item-head">
        <span class="dropdown-key">${escapeHtml(t('histRelatedAllOption'))}</span>
        ${!active ? '<span class="dropdown-tag">✓</span>' : ''}
      </div>
    </div>
  `;

  const recentRows =
    candidates.length > 0
      ? `<div class="multi-picker-group-title">${escapeHtml(t('histRelatedRecentHeader'))}</div>` +
        candidates
          .map(
            (c) => `
              <div class="dropdown-item" data-hist-related-pick="${escapeHtml(c.key)}" data-hist-related-summary="${escapeHtml(c.summary || '')}">
                <div class="dropdown-item-head">
                  <span class="dropdown-key">${escapeHtml(c.key)}</span>
                  ${active === c.key ? '<span class="dropdown-tag">✓</span>' : ''}
                </div>
                ${c.summary ? `<div class="dropdown-summary">${escapeHtml(c.summary)}</div>` : ''}
              </div>
            `
          )
          .join('')
      : '';

  els.histRelatedTicketDropdown.innerHTML = allRow + recentRows;
  els.histRelatedTicketDropdown.classList.remove('hidden');
}

let histRelatedSearchTimer = null;
async function performHistoryRelatedTicketSearch(query) {
  const q = String(query || '').trim();
  if (!q) {
    renderHistRelatedTicketRecentDropdown();
    return;
  }

  if (!state.config.baseUrl) {
    els.histRelatedTicketDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddConfigJiraFirst'))}</div>`;
    els.histRelatedTicketDropdown.classList.remove('hidden');
    return;
  }

  els.histRelatedTicketDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddSearchingReqs'))}</div>`;
  els.histRelatedTicketDropdown.classList.remove('hidden');

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_REQUIREMENTS',
    config: state.config,
    query: q,
    projectKey: els.projectSelect.value || state.config.defaultProjectKey || ''
  });

  if (!res.ok) {
    els.histRelatedTicketDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(res.error || t('ddSearchFailed'))}</div>`;
    return;
  }

  const items = res.items || [];
  if (items.length === 0) {
    els.histRelatedTicketDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddNoReqFound'))}</div>`;
    return;
  }

  els.histRelatedTicketDropdown.innerHTML = items
    .map(
      (item) => `
        <div class="dropdown-item" data-hist-related-pick="${escapeHtml(item.key)}" data-hist-related-summary="${escapeHtml(item.summary || '')}">
          <div class="dropdown-item-head">
            <span class="dropdown-key">${escapeHtml(item.key)}</span>
            ${item.issueType ? `<span class="dropdown-tag">${escapeHtml(item.issueType)}</span>` : ''}
            ${item.status ? `<span class="dropdown-tag">${escapeHtml(item.status)}</span>` : ''}
          </div>
          <div class="dropdown-summary">${escapeHtml(item.summary || t('ddNoSummary'))}</div>
        </div>
      `
    )
    .join('');
}


function selectHistoryRelatedTicket(ticketKey, summary = '', silentFetch = true) {
  clearTimeout(historyFilterRefreshTimer);
  const key = String(ticketKey || '').trim().toUpperCase();
  const existedBefore = key ? getHistoryQuickTicketCandidates().some((c) => c.key === key) : true;

  state.historyFilterTicket = key;
  state.historyFilterAssignee = [];
  state.historyFilterPriority = [];
  state.historyBugQuery = '';
  state.historyExactSearchBugs = [];
  if (els.histBugSearchInput) els.histBugSearchInput.value = '';
  syncHistBugSearchClearBtn();

  // Remember ad-hoc searched ticket at the END without disturbing existing chips' positions
  if (key && !existedBefore) {
    state.historyCustomTickets.push({ key, summary: summary || '' });
  } else if (key && summary) {
    const existingCustom = state.historyCustomTickets.find((c) => c.key === key);
    if (existingCustom && !existingCustom.summary) existingCustom.summary = summary;
  }

  syncHistRelatedTicketInputDisplay();
  els.histRelatedTicketDropdown?.classList.add('hidden');
  renderHistory();
  loadHistoryBugsFromJira(silentFetch);
}

function normalizeMultiFilterValues(val) {
  if (Array.isArray(val)) {
    return Array.from(new Set(val.map((v) => String(v || '').trim()).filter(Boolean)));
  }
  const single = String(val || '').trim();
  return single ? [single] : [];
}

function closeAllHistMultiSelects(exceptEl = null) {
  document.querySelectorAll('.hist-multi-select.is-open').forEach((el) => {
    if (exceptEl && el === exceptEl) return;
    el.classList.remove('is-open');
    const trigger = el.querySelector('.hist-multi-trigger');
    const menu = el.querySelector('.hist-multi-menu');
    trigger?.setAttribute('aria-expanded', 'false');
    menu?.classList.add('hidden');
  });
}

function renderHistMultiSelect(containerEl, { allLabel, totalCount, options, selectedValues }) {
  if (!containerEl) return;
  const trigger = containerEl.querySelector('.hist-multi-trigger');
  const textEl = containerEl.querySelector('.hist-multi-trigger-text');
  const countEl = containerEl.querySelector('.hist-multi-count');
  const menu = containerEl.querySelector('.hist-multi-menu');
  if (!trigger || !textEl || !menu) return;

  const selected = normalizeMultiFilterValues(selectedValues);
  const selectedSet = new Set(selected);
  const optionMap = new Map(options.map((opt) => [opt.value, opt]));

  // Update trigger summary text, count pill & tooltip
  if (selected.length === 0) {
    const label = `${allLabel} (${totalCount})`;
    textEl.textContent = label;
    trigger.title = label;
    countEl?.classList.add('hidden');
  } else if (selected.length === 1) {
    const only = optionMap.get(selected[0]);
    const label = only ? `${only.label} (${only.count})` : `${selected[0]} (0)`;
    textEl.textContent = label;
    trigger.title = label;
    countEl?.classList.add('hidden');
  } else {
    const names = selected.map((v) => optionMap.get(v)?.label || v);
    textEl.textContent = names.join(', ');
    trigger.title = names.join(', ');
    if (countEl) {
      countEl.textContent = String(selected.length);
      countEl.classList.remove('hidden');
    }
  }

  // Render checkbox options while preserving scroll position if menu is open
  const prevScrollTop = menu.scrollTop;
  const allChecked = selected.length === 0;
  const rows = [
    `<label class="hist-multi-option hist-multi-option--all ${allChecked ? 'is-checked' : ''}">
      <input type="checkbox" value="" ${allChecked ? 'checked' : ''} />
      <span class="hist-multi-option-label">${escapeHtml(allLabel)}</span>
      <span class="hist-multi-option-count">(${totalCount})</span>
    </label>`
  ];
  for (const opt of options) {
    const isChecked = selectedSet.has(opt.value);
    rows.push(
      `<label class="hist-multi-option ${isChecked ? 'is-checked' : ''}" title="${escapeHtml(opt.label)} (${opt.count})">
        <input type="checkbox" value="${escapeHtml(opt.value)}" ${isChecked ? 'checked' : ''} />
        <span class="hist-multi-option-label">${escapeHtml(opt.label)}</span>
        <span class="hist-multi-option-count">(${opt.count})</span>
      </label>`
    );
  }
  menu.innerHTML = rows.join('');
  menu.scrollTop = prevScrollTop;
}

function getPrioritySortRank(name) {
  if (!name || name === '__NONE__') return 999;
  const s = String(name).trim().toLowerCase();
  const pMatch = s.match(/^p(\d+)$/);
  if (pMatch) return Number(pMatch[1]);
  const namedOrder = {
    blocker: 10,
    highest: 11,
    critical: 12,
    high: 13,
    medium: 14,
    normal: 14,
    low: 15,
    lowest: 16,
    trivial: 17
  };
  return namedOrder[s] ?? 100;
}

function renderHistory() {
  // 1. Render fixed-order quick Ticket filter chips (clicking a chip never moves its position)
  if (els.histTicketQuickChips) {
    const candidates = getHistoryQuickTicketCandidates().slice(0, 8);
    const activeTicket = String(state.historyFilterTicket || '').trim().toUpperCase();
    const allChip = `<button type="button" class="recent-chip ${!activeTicket ? 'is-active' : ''}" data-hist-quick-ticket="">${escapeHtml(t('histAllTicketsChip'))}</button>`;
    const ticketChips = candidates
      .map((c) => {
        const active = activeTicket === c.key;
        return `<button type="button" class="recent-chip ${active ? 'is-active' : ''}" data-hist-quick-ticket="${escapeHtml(c.key)}" title="${escapeHtml(c.summary || c.key)}">${escapeHtml(c.key)}</button>`;
      })
      .join('');
    els.histTicketQuickChips.innerHTML = allChip + ticketChips;
  }

  if (document.activeElement !== els.histRelatedTicketInput) {
    syncHistRelatedTicketInputDisplay();
  }

  // 2. Compute merged ticket-scoped bug list & build cross-filtered (faceted) Reporter + Assignee + Status + Priority dropdowns
  const ticketScopedBugs = getMergedHistoryBugList();

  const selectedReporters = normalizeMultiFilterValues(state.historyFilterReporter);
  const selectedAssignees = normalizeMultiFilterValues(state.historyFilterAssignee);
  const selectedStatuses = normalizeMultiFilterValues(state.historyFilterStatus);
  const selectedPriorities = normalizeMultiFilterValues(state.historyFilterPriority);

  const bugQuery = String(state.historyBugQuery || '').trim().toLowerCase();
  const isExactTicketSearch = isTicketKey(bugQuery);

  const matchesBugQuery = (item) => {
    if (!bugQuery) return true;
    const keyMatch = String(item.key || '').toLowerCase().includes(bugQuery);
    const sumMatch = String(item.summary || '').toLowerCase().includes(bugQuery);
    return keyMatch || sumMatch;
  };
  const matchesReporter = (item) => {
    if (selectedReporters.length === 0) return true;
    const repName = getBugReporterLabel(item);
    return selectedReporters.some((val) =>
      val === '__ME__' ? isCurrentUserReporter(item) : repName === val
    );
  };
  const matchesAssignee = (item) => {
    if (selectedAssignees.length === 0) return true;
    const name = getBugAssigneeLabel(item);
    return selectedAssignees.some((val) =>
      val === '__UNASSIGNED__' ? !name : name === val
    );
  };
  const matchesStatus = (item) => {
    if (selectedStatuses.length === 0) return true;
    const stLower = (String(item.status || '').trim() || '__UNKNOWN__').toLowerCase();
    return selectedStatuses.some((val) => val.toLowerCase() === stLower);
  };
  const matchesPriority = (item) => {
    if (selectedPriorities.length === 0) return true;
    const pri = String(item.priority || '').trim() || '__NONE__';
    return selectedPriorities.includes(pri);
  };

  // Faceted base pool: apply keyword query (unless exact key search, which bypasses dropdown filters)
  const facetBaseBugs =
    bugQuery && !isExactTicketSearch ? ticketScopedBugs.filter(matchesBugQuery) : ticketScopedBugs;

  // Each facet counts items matching ALL OTHER active filters (excluding itself)
  let reporterPoolTotal = 0;
  let meReporterCount = 0;
  const otherReporterCounts = new Map();

  let assigneePoolTotal = 0;
  const assigneeCounts = new Map();
  let unassignedCount = 0;

  let statusPoolTotal = 0;
  const statusCounts = new Map();

  let priorityPoolTotal = 0;
  const priorityCounts = new Map();

  for (const item of facetBaseBugs) {
    const okRep = matchesReporter(item);
    const okAss = matchesAssignee(item);
    const okSt = matchesStatus(item);
    const okPri = matchesPriority(item);

    if (okAss && okSt && okPri) {
      reporterPoolTotal++;
      if (isCurrentUserReporter(item)) {
        meReporterCount++;
      } else {
        const repName = getBugReporterLabel(item);
        if (repName) {
          otherReporterCounts.set(repName, (otherReporterCounts.get(repName) || 0) + 1);
        }
      }
    }

    if (okRep && okSt && okPri) {
      assigneePoolTotal++;
      const assigneeName = getBugAssigneeLabel(item);
      if (assigneeName) {
        assigneeCounts.set(assigneeName, (assigneeCounts.get(assigneeName) || 0) + 1);
      } else {
        unassignedCount++;
      }
    }

    if (okRep && okAss && okPri) {
      statusPoolTotal++;
      const statusName = String(item.status || '').trim() || '__UNKNOWN__';
      statusCounts.set(statusName, (statusCounts.get(statusName) || 0) + 1);
    }

    if (okRep && okAss && okSt) {
      priorityPoolTotal++;
      const priorityName = String(item.priority || '').trim() || '__NONE__';
      priorityCounts.set(priorityName, (priorityCounts.get(priorityName) || 0) + 1);
    }
  }

  if (els.histReporterFilter) {
    const myDisplay = state.config.lastConnectedUser
      ? `${t('histMeLabel')} · ${state.config.lastConnectedUser}`
      : t('histMeLabel');
    const repOpts = [{ value: '__ME__', label: myDisplay, count: meReporterCount }];
    const sortedOthers = Array.from(otherReporterCounts.entries()).sort((a, b) => b[1] - a[1]);
    for (const [name, cnt] of sortedOthers) {
      repOpts.push({ value: name, label: name, count: cnt });
    }
    for (const val of selectedReporters) {
      if (val !== '__ME__' && !otherReporterCounts.has(val)) {
        repOpts.push({ value: val, label: val, count: 0 });
      }
    }
    renderHistMultiSelect(els.histReporterFilter, {
      allLabel: t('histAllReporters'),
      totalCount: reporterPoolTotal,
      options: repOpts,
      selectedValues: selectedReporters
    });
  }

  if (els.histAssigneeFilter) {
    const sortedAssignees = Array.from(assigneeCounts.entries()).sort((a, b) => b[1] - a[1]);
    const assigneeOpts = sortedAssignees.map(([name, cnt]) => ({ value: name, label: name, count: cnt }));
    if (unassignedCount > 0 || selectedAssignees.includes('__UNASSIGNED__')) {
      assigneeOpts.push({ value: '__UNASSIGNED__', label: t('histUnassigned'), count: unassignedCount });
    }
    for (const val of selectedAssignees) {
      if (val !== '__UNASSIGNED__' && !assigneeCounts.has(val)) {
        assigneeOpts.push({ value: val, label: val, count: 0 });
      }
    }
    renderHistMultiSelect(els.histAssigneeFilter, {
      allLabel: t('histAllAssignees'),
      totalCount: assigneePoolTotal,
      options: assigneeOpts,
      selectedValues: selectedAssignees
    });
  }

  if (els.histStatusFilter) {
    const sortedStatuses = Array.from(statusCounts.entries()).sort((a, b) => b[1] - a[1]);
    const statusLowerMap = new Map(sortedStatuses.map(([st]) => [st.toLowerCase(), st]));
    const normalizedSelectedStatuses = Array.from(
      new Set(selectedStatuses.map((v) => statusLowerMap.get(v.toLowerCase()) || v))
    );
    const statusOpts = sortedStatuses.map(([st, cnt]) => ({
      value: st,
      label: st === '__UNKNOWN__' ? t('histUnknownStatus') : st,
      count: cnt
    }));
    for (const val of normalizedSelectedStatuses) {
      if (!statusLowerMap.has(val.toLowerCase())) {
        statusOpts.push({
          value: val,
          label: val === '__UNKNOWN__' ? t('histUnknownStatus') : val,
          count: 0
        });
      }
    }
    renderHistMultiSelect(els.histStatusFilter, {
      allLabel: t('histAllStatuses'),
      totalCount: statusPoolTotal,
      options: statusOpts,
      selectedValues: normalizedSelectedStatuses
    });
  }

  if (els.histPriorityFilter) {
    const sortedPriorities = Array.from(priorityCounts.entries()).sort((a, b) => {
      const rankDiff = getPrioritySortRank(a[0]) - getPrioritySortRank(b[0]);
      if (rankDiff !== 0) return rankDiff;
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    });
    const priorityOpts = sortedPriorities.map(([pri, cnt]) => ({
      value: pri,
      label: pri === '__NONE__' ? t('histNoPriority') : pri,
      count: cnt
    }));
    for (const val of selectedPriorities) {
      if (!priorityCounts.has(val)) {
        priorityOpts.push({
          value: val,
          label: val === '__NONE__' ? t('histNoPriority') : val,
          count: 0
        });
      }
    }
    renderHistMultiSelect(els.histPriorityFilter, {
      allLabel: t('histAllPriorities'),
      totalCount: priorityPoolTotal,
      options: priorityOpts,
      selectedValues: selectedPriorities
    });
  }

  // 3. Apply specific Ticket search + Reporter + Assignee + Status + Priority filters
  const filtered = ticketScopedBugs.filter((item) => {
    if (bugQuery) {
      if (!matchesBugQuery(item)) return false;
      // Exact key search shows the found ticket directly without hiding by Reporter/Assignee/Status/Priority
      if (isExactTicketSearch) return true;
    }
    return (
      matchesReporter(item) &&
      matchesAssignee(item) &&
      matchesStatus(item) &&
      matchesPriority(item)
    );
  });

  state.historyVisibleItems = filtered;

  // 4. Update counters & reset button
  const isDefaultReporter =
    selectedReporters.length === 0 ||
    (selectedReporters.length === 1 && selectedReporters[0] === '__ME__');
  const isDefaultStatus =
    selectedStatuses.length === 0 ||
    (selectedStatuses.length === 1 && selectedStatuses[0].toLowerCase() === 'resolved');
  const hasAnyFilter = Boolean(
    state.historyBugQuery ||
      !isDefaultReporter ||
      selectedAssignees.length > 0 ||
      !isDefaultStatus ||
      selectedPriorities.length > 0
  );
  if (els.histResetFiltersBtn) {
    els.histResetFiltersBtn.classList.toggle('hidden', !hasAnyFilter);
  }

  const badgeTotal = filtered.length > 0 ? filtered.length : ticketScopedBugs.length || state.history.length;
  if (badgeTotal > 0) {
    els.historyCountBadge.textContent = String(badgeTotal);
    els.historyCountBadge.classList.remove('hidden');
  } else {
    els.historyCountBadge.classList.add('hidden');
  }
  if (els.historyVisibleCount) {
    els.historyVisibleCount.textContent =
      filtered.length !== ticketScopedBugs.length
        ? `${filtered.length} / ${ticketScopedBugs.length}`
        : String(filtered.length);
  }

  if (filtered.length === 0) {
    const emptyMsg = ticketScopedBugs.length > 0 ? t('noHistoryFiltered') : t('noHistoryEmpty');
    els.historyList.innerHTML = `<div class="empty-state">${escapeHtml(emptyMsg)}</div>`;
    return;
  }

  // 5. Render bug cards (with Assignee + Reporter + Related Ticket + Status + Clone Bug)
  els.historyList.innerHTML = filtered
    .map((item, idx) => {
      const assigneeName = getBugAssigneeLabel(item);
      const reporterName = getBugReporterLabel(item);
      const statusBadgeHtml = item.status
        ? `<span class="bug-status-badge ${getBugStatusClass(item.status, item.statusCategory)}">${escapeHtml(item.status)}</span>`
        : '';
      const isHighPri = /^(p0|p1|blocker|critical|highest|high)$/i.test(item.priority || '');
      const priBadgeHtml = item.priority
        ? `<span class="bug-priority-badge ${isHighPri ? 'bug-priority-badge--high' : ''}">${escapeHtml(item.priority)}</span>`
        : '';
      const localBadgeHtml = item.isLocal
        ? `<span class="bug-local-badge">${escapeHtml(t('histLocalTag'))}</span>`
        : '';
      const statusStr = String(item.status || '').trim();
      const isClosedStatus = /^(closed|已关闭)$/i.test(statusStr);
      const isResolvedOrClosed =
        isClosedStatus ||
        /^(resolved|fixed|done|已解决|待验证|ready\s*for\s*qa)$/i.test(statusStr) ||
        item.statusCategory === 'done';
      const closeBtnHtml = !isClosedStatus
        ? `<button type="button" class="btn btn-xs btn-transition-close" data-history-transition="close" data-history-idx="${idx}" title="${escapeHtml(t('histCloseBugTitle'))}">${escapeHtml(t('histCloseBugBtn'))}</button>`
        : '';
      const reopenBtnHtml = isResolvedOrClosed
        ? `<button type="button" class="btn btn-xs btn-transition-reopen" data-history-transition="reopen" data-history-idx="${idx}" title="${escapeHtml(t('histReopenBugTitle'))}">${escapeHtml(t('histReopenBugBtn'))}</button>`
        : '';

      return `
        <div class="history-item">
          <div class="history-top">
            <div class="history-top-left">
              <a class="history-key" href="${escapeHtml(item.browseUrl)}" target="_blank" rel="noopener noreferrer">
                ${escapeHtml(item.key)}
              </a>
              ${statusBadgeHtml}
              ${priBadgeHtml}
              ${localBadgeHtml}
            </div>
            <div class="history-top-right">
              ${closeBtnHtml}
              ${reopenBtnHtml}
              <button type="button" class="btn btn-xs btn-outline" data-history-clone="${idx}" title="${escapeHtml(t('cloneBugTitle'))}">${escapeHtml(t('cloneBugBtn'))}</button>
            </div>
          </div>
          <div class="history-summary">${escapeHtml(item.summary)}</div>
          <div class="history-tags">
            <span>👤 ${escapeHtml(t('histAssigneeMeta', { name: assigneeName || t('histUnassigned') }))}</span>
            ${reporterName ? `<span>· 📝 ${escapeHtml(t('histReporterMeta', { name: reporterName }))}</span>` : ''}
            ${
              item.linkedRequirements?.length
                ? `<span>${escapeHtml(t('historyLinked', { keys: item.linkedRequirements.join(', ') }))}</span>`
                : `<span>· ${escapeHtml(t('historyProject', { key: item.projectKey }))}</span>`
            }
            ${item.createdAt ? `<span>· ${escapeHtml(formatDateTime(item.createdAt))}</span>` : ''}
            ${item.attachmentCount ? `<span>${escapeHtml(t('historyAttachments', { n: item.attachmentCount }))}</span>` : ''}
          </div>
        </div>
      `;
    })
    .join('');
}


// ==================== Issue Transition Modal (Close / Reopen) ====================
let transitionUserSearchTimer = null;

function classifyTransitionFieldRole(field) {
  const id = String(field?.fieldId || '').toLowerCase();
  const sys = String(field?.schemaSystem || '').toLowerCase();
  const name = String(field?.name || '').trim();
  if (id === 'priority' || sys === 'priority') return 'priority';
  if (id === 'resolution' || sys === 'resolution') return 'resolution';
  if (id === 'fixversions' || sys === 'fixversions') return 'fixVersions';
  if (id === 'customfield_10800' || /\bsdlc\b/i.test(name)) return 'sdlc';
  if (id === 'customfield_12500' || /\bpics?\b|person(s)?\s*in\s*charge/i.test(name)) return 'pics';
  if (id === 'customfield_11001' || /^root\s*cause$/i.test(name) || /root\s*cause(?!\s*analysis)/i.test(name)) {
    return 'rootCause';
  }
  if (id === 'customfield_11900' || /^rca$/i.test(name) || /root\s*cause\s*analysis/i.test(name)) {
    return 'rca';
  }
  return 'other';
}

function getTransitionFieldOrder(field) {
  const orderMap = {
    priority: 10,
    resolution: 20,
    sdlc: 30,
    pics: 40,
    fixVersions: 50,
    rootCause: 60,
    rca: 70,
    other: 100
  };
  return orderMap[classifyTransitionFieldRole(field)] ?? 100;
}

function isTransitionFieldRequired(field, actionType) {
  if (field?.required) return true;
  if (actionType === 'close') {
    const role = classifyTransitionFieldRole(field);
    return ['priority', 'resolution', 'sdlc', 'pics', 'fixVersions', 'rootCause', 'rca'].includes(role);
  }
  return false;
}

function pickMatchingTransition(transitions, actionType) {
  if (!Array.isArray(transitions) || transitions.length === 0) return null;
  if (actionType === 'close') {
    return (
      transitions.find((tr) => /^close(\s+issue)?$/i.test(String(tr.name || '').trim())) ||
      transitions.find((tr) => /close|关闭/i.test(String(tr.name || ''))) ||
      transitions.find((tr) => /^closed$/i.test(String(tr.to?.name || '').trim())) ||
      null
    );
  }
  return (
    transitions.find((tr) => /^reopen(\s+issue)?$/i.test(String(tr.name || '').trim())) ||
    transitions.find((tr) => /reopen|重新打开|重开/i.test(String(tr.name || ''))) ||
    transitions.find((tr) => /^reopened$/i.test(String(tr.to?.name || '').trim())) ||
    null
  );
}

function normalizeTransitionUserObj(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const accountId = String(raw.accountId || '');
  const name = String(raw.name || raw.key || '');
  const displayName = String(raw.displayName || raw.name || raw.emailAddress || '');
  if (!accountId && !name && !displayName) return null;
  return {
    accountId,
    name,
    displayName,
    emailAddress: String(raw.emailAddress || '')
  };
}

function getTransitionUserKey(user) {
  return String(user?.accountId || user?.name || user?.displayName || '');
}

function resolveOptionKeyFromIssueVal(allowedValues, rawVal) {
  if (rawVal === undefined || rawVal === null) return '';
  if (typeof rawVal === 'object') {
    const candidates = [rawVal.id, rawVal.value, rawVal.name, rawVal.label].filter(Boolean);
    for (const c of candidates) {
      const s = String(c);
      const hit = (allowedValues || []).find(
        (opt) => (opt.id && opt.id === s) || opt.value === s || opt.name === s || opt.label === s
      );
      if (hit) return getOptionKey(hit);
    }
    return String(rawVal.id || rawVal.value || rawVal.name || '');
  }
  const s = String(rawVal).trim();
  if (!s) return '';
  const hit = (allowedValues || []).find(
    (opt) => (opt.id && opt.id === s) || opt.value === s || opt.name === s || opt.label === s
  );
  return hit ? getOptionKey(hit) : s;
}

function buildInitialTransitionValues(fields, issue, extractedRca, actionType) {
  const values = {};
  const sources = {};
  const issueFields = issue?.fields || {};

  for (const field of fields) {
    const role = classifyTransitionFieldRole(field);
    const currentRaw = issueFields[field.fieldId];

    if (role === 'priority') {
      const curKey = resolveOptionKeyFromIssueVal(field.allowedValues, currentRaw || issueFields.priority);
      values[field.fieldId] = curKey || (field.allowedValues[0] ? getOptionKey(field.allowedValues[0]) : '');
      continue;
    }

    if (role === 'resolution') {
      const curKey = resolveOptionKeyFromIssueVal(field.allowedValues, currentRaw || issueFields.resolution);
      if (curKey) {
        values[field.fieldId] = curKey;
      } else {
        const doneOpt =
          field.allowedValues.find((o) => /^(done|fixed|完成|已解决)$/i.test(String(o.label || o.name || o.value || '').trim())) ||
          field.allowedValues[0];
        values[field.fieldId] = doneOpt ? getOptionKey(doneOpt) : '';
      }
      continue;
    }

    if (role === 'sdlc') {
      const arr = Array.isArray(currentRaw) ? currentRaw : currentRaw ? [currentRaw] : [];
      const keys = arr.map((v) => resolveOptionKeyFromIssueVal(field.allowedValues, v)).filter(Boolean);
      if (keys.length > 0) {
        values[field.fieldId] = Array.from(new Set(keys));
      } else if (actionType === 'close') {
        const testingOpt = field.allowedValues.find((o) =>
          /testing\s*phase|测试/i.test(String(o.label || o.value || o.name || ''))
        );
        values[field.fieldId] = testingOpt ? [getOptionKey(testingOpt)] : [];
      } else {
        values[field.fieldId] = [];
      }
      continue;
    }

    if (role === 'pics' || (field.schemaType === 'array' && field.schemaItems === 'user')) {
      const existingUsers = Array.isArray(currentRaw)
        ? currentRaw.map(normalizeTransitionUserObj).filter(Boolean)
        : [];
      if (existingUsers.length > 0) {
        values[field.fieldId] = existingUsers;
      } else if (role === 'pics' && issue?.assignee) {
        const devUser = normalizeTransitionUserObj(issue.assignee);
        values[field.fieldId] = devUser ? [devUser] : [];
      } else {
        values[field.fieldId] = [];
      }
      continue;
    }

    if (role === 'fixVersions' || (field.schemaType === 'array' && field.schemaItems === 'version')) {
      const sourceList =
        Array.isArray(currentRaw) && currentRaw.length > 0
          ? currentRaw
          : role === 'fixVersions' && Array.isArray(issueFields.versions)
            ? issueFields.versions
            : [];
      const keys = sourceList
        .map((v) => resolveOptionKeyFromIssueVal(field.allowedValues, v))
        .filter(Boolean);
      values[field.fieldId] = Array.from(new Set(keys));
      continue;
    }

    if (role === 'rootCause') {
      const curKey = resolveOptionKeyFromIssueVal(field.allowedValues, currentRaw);
      if (curKey) {
        values[field.fieldId] = curKey;
      } else if (actionType === 'close') {
        const codeOpt = field.allowedValues.find((o) =>
          /code\s*error|loophole|code|代码/i.test(String(o.label || o.value || o.name || ''))
        );
        if (codeOpt) {
          values[field.fieldId] = getOptionKey(codeOpt);
          sources[field.fieldId] = t('transitionSourceDefault');
        } else {
          values[field.fieldId] = '';
        }
      } else {
        values[field.fieldId] = '';
      }
      continue;
    }

    if (role === 'rca') {
      const existingText = typeof currentRaw === 'string' ? currentRaw.trim() : '';
      if (existingText) {
        values[field.fieldId] = existingText;
      } else if (extractedRca) {
        values[field.fieldId] = extractedRca;
        sources[field.fieldId] = t('transitionSourceComment');
      } else {
        values[field.fieldId] = '';
      }
      continue;
    }

    // Generic fallback for any other Jira transition screen field
    if (field.schemaType === 'array') {
      const arr = Array.isArray(currentRaw) ? currentRaw : currentRaw ? [currentRaw] : [];
      values[field.fieldId] = arr
        .map((v) => resolveOptionKeyFromIssueVal(field.allowedValues, v))
        .filter(Boolean);
    } else if (field.schemaType === 'user') {
      values[field.fieldId] = normalizeTransitionUserObj(currentRaw);
    } else if (field.allowedValues && field.allowedValues.length > 0) {
      values[field.fieldId] = resolveOptionKeyFromIssueVal(field.allowedValues, currentRaw);
    } else if (currentRaw !== undefined && currentRaw !== null && typeof currentRaw !== 'object') {
      values[field.fieldId] = String(currentRaw);
    } else {
      values[field.fieldId] = '';
    }
  }

  return { values, sources };
}

function showTransitionError(msg) {
  if (!els.transitionErrorBox) return;
  if (!msg) {
    els.transitionErrorBox.classList.add('hidden');
    els.transitionErrorBox.textContent = '';
    return;
  }
  els.transitionErrorBox.textContent = msg;
  els.transitionErrorBox.classList.remove('hidden');
}

function renderTransitionVersionPickerList(field, query = '') {
  const selected = Array.isArray(state.transitionModal.values[field.fieldId])
    ? state.transitionModal.values[field.fieldId]
    : [];
  const selectedSet = new Set(selected.map(String));
  const q = String(query || '').trim().toLowerCase();

  let opts = field.allowedValues || [];
  let hiddenArchived = 0;
  if (!q) {
    const active = opts.filter((o) => !o.archived);
    hiddenArchived = opts.length - active.length;
    opts = active;
  } else {
    opts = opts.filter((o) => String(o.label || o.name || o.value || '').toLowerCase().includes(q));
  }

  // Sort newest / unreleased versions near top when not searching
  const displayOpts = opts.slice(0, 80);
  if (displayOpts.length === 0) {
    return `<div class="multi-picker-empty">${escapeHtml(t('noMatchingVersions'))}</div>`;
  }

  const rows = displayOpts
    .map((opt) => {
      const key = getOptionKey(opt);
      const checked = selectedSet.has(key);
      const badge = opt.archived
        ? `<span class="ver-tag ver-tag--archived">Archived</span>`
        : opt.released
          ? `<span class="ver-tag ver-tag--released">Released</span>`
          : '';
      return `
        <label class="multi-picker-item ${checked ? 'is-selected' : ''}">
          <input type="checkbox" data-tr-ver-toggle="${escapeHtml(field.fieldId)}" value="${escapeHtml(key)}" ${checked ? 'checked' : ''} />
          <span class="multi-picker-label">${escapeHtml(opt.label)}</span>
          ${badge}
        </label>
      `;
    })
    .join('');

  const archivedHint =
    !q && hiddenArchived > 0
      ? `<div class="multi-picker-hint">${escapeHtml(t('archivedHiddenHint', { n: hiddenArchived }))}</div>`
      : '';

  return rows + archivedHint;
}

function renderTransitionFieldControl(field, actionType) {
  const fid = field.fieldId;
  const role = classifyTransitionFieldRole(field);
  const reqMark = isTransitionFieldRequired(field, actionType) ? ' <span class="req">*</span>' : '';
  const sourceText = state.transitionModal.sources[fid] || '';
  const sourceBadge = sourceText
    ? `<span class="field-source-badge">${escapeHtml(sourceText)}</span>`
    : '';
  const val = state.transitionModal.values[fid];

  // 1. Multi-user picker (e.g. PICs)
  if (field.schemaType === 'array' && field.schemaItems === 'user') {
    const users = Array.isArray(val) ? val : [];
    const chipsHtml = users
      .map((u) => {
        const uKey = getTransitionUserKey(u);
        return `
          <span class="chip">
            <span class="chip-key">${escapeHtml(u.displayName || u.name)}</span>
            <button type="button" class="chip-remove" data-tr-user-remove="${escapeHtml(fid)}" data-tr-user-key="${escapeHtml(uKey)}" title="${escapeHtml(t('removeBtn'))}">✕</button>
          </span>
        `;
      })
      .join('');
    const placeholder = users.length > 0 ? '' : t('assigneePlaceholder');
    return `
      <div class="form-field" data-tr-field-wrap="${escapeHtml(fid)}">
        <div class="label-row">
          <label class="label">${escapeHtml(field.name)}${reqMark}</label>
          ${sourceBadge}
        </div>
        <div class="search-box search-box--compact">
          <div class="tr-inline-box" data-tr-inline-box>
            <span class="tr-inline-chips" data-tr-user-chips="${escapeHtml(fid)}">${chipsHtml}</span>
            <input
              type="text"
              class="tr-inline-input"
              data-tr-user-search="${escapeHtml(fid)}"
              data-tr-empty-placeholder="${escapeHtml(t('assigneePlaceholder'))}"
              placeholder="${escapeHtml(placeholder)}"
              autocomplete="off"
            />
          </div>
          <div class="dropdown hidden" data-tr-user-dropdown="${escapeHtml(fid)}"></div>
        </div>
      </div>
    `;
  }

  // 2. Multi-version picker (e.g. Fix Version/s)
  if (field.schemaType === 'array' && field.schemaItems === 'version') {
    const selectedKeys = Array.isArray(val) ? val : [];
    const chipsHtml = selectedKeys
      .map((k) => {
        const opt = (field.allowedValues || []).find((o) => getOptionKey(o) === String(k));
        const label = opt ? opt.label : String(k);
        return `
          <span class="chip">
            <span class="chip-key">${escapeHtml(label)}</span>
            <button type="button" class="chip-remove" data-tr-ver-remove="${escapeHtml(fid)}" data-tr-ver-key="${escapeHtml(k)}" title="${escapeHtml(t('removeBtn'))}">✕</button>
          </span>
        `;
      })
      .join('');
    const emptyPh = t('clickSelectVersions', { n: (field.allowedValues || []).length });
    const placeholder = selectedKeys.length > 0 ? '' : emptyPh;
    return `
      <div class="form-field" data-tr-field-wrap="${escapeHtml(fid)}">
        <div class="label-row">
          <label class="label">${escapeHtml(field.name)}${reqMark}</label>
          ${sourceBadge}
        </div>
        <div class="multi-picker is-collapsible tr-ver-picker" data-tr-ver-picker="${escapeHtml(fid)}">
          <div class="tr-inline-box tr-inline-box--caret" data-tr-inline-box>
            <span class="tr-inline-chips" data-tr-ver-chips="${escapeHtml(fid)}">${chipsHtml}</span>
            <input
              type="text"
              class="tr-inline-input"
              data-tr-ver-search="${escapeHtml(fid)}"
              data-tr-empty-placeholder="${escapeHtml(emptyPh)}"
              placeholder="${escapeHtml(placeholder)}"
              autocomplete="off"
            />
            <span class="multi-picker-caret" aria-hidden="true">▾</span>
          </div>
          <div class="multi-picker-list" data-tr-ver-list="${escapeHtml(fid)}">
            ${renderTransitionVersionPickerList(field, '')}
          </div>
        </div>
      </div>
    `;
  }

  // 3. Multi-select options (e.g. SDLC(s))
  if (field.schemaType === 'array' && field.allowedValues && field.allowedValues.length > 0) {
    const selectedSet = new Set((Array.isArray(val) ? val : []).map(String));
    const pillsHtml = field.allowedValues
      .map((opt) => {
        const key = getOptionKey(opt);
        const checked = selectedSet.has(key);
        return `
          <label class="tr-option-pill ${checked ? 'is-checked' : ''}">
            <input type="checkbox" data-tr-multi-opt="${escapeHtml(fid)}" value="${escapeHtml(key)}" ${checked ? 'checked' : ''} />
            <span>${escapeHtml(opt.label)}</span>
          </label>
        `;
      })
      .join('');
    return `
      <div class="form-field" data-tr-field-wrap="${escapeHtml(fid)}">
        <div class="label-row">
          <label class="label">${escapeHtml(field.name)}${reqMark}</label>
          ${sourceBadge}
        </div>
        <div class="tr-option-grid">${pillsHtml}</div>
      </div>
    `;
  }

  // 4. Single select (Priority, Resolution, Root Cause, etc.)
  if (field.allowedValues && field.allowedValues.length > 0) {
    const curVal = String(val || '');
    const optionsHtml = [
      `<option value="">${escapeHtml(t('selectFieldOpt', { name: field.name }))}</option>`,
      ...field.allowedValues.map((opt) => {
        const key = getOptionKey(opt);
        return `<option value="${escapeHtml(key)}" ${curVal === key ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`;
      })
    ].join('');
    return `
      <div class="form-field" data-tr-field-wrap="${escapeHtml(fid)}">
        <div class="label-row">
          <label class="label">${escapeHtml(field.name)}${reqMark}</label>
          ${sourceBadge}
        </div>
        <select class="select" data-tr-field="${escapeHtml(fid)}">${optionsHtml}</select>
      </div>
    `;
  }

  // 5. Textarea (RCA or custom textarea)
  if (role === 'rca' || /textarea/i.test(field.schemaCustom || '')) {
    const textVal = String(val || '');
    const rows = role === 'rca' ? 4 : 3;
    const placeholder =
      role === 'rca'
        ? t('transitionRcaPlaceholder')
        : t('enterFieldPlaceholder', { name: field.name });
    return `
      <div class="form-field" data-tr-field-wrap="${escapeHtml(fid)}">
        <div class="label-row">
          <label class="label">${escapeHtml(field.name)}${reqMark}</label>
          ${sourceBadge}
        </div>
        <textarea
          class="textarea textarea-sm"
          rows="${rows}"
          data-tr-field="${escapeHtml(fid)}"
          placeholder="${escapeHtml(placeholder)}"
        >${escapeHtml(textVal)}</textarea>
      </div>
    `;
  }

  // 6. Single user picker
  if (field.schemaType === 'user') {
    const userObj = val && typeof val === 'object' ? val : null;
    return `
      <div class="form-field" data-tr-field-wrap="${escapeHtml(fid)}">
        <div class="label-row">
          <label class="label">${escapeHtml(field.name)}${reqMark}</label>
          ${sourceBadge}
        </div>
        <div class="search-box search-box--compact">
          <input
            type="text"
            class="input input-sm"
            data-tr-single-user-search="${escapeHtml(fid)}"
            value="${escapeHtml(userObj ? userObj.displayName || userObj.name : '')}"
            placeholder="${escapeHtml(t('assigneePlaceholder'))}"
            autocomplete="off"
          />
          <div class="dropdown hidden" data-tr-user-dropdown="${escapeHtml(fid)}"></div>
        </div>
      </div>
    `;
  }

  // 7. Generic text / number input
  const inputType = field.schemaType === 'number' ? 'number' : 'text';
  return `
    <div class="form-field" data-tr-field-wrap="${escapeHtml(fid)}">
      <div class="label-row">
        <label class="label">${escapeHtml(field.name)}${reqMark}</label>
        ${sourceBadge}
      </div>
      <input
        type="${inputType}"
        class="input input-sm"
        data-tr-field="${escapeHtml(fid)}"
        value="${escapeHtml(String(val || ''))}"
        placeholder="${escapeHtml(t('enterFieldPlaceholder', { name: field.name }))}"
        autocomplete="off"
      />
    </div>
  `;
}

function renderTransitionFields() {
  if (!els.transitionFieldsContainer) return;
  const { fields, actionType } = state.transitionModal;
  if (!Array.isArray(fields) || fields.length === 0) {
    els.transitionFieldsContainer.innerHTML = '';
    return;
  }

  // Pair Priority + Resolution and PICs + Fix Version/s side by side
  const htmlParts = [];
  let i = 0;
  while (i < fields.length) {
    const f1 = fields[i];
    const f2 = fields[i + 1];
    const r1 = classifyTransitionFieldRole(f1);
    const r2 = f2 ? classifyTransitionFieldRole(f2) : '';
    if ((r1 === 'priority' && r2 === 'resolution') || (r1 === 'pics' && r2 === 'fixVersions')) {
      htmlParts.push(
        `<div class="form-grid-2">${renderTransitionFieldControl(f1, actionType)}${renderTransitionFieldControl(f2, actionType)}</div>`
      );
      i += 2;
      continue;
    }
    htmlParts.push(renderTransitionFieldControl(f1, actionType));
    i += 1;
  }
  els.transitionFieldsContainer.innerHTML = htmlParts.join('');
}

function refreshTransitionUserChips(fieldId) {
  const chipsEl = els.transitionFieldsContainer?.querySelector(
    `[data-tr-user-chips="${CSS.escape(fieldId)}"]`
  );
  if (!chipsEl) return;
  const users = Array.isArray(state.transitionModal.values[fieldId])
    ? state.transitionModal.values[fieldId]
    : [];
  chipsEl.innerHTML = users
    .map((u) => {
      const uKey = getTransitionUserKey(u);
      return `
        <span class="chip">
          <span class="chip-key">${escapeHtml(u.displayName || u.name)}</span>
          <button type="button" class="chip-remove" data-tr-user-remove="${escapeHtml(fieldId)}" data-tr-user-key="${escapeHtml(uKey)}" title="${escapeHtml(t('removeBtn'))}">✕</button>
        </span>
      `;
    })
    .join('');
  const searchEl = els.transitionFieldsContainer?.querySelector(
    `[data-tr-user-search="${CSS.escape(fieldId)}"]`
  );
  if (searchEl) {
    searchEl.placeholder = users.length > 0 ? '' : (searchEl.dataset.trEmptyPlaceholder || t('assigneePlaceholder'));
  }
}

function refreshTransitionVersionField(fieldId) {
  const field = state.transitionModal.fields.find((f) => f.fieldId === fieldId);
  if (!field) return;
  const chipsEl = els.transitionFieldsContainer?.querySelector(
    `[data-tr-ver-chips="${CSS.escape(fieldId)}"]`
  );
  const searchEl = els.transitionFieldsContainer?.querySelector(
    `[data-tr-ver-search="${CSS.escape(fieldId)}"]`
  );
  const listEl = els.transitionFieldsContainer?.querySelector(
    `[data-tr-ver-list="${CSS.escape(fieldId)}"]`
  );
  const selectedKeys = Array.isArray(state.transitionModal.values[fieldId])
    ? state.transitionModal.values[fieldId]
    : [];
  if (chipsEl) {
    chipsEl.innerHTML = selectedKeys
      .map((k) => {
        const opt = (field.allowedValues || []).find((o) => getOptionKey(o) === String(k));
        const label = opt ? opt.label : String(k);
        return `
          <span class="chip">
            <span class="chip-key">${escapeHtml(label)}</span>
            <button type="button" class="chip-remove" data-tr-ver-remove="${escapeHtml(fieldId)}" data-tr-ver-key="${escapeHtml(k)}" title="${escapeHtml(t('removeBtn'))}">✕</button>
          </span>
        `;
      })
      .join('');
  }
  if (searchEl) {
    searchEl.placeholder = selectedKeys.length > 0 ? '' : (searchEl.dataset.trEmptyPlaceholder || '');
  }
  if (listEl) {
    listEl.innerHTML = renderTransitionVersionPickerList(field, searchEl ? searchEl.value : '');
  }
}

async function performTransitionUserSearch(fieldId, query, isSingle = false) {
  const dd = els.transitionFieldsContainer?.querySelector(
    `[data-tr-user-dropdown="${CSS.escape(fieldId)}"]`
  );
  if (!dd) return;
  if (!state.config.baseUrl) {
    dd.classList.add('hidden');
    return;
  }

  dd.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddSearchingUsers'))}</div>`;
  dd.classList.remove('hidden');

  const projectKey =
    state.transitionModal.issue?.projectKey ||
    state.transitionModal.record?.projectKey ||
    state.config.defaultProjectKey ||
    '';

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_USERS',
    config: state.config,
    projectKey,
    query
  });

  if (!res?.ok || !Array.isArray(res.users) || res.users.length === 0) {
    dd.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddNoMatchingUsers'))}</div>`;
    return;
  }

  dd._usersCache = res.users;
  dd.innerHTML = res.users
    .map(
      (u, idx) => `
      <div class="dropdown-item" data-tr-user-pick="${escapeHtml(fieldId)}" data-tr-user-idx="${idx}" data-tr-user-single="${isSingle ? '1' : '0'}">
        <div class="dropdown-title">${escapeHtml(u.displayName || u.name)}</div>
        <div class="dropdown-sub">${escapeHtml(u.name || u.emailAddress || u.accountId || '')}</div>
      </div>
    `
    )
    .join('');
}

function clearTransitionAttachments() {
  const list = Array.isArray(state.transitionModal.attachments) ? state.transitionModal.attachments : [];
  for (const att of list) {
    revokeAttachmentUrl(att);
  }
  state.transitionModal.attachments = [];
  if (els.transitionFileInput) {
    els.transitionFileInput.value = '';
  }
  renderTransitionAttachments();
}

function addTransitionAttachmentFromFile(file, customName = '') {
  const entry = createAttachmentEntry(file, customName);
  if (!entry) return null;
  entry.uploaded = false;
  if (!Array.isArray(state.transitionModal.attachments)) {
    state.transitionModal.attachments = [];
  }
  state.transitionModal.attachments.push(entry);
  renderTransitionAttachments();
  return entry;
}

function renderTransitionAttachments() {
  if (!els.transitionAttachmentGrid || !els.transitionAttachmentCountBadge) return;
  const list = Array.isArray(state.transitionModal.attachments) ? state.transitionModal.attachments : [];
  els.transitionAttachmentCountBadge.textContent = String(list.length);
  els.transitionAttachmentGrid.innerHTML = list
    .map((att) => {
      const sizeStr = formatFileSize(att.size);
      let thumbHtml = '<span class="att-file-icon">📄</span>';
      if (att.isImage) {
        thumbHtml = `<img class="att-thumb" src="${att.previewUrl}" alt="${escapeHtml(att.name)}" />`;
      } else if (att.isVideo) {
        thumbHtml = `
          <video class="att-thumb att-video" src="${att.previewUrl}" muted playsinline preload="metadata"></video>
          <span class="att-badge">${escapeHtml(t('attVideoBadge'))}</span>
        `;
      }

      const statusBadgeHtml = att.uploadError
        ? `<span class="att-badge att-badge--error" title="${escapeHtml(att.uploadError)}">${escapeHtml(t('attFailedBadge'))}</span>`
        : att.uploaded
          ? `<span class="att-badge att-badge--success">${escapeHtml(t('attUploadedBadge'))}</span>`
          : '';

      const removeBtnHtml = att.uploaded
        ? ''
        : `<button type="button" class="btn-link btn-link--muted" data-tr-att-remove="${escapeHtml(att.id)}">${escapeHtml(t('attRemoveBtn'))}</button>`;

      return `
        <div class="att-card${att.uploadError ? ' att-card--failed' : ''}">
          <div class="att-thumb-wrap">
            ${thumbHtml}
            ${statusBadgeHtml}
            ${sizeStr ? `<span class="att-size">${escapeHtml(sizeStr)}</span>` : ''}
          </div>
          <div class="att-foot">
            <div class="att-name" title="${escapeHtml(att.uploadError ? `${att.name} — ${att.uploadError}` : att.name)}">${escapeHtml(att.name)}</div>
            <div class="att-btns">
              <span></span>
              ${removeBtnHtml}
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

async function captureTransitionScreenshot() {
  if (!state.transitionModal.open || state.transitionModal.actionType !== 'close') return;
  const tab = await getActiveTab();
  if (els.transitionCaptureScreenshotBtn) els.transitionCaptureScreenshotBtn.disabled = true;
  const res = await sendRuntimeMessage({
    type: 'CAPTURE_SCREENSHOT',
    windowId: tab?.windowId
  });
  if (els.transitionCaptureScreenshotBtn) els.transitionCaptureScreenshotBtn.disabled = false;

  if (!res.ok) {
    showToast(res.error || t('toastScreenshotFailed'), 'error', 3200);
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const blob = dataUrlToBlob(res.dataUrl, 'image/png');
  addTransitionAttachmentFromFile(blob, `verify-${stamp}.png`);
  showToast(t('toastScreenshotCaptured'), 'success');
}

function closeTransitionModal() {
  clearTransitionAttachments();
  state.transitionModal.open = false;
  state.transitionModal.loading = false;
  state.transitionModal.submitting = false;
  if (els.transitionModal) {
    els.transitionModal.classList.add('hidden');
  }
}

async function openTransitionModal(record, actionType = 'close') {
  if (!record?.key) return;
  if (!state.config.baseUrl) {
    showToast(t('ddConfigJiraFirst'), 'error', 2600);
    return;
  }

  clearTransitionAttachments();
  const isClose = actionType === 'close';
  state.transitionModal = {
    open: true,
    loading: true,
    submitting: false,
    actionType,
    record,
    issue: null,
    transition: null,
    fields: [],
    values: {},
    sources: {},
    extractedRca: '',
    attachments: []
  };

  els.transitionModalTitle.textContent = isClose ? t('transitionModalCloseTitle') : t('transitionModalReopenTitle');
  els.transitionStatusFlow.classList.add('hidden');
  els.transitionIssueMeta.classList.remove('hidden');
  els.transitionIssueKeyLink.textContent = record.key;
  els.transitionIssueKeyLink.href = record.browseUrl || '#';
  els.transitionIssueSummary.textContent = record.summary || '';
  els.transitionLoadingHint.classList.remove('hidden');
  els.transitionFormContent.classList.add('hidden');
  els.transitionFieldsContainer.innerHTML = '';
  els.transitionCommentInput.value = '';
  els.transitionCommentInput.placeholder = isClose
    ? t('transitionCloseCommentPlaceholder')
    : t('transitionReopenCommentPlaceholder');
  if (els.transitionAttachmentsWrap) {
    els.transitionAttachmentsWrap.classList.toggle('hidden', !isClose);
    els.transitionAttachmentsWrap.classList.remove('is-dragover');
  }
  renderTransitionAttachments();
  showTransitionError('');

  els.submitTransitionBtn.disabled = true;
  els.submitTransitionBtn.textContent = isClose ? t('histCloseBugBtn') : t('histReopenBugBtn');
  els.submitTransitionBtn.className = `btn btn-sm ${isClose ? 'btn-success-solid' : 'btn-warning-solid'}`;

  els.transitionModal.classList.remove('hidden');

  let res;
  try {
    res = await sendRuntimeMessage({
      type: 'JIRA_GET_TRANSITION_CONTEXT',
      config: state.config,
      issueKey: record.key
    });
  } catch (err) {
    res = { ok: false, error: err?.message || t('transitionLoadFailed') };
  }

  // Guard against user closing modal while request was in flight
  if (!state.transitionModal.open || state.transitionModal.record?.key !== record.key) {
    return;
  }

  state.transitionModal.loading = false;
  els.transitionLoadingHint.classList.add('hidden');

  if (!res?.ok) {
    showTransitionError(res?.error || t('transitionLoadFailed'));
    return;
  }

  const issue = res.issue;
  const transitions = Array.isArray(res.transitions) ? res.transitions : [];
  const matched = pickMatchingTransition(transitions, actionType);

  if (!matched) {
    const availNames = transitions.map((tr) => tr.name).filter(Boolean).join(', ') || t('noneOption');
    showTransitionError(
      t('transitionNotAvailable', {
        action: isClose ? t('histCloseBugBtn') : t('histReopenBugBtn'),
        status: issue?.status || record.status || '-',
        available: availNames
      })
    );
    return;
  }

  const sortedFields = [...(matched.fields || [])]
    .filter((f) => String(f.fieldId || '').toLowerCase() !== 'comment')
    .sort((a, b) => getTransitionFieldOrder(a) - getTransitionFieldOrder(b));

  const { values, sources } = buildInitialTransitionValues(
    sortedFields,
    issue,
    res.extractedRca || '',
    actionType
  );

  state.transitionModal.issue = issue;
  state.transitionModal.transition = matched;
  state.transitionModal.fields = sortedFields;
  state.transitionModal.values = values;
  state.transitionModal.sources = sources;
  state.transitionModal.extractedRca = res.extractedRca || '';

  const fromStatus = issue?.status || record.status || '';
  const toStatus = matched.to?.name || '';
  if (fromStatus && toStatus) {
    els.transitionStatusFlow.textContent = `${fromStatus} → ${toStatus}`;
    els.transitionStatusFlow.classList.remove('hidden');
  }
  if (issue?.summary) {
    els.transitionIssueSummary.textContent = issue.summary;
  }

  renderTransitionFields();
  els.transitionFormContent.classList.remove('hidden');
  els.submitTransitionBtn.disabled = false;
}

function applyOptimisticBugStatus(issueKey, nextStatus, nextStatusCategory = '') {
  const key = String(issueKey || '').trim().toUpperCase();
  if (!key || !nextStatus) return;

  const patchList = (list) => {
    if (!Array.isArray(list)) return false;
    let changed = false;
    for (const item of list) {
      if (String(item?.key || '').trim().toUpperCase() === key) {
        item.status = nextStatus;
        if (nextStatusCategory) item.statusCategory = nextStatusCategory;
        changed = true;
      }
    }
    return changed;
  };

  patchList(state.historyRemoteBugs);
  patchList(state.historyExactSearchBugs);
  if (patchList(state.history)) {
    chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: state.history });
  }
}

async function handleSubmitTransition() {
  const tm = state.transitionModal;
  if (!tm.open || tm.loading || tm.submitting || !tm.transition || !tm.record?.key) return;

  showTransitionError('');
  const isClose = tm.actionType === 'close';
  const commentText = String(els.transitionCommentInput.value || '').trim();

  // Validate required fields
  const missingLabels = [];
  for (const field of tm.fields) {
    if (!isTransitionFieldRequired(field, tm.actionType)) continue;
    const val = tm.values[field.fieldId];
    const isEmpty =
      val === undefined ||
      val === null ||
      (typeof val === 'string' && !val.trim()) ||
      (Array.isArray(val) && val.length === 0);
    if (isEmpty) {
      missingLabels.push(field.name || field.fieldId);
    }
  }
  if (!commentText) {
    missingLabels.push(t('transitionCommentLabel'));
  }

  if (missingLabels.length > 0) {
    showTransitionError(t('transitionMissingRequired', { fields: missingLabels.join(', ') }));
    return;
  }

  // Format user objects cleanly for Jira Server vs Cloud before sending
  const isCloud =
    state.config.deploymentMode === 'cloud' ||
    (state.config.deploymentMode !== 'server' && /\.atlassian\.net/i.test(state.config.baseUrl || ''));
  const formatUserForJira = (u) => {
    if (!u || typeof u !== 'object') return null;
    if (isCloud && u.accountId) return { accountId: u.accountId };
    if (u.name) return { name: u.name };
    if (u.accountId) return { accountId: u.accountId };
    return null;
  };

  const fieldsPayload = {};
  for (const field of tm.fields) {
    const val = tm.values[field.fieldId];
    if (val === undefined || val === null) continue;
    if (field.schemaType === 'array' && field.schemaItems === 'user') {
      const formattedUsers = (Array.isArray(val) ? val : []).map(formatUserForJira).filter(Boolean);
      if (formattedUsers.length > 0) {
        fieldsPayload[field.fieldId] = formattedUsers;
      }
    } else if (field.schemaType === 'user') {
      const formattedUser = formatUserForJira(val);
      if (formattedUser) {
        fieldsPayload[field.fieldId] = formattedUser;
      }
    } else if (Array.isArray(val)) {
      if (val.length > 0) fieldsPayload[field.fieldId] = val;
    } else if (typeof val === 'string') {
      if (val.trim()) fieldsPayload[field.fieldId] = val;
    } else {
      fieldsPayload[field.fieldId] = val;
    }
  }

  tm.submitting = true;
  els.submitTransitionBtn.disabled = true;

  // Upload close attachments before transitioning (some Jira workflows lock attachments once Closed)
  const allAtts = isClose && Array.isArray(tm.attachments) ? tm.attachments : [];
  const pendingAtts = allAtts.filter((att) => !att.uploaded && att.file);
  if (pendingAtts.length > 0) {
    const failedMessages = [];
    for (let i = 0; i < pendingAtts.length; i++) {
      const att = pendingAtts[i];
      els.submitTransitionBtn.textContent = t('uploadingAttBtn', { i: i + 1, total: pendingAtts.length });
      try {
        await uploadAttachment(state.config, tm.record.key, att.file, att.name);
        att.uploaded = true;
        delete att.uploadError;
      } catch (err) {
        const msg = err?.message || 'Upload failed';
        att.uploadError = msg;
        failedMessages.push(`${att.name}: ${msg}`);
      }
    }
    renderTransitionAttachments();
    if (failedMessages.length > 0) {
      tm.submitting = false;
      els.submitTransitionBtn.disabled = false;
      els.submitTransitionBtn.textContent = isClose ? t('histCloseBugBtn') : t('histReopenBugBtn');
      showTransitionError(t('transitionUploadAttFailed', { details: failedMessages.join('; ') }));
      return;
    }
  }

  els.submitTransitionBtn.textContent = isClose ? t('transitionClosingBtn') : t('transitionReopeningBtn');

  let res;
  try {
    res = await sendRuntimeMessage({
      type: 'JIRA_TRANSITION_ISSUE',
      config: state.config,
      issueKey: tm.record.key,
      payload: {
        transitionId: tm.transition.id,
        fields: fieldsPayload,
        fieldMetas: tm.fields,
        comment: commentText
      }
    });
  } catch (err) {
    res = { ok: false, error: err?.message || t('transitionSubmitFailed') };
  }

  tm.submitting = false;
  els.submitTransitionBtn.disabled = false;
  els.submitTransitionBtn.textContent = isClose ? t('histCloseBugBtn') : t('histReopenBugBtn');

  if (!res?.ok) {
    showTransitionError(res?.error || t('transitionSubmitFailed'));
    return;
  }

  const issueKey = tm.record.key;
  const uploadedAttCount = allAtts.filter((att) => att.uploaded).length;
  const nextStatus = tm.transition.to?.name || (isClose ? 'Closed' : 'Open');
  const nextCat = tm.transition.to?.statusCategory || (isClose ? 'done' : 'new');

  applyOptimisticBugStatus(issueKey, nextStatus, nextCat);
  closeTransitionModal();
  renderHistory();
  showToast(
    isClose
      ? uploadedAttCount > 0
        ? t('toastBugClosedWithAtts', { key: issueKey, n: uploadedAttCount })
        : t('toastBugClosed', { key: issueKey })
      : t('toastBugReopened', { key: issueKey }),
    'success',
    3000
  );

  // Sync fresh status from Jira in background
  if (state.historyBugQuery) {
    executeHistoryBugSearch(true);
  } else {
    loadHistoryBugsFromJira(true);
  }
}

// ==================== Per-Project Bug Defaults (Settings) ====================
function setCfgProjDefAssignee(user) {
  if (!user) {
    state.cfgProjDefAssignee = null;
    els.cfgProjDefAssigneeInput.value = '';
    els.clearCfgProjDefAssigneeBtn.classList.add('hidden');
  } else {
    state.cfgProjDefAssignee = {
      accountId: user.accountId || '',
      name: user.name || '',
      displayName: user.displayName || user.name || ''
    };
    els.cfgProjDefAssigneeInput.value = state.cfgProjDefAssignee.displayName;
    els.clearCfgProjDefAssigneeBtn.classList.remove('hidden');
  }
  renderCfgProjDefDevSuggestions();
}

function getScopeDisplayInfo(scopeKey) {
  const key = String(scopeKey || '').trim().toUpperCase();
  if (!key) return null;
  const cached = state.linkedReqDetailsMap[key];
  const linked = (state.linkedRequirements || []).find((r) => r.key === key);
  const pinned = (state.config.recentWorkItems || []).find((w) => w.key === key);
  const recent = (state.recentReqs || []).find((r) => r.key === key);
  return {
    key,
    summary: cached?.summary || linked?.summary || pinned?.summary || recent?.summary || '',
    status: cached?.status || linked?.status || ''
  };
}

function renderCfgProjDefScopeUI() {
  if (!els.cfgProjDefActiveTitle) return;
  const curKey = String(state.cfgProjDefScope || '').trim().toUpperCase();
  if (!curKey) {
    els.cfgProjDefActiveTitle.innerHTML = '';
    return;
  }
  const info = getScopeDisplayInfo(curKey);
  els.cfgProjDefActiveTitle.innerHTML = `
    <span>${isTicketKey(info.key) ? '🎫' : '📁'} ${escapeHtml(info.key)}${info.summary ? ` · ${escapeHtml(info.summary)}` : ''}</span>
    ${info.status ? `<span class="chip-status">${escapeHtml(info.status)}</span>` : ''}
  `;
}

function parseTokenList(raw) {
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map((s) => String(s || '').trim()).filter(Boolean)));
  }
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[,，;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function renderCfgProjDefDevSuggestions(scopeKey = state.cfgProjDefScope) {
  if (!els.cfgProjDefDevSuggestions) return;
  const key = String(scopeKey || '').trim().toUpperCase();
  const issue = key ? state.linkedReqDetailsMap[key] : null;
  const devs = Array.isArray(issue?.developers) ? issue.developers : [];

  if (!issue || devs.length === 0) {
    els.cfgProjDefDevSuggestions.classList.add('hidden');
    els.cfgProjDefDevSuggestions.innerHTML = '';
    return;
  }

  const activeId = state.cfgProjDefAssignee?.accountId || state.cfgProjDefAssignee?.name || '';
  els.cfgProjDefDevSuggestions.classList.remove('hidden');
  els.cfgProjDefDevSuggestions.innerHTML =
    `<span>${escapeHtml(t('reqDevsLabel', { key: issue.key }))}</span>` +
    devs
      .map((dev, idx) => {
        const id = dev.accountId || dev.name || '';
        const isSelected = Boolean(activeId && id && activeId === id);
        const tag = dev.sourceLabel ? ` (${dev.sourceLabel})` : '';
        return `<button type="button" class="dev-chip ${isSelected ? 'is-selected' : ''}" data-pick-projdef-dev="${idx}">${escapeHtml(dev.displayName)}${escapeHtml(tag)}</button>`;
      })
      .join('');
}


async function ensureTicketDetailsForProjDef(scopeKey) {
  const key = String(scopeKey || '').trim().toUpperCase();
  if (!isTicketKey(key) || !state.config.baseUrl) return;
  if (state.linkedReqDetailsMap[key]) {
    renderCfgProjDefScopeUI();
    renderCfgProjDefDevSuggestions(key);
    return;
  }
  const res = await sendRuntimeMessage({
    type: 'JIRA_GET_ISSUE_DETAILS',
    config: state.config,
    issueKey: key
  });
  if (res.ok && res.issue) {
    state.linkedReqDetailsMap[key] = res.issue;
    if (String(state.cfgProjDefScope || '').trim().toUpperCase() === key) {
      renderCfgProjDefScopeUI();
      renderCfgProjDefDevSuggestions(key);
    }
  }
}

function renderProjDefCheckboxItem(kind, label, checked) {
  return `
    <label class="multi-picker-option" data-opt-label="${escapeHtml(label.toLowerCase())}">
      <input type="checkbox" data-projdef-check="${kind}" value="${escapeHtml(label)}" ${checked ? 'checked' : ''} />
      <span>${escapeHtml(label)}</span>
    </label>
  `;
}

function renderCfgProjDefVersionPicker(query = '') {
  if (!els.cfgProjDefVersionChips || !els.cfgProjDefVersionList) return;
  const selected = state.cfgProjDefVersions || [];
  const selectedLower = new Set(selected.map((s) => s.toLowerCase()));

  // Selected chips (identical style to Bug Fields)
  els.cfgProjDefVersionChips.innerHTML = selected
    .map(
      (label) => `
        <span class="chip">
          <span class="chip-text">${escapeHtml(label)}</span>
          <button type="button" class="chip-remove" data-projdef-chip-remove="versions" data-projdef-val="${escapeHtml(label)}">✕</button>
        </span>
      `
    )
    .join('');

  const verField = state.allCreateFields.find(isAffectsVersionField);
  const allVals = verField?.allowedValues || [];
  const q = String(query || '').trim().toLowerCase();

  els.cfgProjDefVersionSearch.placeholder =
    allVals.length > 0
      ? t('clickSelectVersions', { n: allVals.length })
      : t('projDefVersionsPlaceholder');

  if (allVals.length === 0) {
    els.cfgProjDefVersionList.innerHTML = `<div class="empty-hint">${escapeHtml(t('noMatchingVersions'))}</div>`;
    return;
  }

  const cmp = (a, b) =>
    String(a.label || '').localeCompare(String(b.label || ''), undefined, {
      numeric: true,
      sensitivity: 'base'
    });

  const hasGroupMeta = allVals.some(
    (opt) => typeof opt.released === 'boolean' || typeof opt.archived === 'boolean'
  );

  if (hasGroupMeta) {
    const released = [];
    const unreleased = [];
    const archived = [];
    for (const opt of allVals) {
      if (opt.archived === true) archived.push(opt);
      else if (opt.released === true) released.push(opt);
      else unreleased.push(opt);
    }
    released.sort(cmp);
    unreleased.sort(cmp);
    archived.sort(cmp);

    const filterFn = (opt) => !q || String(opt.label || '').toLowerCase().includes(q);
    const mUnreleased = unreleased.filter(filterFn);
    const mReleased = released.filter(filterFn);
    const mArchived = q ? archived.filter(filterFn) : [];

    const blocks = [];
    if (mUnreleased.length > 0) {
      blocks.push(
        `<div class="multi-picker-group-title">Unreleased Versions</div>` +
          mUnreleased
            .map((opt) => renderProjDefCheckboxItem('versions', opt.label, selectedLower.has(opt.label.toLowerCase())))
            .join('')
      );
    }
    if (mReleased.length > 0) {
      blocks.push(
        `<div class="multi-picker-group-title">Released Versions</div>` +
          mReleased
            .map((opt) => renderProjDefCheckboxItem('versions', opt.label, selectedLower.has(opt.label.toLowerCase())))
            .join('')
      );
    }
    if (q && mArchived.length > 0) {
      blocks.push(
        `<div class="multi-picker-group-title">Archived Versions</div>` +
          mArchived
            .map((opt) => renderProjDefCheckboxItem('versions', opt.label, selectedLower.has(opt.label.toLowerCase())))
            .join('')
      );
    }

    if (blocks.length === 0) {
      els.cfgProjDefVersionList.innerHTML = `<div class="empty-hint">${escapeHtml(t('noMatchingVersions'))}</div>`;
      return;
    }

    if (!q && archived.length > 0) {
      blocks.push(
        `<div class="multi-picker-more-hint">${escapeHtml(t('archivedHiddenHint', { n: archived.length }))}</div>`
      );
    }
    els.cfgProjDefVersionList.innerHTML = blocks.join('');
    return;
  }

  const matched = allVals.filter((opt) => !q || String(opt.label || '').toLowerCase().includes(q));
  els.cfgProjDefVersionList.innerHTML =
    matched.length > 0
      ? matched
          .map((opt) => renderProjDefCheckboxItem('versions', opt.label, selectedLower.has(opt.label.toLowerCase())))
          .join('')
      : `<div class="empty-hint">${escapeHtml(t('noMatchingVersions'))}</div>`;
}

function renderCfgProjDefCountryPicker(query = '') {
  if (!els.cfgProjDefCountryChips || !els.cfgProjDefCountryList) return;
  const selected = state.cfgProjDefCountries || [];
  const selectedLower = new Set(selected.map((s) => s.toLowerCase()));

  // Selected chips (identical style to Bug Fields)
  els.cfgProjDefCountryChips.innerHTML = selected
    .map(
      (label) => `
        <span class="chip">
          <span class="chip-text">${escapeHtml(label)}</span>
          <button type="button" class="chip-remove" data-projdef-chip-remove="countries" data-projdef-val="${escapeHtml(label)}">✕</button>
        </span>
      `
    )
    .join('');

  const countryField = getCountryFieldMeta();
  const options =
    countryField && countryField.allowedValues.length > 0
      ? countryField.allowedValues.map((opt) => opt.label)
      : ['ID', 'VN', 'TH', 'MY', 'PH', 'SG'];
  const q = String(query || '').trim().toLowerCase();

  els.cfgProjDefCountrySearch.placeholder = t('clickEditFilterField', { name: 'Applicable Countries' });

  const matched = options.filter((label) => !q || label.toLowerCase().includes(q));
  els.cfgProjDefCountryList.innerHTML =
    matched.length > 0
      ? matched
          .map((label) => renderProjDefCheckboxItem('countries', label, selectedLower.has(label.toLowerCase())))
          .join('')
      : `<div class="empty-hint">${escapeHtml(t('noMatchingVersions'))}</div>`;
}

function syncCfgProjDefSelectOptions() {
  const fillSelect = (selectEl, firstLabel, fieldMeta, fallbackList) => {
    if (!selectEl) return;
    const prev = selectEl.value;
    const opts =
      fieldMeta && fieldMeta.allowedValues.length > 0
        ? fieldMeta.allowedValues.map((o) => o.label)
        : fallbackList;
    const list = [...opts];
    if (prev && !list.some((o) => o.toLowerCase() === prev.toLowerCase())) {
      list.push(prev);
    }
    selectEl.innerHTML =
      `<option value="">${escapeHtml(firstLabel)}</option>` +
      list.map((label) => `<option value="${escapeHtml(label)}">${escapeHtml(label)}</option>`).join('');
    if (prev) {
      const hit = list.find((o) => o.toLowerCase() === prev.toLowerCase());
      selectEl.value = hit || prev;
    }
  };

  fillSelect(
    els.cfgProjDefTerminal,
    t('optAutoDetectUa'),
    state.allCreateFields.find(isClientTerminalField),
    ['PC-web', 'mobile-web', 'app']
  );
  fillSelect(
    els.cfgProjDefEnv,
    t('optNotSet'),
    getEnvFieldMeta(),
    ['Dev', 'SIT', 'UAT', 'Beta', 'Prod']
  );
  fillSelect(
    els.cfgProjDefReproRate,
    t('optDefaultAlways'),
    state.allCreateFields.find(isReproRateField),
    ['Always', 'Intermittent', 'Not Reproduced']
  );
}

function loadProjectDefaultIntoSettingsForm(scopeKey) {
  const key = String(scopeKey || '').trim().toUpperCase();
  const saved = (state.config.projectDefaults || {})[key] || {};
  const pinnedMatch = (state.config.recentWorkItems || []).find((w) => w.key === key);

  setCfgProjDefAssignee(saved.assignee || null);
  state.cfgProjDefVersions = parseTokenList(saved.versions || '');
  state.cfgProjDefCountries = parseTokenList(saved.countries || '');

  if (els.cfgProjDefVersionSearch) els.cfgProjDefVersionSearch.value = '';
  if (els.cfgProjDefCountrySearch) els.cfgProjDefCountrySearch.value = '';
  els.cfgProjDefVersionPicker?.classList.remove('is-open');
  els.cfgProjDefCountryPicker?.classList.remove('is-open');

  syncCfgProjDefSelectOptions();
  els.cfgProjDefTerminal.value = String(saved.clientTerminal || '');
  els.cfgProjDefEnv.value = String(saved.env || pinnedMatch?.defaultEnv || '');
  els.cfgProjDefReproRate.value = String(saved.reproRate || '');
  if (els.cfgProjDefGuidelines) {
    els.cfgProjDefGuidelines.value = String(saved.bugHandlingGuidelines || '');
  }

  renderCfgProjDefVersionPicker('');
  renderCfgProjDefCountryPicker('');
  renderCfgProjDefDevSuggestions(key);
  ensureTicketDetailsForProjDef(key);
}

function renderProjectDefaultsSection() {
  if (!els.projDefCard) return;
  if (!state.cfgProjDefOpen || !state.cfgProjDefScope) {
    els.projDefCard.classList.add('hidden');
    return;
  }
  els.projDefCard.classList.remove('hidden');
  renderCfgProjDefScopeUI();
  loadProjectDefaultIntoSettingsForm(state.cfgProjDefScope);
}

function closeTicketDefaultsEditor() {
  state.cfgProjDefOpen = false;
  if (els.projDefCard) {
    els.projDefCard.classList.add('hidden');
  }
  renderConfiguredRecentWorkChips();
}

function openTicketDefaultsEditor(scopeKey) {
  const key = String(scopeKey || '').trim().toUpperCase();
  if (!key) return;
  // Toggle closed if clicking the same Ticket again
  if (state.cfgProjDefOpen && state.cfgProjDefScope === key) {
    closeTicketDefaultsEditor();
    return;
  }
  state.cfgProjDefScope = key;
  state.cfgProjDefOpen = true;
  renderProjectDefaultsSection();
  renderConfiguredRecentWorkChips();
  if (els.projDefCard) {
    els.projDefCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    els.projDefCard.classList.remove('card--highlight');
    void els.projDefCard.offsetWidth;
    els.projDefCard.classList.add('card--highlight');
  }
}

let cfgProjDefAssigneeTimer = null;
async function performCfgProjDefAssigneeSearch(query) {
  const scope = state.cfgProjDefScope || els.projectSelect.value || 'CS';
  const projectKey = scope.includes('-') ? scope.split('-')[0] : scope;
  const cfg = readConfigFromSettingsForm();
  if (!cfg.baseUrl || !projectKey) {
    els.cfgProjDefAssigneeDropdown.classList.add('hidden');
    return;
  }
  els.cfgProjDefAssigneeDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddSearchingUsers'))}</div>`;
  els.cfgProjDefAssigneeDropdown.classList.remove('hidden');

  const res = await sendRuntimeMessage({
    type: 'JIRA_SEARCH_USERS',
    config: cfg,
    projectKey,
    query
  });

  if (!res.ok || !Array.isArray(res.users) || res.users.length === 0) {
    els.cfgProjDefAssigneeDropdown.innerHTML = `<div class="dropdown-empty">${escapeHtml(t('ddNoUsersFound'))}</div>`;
    return;
  }

  els.cfgProjDefAssigneeDropdown.innerHTML = res.users
    .map(
      (u) => `
        <div class="dropdown-item" data-projdef-user-account="${escapeHtml(u.accountId)}"
             data-projdef-user-name="${escapeHtml(u.name)}"
             data-projdef-user-display="${escapeHtml(u.displayName)}">
          <div class="dropdown-summary"><strong>${escapeHtml(u.displayName)}</strong>${u.name ? ` (${escapeHtml(u.name)})` : ''}</div>
          ${u.emailAddress ? `<div class="capture-meta">${escapeHtml(u.emailAddress)}</div>` : ''}
        </div>
      `
    )
    .join('');
}


// ==================== Settings ====================
function syncSettingsFormFromState() {
  els.cfgBaseUrl.value = state.config.baseUrl || '';
  els.cfgDeploymentMode.value = state.config.deploymentMode || 'auto';
  els.cfgAuthMode.value = state.config.authMode || 'cookie';
  els.cfgUsername.value = state.config.username || '';
  els.cfgToken.value = state.config.token || '';
  if (els.cfgLanguage) els.cfgLanguage.value = state.config.language || 'auto';
  els.cfgDefaultPriority.value = state.config.defaultPriorityName || 'P2';
  els.cfgDefaultCountries.value = state.config.defaultCountries || '';
  els.cfgDefaultIssueType.value = state.config.defaultIssueTypeName || '';
  els.cfgDefaultLinkType.value = state.config.defaultLinkTypeName || 'Relates';
  els.cfgLinkDirection.value = state.config.linkDirection || 'inward';
  renderCountryQuickChips();
  renderConfiguredRecentWorkChips();
  renderProjectDefaultsSection();
  updateAuthFieldsVisibility();
}

function updateAuthFieldsVisibility() {
  const mode = els.cfgAuthMode.value;
  if (mode === 'cookie') {
    els.cfgUsernameWrap.classList.add('hidden');
    els.cfgTokenWrap.classList.add('hidden');
    els.authHintBox.textContent = t('authHintCookie');
  } else if (mode === 'pat') {
    els.cfgUsernameWrap.classList.add('hidden');
    els.cfgTokenWrap.classList.remove('hidden');
    els.authHintBox.textContent = t('authHintPat');
  } else {
    els.cfgUsernameWrap.classList.remove('hidden');
    els.cfgTokenWrap.classList.remove('hidden');
    els.authHintBox.textContent = t('authHintBasic');
  }
}

function readConfigFromSettingsForm() {
  return {
    ...state.config,
    baseUrl: els.cfgBaseUrl.value.trim().replace(/\/+$/, ''),
    deploymentMode: els.cfgDeploymentMode.value,
    authMode: els.cfgAuthMode.value,
    username: els.cfgUsername.value.trim(),
    token: els.cfgToken.value.trim(),
    language: els.cfgLanguage?.value || state.config.language || 'auto',
    defaultProjectKey: els.cfgDefaultProject.value || state.config.defaultProjectKey || 'CS',
    defaultPriorityName: els.cfgDefaultPriority.value.trim() || 'P2',
    defaultCountries: els.cfgDefaultCountries.value.trim(),
    defaultIssueTypeName: els.cfgDefaultIssueType.value.trim(),
    defaultLinkTypeName: els.cfgDefaultLinkType.value.trim() || 'Relates',
    linkDirection: els.cfgLinkDirection.value || 'inward'
  };
}

async function handleTestConnection(options = {}) {
  const silent = Boolean(options && options.silent);
  const autoDetectedUrl = options && options.autoDetectedUrl ? String(options.autoDetectedUrl) : '';
  const tempCfg = readConfigFromSettingsForm();
  if (!tempCfg.baseUrl) {
    if (!silent) showToast(t('toastEnterBaseUrl'), 'error');
    return false;
  }

  els.testConnBtn.disabled = true;
  els.testConnBtn.textContent = t('testingConnBtn');
  els.testConnResult.classList.add('hidden');

  const res = await sendRuntimeMessage({
    type: 'JIRA_TEST_CONNECTION',
    config: tempCfg
  });

  els.testConnBtn.disabled = false;
  els.testConnBtn.textContent = t('testConnBtn');

  if (!res.ok) {
    state.authState = 'unauthenticated';
    updateConnectionBadge();
    const isCookieUnauthorized =
      (tempCfg.authMode || 'cookie') === 'cookie' &&
      (res.status === 401 || /\b401\b/.test(String(res.error || '')));

    if (isCookieUnauthorized) {
      const host = getJiraHostLabel(tempCfg.baseUrl) || tempCfg.baseUrl;
      const loginUrl = buildJiraLoginUrl(tempCfg.baseUrl, tempCfg.deploymentMode);
      els.testConnResult.className = 'conn-test-result conn-test-result--auth';
      els.testConnResult.innerHTML = `
        <div class="conn-test-auth-title">${escapeHtml(t('connNotLoggedInTitle'))}</div>
        <div class="conn-test-auth-desc">${escapeHtml(t('connNotLoggedInDesc', { host }))}</div>
        <div class="conn-test-auth-actions">
          <button type="button" class="btn btn-xs btn-primary" data-conn-open-login="${escapeHtml(loginUrl)}">${escapeHtml(t('connOpenJiraLoginBtn'))}</button>
          <button type="button" class="btn btn-xs btn-outline" data-conn-retry>${escapeHtml(t('connRetryTestBtn'))}</button>
        </div>
      `;
      els.testConnResult.querySelector('[data-conn-open-login]')?.addEventListener('click', (e) => {
        const targetUrl = e.currentTarget.getAttribute('data-conn-open-login');
        if (targetUrl) chrome.tabs.create({ url: targetUrl });
      });
      els.testConnResult.querySelector('[data-conn-retry]')?.addEventListener('click', () => {
        handleTestConnection();
      });
    } else {
      els.testConnResult.className = 'conn-test-result conn-test-result--err';
      els.testConnResult.textContent = t('connFailed', { err: res.error || t('unknownError') });
    }
    els.testConnResult.classList.remove('hidden');
    return false;
  }

  state.authState = 'connected';
  tempCfg.lastConnectedUser = res.user?.displayName || '';
  tempCfg.lastConnectedUsername = res.user?.name || '';
  tempCfg.lastConnectedAccountId = res.user?.accountId || '';
  state.config = tempCfg;
  await saveConfig();
  updateConnectionBadge();

  const verInfo = res.serverInfo?.version
    ? ` (${res.serverInfo.deploymentType || res.detectedDeployment} v${res.serverInfo.version})`
    : ` (${res.detectedDeployment === 'cloud' ? 'Jira Cloud' : 'Jira Server/DC'})`;

  els.testConnResult.className = 'conn-test-result conn-test-result--ok';
  els.testConnResult.textContent = t('connSuccess', { user: res.user.displayName, ver: verInfo });
  els.testConnResult.classList.remove('hidden');

  if (autoDetectedUrl) {
    showToast(t('toastAutoConnected', { user: res.user.displayName }), 'success', 3200);
  }

  await loadJiraProjectsAndMeta(silent, true);
  await applyConfiguredRecentWorkItems(false);
  return true;
}

async function handleSaveSettings() {
  // If user typed a key into recent work input without clicking "+ 添加", auto-add it
  const pendingWorkInput = els.cfgRecentWorkInput.value.trim();
  if (pendingWorkInput && classifyWorkItemKey(pendingWorkInput)) {
    const parsed = classifyWorkItemKey(pendingWorkInput);
    const list = state.config.recentWorkItems || [];
    const existing = list.find((w) => w.key === parsed.key);
    state.config.recentWorkItems = [
      {
        key: parsed.key,
        kind: parsed.kind,
        summary: existing?.summary || '',
        defaultEnv: String(existing?.defaultEnv || ''),
        autoLink: existing?.autoLink !== undefined ? Boolean(existing.autoLink) : !list.some((w) => w.kind === 'issue' && w.autoLink === true)
      },
      ...list.filter((w) => w.key !== parsed.key)
    ].slice(0, 6);
    normalizeRecentWorkDefaultSelection();
    els.cfgRecentWorkInput.value = '';
    renderConfiguredRecentWorkChips();
  }

  state.config = readConfigFromSettingsForm();
  await saveConfig();
  applyLanguageUI(state.config.language, true);
  updateConnectionBadge();
  showToast(t('toastSettingsSaved'), 'success');

  if (state.config.baseUrl) {
    await loadJiraProjectsAndMeta(true, true);
    await applyConfiguredRecentWorkItems(true);
  }
  switchTab('bug');
}

// ==================== Onboarding / Quick Start Guide ====================
const GUIDE_STEPS = [
  {
    icon: '🚀',
    titleKey: 'guideStep1Title',
    descKey: 'guideStep1Desc',
    bulletsKey: 'guideStep1Bullets',
    tipKey: 'guideStep1Tip',
    tab: null,
    targetId: null,
    docked: false
  },
  {
    icon: '🔌',
    titleKey: 'guideStep2Title',
    descKey: 'guideStep2Desc',
    bulletsKey: 'guideStep2Bullets',
    tipKey: 'guideStep2Tip',
    tab: 'settings',
    targetId: 'settingsConnCard',
    docked: true
  },
  {
    icon: '📌',
    titleKey: 'guideStep3Title',
    descKey: 'guideStep3Desc',
    bulletsKey: 'guideStep3Bullets',
    tipKey: 'guideStep3Tip',
    tab: 'settings',
    targetId: 'settingsPinnedWorkCard',
    docked: true
  },
  {
    icon: '📡',
    titleKey: 'guideStep4Title',
    descKey: 'guideStep4Desc',
    bulletsKey: 'guideStep4Bullets',
    tipKey: 'guideStep4Tip',
    tab: 'bug',
    targetId: 'pinnedContextBar',
    docked: true
  },
  {
    icon: '📝',
    titleKey: 'guideStep5Title',
    descKey: 'guideStep5Desc',
    bulletsKey: 'guideStep5Bullets',
    tipKey: 'guideStep5Tip',
    tab: 'bug',
    targetId: 'basicInfoCard',
    docked: true
  },
  {
    icon: '📋',
    titleKey: 'guideStep6Title',
    descKey: 'guideStep6Desc',
    bulletsKey: 'guideStep6Bullets',
    tipKey: 'guideStep6Tip',
    tab: 'history',
    targetId: 'historyFilterCard',
    docked: true
  }
];

function clearGuideSpotlight() {
  document.querySelectorAll('.guide-spotlight').forEach((el) => {
    el.classList.remove('guide-spotlight');
  });
}

async function markOnboardingCompleted() {
  if (state.onboardingCompleted) return;
  state.onboardingCompleted = true;
  try {
    await chrome.storage.local.set({
      [STORAGE_KEYS.ONBOARDING]: { completed: true, version: 1, completedAt: new Date().toISOString() }
    });
  } catch {
    // Ignore storage error
  }
}

function renderGuideStep() {
  if (!state.guideOpen || !els.onboardingOverlay) return;
  const total = GUIDE_STEPS.length;
  const idx = Math.max(0, Math.min(state.guideStepIndex, total - 1));
  state.guideStepIndex = idx;
  const step = GUIDE_STEPS[idx];

  clearGuideSpotlight();

  if (step.tab) {
    switchTab(step.tab);
  }

  els.onboardingOverlay.classList.toggle('is-docked', Boolean(step.docked));
  document.body.classList.toggle('guide-tour-active', Boolean(step.docked));

  if (step.targetId) {
    const targetEl = $(step.targetId);
    if (targetEl) {
      targetEl.classList.add('guide-spotlight');
      requestAnimationFrame(() => {
        try {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch {
          // Ignore scroll errors
        }
      });
    }
  }

  els.guideIcon.textContent = step.icon;
  els.guideStepBadge.textContent = t('guideStepProgress', { current: idx + 1, total });
  els.guideTitle.textContent = t(step.titleKey);
  els.guideDesc.textContent = t(step.descKey);

  const bullets = t(step.bulletsKey);
  if (Array.isArray(bullets) && bullets.length > 0) {
    els.guideBullets.innerHTML = bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join('');
    els.guideBullets.classList.remove('hidden');
  } else {
    els.guideBullets.innerHTML = '';
    els.guideBullets.classList.add('hidden');
  }

  const tip = step.tipKey ? t(step.tipKey) : '';
  if (tip) {
    els.guideTip.textContent = tip;
    els.guideTip.classList.remove('hidden');
  } else {
    els.guideTip.textContent = '';
    els.guideTip.classList.add('hidden');
  }

  // Render clickable progress dots
  els.guideDots.innerHTML = GUIDE_STEPS.map(
    (_, i) =>
      `<button type="button" class="guide-dot ${i === idx ? 'is-active' : ''}" data-guide-dot="${i}" aria-label="${escapeHtml(
        t('guideStepProgress', { current: i + 1, total })
      )}"></button>`
  ).join('');

  const isFirst = idx === 0;
  const isLast = idx === total - 1;

  els.guidePrevBtn.classList.toggle('hidden', isFirst);
  els.guideSkipBtn.classList.toggle('hidden', isLast);

  if (isLast && !state.config.baseUrl) {
    els.guideActionBtn.textContent = t('guideGoConfigBtn');
    els.guideActionBtn.classList.remove('hidden');
  } else {
    els.guideActionBtn.classList.add('hidden');
  }

  if (isFirst) {
    els.guideNextBtn.textContent = t('guideStartTourBtn');
  } else if (isLast) {
    els.guideNextBtn.textContent = t('guideDoneBtn');
  } else {
    els.guideNextBtn.textContent = t('guideNextBtn');
  }
}

function openGuide(startStep = 0) {
  if (!els.onboardingOverlay) return;
  if (!state.guideOpen) {
    state.guideReturnTab = document.querySelector('.nav-tab.is-active')?.dataset?.tab || 'bug';
  }
  state.guideOpen = true;
  state.guideStepIndex = startStep;
  els.onboardingOverlay.classList.remove('hidden');
  renderGuideStep();
}

async function closeGuide({ targetTab = null, showCompletedToast = false } = {}) {
  if (!state.guideOpen) return;
  state.guideOpen = false;
  clearGuideSpotlight();
  document.body.classList.remove('guide-tour-active');
  els.onboardingOverlay.classList.add('hidden');
  els.onboardingOverlay.classList.remove('is-docked');
  await markOnboardingCompleted();

  if (targetTab) {
    switchTab(targetTab);
  } else if (state.guideReturnTab) {
    switchTab(state.guideReturnTab);
  }

  if (showCompletedToast) {
    showToast(t('guideToastCompleted'), 'success', 3200);
  }
}

// ==================== Event Bindings ====================
function bindEvents() {
  // Navigation tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Onboarding / Quick Start Guide events
  if (els.guideBtn) {
    els.guideBtn.addEventListener('click', () => openGuide(0));
  }

  // GitHub silent update check & click-to-update modal events
  if (els.updateBtn) {
    els.updateBtn.addEventListener('click', () => openUpdateModal());
  }
  if (els.updateBannerActionBtn) {
    els.updateBannerActionBtn.addEventListener('click', () => openUpdateModal());
  }
  if (els.updateBannerDismissBtn) {
    els.updateBannerDismissBtn.addEventListener('click', () => dismissUpdateBanner());
  }
  if (els.aboutOpenUpdateBtn) {
    els.aboutOpenUpdateBtn.addEventListener('click', () => openUpdateModal());
  }
  if (els.aboutReloadBtn) {
    els.aboutReloadBtn.addEventListener('click', () => {
      chrome.runtime.reload();
    });
  }
  if (els.checkUpdatesBtn) {
    els.checkUpdatesBtn.addEventListener('click', () =>
      checkForExtensionUpdate({ silent: false, openModalOnUpdate: true })
    );
  }
  if (els.aboutOpenExtPageBtn) {
    els.aboutOpenExtPageBtn.addEventListener('click', () => openExtensionDetailsPage());
  }
  if (els.aboutBindDirBtn) {
    els.aboutBindDirBtn.addEventListener('click', () => handleBindInstallDir());
  }
  if (els.aboutClearDirBtn) {
    els.aboutClearDirBtn.addEventListener('click', () => handleClearInstallDir());
  }
  if (els.updateOpenExtPageBtn) {
    els.updateOpenExtPageBtn.addEventListener('click', () => openExtensionDetailsPage());
  }
  if (els.updateChangeDirBtn) {
    els.updateChangeDirBtn.addEventListener('click', () => handleBindInstallDir());
  }
  if (els.updateAutoInstallBtn) {
    els.updateAutoInstallBtn.addEventListener('click', () => handleOneClickOnlineUpdate());
  }
  if (els.closeUpdateModalBtn) {
    els.closeUpdateModalBtn.addEventListener('click', () => closeUpdateModal());
  }
  if (els.updateLaterBtn) {
    els.updateLaterBtn.addEventListener('click', () => closeUpdateModal());
  }
  if (els.updateModalBackdrop) {
    els.updateModalBackdrop.addEventListener('click', () => closeUpdateModal());
  }
  if (els.updateDownloadZipBtn) {
    els.updateDownloadZipBtn.addEventListener('click', async () => {
      const url = state.updateCheck.downloadUrl;
      if (!url) return;
      const btn = els.updateDownloadZipBtn;
      btn.disabled = true;
      btn.textContent = t('updateDownloadingZipBtn');
      try {
        await downloadCleanExtensionZip(url, state.updateCheck.latestVersion, 'jira-bug-extension');
        showToast(t('toastUpdateDownloadStarted'), 'info', 4200);
      } catch {
        chrome.tabs.create({ url });
        showToast(t('toastUpdateDownloadStarted'), 'info', 4200);
      } finally {
        btn.disabled = false;
        btn.textContent = t('updateDownloadZipBtn');
      }
    });
  }
  if (els.updateCopyGitBtn) {
    els.updateCopyGitBtn.addEventListener('click', async () => {
      const cmd = state.updateCheck.gitPullCmd || 'git pull origin main';
      try {
        await navigator.clipboard.writeText(cmd);
        showToast(t('toastUpdateCopiedGit', { cmd }), 'success', 2800);
      } catch {
        showToast(cmd, 'info', 3500);
      }
    });
  }
  if (els.updateViewGithubBtn) {
    els.updateViewGithubBtn.addEventListener('click', () => {
      const url = state.updateCheck.releaseUrl || state.updateCheck.repoUrl;
      if (url) chrome.tabs.create({ url });
    });
  }
  if (els.updateReloadBtn) {
    els.updateReloadBtn.addEventListener('click', () => {
      chrome.runtime.reload();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.updateModal && !els.updateModal.classList.contains('hidden')) {
      closeUpdateModal();
    }
  });
  if (els.guideCloseBtn) {
    els.guideCloseBtn.addEventListener('click', () => closeGuide());
  }
  if (els.guideSkipBtn) {
    els.guideSkipBtn.addEventListener('click', () => closeGuide());
  }
  if (els.onboardingBackdrop) {
    els.onboardingBackdrop.addEventListener('click', () => {
      if (!els.onboardingOverlay.classList.contains('is-docked')) {
        closeGuide();
      }
    });
  }
  if (els.guidePrevBtn) {
    els.guidePrevBtn.addEventListener('click', () => {
      if (state.guideStepIndex > 0) {
        state.guideStepIndex -= 1;
        renderGuideStep();
      }
    });
  }
  if (els.guideNextBtn) {
    els.guideNextBtn.addEventListener('click', () => {
      if (state.guideStepIndex < GUIDE_STEPS.length - 1) {
        state.guideStepIndex += 1;
        renderGuideStep();
      } else {
        closeGuide({ targetTab: 'bug', showCompletedToast: true });
      }
    });
  }
  if (els.guideActionBtn) {
    els.guideActionBtn.addEventListener('click', () => {
      closeGuide({ targetTab: 'settings', showCompletedToast: false });
    });
  }
  if (els.guideDots) {
    els.guideDots.addEventListener('click', (e) => {
      const dot = e.target.closest('[data-guide-dot]');
      if (!dot) return;
      const targetIdx = Number(dot.dataset.guideDot);
      if (!Number.isNaN(targetIdx)) {
        state.guideStepIndex = targetIdx;
        renderGuideStep();
      }
    });
  }
  document.addEventListener('keydown', (e) => {
    if (!state.guideOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeGuide();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (state.guideStepIndex < GUIDE_STEPS.length - 1) {
        state.guideStepIndex += 1;
        renderGuideStep();
      } else {
        closeGuide({ targetTab: 'bug', showCompletedToast: true });
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (state.guideStepIndex > 0) {
        state.guideStepIndex -= 1;
        renderGuideStep();
      }
    }
  });

  // Header quick language toggle
  els.langToggleBtn.addEventListener('click', async () => {
    const nextLang = getCurrentLang() === 'zh' ? 'en' : 'zh';
    state.config.language = nextLang;
    await saveConfig();
    applyLanguageUI(nextLang, true);
    showToast(t('toastLangSwitched'), 'success', 1800);
  });

  els.cfgLanguage.addEventListener('change', async () => {
    state.config.language = els.cfgLanguage.value || 'auto';
    await saveConfig();
    applyLanguageUI(state.config.language, true);
    showToast(t('toastLangSwitched'), 'success', 1800);
  });

  els.connBadge.addEventListener('click', () => switchTab('settings'));
  els.goSettingsBtn.addEventListener('click', () => switchTab('settings'));
  els.openJiraLoginBtn?.addEventListener('click', () => {
    const url = buildJiraLoginUrl(state.config.baseUrl, state.config.deploymentMode);
    if (!url) {
      switchTab('settings');
      return;
    }
    chrome.tabs.create({ url });
  });
  els.recheckAuthBtn?.addEventListener('click', () => {
    runStartupAuthCheck({ fromManualRecheck: true });
  });

  // Error & Result card actions
  els.closeErrorBtn.addEventListener('click', () => els.submitErrorCard.classList.add('hidden'));
  els.copyDebugPayloadBtn.addEventListener('click', async () => {
    const txt = els.copyDebugPayloadBtn.dataset.debugJson || '';
    if (txt) {
      await navigator.clipboard.writeText(txt);
      showToast(t('toastCopiedDebugJson'), 'success');
    }
  });
  els.closeResultBtn.addEventListener('click', () => els.submitResultCard.classList.add('hidden'));
  els.copyResultKeyBtn.addEventListener('click', async () => {
    const key = els.resultIssueLink.dataset.key;
    if (key) {
      await navigator.clipboard.writeText(key);
      showToast(t('toastCopiedKey', { key }), 'success');
    }
  });
  els.copyResultUrlBtn.addEventListener('click', async () => {
    const url = els.resultIssueLink.dataset.url;
    if (url) {
      await navigator.clipboard.writeText(url);
      showToast(t('toastCopiedUrl'), 'success');
    }
  });
  els.cloneResultBugBtn.addEventListener('click', async () => {
    const key = els.resultIssueLink.dataset.key;
    const rec =
      (state.lastSubmittedRecord && state.lastSubmittedRecord.key === key ? state.lastSubmittedRecord : null) ||
      state.history.find((h) => h.key === key) ||
      (key ? { key, projectKey: key.split('-')[0] } : null);
    if (rec) {
      await cloneBugRecordToForm(rec);
    }
  });

  // Page capture refresh
  els.refreshCaptureBtn.addEventListener('click', () => refreshPageCapture(false));

  // Project & meta
  els.projectSelect.addEventListener('change', async () => {
    state.dynamicManualEdited.clear();
    await loadProjectMeta(els.projectSelect.value, false);
    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    applyProjectDefaultAssignee(primaryReq, true);
    syncBugGuidelinesFromDefaults(primaryReq, true);
  });
  els.issueTypeSelect.addEventListener('change', () => {
    loadCreateFields(els.projectSelect.value, els.issueTypeSelect.value);
  });
  els.reloadMetaBtn.addEventListener('click', () => loadJiraProjectsAndMeta(false));

  els.toggleOptionalFieldsBtn.addEventListener('click', () => {
    state.showOptionalFields = !state.showOptionalFields;
    renderRequiredFields();
  });

  els.saveProjectDefaultBtn.addEventListener('click', saveCurrentFormAsProjectDefault);

  els.reqDevSuggestions.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-req-dev]');
    if (!btn) return;
    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    const dev = primaryReq?.developers?.[Number(btn.dataset.pickReqDev)];
    if (dev) {
      setSelectedAssignee(dev);
      showToast(t('toastAssigneeSet', { name: dev.displayName }));
    }
  });

  // Dynamic required fields interactions
  const syncDynMultiPickerUI = (fid, removedVal = null) => {
    const fieldMeta = state.allCreateFields.find((f) => f.fieldId === fid);
    const selected = Array.isArray(state.dynamicFieldValues[fid]) ? state.dynamicFieldValues[fid] : [];
    const escapedFid = CSS.escape(fid);
    const chipsWrap = els.requiredFieldsContainer.querySelector(`[data-dyn-chips="${escapedFid}"]`);
    if (fieldMeta && chipsWrap) {
      chipsWrap.innerHTML = renderMultiSelectedChips(fieldMeta);
    }
    const searchInput = els.requiredFieldsContainer.querySelector(`[data-dyn-search="${escapedFid}"]`);
    if (searchInput) {
      searchInput.placeholder = selected.length > 0 ? '' : (searchInput.dataset.dynEmptyPlaceholder || '');
    }
    if (removedVal !== null) {
      const cb = els.requiredFieldsContainer.querySelector(
        `[data-dyn-check="${escapedFid}"][value="${CSS.escape(removedVal)}"]`
      );
      if (cb) cb.checked = false;
    }
    return fieldMeta;
  };

  els.requiredFieldsContainer.addEventListener('input', (e) => {
    const searchInput = e.target.closest('[data-dyn-search]');
    if (searchInput) {
      const fid = searchInput.dataset.dynSearch;
      const picker = searchInput.closest('.multi-picker.is-collapsible');
      if (picker && !picker.classList.contains('is-open')) {
        els.requiredFieldsContainer
          .querySelectorAll('.multi-picker.is-collapsible.is-open')
          .forEach((other) => {
            if (other !== picker) other.classList.remove('is-open');
          });
        picker.classList.add('is-open');
      }
      const q = searchInput.value.trim().toLowerCase();
      const list = els.requiredFieldsContainer.querySelector(`[data-dyn-list="${CSS.escape(fid)}"]`);
      if (list) {
        const fieldMeta = state.allCreateFields.find((f) => f.fieldId === fid);
        if (isGroupedVersionField(fieldMeta)) {
          const selectedSet = new Set(Array.isArray(state.dynamicFieldValues[fid]) ? state.dynamicFieldValues[fid] : []);
          list.innerHTML = renderGroupedVersionOptions(fieldMeta, selectedSet, q);
        } else {
          list.querySelectorAll('.multi-picker-option').forEach((optEl) => {
            const text = optEl.dataset.optLabel || '';
            optEl.classList.toggle('hidden', Boolean(q) && !text.includes(q));
          });
        }
      }
      return;
    }

    const inputEl = e.target.closest('[data-dyn-input]');
    if (inputEl) {
      const fid = inputEl.dataset.dynInput;
      const fieldMeta = state.allCreateFields.find((f) => f.fieldId === fid);
      if (fieldMeta?.schemaType === 'array') {
        state.dynamicFieldValues[fid] = inputEl.value
          .split(/[,，]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      } else {
        state.dynamicFieldValues[fid] = inputEl.value;
      }
      state.dynamicManualEdited.add(fid);
      delete state.fieldSourceMap[fid];
      inputEl.closest('[data-dyn-wrap]')?.querySelector(`[data-dyn-source="${CSS.escape(fid)}"]`)?.remove();
      inputEl.closest('[data-dyn-wrap]')?.classList.remove('dyn-field-missing');
      saveCurrentFieldMemory();
      if (isEnvField(fieldMeta)) updateEnvMismatchAlert();
    }
  });

  els.requiredFieldsContainer.addEventListener('change', (e) => {
    const checkEl = e.target.closest('[data-dyn-check]');
    if (checkEl) {
      const fid = checkEl.dataset.dynCheck;
      const val = checkEl.value;
      const cur = new Set(Array.isArray(state.dynamicFieldValues[fid]) ? state.dynamicFieldValues[fid] : []);
      if (checkEl.checked) cur.add(val);
      else cur.delete(val);
      state.dynamicFieldValues[fid] = Array.from(cur);

      const fieldMeta = syncDynMultiPickerUI(fid);
      state.dynamicManualEdited.add(fid);
      delete state.fieldSourceMap[fid];
      checkEl.closest('[data-dyn-wrap]')?.querySelector(`[data-dyn-source="${CSS.escape(fid)}"]`)?.remove();
      checkEl.closest('[data-dyn-wrap]')?.classList.remove('dyn-field-missing');
      saveCurrentFieldMemory();
      if (isEnvField(fieldMeta)) updateEnvMismatchAlert();
      return;
    }

    const parentSel = e.target.closest('[data-dyn-cascade-parent]');
    if (parentSel) {
      const fid = parentSel.dataset.dynCascadeParent;
      state.dynamicFieldValues[fid] = { parentId: parentSel.value, childId: '' };
      state.dynamicManualEdited.add(fid);
      saveCurrentFieldMemory();
      renderRequiredFields();
      return;
    }

    const childSel = e.target.closest('[data-dyn-cascade-child]');
    if (childSel) {
      const fid = childSel.dataset.dynCascadeChild;
      const prev = state.dynamicFieldValues[fid] || { parentId: '', childId: '' };
      state.dynamicFieldValues[fid] = { ...prev, childId: childSel.value };
      state.dynamicManualEdited.add(fid);
      saveCurrentFieldMemory();
      return;
    }

    const selectEl = e.target.closest('select[data-dyn-input]');
    if (selectEl) {
      const fid = selectEl.dataset.dynInput;
      state.dynamicFieldValues[fid] = selectEl.value;
      state.dynamicManualEdited.add(fid);
      delete state.fieldSourceMap[fid];
      selectEl.closest('[data-dyn-wrap]')?.querySelector(`[data-dyn-source="${CSS.escape(fid)}"]`)?.remove();
      selectEl.closest('[data-dyn-wrap]')?.classList.remove('dyn-field-missing');
      saveCurrentFieldMemory();
      const fieldMeta = state.allCreateFields.find((f) => f.fieldId === fid);
      if (isEnvField(fieldMeta)) updateEnvMismatchAlert();
      if (isClientTerminalField(fieldMeta)) {
        syncTemplateFieldsForPlatform();
        scheduleSaveDraft();
      }
    }
  });

  // Open collapsible multi-picker dropdown when clicking/focusing its input or inline box
  const openMultiPickerFromTarget = (target) => {
    const picker = target.closest('.multi-picker.is-collapsible');
    if (!picker) return;
    els.requiredFieldsContainer
      .querySelectorAll('.multi-picker.is-collapsible.is-open')
      .forEach((other) => {
        if (other !== picker) other.classList.remove('is-open');
      });
    picker.classList.add('is-open');
  };

  els.requiredFieldsContainer.addEventListener('focusin', (e) => {
    if (e.target.closest('[data-dyn-search]')) {
      openMultiPickerFromTarget(e.target);
    }
  });

  els.requiredFieldsContainer.addEventListener('keydown', (e) => {
    if (e.key !== 'Backspace') return;
    const searchInput = e.target.closest('[data-dyn-search]');
    if (!searchInput || searchInput.value !== '') return;
    const fid = searchInput.dataset.dynSearch;
    const cur = Array.isArray(state.dynamicFieldValues[fid]) ? state.dynamicFieldValues[fid] : [];
    if (cur.length === 0) return;
    const removedVal = cur[cur.length - 1];
    state.dynamicFieldValues[fid] = cur.slice(0, -1);
    const fieldMeta = syncDynMultiPickerUI(fid, removedVal);
    state.dynamicManualEdited.add(fid);
    delete state.fieldSourceMap[fid];
    searchInput.closest('[data-dyn-wrap]')?.querySelector(`[data-dyn-source="${CSS.escape(fid)}"]`)?.remove();
    saveCurrentFieldMemory();
    if (isEnvField(fieldMeta)) updateEnvMismatchAlert();
  });

  els.requiredFieldsContainer.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-dyn-chip-remove]');
    if (removeBtn) {
      const fid = removeBtn.dataset.dynChipRemove;
      const val = removeBtn.dataset.dynVal;
      const cur = Array.isArray(state.dynamicFieldValues[fid]) ? state.dynamicFieldValues[fid] : [];
      state.dynamicFieldValues[fid] = cur.filter((v) => v !== val);
      const fieldMeta = syncDynMultiPickerUI(fid, val);
      state.dynamicManualEdited.add(fid);
      delete state.fieldSourceMap[fid];
      removeBtn.closest('[data-dyn-wrap]')?.querySelector(`[data-dyn-source="${CSS.escape(fid)}"]`)?.remove();
      saveCurrentFieldMemory();
      if (isEnvField(fieldMeta)) updateEnvMismatchAlert();
      return;
    }

    const inlineBox = e.target.closest('[data-dyn-inline-box]');
    if (inlineBox) {
      const searchInput = inlineBox.querySelector('[data-dyn-search]');
      if (searchInput && document.activeElement !== searchInput) {
        searchInput.focus();
      }
      openMultiPickerFromTarget(inlineBox);
      return;
    }

    const nowBtn = e.target.closest('[data-dyn-now]');
    if (nowBtn) {
      const fid = nowBtn.dataset.dynNow;
      const nowLocal = toDateTimeLocalInputValue(new Date());
      state.dynamicFieldValues[fid] = nowLocal;
      state.dynamicManualEdited.add(fid);
      state.fieldSourceMap[fid] = t('sourceNow');
      saveCurrentFieldMemory();
      renderRequiredFields();
      return;
    }

    const switchBtn = e.target.closest('[data-switch-env-field]');
    if (switchBtn) {
      const fid = switchBtn.dataset.switchEnvField;
      const val = switchBtn.dataset.switchEnvVal;
      const fieldMeta = state.allCreateFields.find((f) => f.fieldId === fid);
      if (fieldMeta) {
        state.dynamicFieldValues[fid] = fieldMeta.schemaType === 'array' ? [val] : val;
        delete state.fieldSourceMap[fid];
        saveCurrentFieldMemory();
        renderRequiredFields();
        showToast(t('toastEnvSwitched'), 'success');
      }
      return;
    }
  });

  // Description mode switch (Template vs Raw)
  document.querySelectorAll('.mode-pill[data-desc-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setDescriptionMode(btn.dataset.descMode);
    });
  });

  els.syncTemplateEnvBtn.addEventListener('click', async () => {
    await refreshPageCapture(true);
    syncTemplateAndDynamicEnvFromCapture(true);
    scheduleSaveDraft();
    showToast(t('toastSyncedFromTab'), 'success');
  });

  els.fillCurrentUrlBtn.addEventListener('click', () => {
    const url = (state.pageEnv?.url || state.activeTab?.url || '').trim();
    if (!url) {
      showToast(t('toastNoActiveUrl'), 'error');
      return;
    }
    const existingLines = els.tplPageUrlInput.value
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (existingLines.length === 0) {
      els.tplPageUrlInput.value = url;
      showToast(t('toastFilledUrl'));
    } else if (existingLines.includes(url)) {
      showToast(t('toastUrlAlreadyAdded'));
    } else {
      els.tplPageUrlInput.value = `${existingLines.join('\n')}\n${url}`;
      showToast(t('toastAppendedUrl'));
    }
    autoResizeTextarea(els.tplPageUrlInput);
    scheduleSaveDraft();
  });

  els.tplOsBrowserInput.addEventListener('input', () => {
    state.templateManualEdited.osBrowser = true;
    scheduleSaveDraft();
  });
  els.tplBrowserWebViewInput.addEventListener('input', () => {
    state.templateManualEdited.browserWebView = true;
    scheduleSaveDraft();
  });
  els.tplAccountInput.addEventListener('input', () => {
    autoResizeTextarea(els.tplAccountInput);
    saveTemplateMemory();
    scheduleSaveDraft();
  });
  els.tplTenantInput.addEventListener('input', () => {
    saveTemplateMemory();
    scheduleSaveDraft();
  });
  els.addDiagGroupBtn?.addEventListener('click', () => {
    state.diagnosticGroups.push(createDiagnosticGroup());
    renderDiagnosticGroups();
    const cards = els.diagGroupsContainer?.querySelectorAll('.diag-group-card');
    const lastCard = cards?.[cards.length - 1];
    lastCard?.querySelector('[data-diag-field="apiName"]')?.focus();
    scheduleSaveDraft();
  });

  els.syncTraceFromNetBtn?.addEventListener('click', () => {
    const count = syncDiagnosticsFromSelectedNetwork(true);
    if (count > 0) {
      showToast(t('toastTraceSyncedFromNet', { n: count }), 'success');
    } else {
      showToast(t('toastNoTraceInSelectedNet'), 'info');
    }
  });

  els.diagGroupsContainer?.addEventListener('input', (e) => {
    const fieldEl = e.target.closest('[data-diag-field]');
    if (!fieldEl) return;
    const card = fieldEl.closest('[data-diag-group-id]');
    if (!card) return;
    const group = state.diagnosticGroups.find((g) => g.id === card.dataset.diagGroupId);
    if (!group) return;
    const field = fieldEl.dataset.diagField;
    group[field] = fieldEl.value;
    if (group.sourceNetId) {
      group.sourceNetId = '';
      card.classList.remove('is-synced');
      card.querySelector('.trace-sync-badge')?.remove();
    }
    if (fieldEl.classList.contains('textarea-autogrow')) {
      autoResizeTextarea(fieldEl);
    }
    scheduleSaveDraft();
  });

  els.diagGroupsContainer?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-diag-remove]');
    if (!removeBtn) return;
    const id = removeBtn.dataset.diagRemove;
    if (state.diagnosticGroups.length <= 1) {
      state.diagnosticGroups = [createDiagnosticGroup()];
    } else {
      state.diagnosticGroups = state.diagnosticGroups.filter((g) => g.id !== id);
    }
    renderDiagnosticGroups();
    scheduleSaveDraft();
  });
  [
    els.tplAppVersionInput,
    els.tplDeviceOsInput,
    els.tplBusinessDataInput,
    els.tplModuleInput,
    els.tplPageUrlInput,
    els.tplStepsInput,
    els.tplActualInput,
    els.tplExpectedInput,
    els.tplEvidenceInput
  ].forEach((input) =>
    input.addEventListener('input', () => {
      if (input.classList.contains('textarea-autogrow')) {
        autoResizeTextarea(input);
      }
      scheduleSaveDraft();
    })
  );

  // Title fill shortcut
  els.fillTitleFromErrorBtn.addEventListener('click', () => {
    const firstErr = state.logs.find((l) => l.level === 'error');
    if (firstErr) {
      const clean = firstErr.message.replace(/\s+/g, ' ').trim().slice(0, 100);
      els.summaryInput.value = clean;
      scheduleSaveDraft();
    }
  });

  // Description template
  els.insertTemplateBtn.addEventListener('click', () => {
    const tpl = t('rawInsertTemplateText');
    els.descriptionInput.value = els.descriptionInput.value
      ? `${els.descriptionInput.value}\n\n${tpl}`
      : tpl;
    els.descriptionInput.focus();
    scheduleSaveDraft();
  });

  // Draft auto-save
  els.summaryInput.addEventListener('input', scheduleSaveDraft);
  els.descriptionInput.addEventListener('input', scheduleSaveDraft);
  els.labelsInput.addEventListener('input', scheduleSaveDraft);

  // Requirement search
  els.reqSearchInput.addEventListener('input', () => {
    clearTimeout(reqSearchTimer);
    reqSearchTimer = setTimeout(() => {
      performRequirementSearch(els.reqSearchInput.value.trim());
    }, 300);
  });

  els.reqSearchInput.addEventListener('focus', () => {
    if (state.config.baseUrl) {
      performRequirementSearch(els.reqSearchInput.value.trim());
    }
  });

  els.reqSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = els.reqSearchInput.value.trim();
      if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(val)) {
        addLinkedRequirement({ key: val.toUpperCase(), summary: '' });
        els.reqSearchInput.value = '';
        els.reqDropdown.classList.add('hidden');
      } else {
        performRequirementSearch(val);
      }
    }
  });

  els.addReqManualBtn.addEventListener('click', () => {
    const val = els.reqSearchInput.value.trim();
    if (!val) {
      showToast(t('toastEnterReqKey'), 'error');
      return;
    }
    if (!/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(val)) {
      performRequirementSearch(val);
      return;
    }
    addLinkedRequirement({ key: val.toUpperCase(), summary: '' });
    els.reqSearchInput.value = '';
    els.reqDropdown.classList.add('hidden');
  });

  els.reqDropdown.addEventListener('click', (e) => {
    const item = e.target.closest('[data-req-pick]');
    if (!item) return;
    addLinkedRequirement({
      key: item.dataset.reqPick,
      summary: item.dataset.reqSummary || '',
      issueType: item.dataset.reqType || '',
      browseUrl: item.dataset.reqUrl || ''
    });
    els.reqSearchInput.value = '';
    els.reqDropdown.classList.add('hidden');
  });

  els.selectedReqs.addEventListener('click', async (e) => {
    const pinBtn = e.target.closest('[data-req-pin]');
    if (pinBtn) {
      const key = pinBtn.dataset.reqPin;
      if (isPinnedRecentWork(key)) {
        // Reminder-only on Bug tab: never cancel pinned status by accident
        showToast(t('toastPinReminderOnly', { key }), 'info', 3000);
      } else {
        const req = state.linkedRequirements.find((r) => r.key === key);
        await addConfiguredRecentWorkItem({ key, summary: req?.summary || '' });
        showToast(t('toastPinnedWork', { key }), 'success');
      }
      return;
    }

    const btn = e.target.closest('[data-req-remove]');
    if (btn) removeLinkedRequirement(btn.dataset.reqRemove);
  });

  els.recentReqsList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-recent-req]');
    if (!btn) return;
    const found = state.recentReqs.find((r) => r.key === btn.dataset.recentReq);
    if (found) addLinkedRequirement(found);
  });

  // Assignee search
  els.assigneeInput.addEventListener('input', () => {
    state.selectedAssignee = null;
    els.clearAssigneeBtn.classList.add('hidden');
    clearTimeout(assigneeTimer);
    assigneeTimer = setTimeout(() => {
      performAssigneeSearch(els.assigneeInput.value.trim());
    }, 300);
  });

  els.assigneeInput.addEventListener('focus', () => {
    if (state.config.baseUrl && els.projectSelect.value) {
      performAssigneeSearch(els.assigneeInput.value.trim());
    }
  });

  els.assigneeDropdown.addEventListener('click', (e) => {
    const item = e.target.closest('[data-user-display]');
    if (!item) return;
    setSelectedAssignee({
      accountId: item.dataset.userAccount || '',
      name: item.dataset.userName || '',
      displayName: item.dataset.userDisplay || ''
    });
    els.assigneeDropdown.classList.add('hidden');
  });

  els.clearAssigneeBtn.addEventListener('click', () => {
    setSelectedAssignee(null);
  });

  // Close dropdowns on outside click
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#reqSearchInput') && !e.target.closest('#reqDropdown')) {
      els.reqDropdown.classList.add('hidden');
    }
    if (!e.target.closest('#assigneeInput') && !e.target.closest('#assigneeDropdown')) {
      els.assigneeDropdown.classList.add('hidden');
    }
    if (!e.target.closest('#cfgRecentWorkInput') && !e.target.closest('#cfgRecentWorkDropdown')) {
      els.cfgRecentWorkDropdown.classList.add('hidden');
    }
    if (!e.target.closest('#cfgProjDefAssigneeInput') && !e.target.closest('#cfgProjDefAssigneeDropdown')) {
      els.cfgProjDefAssigneeDropdown.classList.add('hidden');
    }
    if (!e.target.closest('#histRelatedTicketInput') && !e.target.closest('#histRelatedTicketDropdown')) {
      els.histRelatedTicketDropdown.classList.add('hidden');
      syncHistRelatedTicketInputDisplay();
    }
    if (!e.target.closest('.multi-picker')) {
      document
        .querySelectorAll('.multi-picker.is-collapsible.is-open')
        .forEach((el) => el.classList.remove('is-open'));
    }
    if (!e.target.closest('.hist-multi-select')) {
      closeAllHistMultiSelects();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document
        .querySelectorAll('.multi-picker.is-collapsible.is-open')
        .forEach((el) => el.classList.remove('is-open'));
      closeAllHistMultiSelects();
    }
  });

  // Collapsible sections
  document.querySelectorAll('.collapse-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const body = $(targetId);
      if (!body) return;
      body.dataset.userToggled = '1';
      setCollapseState(targetId, !body.classList.contains('is-open'));
    });
  });

  // Log level filter pills
  document.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      state.logFilter = pill.dataset.logFilter;
      document.querySelectorAll('.filter-pill').forEach((p) => {
        p.classList.toggle('is-active', p === pill);
      });
      renderCapturedData();
    });
  });

  // Individual log & network checkboxes
  els.consoleList.addEventListener('change', (e) => {
    const cb = e.target.closest('.log-item-check');
    if (!cb) return;
    const id = cb.dataset.logId;
    if (cb.checked) state.excludedLogIds.delete(id);
    else state.excludedLogIds.add(id);
    els.logsSelectedBadge.textContent = String(getSelectedLogsForSubmit().length);
  });

  // Unified Diagnostics card tabs (Network Data / Console Logs / Manual Trace & cURL)
  document.querySelectorAll('.diag-tab[data-diag-tab]').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      const targetTab = tab.dataset.diagTab;
      setDiagnosticsTab(targetTab);
      if (e.target.tagName !== 'INPUT' && (targetTab === 'network' || targetTab === 'console')) {
        const bodyId = targetTab === 'console' ? 'consoleBody' : 'networkBody';
        const body = $(bodyId);
        if (body && !body.classList.contains('is-open')) {
          setCollapseState(bodyId, true);
        }
      }
    });
  });

  // Module checkboxes: automatically switch tab & expand when checked, collapse when unchecked
  els.includeNetworkCheck.addEventListener('change', () => {
    setDiagnosticsTab('network');
    setCollapseState('networkBody', els.includeNetworkCheck.checked);
    syncDiagnosticsFromSelectedNetwork(false);
  });

  els.includeLogsCheck.addEventListener('change', () => {
    setDiagnosticsTab('console');
    setCollapseState('consoleBody', els.includeLogsCheck.checked);
  });

  // Network multi-select type toggles (Failed / Success)
  els.netTypeFailedCheck.addEventListener('change', () => {
    state.networkTypes.failed = els.netTypeFailedCheck.checked;
    renderNetworkSection();
  });

  els.netTypeSuccessCheck.addEventListener('change', () => {
    state.networkTypes.success = els.netTypeSuccessCheck.checked;
    renderNetworkSection();
  });

  // Network search & paste URL/cURL to auto-sync selection
  els.networkSearchInput.addEventListener('input', () => {
    state.networkSearchQuery = els.networkSearchInput.value;
    renderNetworkSection();
  });

  els.networkSearchInput.addEventListener('paste', (e) => {
    const pasted = (e.clipboardData?.getData('text') || '').trim();
    const looksStructured =
      /^curl\b|^fetch\s*\(|^https?:\/\/|^[\[{]/i.test(pasted) ||
      pasted.includes('\n') ||
      /^(?:x-trace-id|trace-id|traceid|x-request-id|traceparent)\s*:/i.test(pasted) ||
      getAllNetworkRequests().some(
        (r) => r.traceId && r.traceId.toLowerCase() === pasted.toLowerCase()
      );
    if (looksStructured) {
      setTimeout(() => {
        const res = syncNetworkSelectionFromText(pasted);
        if (res.ok) {
          els.networkSearchInput.value = '';
          state.networkSearchQuery = '';
          renderNetworkSection();
          showToast(
            t('netSyncSelectedToast', {
              by: res.matchBy,
              status: res.matched.status || 'ERR',
              method: res.matched.method,
              path: formatShortApiPath(res.matched.url)
            }),
            'success',
            3200
          );
        } else if (res.ambiguousCount) {
          showToast(res.reason, 'info', 4500);
        }
      }, 0);
    }
  });

  els.syncNetworkClipboardBtn.addEventListener('click', async () => {
    try {
      const clipText = await navigator.clipboard.readText();
      const res = syncNetworkSelectionFromText(clipText);
      if (!res.ok) {
        showToast(
          res.reason || t('netSyncClipFallback'),
          res.ambiguousCount ? 'info' : 'error',
          4200
        );
        return;
      }
      showToast(
        t('netSyncSelectedToast', {
          by: res.matchBy,
          status: res.matched.status || 'ERR',
          method: res.matched.method,
          path: formatShortApiPath(res.matched.url)
        }),
        'success',
        3200
      );
    } catch {
      showToast(t('netSyncClipDenied'), 'error', 3400);
    }
  });

  els.selectedNetworkChips.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-net-chip-remove]');
    if (!removeBtn) return;
    const id = removeBtn.dataset.netChipRemove;
    const req = getAllNetworkRequests().find((r) => r.id === id);
    if (req) {
      setNetworkRequestSelected(req, false);
      renderNetworkSection();
    }
  });

  els.networkList.addEventListener('change', (e) => {
    const cb = e.target.closest('.net-item-check');
    if (!cb) return;
    const id = cb.dataset.netId;
    const req = getAllNetworkRequests().find((r) => r.id === id);
    if (req) {
      setNetworkRequestSelected(req, cb.checked);
      cb.closest('.net-row')?.classList.toggle('capture-item--selected', cb.checked);
      renderSelectedNetworkChips();
    }
  });

  // Clicking anywhere on a network row in the sidebar selects/toggles and syncs it
  els.networkList.addEventListener('click', async (e) => {
    const copyTraceBtn = e.target.closest('[data-copy-trace]');
    if (copyTraceBtn) {
      e.stopPropagation();
      const trace = copyTraceBtn.dataset.copyTrace;
      if (trace) {
        await navigator.clipboard.writeText(trace);
        showToast(t('toastCopiedTrace', { trace }), 'success');
      }
      return;
    }
    const detailBtn = e.target.closest('[data-net-detail-toggle]');
    if (detailBtn) {
      e.stopPropagation();
      const id = detailBtn.dataset.netDetailToggle;
      if (state.expandedNetIds.has(id)) state.expandedNetIds.delete(id);
      else state.expandedNetIds.add(id);
      renderNetworkSection();
      return;
    }
    if (e.target.closest('.net-item-check') || e.target.closest('.capture-detail')) return;
    const row = e.target.closest('[data-net-row]');
    if (!row) return;
    const id = row.dataset.netRow;
    const req = getAllNetworkRequests().find((r) => r.id === id);
    if (!req) return;
    const nextChecked = !isNetworkRequestSelected(req);
    setNetworkRequestSelected(req, nextChecked);
    renderNetworkSection();
  });

  // Clear captured logs/network
  els.clearLogsBtn.addEventListener('click', async () => {
    if (state.activeTab?.id >= 0) {
      await sendRuntimeMessage({
        type: 'CLEAR_TAB_CAPTURE',
        tabId: state.activeTab.id,
        target: 'logs'
      });
    }
    state.logs = [];
    state.excludedLogIds.clear();
    renderCapturedData();
    showToast(t('toastClearedLogs'));
  });

  els.clearNetworkBtn.addEventListener('click', async () => {
    if (state.activeTab?.id >= 0) {
      await sendRuntimeMessage({
        type: 'CLEAR_TAB_CAPTURE',
        tabId: state.activeTab.id,
        target: 'network'
      });
    }
    state.network = [];
    state.manualNetwork = [];
    state.excludedFailedNetIds.clear();
    state.selectedSuccessNetIds.clear();
    state.expandedNetIds.clear();
    renderCapturedData();
    showToast(t('toastClearedNetwork'));
  });

  // Screenshots, videos, local files, drag-and-drop & Ctrl+V paste
  els.captureScreenshotBtn.addEventListener('click', captureCurrentTabScreenshot);
  els.recordScreenBtn?.addEventListener('click', () => startScreenRecording('tab'));
  els.recordScreenMonitorBtn?.addEventListener('click', () => startScreenRecording('monitor'));
  els.uploadFileBtn.addEventListener('click', () => els.fileInput.click());
  els.fileInput.addEventListener('change', () => {
    const files = Array.from(els.fileInput.files || []);
    let added = 0;
    for (const file of files) {
      if (addAttachmentFromFile(file)) added++;
    }
    if (added > 0) {
      showToast(t('toastAddedAttachments', { n: added }), 'success');
    }
    els.fileInput.value = '';
  });

  // Drag & drop files (images, videos, logs, etc.) onto attachment card
  let dragDepth = 0;
  els.attachmentCard.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    els.attachmentCard.classList.add('is-dragover');
  });
  els.attachmentCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  els.attachmentCard.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.attachmentCard.classList.remove('is-dragover');
  });
  els.attachmentCard.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.attachmentCard.classList.remove('is-dragover');
    const files = Array.from(e.dataTransfer?.files || []);
    let added = 0;
    let videoCount = 0;
    for (const file of files) {
      const entry = addAttachmentFromFile(file);
      if (entry) {
        added++;
        if (entry.isVideo) videoCount++;
      }
    }
    if (added > 0) {
      showToast(
        videoCount > 0 ? t('toastDroppedWithVideos', { n: added, v: videoCount }) : t('toastDroppedFiles', { n: added }),
        'success'
      );
    }
  });

  // Paste images, copied video files, or any copied files from File Explorer
  document.addEventListener('paste', (e) => {
    const dt = e.clipboardData;
    if (!dt) return;

    const filesToAdd = [];
    const seenSig = new Set();
    const pushFile = (file) => {
      if (!file) return;
      const sig = `${file.name || ''}::${file.size || 0}::${file.type || ''}`;
      if (seenSig.has(sig)) return;
      seenSig.add(sig);
      filesToAdd.push(file);
    };

    for (const file of Array.from(dt.files || [])) {
      pushFile(file);
    }
    for (const item of Array.from(dt.items || [])) {
      if (item.kind === 'file') {
        pushFile(item.getAsFile());
      }
    }

    if (filesToAdd.length === 0) return;

    const addToTransitionClose =
      state.transitionModal.open &&
      !state.transitionModal.loading &&
      state.transitionModal.actionType === 'close';

    let videoCount = 0;
    let imageCount = 0;
    for (const file of filesToAdd) {
      const entry = addToTransitionClose
        ? addTransitionAttachmentFromFile(file)
        : addAttachmentFromFile(file);
      if (entry?.isVideo) videoCount++;
      else if (entry?.isImage) imageCount++;
    }

    if (videoCount > 0) {
      const extra = filesToAdd.length > videoCount ? t('toastPastedVideosExtra', { n: filesToAdd.length }) : '';
      showToast(t('toastPastedVideos', { v: videoCount, extra }), 'success');
    } else if (imageCount === filesToAdd.length) {
      showToast(t('toastPastedImages', { n: imageCount }), 'success');
    } else {
      showToast(t('toastPastedFiles', { n: filesToAdd.length }), 'success');
    }
  });

  els.attachmentGrid.addEventListener('click', (e) => {
    const renameRow = e.target.closest('[data-att-rename]');
    if (renameRow) {
      startInlineAttachmentRename(renameRow.dataset.attRename, renameRow);
      return;
    }
    const removeBtn = e.target.closest('[data-att-remove]');
    if (removeBtn) {
      const target = state.attachments.find((a) => a.id === removeBtn.dataset.attRemove);
      if (target) revokeAttachmentUrl(target);
      state.attachments = state.attachments.filter((a) => a.id !== removeBtn.dataset.attRemove);
      renderAttachments();
      return;
    }
    const annotateBtn = e.target.closest('[data-att-annotate]');
    if (annotateBtn) {
      openAnnotator(annotateBtn.dataset.attAnnotate);
      return;
    }
    const previewVideoBtn = e.target.closest('[data-att-preview-video]');
    if (previewVideoBtn) {
      openVideoPreview(previewVideoBtn.dataset.attPreviewVideo);
      return;
    }
    const downloadBtn = e.target.closest('[data-att-download]');
    if (downloadBtn) {
      const target = state.attachments.find((a) => a.id === downloadBtn.dataset.attDownload);
      if (target?.file) {
        const tempUrl = target.previewUrl || URL.createObjectURL(target.file);
        const a = document.createElement('a');
        a.href = tempUrl;
        a.download = target.name || 'attachment';
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (!target.previewUrl) {
          setTimeout(() => URL.revokeObjectURL(tempUrl), 1000);
        }
      }
      return;
    }
    const retryBtn = e.target.closest('[data-att-retry]');
    if (retryBtn) {
      const target = state.attachments.find((a) => a.id === retryBtn.dataset.attRetry);
      if (target?.file && target.failedIssueKey) {
        retryBtn.disabled = true;
        uploadAttachment(state.config, target.failedIssueKey, target.file, target.name)
          .then(() => {
            const issueKey = target.failedIssueKey;
            revokeAttachmentUrl(target);
            state.attachments = state.attachments.filter((a) => a.id !== target.id);
            renderAttachments();
            showToast(t('toastRetryAttOk', { name: target.name, key: issueKey }), 'success', 3000);
          })
          .catch((err) => {
            target.uploadError = err.message;
            renderAttachments();
            showToast(t('toastUploadAttFailed', { name: target.name, err: err.message }), 'error', 4200);
          });
      }
    }
  });

  // Video preview modal close
  els.closeVideoPreviewBtn.addEventListener('click', closeVideoPreview);
  els.videoPreviewModal.querySelector('.modal-backdrop')?.addEventListener('click', closeVideoPreview);

  // Transition modal (Close / Reopen) events
  els.closeTransitionModalBtn?.addEventListener('click', closeTransitionModal);
  els.cancelTransitionBtn?.addEventListener('click', closeTransitionModal);
  els.transitionModalBackdrop?.addEventListener('click', closeTransitionModal);
  els.submitTransitionBtn?.addEventListener('click', handleSubmitTransition);

  // Transition modal (Close) attachments: screenshot, file picker, drag & drop, remove
  els.transitionCaptureScreenshotBtn?.addEventListener('click', captureTransitionScreenshot);
  els.transitionUploadFileBtn?.addEventListener('click', () => els.transitionFileInput?.click());
  els.transitionFileInput?.addEventListener('change', () => {
    const files = Array.from(els.transitionFileInput.files || []);
    let added = 0;
    for (const file of files) {
      if (addTransitionAttachmentFromFile(file)) added++;
    }
    if (added > 0) {
      showToast(t('toastAddedAttachments', { n: added }), 'success');
    }
    els.transitionFileInput.value = '';
  });

  if (els.transitionAttachmentsWrap) {
    let trDragDepth = 0;
    els.transitionAttachmentsWrap.addEventListener('dragenter', (e) => {
      e.preventDefault();
      trDragDepth++;
      els.transitionAttachmentsWrap.classList.add('is-dragover');
    });
    els.transitionAttachmentsWrap.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    els.transitionAttachmentsWrap.addEventListener('dragleave', (e) => {
      e.preventDefault();
      trDragDepth = Math.max(0, trDragDepth - 1);
      if (trDragDepth === 0) els.transitionAttachmentsWrap.classList.remove('is-dragover');
    });
    els.transitionAttachmentsWrap.addEventListener('drop', (e) => {
      e.preventDefault();
      trDragDepth = 0;
      els.transitionAttachmentsWrap.classList.remove('is-dragover');
      const files = Array.from(e.dataTransfer?.files || []);
      let added = 0;
      let videoCount = 0;
      for (const file of files) {
        const entry = addTransitionAttachmentFromFile(file);
        if (entry) {
          added++;
          if (entry.isVideo) videoCount++;
        }
      }
      if (added > 0) {
        showToast(
          videoCount > 0
            ? t('toastDroppedWithVideos', { n: added, v: videoCount })
            : t('toastDroppedFiles', { n: added }),
          'success'
        );
      }
    });
  }

  els.transitionAttachmentGrid?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-tr-att-remove]');
    if (!removeBtn) return;
    const targetId = removeBtn.dataset.trAttRemove;
    const list = Array.isArray(state.transitionModal.attachments) ? state.transitionModal.attachments : [];
    const target = list.find((a) => a.id === targetId);
    if (target) revokeAttachmentUrl(target);
    state.transitionModal.attachments = list.filter((a) => a.id !== targetId);
    renderTransitionAttachments();
  });

  els.transitionFieldsContainer?.addEventListener('input', (e) => {
    const fieldEl = e.target.closest('[data-tr-field]');
    if (fieldEl) {
      state.transitionModal.values[fieldEl.dataset.trField] = fieldEl.value;
      return;
    }

    const verSearch = e.target.closest('[data-tr-ver-search]');
    if (verSearch) {
      const fid = verSearch.dataset.trVerSearch;
      const picker = verSearch.closest('[data-tr-ver-picker]');
      if (picker) picker.classList.add('is-open');
      const field = state.transitionModal.fields.find((f) => f.fieldId === fid);
      const listEl = els.transitionFieldsContainer.querySelector(`[data-tr-ver-list="${CSS.escape(fid)}"]`);
      if (field && listEl) {
        listEl.innerHTML = renderTransitionVersionPickerList(field, verSearch.value);
      }
      return;
    }

    const userSearch = e.target.closest('[data-tr-user-search]');
    if (userSearch) {
      const fid = userSearch.dataset.trUserSearch;
      clearTimeout(transitionUserSearchTimer);
      transitionUserSearchTimer = setTimeout(() => {
        performTransitionUserSearch(fid, userSearch.value.trim(), false);
      }, 280);
      return;
    }

    const singleUserSearch = e.target.closest('[data-tr-single-user-search]');
    if (singleUserSearch) {
      const fid = singleUserSearch.dataset.trSingleUserSearch;
      if (!singleUserSearch.value.trim()) {
        state.transitionModal.values[fid] = null;
      }
      clearTimeout(transitionUserSearchTimer);
      transitionUserSearchTimer = setTimeout(() => {
        performTransitionUserSearch(fid, singleUserSearch.value.trim(), true);
      }, 280);
    }
  });

  els.transitionFieldsContainer?.addEventListener('change', (e) => {
    const fieldEl = e.target.closest('[data-tr-field]');
    if (fieldEl) {
      state.transitionModal.values[fieldEl.dataset.trField] = fieldEl.value;
      return;
    }

    const multiOpt = e.target.closest('[data-tr-multi-opt]');
    if (multiOpt) {
      const fid = multiOpt.dataset.trMultiOpt;
      const cur = Array.isArray(state.transitionModal.values[fid])
        ? [...state.transitionModal.values[fid]]
        : [];
      const val = String(multiOpt.value);
      if (multiOpt.checked) {
        if (!cur.includes(val)) cur.push(val);
      } else {
        const idx = cur.indexOf(val);
        if (idx >= 0) cur.splice(idx, 1);
      }
      state.transitionModal.values[fid] = cur;
      multiOpt.closest('.tr-option-pill')?.classList.toggle('is-checked', multiOpt.checked);
      return;
    }

    const verToggle = e.target.closest('[data-tr-ver-toggle]');
    if (verToggle) {
      const fid = verToggle.dataset.trVerToggle;
      const cur = Array.isArray(state.transitionModal.values[fid])
        ? [...state.transitionModal.values[fid]]
        : [];
      const val = String(verToggle.value);
      if (verToggle.checked) {
        if (!cur.includes(val)) cur.push(val);
      } else {
        const idx = cur.indexOf(val);
        if (idx >= 0) cur.splice(idx, 1);
      }
      state.transitionModal.values[fid] = cur;
      refreshTransitionVersionField(fid);
    }
  });

  els.transitionFieldsContainer?.addEventListener('focusin', (e) => {
    const verSearch = e.target.closest('[data-tr-ver-search]');
    if (verSearch) {
      verSearch.closest('[data-tr-ver-picker]')?.classList.add('is-open');
      return;
    }
    const userSearch = e.target.closest('[data-tr-user-search]');
    if (userSearch) {
      const fid = userSearch.dataset.trUserSearch;
      performTransitionUserSearch(fid, userSearch.value.trim(), false);
    }
  });

  els.transitionFieldsContainer?.addEventListener('click', (e) => {
    const removeUserBtn = e.target.closest('[data-tr-user-remove]');
    if (removeUserBtn) {
      const fid = removeUserBtn.dataset.trUserRemove;
      const uKey = removeUserBtn.dataset.trUserKey;
      const cur = Array.isArray(state.transitionModal.values[fid])
        ? state.transitionModal.values[fid]
        : [];
      state.transitionModal.values[fid] = cur.filter((u) => getTransitionUserKey(u) !== uKey);
      refreshTransitionUserChips(fid);
      return;
    }

    const pickUserItem = e.target.closest('[data-tr-user-pick]');
    if (pickUserItem) {
      const fid = pickUserItem.dataset.trUserPick;
      const idx = Number(pickUserItem.dataset.trUserIdx);
      const isSingle = pickUserItem.dataset.trUserSingle === '1';
      const dd = pickUserItem.closest('[data-tr-user-dropdown]');
      const user = dd?._usersCache?.[idx];
      if (user) {
        if (isSingle) {
          state.transitionModal.values[fid] = user;
          const inp = els.transitionFieldsContainer.querySelector(
            `[data-tr-single-user-search="${CSS.escape(fid)}"]`
          );
          if (inp) inp.value = user.displayName || user.name || '';
        } else {
          const cur = Array.isArray(state.transitionModal.values[fid])
            ? [...state.transitionModal.values[fid]]
            : [];
          const uKey = getTransitionUserKey(user);
          if (!cur.some((u) => getTransitionUserKey(u) === uKey)) {
            cur.push(user);
          }
          state.transitionModal.values[fid] = cur;
          refreshTransitionUserChips(fid);
          const inp = els.transitionFieldsContainer.querySelector(
            `[data-tr-user-search="${CSS.escape(fid)}"]`
          );
          if (inp) inp.value = '';
        }
      }
      if (dd) dd.classList.add('hidden');
      return;
    }

    const removeVerBtn = e.target.closest('[data-tr-ver-remove]');
    if (removeVerBtn) {
      const fid = removeVerBtn.dataset.trVerRemove;
      const vKey = removeVerBtn.dataset.trVerKey;
      const cur = Array.isArray(state.transitionModal.values[fid])
        ? state.transitionModal.values[fid]
        : [];
      state.transitionModal.values[fid] = cur.filter((k) => String(k) !== String(vKey));
      refreshTransitionVersionField(fid);
      return;
    }

    const inlineBox = e.target.closest('[data-tr-inline-box]');
    if (inlineBox && !e.target.closest('.chip-remove')) {
      const inp = inlineBox.querySelector('.tr-inline-input');
      if (inp) inp.focus();
    }
  });

  document.addEventListener('click', (e) => {
    if (!state.transitionModal.open) return;
    if (!e.target.closest('[data-tr-ver-picker]')) {
      els.transitionFieldsContainer
        ?.querySelectorAll('[data-tr-ver-picker].is-open')
        .forEach((p) => p.classList.remove('is-open'));
    }
    if (!e.target.closest('.search-box')) {
      els.transitionFieldsContainer
        ?.querySelectorAll('[data-tr-user-dropdown]')
        .forEach((d) => d.classList.add('hidden'));
    }
  });

  // Annotator canvas events
  els.toolRectBtn.addEventListener('click', () => setAnnotatorTool('rect'));
  els.toolPenBtn.addEventListener('click', () => setAnnotatorTool('pen'));
  els.toolUndoBtn.addEventListener('click', () => {
    annotator.shapes.pop();
    redrawAnnotator();
  });
  els.cancelAnnotateBtn.addEventListener('click', () => {
    els.annotatorModal.classList.add('hidden');
  });
  els.saveAnnotateBtn.addEventListener('click', () => {
    const att = state.attachments.find((a) => a.id === annotator.attId);
    if (att) {
      els.annotatorCanvas.toBlob((blob) => {
        if (!blob) return;
        revokeAttachmentUrl(att);
        att.file = blob;
        att.size = blob.size;
        att.mimeType = 'image/png';
        att.previewUrl = URL.createObjectURL(blob);
        att.isObjectUrl = true;
        renderAttachments();
        showToast(t('toastSavedAnnotation'), 'success');
      }, 'image/png');
    }
    els.annotatorModal.classList.add('hidden');
  });

  els.annotatorCanvas.addEventListener('pointerdown', (e) => {
    els.annotatorCanvas.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    annotator.drawing = true;
    if (annotator.tool === 'rect') {
      annotator.currentShape = { type: 'rect', x: pt.x, y: pt.y, w: 0, h: 0 };
    } else {
      annotator.currentShape = { type: 'pen', points: [pt] };
    }
  });

  els.annotatorCanvas.addEventListener('pointermove', (e) => {
    if (!annotator.drawing || !annotator.currentShape) return;
    const pt = getCanvasPoint(e);
    if (annotator.currentShape.type === 'rect') {
      annotator.currentShape.w = pt.x - annotator.currentShape.x;
      annotator.currentShape.h = pt.y - annotator.currentShape.y;
    } else {
      annotator.currentShape.points.push(pt);
    }
    redrawAnnotator();
  });

  const finishDrawing = () => {
    if (!annotator.drawing || !annotator.currentShape) return;
    annotator.shapes.push(annotator.currentShape);
    annotator.currentShape = null;
    annotator.drawing = false;
    redrawAnnotator();
  };
  els.annotatorCanvas.addEventListener('pointerup', finishDrawing);
  els.annotatorCanvas.addEventListener('pointercancel', finishDrawing);

  // Form submit & reset
  els.submitBugBtn.addEventListener('click', submitBug);
  let resetConfirmTimer = null;
  let resetConfirmArmed = false;
  const disarmResetConfirm = () => {
    clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
    resetConfirmArmed = false;
    els.resetFormBtn.textContent = t('resetBtn');
    els.resetFormBtn.classList.remove('btn-reset-confirm');
  };
  const hasResettableContent = () =>
    Boolean(
      els.summaryInput.value.trim() ||
        els.descriptionInput.value.trim() ||
        els.labelsInput.value.trim() ||
        els.tplBusinessDataInput.value.trim() ||
        els.tplModuleInput.value.trim() ||
        els.tplPageUrlInput.value.trim() ||
        els.tplStepsInput.value.trim() ||
        els.tplActualInput.value.trim() ||
        els.tplExpectedInput.value.trim() ||
        state.diagnosticGroups.some((g) => !isDiagnosticGroupEmpty(g)) ||
        els.tplEvidenceInput.value.trim() ||
        state.attachments.length > 0
    );

  els.resetFormBtn.addEventListener('click', async () => {
    if (hasResettableContent() && !resetConfirmArmed) {
      resetConfirmArmed = true;
      els.resetFormBtn.textContent = t('resetConfirmBtn');
      els.resetFormBtn.classList.add('btn-reset-confirm');
      resetConfirmTimer = setTimeout(disarmResetConfirm, 3500);
      return;
    }
    disarmResetConfirm();
    els.summaryInput.value = '';
    els.descriptionInput.value = '';
    els.labelsInput.value = '';
    els.tplAppVersionInput.value = '';
    els.tplDeviceOsInput.value = '';
    els.tplBrowserWebViewInput.value = '';
    els.tplBusinessDataInput.value = '';
    els.tplModuleInput.value = '';
    els.tplPageUrlInput.value = '';
    els.tplStepsInput.value = '';
    els.tplActualInput.value = '';
    els.tplExpectedInput.value = '';
    state.diagnosticGroups = [createDiagnosticGroup()];
    els.tplEvidenceInput.value = '';
    state.templateManualEdited = { osBrowser: false, browserWebView: false };
    renderDiagnosticGroups();
    state.dynamicManualEdited.clear();
    state.selectedSuccessNetIds.clear();
    state.manualNetwork = [];
    state.linkedRequirements = [];
    state.primaryReqKey = '';
    setSelectedAssignee(null);
    clearAllAttachments();
    renderLinkedRequirements();
    renderNetworkSection();
    if (state.allCreateFields.length > 0) {
      populateDynamicFieldValues(null);
      renderRequiredFields();
    }
    applyProjectDefaultAssignee(null, true);
    syncBugGuidelinesFromDefaults(null, true);
    syncTemplateAndDynamicEnvFromCapture(false);
    autoResizeAllTemplateTextareas();
    await clearDraft();
    showToast(t('toastFormReset'));
  });

  // History / Ticket Bug List filters & actions
  els.refreshHistoryBtn.addEventListener('click', () => {
    clearTimeout(historyFilterRefreshTimer);
    if (state.historyBugQuery) {
      executeHistoryBugSearch(true);
    } else {
      loadHistoryBugsFromJira(false);
    }
  });

  els.histResetFiltersBtn.addEventListener('click', () => {
    clearTimeout(historyFilterRefreshTimer);
    state.historyBugQuery = '';
    state.historyExactSearchBugs = [];
    state.historyFilterReporter = ['__ME__'];
    state.historyFilterAssignee = [];
    state.historyFilterStatus = ['Resolved'];
    state.historyFilterPriority = [];
    closeAllHistMultiSelects();
    els.histBugSearchInput.value = '';
    syncHistBugSearchClearBtn();
    renderHistory();
    loadHistoryBugsFromJira(true);
  });

  // Top Search Box: search specific Ticket/Bug by key or summary keyword
  els.histBugSearchInput.addEventListener('input', () => {
    state.historyBugQuery = els.histBugSearchInput.value.trim();
    syncHistBugSearchClearBtn();
    if (!state.historyBugQuery) {
      state.historyExactSearchBugs = [];
      renderHistory();
      scheduleHistoryFilterRefresh();
      return;
    }
    renderHistory();
  });

  els.clearHistBugSearchBtn?.addEventListener('click', () => {
    els.histBugSearchInput.value = '';
    state.historyBugQuery = '';
    state.historyExactSearchBugs = [];
    syncHistBugSearchClearBtn();
    renderHistory();
    scheduleHistoryFilterRefresh();
    els.histBugSearchInput.focus();
  });

  els.histBugSearchBtn.addEventListener('click', () => executeHistoryBugSearch(false));
  els.histBugSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      executeHistoryBugSearch(false);
    }
  });

  // Related Ticket Picker: defaults to recent working requirements on focus/click, searchable via Jira
  els.histRelatedTicketInput.addEventListener('focus', () => {
    els.histRelatedTicketInput.select();
    renderHistRelatedTicketRecentDropdown();
  });

  els.histRelatedTicketInput.addEventListener('click', () => {
    if (els.histRelatedTicketDropdown.classList.contains('hidden')) {
      renderHistRelatedTicketRecentDropdown();
    }
  });

  els.histRelatedTicketInput.addEventListener('input', () => {
    const q = els.histRelatedTicketInput.value.trim();
    clearTimeout(histRelatedSearchTimer);
    if (!q) {
      renderHistRelatedTicketRecentDropdown();
      return;
    }
    histRelatedSearchTimer = setTimeout(() => {
      performHistoryRelatedTicketSearch(q);
    }, 300);
  });

  els.histRelatedTicketInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const raw = els.histRelatedTicketInput.value.trim();
      if (!raw) {
        selectHistoryRelatedTicket('', '', true);
      } else if (isTicketKey(raw)) {
        selectHistoryRelatedTicket(raw, '', false);
      } else {
        performHistoryRelatedTicketSearch(raw);
      }
    }
  });

  els.clearHistRelatedTicketBtn.addEventListener('click', () => {
    selectHistoryRelatedTicket('', '', true);
  });

  els.histRelatedTicketDropdown.addEventListener('click', (e) => {
    const item = e.target.closest('[data-hist-related-pick]');
    if (!item) return;
    const key = String(item.dataset.histRelatedPick || '').trim().toUpperCase();
    const sum = item.dataset.histRelatedSummary || '';
    selectHistoryRelatedTicket(key, sum, !key);
  });

  els.histTicketQuickChips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hist-quick-ticket]');
    if (!btn) return;
    const nextTicket = String(btn.dataset.histQuickTicket || '').trim().toUpperCase();
    selectHistoryRelatedTicket(nextTicket, '', true);
  });

  const bindHistMultiFilter = (containerEl, stateKey) => {
    if (!containerEl) return;
    const trigger = containerEl.querySelector('.hist-multi-trigger');
    const menu = containerEl.querySelector('.hist-multi-menu');
    if (!trigger || !menu) return;

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !containerEl.classList.contains('is-open');
      closeAllHistMultiSelects(willOpen ? containerEl : null);
      containerEl.classList.toggle('is-open', willOpen);
      trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      menu.classList.toggle('hidden', !willOpen);
    });

    menu.addEventListener('change', (e) => {
      const cb = e.target;
      if (!(cb instanceof HTMLInputElement) || cb.type !== 'checkbox') return;
      const val = String(cb.value || '').trim();
      if (!val) {
        // Clicking "All" clears all specific selections
        state[stateKey] = [];
      } else {
        const cur = normalizeMultiFilterValues(state[stateKey]);
        const isCaseInsensitive = stateKey === 'historyFilterStatus';
        const matchFn = isCaseInsensitive
          ? (v) => v.toLowerCase() === val.toLowerCase()
          : (v) => v === val;
        if (cb.checked) {
          if (!cur.some(matchFn)) cur.push(val);
        } else {
          const next = cur.filter((v) => !matchFn(v));
          cur.length = 0;
          cur.push(...next);
        }
        state[stateKey] = cur;
      }
      renderHistory();
      scheduleHistoryFilterRefresh();
    });
  };

  bindHistMultiFilter(els.histReporterFilter, 'historyFilterReporter');
  bindHistMultiFilter(els.histAssigneeFilter, 'historyFilterAssignee');
  bindHistMultiFilter(els.histStatusFilter, 'historyFilterStatus');
  bindHistMultiFilter(els.histPriorityFilter, 'historyFilterPriority');

  els.historyList.addEventListener('click', async (e) => {
    const transBtn = e.target.closest('[data-history-transition]');
    if (transBtn) {
      const actionType = transBtn.dataset.historyTransition;
      const idx = Number(transBtn.dataset.historyIdx);
      const rec = state.historyVisibleItems[idx];
      if (rec) {
        await openTransitionModal(rec, actionType);
      }
      return;
    }
    const cloneBtn = e.target.closest('[data-history-clone]');
    if (!cloneBtn) return;
    const idx = Number(cloneBtn.dataset.historyClone);
    const rec = state.historyVisibleItems[idx];
    if (rec) {
      await cloneBugRecordToForm(rec);
    }
  });

  els.clearHistoryBtn.addEventListener('click', async () => {
    state.history = [];
    await chrome.storage.local.set({ [STORAGE_KEYS.HISTORY]: [] });
    renderHistory();
    showToast(t('toastClearedHistory'));
  });

  // Settings
  els.detectJiraUrlBtn.addEventListener('click', () => detectJiraUrlFromOpenTabs(false));
  els.detectedUrlCandidates.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-pick-jira-url]');
    if (!btn) return;
    els.cfgBaseUrl.value = btn.dataset.pickJiraUrl;
    await handleTestConnection({ silent: false, autoDetectedUrl: btn.dataset.pickJiraUrl });
  });

  els.cfgRecentWorkInput.addEventListener('input', () => {
    clearTimeout(cfgRecentSearchTimer);
    cfgRecentSearchTimer = setTimeout(() => {
      performSettingsRecentWorkSearch(els.cfgRecentWorkInput.value.trim());
    }, 300);
  });

  els.cfgRecentWorkInput.addEventListener('focus', () => {
    if (els.cfgBaseUrl.value.trim() || state.config.baseUrl) {
      performSettingsRecentWorkSearch(els.cfgRecentWorkInput.value.trim());
    }
  });

  els.cfgRecentWorkInput.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = els.cfgRecentWorkInput.value.trim();
      if (classifyWorkItemKey(val)) {
        const ok = await addConfiguredRecentWorkItem({ key: val, summary: '' });
        if (ok) {
          els.cfgRecentWorkInput.value = '';
          els.cfgRecentWorkDropdown.classList.add('hidden');
        }
      } else {
        performSettingsRecentWorkSearch(val);
      }
    }
  });

  els.addRecentWorkBtn.addEventListener('click', async () => {
    const val = els.cfgRecentWorkInput.value.trim();
    if (!val) {
      showToast(t('toastEnterKeyOrProject'), 'error');
      return;
    }
    const ok = await addConfiguredRecentWorkItem({ key: val, summary: '' });
    if (ok) {
      els.cfgRecentWorkInput.value = '';
      els.cfgRecentWorkDropdown.classList.add('hidden');
    }
  });

  els.detectOpenIssueBtn.addEventListener('click', async () => {
    const res = await sendRuntimeMessage({ type: 'DETECT_JIRA_CONTEXT' });
    const list = res?.openIssueKeys || [];
    if (list.length === 0) {
      showToast(t('toastNoOpenIssueTab'), 'error', 3200);
      return;
    }
    const top = list[0];
    await addConfiguredRecentWorkItem({ key: top.key, summary: '' });
    showToast(t('toastAddedOpenIssue', { key: top.key }), 'success');
  });

  els.cfgRecentWorkDropdown.addEventListener('click', async (e) => {
    const item = e.target.closest('[data-cfg-recent-pick]');
    if (!item) return;
    await addConfiguredRecentWorkItem({
      key: item.dataset.cfgRecentPick,
      summary: item.dataset.cfgRecentSummary || ''
    });
    els.cfgRecentWorkInput.value = '';
    els.cfgRecentWorkDropdown.classList.add('hidden');
  });

  let defaultCountryTimer = null;
  els.cfgDefaultCountries.addEventListener('input', () => {
    renderCountryQuickChips();
    clearTimeout(defaultCountryTimer);
    defaultCountryTimer = setTimeout(() => {
      applyAndSaveDefaultCountries(els.cfgDefaultCountries.value);
    }, 250);
  });

  els.cfgCountryQuickChips.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cfg-country-toggle]');
    if (!btn) return;
    const label = btn.dataset.cfgCountryToggle;
    const list = String(els.cfgDefaultCountries.value || '')
      .split(/[,，;；\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const countryField = getCountryFieldMeta();
    const targetOpt = countryField ? matchOptionByToken(countryField.allowedValues, label) : null;
    const targetKey = targetOpt ? getOptionKey(targetOpt) : label.toLowerCase();

    const idx = list.findIndex((s) => {
      if (s.toLowerCase() === label.toLowerCase()) return true;
      if (countryField) {
        const m = matchOptionByToken(countryField.allowedValues, s);
        if (m && getOptionKey(m) === targetKey) return true;
      }
      return false;
    });
    if (idx >= 0) list.splice(idx, 1);
    else list.push(label);
    els.cfgDefaultCountries.value = list.join(', ');
    await applyAndSaveDefaultCountries(els.cfgDefaultCountries.value);
  });

  els.cfgDefaultProject.addEventListener('change', async () => {
    state.config.defaultProjectKey = els.cfgDefaultProject.value || 'CS';
    await saveConfig();
    if (state.projects.some((p) => p.key === state.config.defaultProjectKey)) {
      els.projectSelect.value = state.config.defaultProjectKey;
      await loadProjectMeta(state.config.defaultProjectKey, true);
    }
  });

  let defaultPriorityTimer = null;
  els.cfgDefaultPriority.addEventListener('input', () => {
    clearTimeout(defaultPriorityTimer);
    defaultPriorityTimer = setTimeout(async () => {
      state.config.defaultPriorityName = els.cfgDefaultPriority.value.trim() || 'P2';
      await saveConfig();
      const matched = pickPreferredPriority(state.projectMeta.priorities || [], state.config.defaultPriorityName);
      if (matched) els.prioritySelect.value = matched.id;
    }, 250);
  });

  els.cfgRecentWorkChips.addEventListener('change', async (e) => {
    const defRadio = e.target.closest('[data-cfg-recent-default-ticket]');
    if (defRadio && defRadio.checked) {
      const key = defRadio.dataset.cfgRecentDefaultTicket;
      await setDefaultRecentWorkTicket(key);
      showToast(t('toastAutoLinkEnabled', { key }), 'success');
      return;
    }

    const sel = e.target.closest('[data-cfg-recent-env]');
    if (!sel) return;
    await updateConfiguredRecentWorkEnv(sel.dataset.cfgRecentEnv, sel.value);
    showToast(
      sel.value
        ? t('toastSetDefaultEnv', { key: sel.dataset.cfgRecentEnv, env: sel.value })
        : t('toastClearedDefaultEnv', { key: sel.dataset.cfgRecentEnv })
    );
  });

  els.cfgRecentWorkChips.addEventListener('click', (e) => {
    const defBtn = e.target.closest('[data-cfg-recent-defaults]');
    if (defBtn) {
      openTicketDefaultsEditor(defBtn.dataset.cfgRecentDefaults);
      return;
    }
    const btn = e.target.closest('[data-cfg-recent-remove]');
    if (btn) removeConfiguredRecentWorkItem(btn.dataset.cfgRecentRemove);
  });

  els.cfgAuthMode.addEventListener('change', updateAuthFieldsVisibility);
  els.testConnBtn.addEventListener('click', () => handleTestConnection({ silent: false }));
  els.saveSettingsBtn.addEventListener('click', handleSaveSettings);
  els.savePrefsBtn.addEventListener('click', handleSaveSettings);

  // Inline Per-Ticket Bug Defaults Drawer (expands when clicking ⚙ Defaults on a Ticket)
  els.closeProjDefBtn.addEventListener('click', closeTicketDefaultsEditor);

  els.cfgProjDefAssigneeInput.addEventListener('input', () => {
    state.cfgProjDefAssignee = null;
    els.clearCfgProjDefAssigneeBtn.classList.add('hidden');
    clearTimeout(cfgProjDefAssigneeTimer);
    cfgProjDefAssigneeTimer = setTimeout(() => {
      performCfgProjDefAssigneeSearch(els.cfgProjDefAssigneeInput.value.trim());
    }, 300);
  });

  els.cfgProjDefAssigneeInput.addEventListener('focus', () => {
    if (els.cfgBaseUrl.value.trim() || state.config.baseUrl) {
      performCfgProjDefAssigneeSearch(els.cfgProjDefAssigneeInput.value.trim());
    }
  });

  els.cfgProjDefAssigneeDropdown.addEventListener('click', (e) => {
    const item = e.target.closest('[data-projdef-user-display]');
    if (!item) return;
    setCfgProjDefAssignee({
      accountId: item.dataset.projdefUserAccount || '',
      name: item.dataset.projdefUserName || '',
      displayName: item.dataset.projdefUserDisplay || ''
    });
    els.cfgProjDefAssigneeDropdown.classList.add('hidden');
  });

  els.clearCfgProjDefAssigneeBtn.addEventListener('click', () => {
    setCfgProjDefAssignee(null);
  });

  els.cfgProjDefDevSuggestions.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-projdef-dev]');
    if (!btn) return;
    const scope = String(state.cfgProjDefScope || '').trim().toUpperCase();
    const issue = scope ? state.linkedReqDetailsMap[scope] : null;
    const dev = issue?.developers?.[Number(btn.dataset.pickProjdefDev)];
    if (dev) {
      setCfgProjDefAssignee(dev);
    }
  });

  // Open collapsible multi-pickers in Ticket Defaults on focus/click (matches Bug Fields UX)
  const openProjDefPicker = (pickerEl) => {
    if (!pickerEl) return;
    [els.cfgProjDefVersionPicker, els.cfgProjDefCountryPicker].forEach((other) => {
      if (other && other !== pickerEl) other.classList.remove('is-open');
    });
    pickerEl.classList.add('is-open');
  };

  els.cfgProjDefVersionSearch.addEventListener('focus', () => openProjDefPicker(els.cfgProjDefVersionPicker));
  els.cfgProjDefVersionSearch.addEventListener('click', () => openProjDefPicker(els.cfgProjDefVersionPicker));
  els.cfgProjDefVersionSearch.addEventListener('input', () => {
    openProjDefPicker(els.cfgProjDefVersionPicker);
    renderCfgProjDefVersionPicker(els.cfgProjDefVersionSearch.value);
  });
  els.cfgProjDefVersionSearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = els.cfgProjDefVersionSearch.value.trim();
      if (!val) return;
      if (!state.cfgProjDefVersions.some((v) => v.toLowerCase() === val.toLowerCase())) {
        state.cfgProjDefVersions.push(val);
      }
      els.cfgProjDefVersionSearch.value = '';
      renderCfgProjDefVersionPicker('');
    }
  });

  els.cfgProjDefCountrySearch.addEventListener('focus', () => openProjDefPicker(els.cfgProjDefCountryPicker));
  els.cfgProjDefCountrySearch.addEventListener('click', () => openProjDefPicker(els.cfgProjDefCountryPicker));
  els.cfgProjDefCountrySearch.addEventListener('input', () => {
    openProjDefPicker(els.cfgProjDefCountryPicker);
    renderCfgProjDefCountryPicker(els.cfgProjDefCountrySearch.value);
  });
  els.cfgProjDefCountrySearch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = els.cfgProjDefCountrySearch.value.trim();
      if (!val) return;
      if (!state.cfgProjDefCountries.some((v) => v.toLowerCase() === val.toLowerCase())) {
        state.cfgProjDefCountries.push(val);
      }
      els.cfgProjDefCountrySearch.value = '';
      renderCfgProjDefCountryPicker('');
    }
  });

  // Checkbox toggle & chip remove inside Ticket Defaults card
  els.projDefCard.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-projdef-check]');
    if (!cb) return;
    const kind = cb.dataset.projdefCheck;
    const val = cb.value;
    const list = kind === 'versions' ? state.cfgProjDefVersions : state.cfgProjDefCountries;
    const idx = list.findIndex((s) => s.toLowerCase() === val.toLowerCase());
    if (cb.checked && idx < 0) list.push(val);
    else if (!cb.checked && idx >= 0) list.splice(idx, 1);

    if (kind === 'versions') {
      renderCfgProjDefVersionPicker(els.cfgProjDefVersionSearch.value);
    } else {
      renderCfgProjDefCountryPicker(els.cfgProjDefCountrySearch.value);
    }
  });

  els.projDefCard.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('[data-projdef-chip-remove]');
    if (!rmBtn) return;
    const kind = rmBtn.dataset.projdefChipRemove;
    const val = rmBtn.dataset.projdefVal;
    if (kind === 'versions') {
      state.cfgProjDefVersions = state.cfgProjDefVersions.filter((s) => s.toLowerCase() !== val.toLowerCase());
      renderCfgProjDefVersionPicker(els.cfgProjDefVersionSearch.value);
    } else {
      state.cfgProjDefCountries = state.cfgProjDefCountries.filter((s) => s.toLowerCase() !== val.toLowerCase());
      renderCfgProjDefCountryPicker(els.cfgProjDefCountrySearch.value);
    }
  });

  els.saveProjDefBtn.addEventListener('click', async () => {
    const scope = String(state.cfgProjDefScope || '').trim().toUpperCase();
    if (!scope) return;
    const entry = {
      assignee: state.cfgProjDefAssignee ? { ...state.cfgProjDefAssignee } : null,
      versions: (state.cfgProjDefVersions || []).join(', '),
      countries: (state.cfgProjDefCountries || []).join(', '),
      clientTerminal: els.cfgProjDefTerminal.value.trim(),
      env: els.cfgProjDefEnv.value.trim(),
      reproRate: els.cfgProjDefReproRate.value.trim(),
      bugHandlingGuidelines: els.cfgProjDefGuidelines ? els.cfgProjDefGuidelines.value.trim() : ''
    };
    const isEmpty =
      !entry.assignee &&
      !entry.versions &&
      !entry.countries &&
      !entry.clientTerminal &&
      !entry.env &&
      !entry.reproRate &&
      !entry.bugHandlingGuidelines;

    if (!state.config.projectDefaults || typeof state.config.projectDefaults !== 'object') {
      state.config.projectDefaults = {};
    }
    if (isEmpty) {
      delete state.config.projectDefaults[scope];
    } else {
      state.config.projectDefaults[scope] = entry;
    }
    if (Array.isArray(state.config.recentWorkItems)) {
      state.config.recentWorkItems = state.config.recentWorkItems.map((w) =>
        w.key === scope ? { ...w, defaultEnv: isEmpty ? '' : entry.env } : w
      );
    }
    await saveConfig();
    closeTicketDefaultsEditor();

    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    if (state.allCreateFields.length > 0) {
      state.dynamicManualEdited.clear();
      populateDynamicFieldValues(primaryReq);
      renderRequiredFields();
    }
    applyProjectDefaultAssignee(primaryReq, true);
    syncBugGuidelinesFromDefaults(primaryReq, true);
    showToast(
      isEmpty ? t('toastClearedScopeDefaults', { scope }) : t('toastSavedScopeDefaults', { scope }),
      'success'
    );
  });

  els.clearProjDefBtn.addEventListener('click', async () => {
    const scope = String(state.cfgProjDefScope || '').trim().toUpperCase();
    if (!scope) return;
    if (state.config.projectDefaults) {
      delete state.config.projectDefaults[scope];
    }
    if (Array.isArray(state.config.recentWorkItems)) {
      state.config.recentWorkItems = state.config.recentWorkItems.map((w) =>
        w.key === scope ? { ...w, defaultEnv: '' } : w
      );
    }
    await saveConfig();
    loadProjectDefaultIntoSettingsForm(scope);
    renderConfiguredRecentWorkChips();
    const primaryReq = state.primaryReqKey ? state.linkedReqDetailsMap[state.primaryReqKey] : null;
    syncBugGuidelinesFromDefaults(primaryReq, true);
    showToast(t('toastClearedScopeDefaults', { scope }));
  });

  // Bug Handling Guidelines preset & report-tab controls
  els.cfgProjDefGuidelinesMigrationBtn?.addEventListener('click', () => {
    if (!els.cfgProjDefGuidelines) return;
    els.cfgProjDefGuidelines.value = t('projDefGuidelinesPresetMigrationText');
    els.cfgProjDefGuidelines.focus();
  });

  els.cfgProjDefGuidelinesClearBtn?.addEventListener('click', () => {
    if (!els.cfgProjDefGuidelines) return;
    els.cfgProjDefGuidelines.value = '';
    els.cfgProjDefGuidelines.focus();
  });

  els.includeGuidelinesCheck?.addEventListener('change', () => {
    state.guidelinesManualEdited = true;
    renderBugGuidelinesBanner();
  });

  els.toggleGuidelinesEditorBtn?.addEventListener('click', () => {
    state.guidelinesEditorOpen = !state.guidelinesEditorOpen;
    renderBugGuidelinesBanner();
    if (state.guidelinesEditorOpen) {
      els.bugGuidelinesInput?.focus();
    }
  });

  els.bugGuidelinesInput?.addEventListener('input', () => {
    state.guidelinesManualEdited = true;
    if (els.bugGuidelinesInput.value.trim() && els.includeGuidelinesCheck && !els.includeGuidelinesCheck.checked) {
      els.includeGuidelinesCheck.checked = true;
    }
    renderBugGuidelinesBanner();
  });

  els.resetGuidelinesBtn?.addEventListener('click', () => {
    if (!els.bugGuidelinesInput || !els.includeGuidelinesCheck) return;
    els.bugGuidelinesInput.value = state.guidelinesDefaultText;
    els.includeGuidelinesCheck.checked = Boolean(state.guidelinesDefaultText);
    state.guidelinesManualEdited = false;
    renderBugGuidelinesBanner();
  });

  // Listen to tab switches & live page capture events
  chrome.tabs.onActivated.addListener(() => {
    refreshPageCapture(true);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (state.activeTab && tabId === state.activeTab.id && changeInfo.status === 'complete') {
      refreshPageCapture(true);
    }
  });

  let liveRefreshTimer = null;
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.type === 'PAGE_CAPTURE_UPDATED') {
      const msgTabId = typeof msg.tabId === 'number' ? msg.tabId : sender?.tab?.id;
      if (typeof msgTabId === 'number' && state.activeTab?.id && msgTabId !== state.activeTab.id) {
        return;
      }
      clearTimeout(liveRefreshTimer);
      liveRefreshTimer = setTimeout(() => {
        refreshPageCapture(true);
      }, 450);
    }
  });
}

async function runStartupAuthCheck({ fromManualRecheck = false } = {}) {
  state.authState = 'checking';
  updateConnectionBadge();
  if (els.recheckAuthBtn) {
    els.recheckAuthBtn.disabled = true;
    els.recheckAuthBtn.textContent = t('recheckingAuthBtn');
  }

  let connected = false;
  try {
    if (!state.config.baseUrl) {
      connected = await detectJiraUrlFromOpenTabs(true);
      if (!connected) {
        state.authState = state.config.baseUrl ? 'unauthenticated' : 'unconfigured';
        updateConnectionBadge();
        const host = getJiraHostLabel(state.config.baseUrl);
        showToast(
          host ? t('toastAuthSessionExpired', { host }) : t('toastAuthNotDetected'),
          'error',
          4200
        );
      }
    } else {
      connected = await handleTestConnection({ silent: true });
      if (!connected) {
        state.authState = 'unauthenticated';
        updateConnectionBadge();
        const host = getJiraHostLabel(state.config.baseUrl);
        showToast(t('toastAuthSessionExpired', { host }), 'error', 4200);
      } else if (fromManualRecheck) {
        showToast(
          t('toastAutoConnected', { user: state.config.lastConnectedUser || getJiraHostLabel(state.config.baseUrl) }),
          'success',
          2800
        );
      }
    }
  } finally {
    if (els.recheckAuthBtn) {
      els.recheckAuthBtn.disabled = false;
      els.recheckAuthBtn.textContent = t('recheckAuthBtn');
    }
  }

  return connected;
}

// ==================== GitHub Extension Update Check ====================
function renderUpdateUI() {
  const info = state.updateCheck;
  const current = info.currentVersion || '1.0.0';
  const latest = info.latestVersion || current;
  const hasUpdate = Boolean(info.hasUpdate && info.latestVersion);

  if (els.updateBtn) {
    els.updateBtn.classList.toggle('hidden', !hasUpdate);
    if (hasUpdate) {
      const tip = t('updateHeaderTooltip', { current, latest });
      els.updateBtn.title = tip;
      els.updateBtn.setAttribute('aria-label', tip);
    }
  }

  if (els.updateBanner) {
    const showBanner = hasUpdate && info.dismissedVersion !== latest;
    els.updateBanner.classList.toggle('hidden', !showBanner);
    if (showBanner && els.updateBannerText) {
      els.updateBannerText.textContent = info.releaseSummary
        ? t('updateBannerTextWithSummary', { latest, summary: info.releaseSummary })
        : t('updateBannerText', { current, latest });
    }
  }

  if (els.aboutCurrentVersion) {
    els.aboutCurrentVersion.textContent = `v${current}`;
  }
  if (els.aboutUpdateDot) {
    els.aboutUpdateDot.classList.toggle('hidden', !hasUpdate);
  }
  if (els.aboutOpenUpdateBtn) {
    els.aboutOpenUpdateBtn.classList.toggle('hidden', !hasUpdate);
  }
  if (els.checkUpdatesBtn) {
    const isChecking = info.status === 'checking';
    els.checkUpdatesBtn.disabled = isChecking;
    els.checkUpdatesBtn.textContent = isChecking ? t('checkingUpdatesBtn') : t('checkUpdatesBtn');
  }
  if (els.aboutUpdateStatus) {
    els.aboutUpdateStatus.classList.toggle('is-available', hasUpdate);
    if (info.status === 'checking') {
      els.aboutUpdateStatus.textContent = t('aboutStatusChecking');
    } else if (hasUpdate) {
      els.aboutUpdateStatus.textContent = t('aboutStatusAvailable', { latest });
    } else if (info.status === 'latest') {
      els.aboutUpdateStatus.textContent = t('aboutStatusLatest', { current });
    } else if (info.status === 'error') {
      els.aboutUpdateStatus.textContent = t('aboutStatusFailed', { err: info.error || t('unknownError') });
    } else {
      els.aboutUpdateStatus.textContent = t('aboutStatusIdle');
    }
  }

  if (els.updateModal && !els.updateModal.classList.contains('hidden')) {
    syncUpdateModalContent();
  }
  renderInstallDirUI();
}

function renderInstallDirUI() {
  const dir = state.installDir;
  const bound = Boolean(dir.handle && dir.name);
  const supported = isDirectoryPickerSupported();

  if (els.aboutInstallDirBadge) {
    els.aboutInstallDirBadge.classList.toggle('is-bound', bound);
    els.aboutInstallDirBadge.textContent = bound
      ? t('aboutInstallDirBound', { name: dir.name })
      : t('aboutInstallDirUnbound');
  }
  if (els.aboutInstallDirHint) {
    els.aboutInstallDirHint.textContent = bound
      ? dir.isGitRepo
        ? t('aboutInstallDirHintBoundGit')
        : t('aboutInstallDirHintBound')
      : t('aboutInstallDirHintUnbound');
  }
  if (els.aboutBindDirBtn) {
    els.aboutBindDirBtn.disabled = !supported || dir.updating;
    els.aboutBindDirBtn.textContent = bound ? t('changeInstallDirBtn') : t('bindInstallDirBtn');
  }
  if (els.aboutClearDirBtn) {
    els.aboutClearDirBtn.classList.toggle('hidden', !bound);
    els.aboutClearDirBtn.disabled = dir.updating;
  }
  if (els.updateTargetDirText) {
    els.updateTargetDirText.textContent = bound
      ? t('updateTargetDirBound', { name: dir.name })
      : t('updateTargetDirUnbound');
  }
  if (els.updateChangeDirBtn) {
    els.updateChangeDirBtn.classList.toggle('hidden', !bound);
    els.updateChangeDirBtn.disabled = dir.updating;
  }
  if (els.updateAutoInstallBtn) {
    els.updateAutoInstallBtn.disabled = !supported || dir.updating;
    els.updateAutoInstallBtn.textContent = dir.updating
      ? t('updateAutoInstallingBtn')
      : t('updateAutoInstallBtn');
  }
  if (els.updatePrimaryGuideLine) {
    els.updatePrimaryGuideLine.innerHTML = bound
      ? t('updateGuideBoundHtml', { name: escapeHtml(dir.name) })
      : t('updateGuideUnboundHtml');
  }
}

function openExtensionDetailsPage() {
  const extId = chrome?.runtime?.id;
  const url = extId ? `chrome://extensions/?id=${extId}` : 'chrome://extensions/';
  chrome.tabs.create({ url });
}

async function loadSavedInstallDir() {
  const handle = await getSavedInstallDirHandle();
  if (!handle) {
    state.installDir.handle = null;
    state.installDir.name = '';
    state.installDir.isGitRepo = false;
    renderInstallDirUI();
    return;
  }
  state.installDir.handle = handle;
  state.installDir.name = handle.name || '';
  try {
    if (typeof handle.queryPermission === 'function') {
      const perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        const info = await inspectInstallDirHandle(handle);
        state.installDir.isGitRepo = info.isGitRepo;
      }
    }
  } catch {
    // Permission not yet granted until user gesture; keep saved handle & folder name
  }
  renderInstallDirUI();
}

function showInstallDirError(err) {
  if (!err || err.name === 'AbortError') return;
  if (err.code === 'UNSUPPORTED_API') {
    showToast(t('toastInstallDirUnsupported'), 'error', 4200);
    return;
  }
  if (err.code === 'INVALID_EXTENSION_DIR') {
    showToast(t('toastInstallDirInvalid'), 'error', 4200);
    return;
  }
  if (err.code === 'PERMISSION_DENIED') {
    showToast(t('toastInstallDirPermDenied'), 'error', 4200);
    return;
  }
  if (err.name === 'SecurityError') {
    showToast(t('toastInstallDirRestricted'), 'error', 4800);
    return;
  }
  showToast(t('updateProgressFailed', { err: err.message || t('unknownError') }), 'error', 4200);
}

async function handleBindInstallDir() {
  try {
    const bound = await pickAndBindInstallDir();
    state.installDir.handle = bound.handle;
    state.installDir.name = bound.name;
    state.installDir.isGitRepo = bound.isGitRepo;
    renderInstallDirUI();
    showToast(t('toastInstallDirBound', { name: bound.name }), 'success', 2800);
    return bound.handle;
  } catch (err) {
    showInstallDirError(err);
    return null;
  }
}

async function handleClearInstallDir() {
  await clearInstallDirHandle();
  state.installDir.handle = null;
  state.installDir.name = '';
  state.installDir.isGitRepo = false;
  renderInstallDirUI();
  showToast(t('toastInstallDirCleared'), 'info', 2200);
}

function setAutoUpdateProgress(message, isError = false) {
  if (!els.updateAutoProgress) return;
  if (!message) {
    els.updateAutoProgress.classList.add('hidden');
    els.updateAutoProgress.classList.remove('is-error');
    els.updateAutoProgress.textContent = '';
    return;
  }
  els.updateAutoProgress.classList.remove('hidden');
  els.updateAutoProgress.classList.toggle('is-error', Boolean(isError));
  els.updateAutoProgress.textContent = message;
}

async function handleOneClickOnlineUpdate() {
  if (state.installDir.updating) return;

  let handle = state.installDir.handle;
  if (!handle) {
    handle = await handleBindInstallDir();
    if (!handle) return;
  }

  state.installDir.updating = true;
  renderInstallDirUI();
  setAutoUpdateProgress(t('updateProgressDownloading'), false);

  try {
    const zipUrl = state.updateCheck.downloadUrl;
    const dirName = state.installDir.name || handle.name || '';
    const result = await applyOnlineUpdateToDirectory(handle, zipUrl, (p) => {
      if (p.stage === 'downloading') {
        setAutoUpdateProgress(t('updateProgressDownloading'), false);
      } else if (p.stage === 'extracting') {
        setAutoUpdateProgress(t('updateProgressExtracting'), false);
      } else if (p.stage === 'writing') {
        setAutoUpdateProgress(
          t('updateProgressWriting', { name: dirName, done: p.done, total: p.total }),
          false
        );
      }
    });

    const ver = result.newVersion || state.updateCheck.latestVersion || state.updateCheck.currentVersion;
    const doneMsg = t('updateProgressDone', { version: ver, count: result.fileCount });
    setAutoUpdateProgress(doneMsg, false);
    showToast(doneMsg, 'success', 2600);
    setTimeout(() => {
      chrome.runtime.reload();
    }, 650);
  } catch (err) {
    state.installDir.updating = false;
    renderInstallDirUI();
    if (err?.name === 'AbortError') {
      setAutoUpdateProgress('');
      return;
    }
    showInstallDirError(err);
    const errText =
      err?.code === 'PERMISSION_DENIED'
        ? t('toastInstallDirPermDenied')
        : err?.code === 'INVALID_EXTENSION_DIR'
          ? t('toastInstallDirInvalid')
          : err?.name === 'SecurityError'
            ? t('toastInstallDirRestricted')
            : t('updateProgressFailed', { err: err?.message || t('unknownError') });
    setAutoUpdateProgress(errText, true);
  }
}

function syncUpdateModalContent() {
  const info = state.updateCheck;
  const current = info.currentVersion || '1.0.0';
  const latest = info.latestVersion || current;

  if (els.updateCurrentVerText) {
    els.updateCurrentVerText.textContent = `v${current}`;
  }
  if (els.updateLatestVerText) {
    els.updateLatestVerText.textContent = `v${latest}`;
  }
  if (els.updateNotesBox) {
    els.updateNotesBox.textContent = info.releaseNotes || t('updateNotesDefault');
  }
  renderInstallDirUI();
}

function openUpdateModal() {
  if (!els.updateModal) return;
  syncUpdateModalContent();
  els.updateModal.classList.remove('hidden');
}

function closeUpdateModal() {
  if (!els.updateModal) return;
  els.updateModal.classList.add('hidden');
}

async function dismissUpdateBanner() {
  const latest = state.updateCheck.latestVersion;
  if (latest) {
    state.updateCheck.dismissedVersion = latest;
    try {
      await chrome.storage.local.set({
        [STORAGE_KEYS.UPDATE_META]: { dismissedVersion: latest }
      });
    } catch {
      // Ignore storage errors
    }
  }
  renderUpdateUI();
}

async function checkForExtensionUpdate({ silent = true, openModalOnUpdate = false } = {}) {
  if (state.updateCheck.status === 'checking') return false;
  state.updateCheck.status = 'checking';
  state.updateCheck.error = '';
  renderUpdateUI();

  try {
    const res = await sendRuntimeMessage({ type: 'CHECK_EXTENSION_UPDATE' });
    if (!res?.ok) {
      state.updateCheck.status = 'error';
      state.updateCheck.error = res?.error || t('unknownError');
      renderUpdateUI();
      if (!silent) {
        showToast(t('toastUpdateCheckFailed', { err: state.updateCheck.error }), 'error', 3600);
      }
      return false;
    }

    state.updateCheck.currentVersion = res.currentVersion || state.updateCheck.currentVersion;
    state.updateCheck.latestVersion = res.latestVersion || state.updateCheck.currentVersion;
    state.updateCheck.hasUpdate = Boolean(res.hasUpdate);
    state.updateCheck.releaseNotes = res.releaseNotes || '';
    state.updateCheck.releaseSummary = res.releaseSummary || '';
    state.updateCheck.releaseUrl = res.releaseUrl || state.updateCheck.repoUrl;
    state.updateCheck.downloadUrl = res.downloadUrl || state.updateCheck.downloadUrl;
    state.updateCheck.repoUrl = res.repoUrl || state.updateCheck.repoUrl;
    state.updateCheck.gitPullCmd = res.gitPullCmd || 'git pull origin main';
    state.updateCheck.status = res.hasUpdate ? 'available' : 'latest';
    renderUpdateUI();

    if (res.hasUpdate && openModalOnUpdate) {
      openUpdateModal();
    } else if (!res.hasUpdate && !silent) {
      showToast(t('toastUpdateUpToDate', { current: state.updateCheck.currentVersion }), 'success', 2800);
    }
    return Boolean(res.hasUpdate);
  } catch (err) {
    state.updateCheck.status = 'error';
    state.updateCheck.error = err?.message || t('unknownError');
    renderUpdateUI();
    if (!silent) {
      showToast(t('toastUpdateCheckFailed', { err: state.updateCheck.error }), 'error', 3600);
    }
    return false;
  }
}

// ==================== Bootstrap ====================
async function init() {
  // Apply system language immediately to prevent flash before storage loads
  applyLanguageUI('auto', false);
  bindEvents();
  await loadStorage();
  await loadSavedInstallDir();
  applyLanguageUI(state.config.language || 'auto', false);
  syncSettingsFormFromState();
  updateConnectionBadge();
  renderUpdateUI();
  renderRecentRequirements();
  renderHistory();

  // Silently check GitHub for newer extension version on every open (non-blocking)
  void checkForExtensionUpdate({ silent: true });

  // Default directly on Bug module as requested
  switchTab('bug');

  // Show configured recent working issue chips immediately on open (don't wait for slow network calls)
  prefillConfiguredRecentWorkChips();

  // Auto-open quick start guide on first use
  if (!state.onboardingCompleted) {
    openGuide(0);
  }

  await refreshPageCapture(true);

  // Always auto-detect / verify Jira login session on open
  await runStartupAuthCheck({ fromManualRecheck: false });
}

init();
