import fs from 'node:fs';
import path from 'node:path';
import { COMPRESSION_SPEC } from './image.mjs';

export const MANIFEST_VERSION = 2;
export const MANIFEST_REL_PATH = 'data/sync-manifest.json';
export const PHOTOS_JSON_REL_PATH = 'data/photos.json';
export const LAST_SYNC_REL_PATH = 'data/last-sync.json';
export const BUNDLE_WARN_MB = 850;

/**
 * Safely resolve a relative path inside targetDir, preventing path traversal.
 */
export function resolveInsideTarget(targetDir, relPath) {
  const root = path.resolve(targetDir);
  const cleaned = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const full = path.resolve(root, cleaned);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error(`Refusing path outside targetDir: "${relPath}"`);
  }
  return full;
}

/**
 * Read and parse a JSON file, returning null if missing or unreadable.
 */
export function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

/**
 * Atomically write a Buffer or UTF-8 string to filePath (creates parent dirs).
 */
export function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, content);
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {
      // ignore cleanup error
    }
    throw err;
  }
}

/**
 * Atomically write formatted JSON to filePath.
 */
export function writeJsonAtomic(filePath, data) {
  writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * Create a clean empty Manifest v2 object.
 */
export function createEmptyManifest() {
  return {
    version: MANIFEST_VERSION,
    mode: 'google-drive',
    updatedAt: '',
    compression: { ...COMPRESSION_SPEC },
    baselinePhotoCount: 0,
    seededGalleryFiles: [],
    gallery: {},
    hero: {
      source: 'bundled',
      version: '',
      slots: []
    },
    about: null
  };
}

/**
 * Normalize raw manifest JSON (or null) into a strict Manifest v2 structure.
 */
export function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object') {
    return createEmptyManifest();
  }

  const gallery =
    raw.gallery && typeof raw.gallery === 'object' && !Array.isArray(raw.gallery)
      ? raw.gallery
      : {};

  let hero = { source: 'bundled', version: '', slots: [] };
  if (raw.hero && typeof raw.hero === 'object' && !Array.isArray(raw.hero)) {
    hero = {
      source: raw.hero.source === 'drive' ? 'drive' : 'bundled',
      version: typeof raw.hero.version === 'string' ? raw.hero.version : '',
      slots: Array.isArray(raw.hero.slots) ? raw.hero.slots : []
    };
  }

  const about =
    raw.about && typeof raw.about === 'object' && typeof raw.about.relPath === 'string' && raw.about.relPath
      ? raw.about
      : null;

  const compression =
    raw.compression && typeof raw.compression === 'object'
      ? {
          maxEdge: Number(raw.compression.maxEdge) || 0,
          quality: Number(raw.compression.quality) || 0,
          format: String(raw.compression.format || ''),
          thumbMaxEdge: Number(raw.compression.thumbMaxEdge) || 0
        }
      : null;

  return {
    version: MANIFEST_VERSION,
    mode: raw.mode === 'local-seed' ? 'local-seed' : 'google-drive',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    compression,
    baselinePhotoCount: Number.isFinite(Number(raw.baselinePhotoCount))
      ? Math.max(0, Math.trunc(Number(raw.baselinePhotoCount)))
      : 0,
    seededGalleryFiles: Array.isArray(raw.seededGalleryFiles)
      ? raw.seededGalleryFiles.filter((x) => typeof x === 'string')
      : [],
    gallery,
    hero,
    about
  };
}

export function readRawSyncManifest(targetDir) {
  return readJsonSafe(resolveInsideTarget(targetDir, MANIFEST_REL_PATH));
}

export function readSyncManifest(targetDir) {
  return normalizeManifest(readRawSyncManifest(targetDir));
}

export function writeSyncManifest(targetDir, manifest) {
  writeJsonAtomic(resolveInsideTarget(targetDir, MANIFEST_REL_PATH), manifest);
}

export function readPhotosJson(targetDir) {
  return readJsonSafe(resolveInsideTarget(targetDir, PHOTOS_JSON_REL_PATH));
}

export function writePhotosJson(targetDir, photosJson) {
  writeJsonAtomic(resolveInsideTarget(targetDir, PHOTOS_JSON_REL_PATH), photosJson);
}

export function readLastSync(targetDir) {
  return readJsonSafe(resolveInsideTarget(targetDir, LAST_SYNC_REL_PATH));
}

export function writeLastSync(targetDir, lastSync) {
  writeJsonAtomic(resolveInsideTarget(targetDir, LAST_SYNC_REL_PATH), lastSync);
}

/**
 * Compute the protective baseline photo count across both local-seed and google-drive modes.
 */
export function getBaselinePhotoCount(oldManifest, oldPhotosJson) {
  const galleryCount = Object.keys(oldManifest?.gallery || {}).length;
  const manifestBaseline = Number(oldManifest?.baselinePhotoCount) || 0;
  const photosJsonCount = Array.isArray(oldPhotosJson?.photos) ? oldPhotosJson.photos.length : 0;
  return Math.max(galleryCount, manifestBaseline, photosJsonCount);
}

/**
 * Return true if the manifest was generated with the current compression specification.
 */
export function isCompressionSpecMatch(manifest, spec = COMPRESSION_SPEC) {
  const c = manifest?.compression;
  if (!c || typeof c !== 'object') return false;
  return (
    c.maxEdge === spec.maxEdge &&
    c.quality === spec.quality &&
    c.format === spec.format &&
    c.thumbMaxEdge === spec.thumbMaxEdge
  );
}

/**
 * Return true iff targetDir/relPath exists as a non-empty regular file.
 */
export function fileExistsNonEmpty(targetDir, relPath) {
  if (!relPath || typeof relPath !== 'string') return false;
  try {
    const fullPath = resolveInsideTarget(targetDir, relPath);
    const st = fs.statSync(fullPath);
    return st.isFile() && st.size > 0;
  } catch (_) {
    return false;
  }
}

/**
 * Return true iff targetDir has an active Drive-sourced _hero set with all 3 files present on disk.
 */
export function hasActiveDriveHero(targetDir, manifest) {
  if (manifest?.hero?.source !== 'drive') return false;
  if (!Array.isArray(manifest.hero.slots) || manifest.hero.slots.length !== 3) return false;
  return (
    fileExistsNonEmpty(targetDir, 'images/hero-1.webp') &&
    fileExistsNonEmpty(targetDir, 'images/hero-2.webp') &&
    fileExistsNonEmpty(targetDir, 'images/hero-3.webp')
  );
}

/**
 * Recursively compute total bytes of all regular files in dirPath (ignoring .git).
 */
export function computeDirSizeBytes(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let total = 0;

  function walk(current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch (_) {
          // ignore transient unlink
        }
      }
    }
  }

  walk(dirPath);
  return total;
}

/**
 * Compute total directory size in MiB (rounded to 2 decimal places).
 */
export function computeDirSizeMB(dirPath) {
  const bytes = computeDirSizeBytes(dirPath);
  return Number((bytes / (1024 * 1024)).toFixed(2));
}
