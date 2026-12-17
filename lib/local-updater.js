/**
 * Local Extension Directory Binding & In-Browser One-Click Updater
 * Uses File System Access API + IndexedDB + native DecompressionStream('deflate-raw').
 * Zero external dependencies.
 */

const FS_DB_NAME = 'jira_bug_helper_fs_v1';
const FS_STORE_NAME = 'handles';
const INSTALL_DIR_KEY = 'installDir';
const DEFAULT_ZIP_URL = 'https://github.com/Asiyaka/jira-bug-extension/archive/refs/heads/main.zip';

export function isDirectoryPickerSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

function openFsDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(FS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FS_STORE_NAME)) {
        db.createObjectStore(FS_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function getSavedInstallDirHandle() {
  try {
    const db = await openFsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FS_STORE_NAME, 'readonly');
      const req = tx.objectStore(FS_STORE_NAME).get(INSTALL_DIR_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveInstallDirHandle(handle) {
  const db = await openFsDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(FS_STORE_NAME, 'readwrite');
    tx.objectStore(FS_STORE_NAME).put(handle, INSTALL_DIR_KEY);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Failed to save directory handle'));
  });
}

export async function clearInstallDirHandle() {
  try {
    const db = await openFsDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FS_STORE_NAME, 'readwrite');
      tx.objectStore(FS_STORE_NAME).delete(INSTALL_DIR_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

export async function inspectInstallDirHandle(handle) {
  if (!handle) {
    return { valid: false, name: '', isGitRepo: false, manifestVersion: '' };
  }
  let manifestVersion = '';
  let valid = false;
  try {
    const manifestHandle = await handle.getFileHandle('manifest.json');
    const file = await manifestHandle.getFile();
    const json = JSON.parse(await file.text());
    if (json && typeof json === 'object' && json.manifest_version) {
      valid = true;
      manifestVersion = String(json.version || '').trim();
    }
  } catch {
    valid = false;
  }

  let isGitRepo = false;
  try {
    await handle.getDirectoryHandle('.git');
    isGitRepo = true;
  } catch {
    isGitRepo = false;
  }

  return { valid, name: handle.name || '', isGitRepo, manifestVersion };
}

export async function ensureInstallDirPermission(handle) {
  if (!handle) return false;
  if (typeof handle.queryPermission === 'function') {
    const q = await handle.queryPermission({ mode: 'readwrite' });
    if (q === 'granted') return true;
  }
  if (typeof handle.requestPermission === 'function') {
    const r = await handle.requestPermission({ mode: 'readwrite' });
    return r === 'granted';
  }
  return false;
}

export async function pickAndBindInstallDir() {
  if (!isDirectoryPickerSupported()) {
    const err = new Error('UNSUPPORTED_API');
    err.code = 'UNSUPPORTED_API';
    throw err;
  }
  const handle = await window.showDirectoryPicker({
    id: 'jira-bug-extension-install-dir',
    mode: 'readwrite'
  });

  const info = await inspectInstallDirHandle(handle);
  if (!info.valid) {
    const err = new Error('INVALID_EXTENSION_DIR');
    err.code = 'INVALID_EXTENSION_DIR';
    throw err;
  }

  await saveInstallDirHandle(handle);
  return { handle, ...info };
}

async function inflateRawBytes(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser does not support DecompressionStream');
  }
  const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function findEocdOffset(view) {
  const minOffset = Math.max(0, view.byteLength - 65557);
  for (let i = view.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      return i;
    }
  }
  return -1;
}

export async function extractZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  const eocdOffset = findEocdOffset(view);
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive (EOCD not found)');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const rawEntries = [];
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > view.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('Corrupted ZIP central directory');
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const rawName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (!rawName || rawName.endsWith('/')) continue;
    rawEntries.push({ rawName, method, compressedSize, localHeaderOffset });
  }

  // Strip common top-level directory (e.g. "jira-bug-extension-main/")
  let stripPrefix = '';
  const firstSlashSet = new Set(
    rawEntries
      .map((e) => {
        const slash = e.rawName.indexOf('/');
        return slash > 0 ? e.rawName.slice(0, slash + 1) : '';
      })
      .filter(Boolean)
  );
  if (firstSlashSet.size === 1) {
    const candidate = [...firstSlashSet][0];
    if (rawEntries.every((e) => e.rawName.startsWith(candidate))) {
      stripPrefix = candidate;
    }
  }

  const files = [];
  for (const entry of rawEntries) {
    let relPath = stripPrefix ? entry.rawName.slice(stripPrefix.length) : entry.rawName;
    relPath = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relPath || relPath.startsWith('.git/') || relPath === '.git') continue;
    const parts = relPath.split('/').filter(Boolean);
    if (parts.length === 0 || parts.some((p) => p === '..' || p === '.')) continue;

    const lho = entry.localHeaderOffset;
    if (lho + 30 > view.byteLength || view.getUint32(lho, true) !== 0x04034b50) {
      throw new Error(`Invalid local header for ${relPath}`);
    }
    const localNameLen = view.getUint16(lho + 26, true);
    const localExtraLen = view.getUint16(lho + 28, true);
    const dataStart = lho + 30 + localNameLen + localExtraLen;
    const compressedSlice = bytes.subarray(dataStart, dataStart + entry.compressedSize);

    let data;
    if (entry.method === 0) {
      data = compressedSlice;
    } else if (entry.method === 8) {
      data = await inflateRawBytes(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${entry.method} for ${relPath}`);
    }

    files.push({ path: parts.join('/'), parts, data });
  }

  const manifestEntry = files.find((f) => f.path === 'manifest.json');
  if (!manifestEntry) {
    throw new Error('Archive does not contain manifest.json');
  }

  let newVersion = '';
  try {
    const manifestJson = JSON.parse(decoder.decode(manifestEntry.data));
    newVersion = String(manifestJson?.version || '').trim();
  } catch {
    newVersion = '';
  }

  return { files, newVersion };
}

async function writeFileToDir(rootHandle, parts, data) {
  let dir = rootHandle;
  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i], { create: true });
  }
  const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(data);
  } finally {
    await writable.close();
  }
}

export async function applyOnlineUpdateToDirectory(handle, zipUrl = DEFAULT_ZIP_URL, onProgress = () => {}) {
  const granted = await ensureInstallDirPermission(handle);
  if (!granted) {
    const err = new Error('PERMISSION_DENIED');
    err.code = 'PERMISSION_DENIED';
    throw err;
  }

  const dirInfo = await inspectInstallDirHandle(handle);
  if (!dirInfo.valid) {
    const err = new Error('INVALID_EXTENSION_DIR');
    err.code = 'INVALID_EXTENSION_DIR';
    throw err;
  }

  onProgress({ stage: 'downloading' });
  const url = String(zipUrl || DEFAULT_ZIP_URL).trim() || DEFAULT_ZIP_URL;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const arrayBuffer = await res.arrayBuffer();

  onProgress({ stage: 'extracting' });
  const { files, newVersion } = await extractZipEntries(arrayBuffer);

  const total = files.length;
  onProgress({ stage: 'writing', done: 0, total });
  for (let i = 0; i < files.length; i++) {
    await writeFileToDir(handle, files[i].parts, files[i].data);
    onProgress({ stage: 'writing', done: i + 1, total });
  }

  onProgress({ stage: 'done', done: total, total, newVersion });
  return { fileCount: total, newVersion };
}
