import crypto from 'node:crypto';
import path from 'node:path';

export const IMAGE_EXT_RE = /\.(jpe?g|png|webp|tiff?|bmp|avif|gif|heic|heif)$/i;
export const IGNORED_MIME_SET = new Set([
  'image/svg+xml',
  'image/vnd.adobe.photoshop'
]);

const ZH_NUMERIC_COLLATOR = new Intl.Collator('zh-Hant-TW', {
  numeric: true,
  sensitivity: 'base'
});

/**
 * Natural numeric comparator matching GibsonFilm's roll ordering
 * (e.g. "1 北大武", "2", "3 Thai", ..., "10", ..., "45 大港 lomo").
 */
export function compareNatural(a, b) {
  return ZH_NUMERIC_COLLATOR.compare(String(a || ''), String(b || ''));
}

/**
 * Normalize a Google Drive folder name into a URL/category identifier.
 * Keeps CJK, ASCII letters, and digits separated by hyphens.
 */
export function sanitizeId(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Assign deterministic, collision-free category IDs for Drive roll folders.
 * Preserves existing GibsonFilm IDs when unique; disambiguates collisions using
 * a short Drive folder ID suffix.
 */
export function assignCategoryIds(folders) {
  const sorted = [...folders].sort((a, b) => compareNatural(a.name, b.name));
  const used = new Set(['all']);
  const result = new Map();

  for (const folder of sorted) {
    const base = sanitizeId(folder.name) || 'roll';
    let id = base;
    if (used.has(id)) {
      const suffix = String(folder.id || '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(0, 6)
        .toLowerCase() || String(used.size);
      id = `${base}-${suffix}`;
      let n = 2;
      while (used.has(id)) {
        id = `${base}-${suffix}-${n++}`;
      }
    }
    used.add(id);
    result.set(folder.id, id);
  }
  return result;
}

/**
 * Accept either a raw Google Drive folder ID or a full Drive folder URL.
 */
export function extractDriveFolderId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const urlMatch = raw.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (urlMatch) return urlMatch[1];
  const idParam = raw.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParam) return idParam[1];
  return raw;
}

/**
 * Parse Google Service Account JSON from either raw JSON text or Base64.
 */
export function parseServiceAccountJson(raw) {
  const text = String(raw || '').trim();
  if (!text) {
    throw new Error('GDRIVE_SERVICE_ACCOUNT_JSON is empty.');
  }
  let jsonStr = text;
  if (!text.startsWith('{')) {
    jsonStr = Buffer.from(text, 'base64').toString('utf8').trim();
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    throw new Error(`Failed to parse GDRIVE_SERVICE_ACCOUNT_JSON (expected raw JSON or Base64 JSON): ${err.message}`);
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error('GDRIVE_SERVICE_ACCOUNT_JSON must contain "client_email" and "private_key".');
  }
  return parsed;
}

/**
 * Determine whether a Drive file metadata entry represents a syncable photo.
 */
export function isImageFile(file) {
  if (!file || !file.name) return false;
  if (file.name.startsWith('.') || file.name.startsWith('._')) return false;
  const mime = String(file.mimeType || '').toLowerCase();
  if (IGNORED_MIME_SET.has(mime)) return false;
  if (mime.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(file.name);
}

/**
 * Build a stable content version fingerprint for a Drive file.
 * Uses md5Checksum when present; falls back to modifiedTime + size.
 */
export function getFileFingerprint(file) {
  if (file.md5Checksum) return String(file.md5Checksum).toLowerCase();
  const fallback = `${file.modifiedTime || ''}:${file.size || ''}:${file.name || ''}`;
  return crypto.createHash('md5').update(fallback).digest('hex');
}

/**
 * Build an ASCII-safe, cache-busted relative path for a Google Drive synced gallery photo.
 */
export function buildDriveGalleryRelPath(driveFileId, fingerprint) {
  const safeId = String(driveFileId || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'file';
  const shortHash = String(fingerprint || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'v1';
  return `images/gallery/gd_${safeId}_${shortHash}.webp`;
}

/**
 * Build an ASCII-safe, deterministic relative path for a locally seeded gallery photo.
 */
export function buildSeedGalleryRelPath(photoId, hash8) {
  const padded = String(Math.max(0, Math.trunc(Number(photoId) || 0))).padStart(4, '0');
  const shortHash = String(hash8 || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'v1';
  return `images/gallery/seed_${padded}_${shortHash}.webp`;
}

/**
 * Build an ASCII-safe relative path for a Google Drive synced _about portrait.
 */
export function buildDriveAboutRelPath(driveFileId, fingerprint) {
  const safeId = String(driveFileId || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'about';
  const shortHash = String(fingerprint || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'v1';
  return `images/about/about-me_${safeId}_${shortHash}.webp`;
}

/**
 * Convert a repo-relative asset path ("images/gallery/...") into a subpath-safe
 * relative web URL ("./images/gallery/...") for photos.json.
 */
export function toRelativeWebPath(relPath) {
  const cleaned = String(relPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  return cleaned ? `./${cleaned}` : '';
}

/**
 * Compute a deterministic 10-char version hash for the 3 hero slides.
 */
export function computeHeroVersion(heroFiles) {
  if (!Array.isArray(heroFiles) || heroFiles.length < 3) return '';
  const payload = heroFiles
    .slice(0, 3)
    .map((f, i) => `${i + 1}:${f.id}:${getFileFingerprint(f)}`)
    .join('|');
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 10);
}

/**
 * Strip file extension to form the clean photograph title.
 */
export function titleFromFilename(filename) {
  return path.parse(String(filename || 'Untitled')).name;
}

/**
 * Classify a top-level folder inside the Google Drive root folder.
 * Returns: 'hero' | 'about' | 'ignore' | 'roll'
 */
export function classifyTopLevelFolder(folderName) {
  const name = String(folderName || '').trim();
  const lower = name.toLowerCase();
  if (lower === '_hero') return 'hero';
  if (lower === '_about') return 'about';
  if (!name || name.startsWith('_') || name.startsWith('.')) return 'ignore';
  return 'roll';
}

/**
 * Guard against accidental mass deletion (e.g. empty Drive scan or wrong folder ID).
 */
export function assertSafetyGuard({ oldCount, newCount, allowMassDelete = false }) {
  if (newCount === 0) {
    throw new Error(
      'SAFETY_GUARD: Google Drive scan returned 0 gallery photos. Aborting sync so the live archive is never wiped.'
    );
  }
  if (!allowMassDelete && oldCount >= 20 && newCount < oldCount * 0.5) {
    throw new Error(
      `SAFETY_GUARD: Gallery photo count dropped sharply from ${oldCount} to ${newCount} (>50% reduction). ` +
      'Verify Google Drive sharing/folders, or re-run manually with allow_mass_delete=true if intentional.'
    );
  }
}

/**
 * Run async tasks with bounded concurrency.
 */
export async function runWithConcurrency(items, limit, workerFn) {
  const concurrency = Math.max(1, Number(limit) || 1);
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await workerFn(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

/**
 * Retry an async operation with exponential backoff for transient API/network blips.
 */
export async function withRetry(fn, { retries = 3, baseDelayMs = 600, label = 'operation' } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      const status = err?.code || err?.status || err?.$metadata?.httpStatusCode;
      const nonRetryable = status === 400 || status === 401 || status === 403 || status === 404;
      if (nonRetryable || attempt === retries) {
        throw err;
      }
      const waitMs = baseDelayMs * Math.pow(2, attempt - 1);
      console.warn(`[retry ${attempt}/${retries}] ${label} failed (${err.message}); waiting ${waitMs}ms...`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}
