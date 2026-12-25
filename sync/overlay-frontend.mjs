import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ZERO third-party imports: this script runs directly in deploy-frontend.yml without npm ci.

const FRONTEND_ALLOWLIST = [
  'index.html',
  'style.css',
  'app.js',
  'blueprint-3d.js',
  'images/admin-trigger.webp',
  'images/about/about-me.jpg'
];

const HERO_FILES = [
  'images/hero-1.webp',
  'images/hero-2.webp',
  'images/hero-3.webp'
];

function fileExistsNonEmpty(filePath) {
  try {
    const st = fs.statSync(filePath);
    return st.isFile() && st.size > 0;
  } catch (_) {
    return false;
  }
}

function copySingleFile(srcPath, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
}

function writeFileAtomic(filePath, content) {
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

function readTargetManifest(targetDir) {
  try {
    const manifestPath = path.join(targetDir, 'data/sync-manifest.json');
    if (!fs.existsSync(manifestPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function hasActiveDriveHeroOnTarget(targetDir, manifest = readTargetManifest(targetDir)) {
  if (manifest?.hero?.source !== 'drive') return false;
  if (!Array.isArray(manifest.hero.slots) || manifest.hero.slots.length !== 3) return false;
  return HERO_FILES.every((rel) => fileExistsNonEmpty(path.join(targetDir, rel)));
}

/**
 * Overlay strictly the allowlisted frontend files from main (sourceDir) onto a
 * staged gh-pages directory (targetDir), preserving synced gallery photos,
 * data/{photos,sync-manifest,last-sync}.json, Drive-synced _about portraits,
 * and Drive-synced _hero slides.
 */
export function overlayFrontend({ sourceDir, targetDir, logger = console }) {
  if (!sourceDir) throw new Error('Missing sourceDir for overlayFrontend.');
  if (!targetDir) throw new Error('Missing targetDir for overlayFrontend.');

  const absSource = path.resolve(sourceDir);
  const absTarget = path.resolve(targetDir);
  fs.mkdirSync(absTarget, { recursive: true });

  const copiedFiles = [];

  for (const rel of FRONTEND_ALLOWLIST) {
    const src = path.join(absSource, rel);
    if (!fs.existsSync(src)) {
      throw new Error(`Required frontend asset missing in sourceDir: ${rel}`);
    }
    const dest = path.join(absTarget, rel);
    copySingleFile(src, dest);
    copiedFiles.push(rel);
  }

  // Ensure .nojekyll exists at gh-pages root
  const srcNojekyll = path.join(absSource, '.nojekyll');
  const destNojekyll = path.join(absTarget, '.nojekyll');
  if (fs.existsSync(srcNojekyll)) {
    copySingleFile(srcNojekyll, destNojekyll);
  } else {
    fs.writeFileSync(destNojekyll, '');
  }
  copiedFiles.push('.nojekyll');

  // Write .gitattributes for fast single-commit WebP pushes on gh-pages
  const destGitAttributes = path.join(absTarget, '.gitattributes');
  fs.writeFileSync(destGitAttributes, '*.webp -delta\n', 'utf8');
  copiedFiles.push('.gitattributes');

  // Preserve Drive-synced _hero slides when manifest.hero.source === 'drive' and all 3 files exist
  const targetManifest = readTargetManifest(absTarget);
  const preservedDriveHero = hasActiveDriveHeroOnTarget(absTarget, targetManifest);
  if (preservedDriveHero) {
    logger.log('[overlay] Preserving Drive-synced images/hero-1..3.webp on gh-pages.');
  } else {
    for (const rel of HERO_FILES) {
      const src = path.join(absSource, rel);
      if (!fs.existsSync(src)) {
        throw new Error(`Required bundled hero asset missing in sourceDir: ${rel}`);
      }
      copySingleFile(src, path.join(absTarget, rel));
      copiedFiles.push(rel);
    }

    if (targetManifest?.hero?.source === 'drive') {
      const manifestPath = path.join(absTarget, 'data/sync-manifest.json');
      const updatedManifest = {
        ...targetManifest,
        hero: {
          source: 'bundled',
          version: '',
          slots: []
        }
      };
      writeFileAtomic(manifestPath, `${JSON.stringify(updatedManifest, null, 2)}\n`);
      logger.warn(
        '[overlay] Drive hero files were missing/empty on gh-pages; restored bundled hero slides and reset manifest.hero.source to "bundled".'
      );
    }
  }

  // Bootstrap data/photos.json ONLY when target does not already have one
  let bootstrappedPhotosJson = false;
  const targetPhotosJson = path.join(absTarget, 'data/photos.json');
  const sourcePhotosJson = path.join(absSource, 'data/photos.json');
  if (!fs.existsSync(targetPhotosJson) && fs.existsSync(sourcePhotosJson)) {
    copySingleFile(sourcePhotosJson, targetPhotosJson);
    copiedFiles.push('data/photos.json');
    bootstrappedPhotosJson = true;
  }

  logger.log(
    `[overlay] Overlaid ${copiedFiles.length} file(s) from ${absSource} -> ${absTarget} ` +
    `(preservedDriveHero=${preservedDriveHero}, bootstrappedPhotosJson=${bootstrappedPhotosJson}).`
  );

  return {
    copiedFiles,
    preservedDriveHero,
    bootstrappedPhotosJson
  };
}

function parseCliArgs(argv) {
  const rawArgs = argv.slice(2);
  const getFlagVal = (name) => {
    const prefix = `${name}=`;
    for (let i = 0; i < rawArgs.length; i++) {
      if (rawArgs[i].startsWith(prefix)) return rawArgs[i].slice(prefix.length);
      if (rawArgs[i] === name && i + 1 < rawArgs.length) return rawArgs[i + 1];
    }
    return null;
  };

  return {
    sourceDir: getFlagVal('--source-dir') || '',
    targetDir: getFlagVal('--target-dir') || ''
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv);
    overlayFrontend(opts);
  } catch (err) {
    console.error('[overlay] FATAL:', err.message);
    process.exit(1);
  }
}
