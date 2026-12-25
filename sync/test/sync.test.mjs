import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  ABOUT_MAX_EDGE,
  ABOUT_WEBP_QUALITY,
  GALLERY_MAX_EDGE,
  GALLERY_WEBP_QUALITY,
  HERO_MAX_EDGE,
  HERO_WEBP_QUALITY,
  THUMB_MAX_EDGE,
  THUMB_WEBP_QUALITY,
  processAboutImage,
  processGalleryImage,
  processHeroImage
} from '../lib/image.mjs';
import {
  getBaselinePhotoCount,
  isCompressionSpecMatch,
  readLastSync,
  readPhotosJson,
  readSyncManifest
} from '../lib/manifest.mjs';
import {
  assertSafetyGuard,
  assignCategoryIds,
  buildDriveAboutRelPath,
  buildDriveGalleryRelPath,
  buildSeedGalleryRelPath,
  classifyTopLevelFolder,
  compareNatural,
  extractDriveFolderId,
  isImageFile,
  parseServiceAccountJson,
  sanitizeId,
  toRelativeWebPath
} from '../lib/utils.mjs';
import { overlayFrontend } from '../overlay-frontend.mjs';
import { runLocalSeed } from '../seed-local-to-ghpages.mjs';
import { runDriveSync } from '../sync-drive-to-ghpages.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const silentLogger = {
  log() {},
  warn() {},
  error() {}
};

function makeTempDir(prefix = 'gibson-sync-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function makeTestJpeg(width, height, bg = { r: 40, g: 45, b: 42 }, orientation = null) {
  let pipeline = sharp({
    create: { width, height, channels: 3, background: bg }
  }).jpeg({ quality: 82 });
  if (orientation) {
    pipeline = pipeline.withMetadata({ orientation });
  }
  return pipeline.toBuffer();
}

async function makeTestWebp(width, height, bg = { r: 60, g: 65, b: 62 }) {
  return sharp({
    create: { width, height, channels: 3, background: bg }
  })
    .webp({ quality: 80 })
    .toBuffer();
}

// =========================================================================
// Group 1: Natural sort, sanitizeId & path builder parity (all 41 real rolls)
// =========================================================================
test('Group 1: natural sort and sanitizeId match all 41 real GibsonFilm rolls exactly', () => {
  const realPhotosJson = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'data/photos.json'), 'utf8')
  );
  assert.equal(realPhotosJson.categories.length, 41);

  const expectedNames = realPhotosJson.categories.map((c) => c.name);
  assert.deepEqual([...expectedNames].reverse().sort(compareNatural), expectedNames);
  assert.deepEqual([...expectedNames].sort().sort(compareNatural), expectedNames);

  for (const cat of realPhotosJson.categories) {
    assert.equal(sanitizeId(cat.name), cat.id, `sanitizeId mismatch for "${cat.name}"`);
  }

  const folderInputs = realPhotosJson.categories.map((c, idx) => ({
    id: `drv-${idx}`,
    name: c.name
  }));
  const idMap = assignCategoryIds(folderInputs);
  for (let i = 0; i < realPhotosJson.categories.length; i++) {
    assert.equal(idMap.get(`drv-${i}`), realPhotosJson.categories[i].id);
  }

  // Collision disambiguation
  const collisionMap = assignCategoryIds([
    { id: 'folderAAA111', name: '21!' },
    { id: 'folderBBB222', name: '21' }
  ]);
  assert.equal(collisionMap.size, 2);
  assert.notEqual(collisionMap.get('folderAAA111'), collisionMap.get('folderBBB222'));

  // Relative path builders
  assert.equal(buildDriveGalleryRelPath('1Ab_c-D', 'abcdef123456'), 'images/gallery/gd_1Ab_c-D_abcdef12.webp');
  assert.equal(buildSeedGalleryRelPath(7, 'deadbeef99'), 'images/gallery/seed_0007_deadbeef.webp');
  assert.equal(buildDriveAboutRelPath('ab12', '9988776655'), 'images/about/about-me_ab12_99887766.webp');
  assert.equal(toRelativeWebPath('images/gallery/a.webp'), './images/gallery/a.webp');
  assert.equal(toRelativeWebPath('/images/gallery/a.webp'), './images/gallery/a.webp');
  assert.equal(toRelativeWebPath('./images/gallery/a.webp'), './images/gallery/a.webp');
});

// =========================================================================
// Group 2: Drive helpers
// =========================================================================
test('Group 2: Drive helper utilities parse folder IDs, service accounts, folders, and image files', () => {
  assert.equal(extractDriveFolderId('1AbCdEfGh_123'), '1AbCdEfGh_123');
  assert.equal(
    extractDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGh_123?usp=sharing'),
    '1AbCdEfGh_123'
  );
  assert.equal(
    extractDriveFolderId('https://drive.google.com/open?id=1XyZ987-654'),
    '1XyZ987-654'
  );
  assert.equal(extractDriveFolderId('   '), '');

  const sample = {
    client_email: 'bot@proj.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n'
  };
  const raw = JSON.stringify(sample);
  const b64 = Buffer.from(raw, 'utf8').toString('base64');
  assert.equal(parseServiceAccountJson(raw).client_email, sample.client_email);
  assert.equal(parseServiceAccountJson(b64).client_email, sample.client_email);
  assert.throws(() => parseServiceAccountJson('not-json'), /Failed to parse/);
  assert.throws(() => parseServiceAccountJson('{"foo":"bar"}'), /client_email/);

  assert.equal(classifyTopLevelFolder('_hero'), 'hero');
  assert.equal(classifyTopLevelFolder('_HERO'), 'hero');
  assert.equal(classifyTopLevelFolder('_about'), 'about');
  assert.equal(classifyTopLevelFolder('_ABOUT'), 'about');
  assert.equal(classifyTopLevelFolder('_drafts'), 'ignore');
  assert.equal(classifyTopLevelFolder('.DS_Store'), 'ignore');
  assert.equal(classifyTopLevelFolder('46 日本京都'), 'roll');

  assert.equal(isImageFile({ name: '001.jpg', mimeType: 'image/jpeg' }), true);
  assert.equal(isImageFile({ name: '002.HEIC', mimeType: 'application/octet-stream' }), true);
  assert.equal(isImageFile({ name: '.DS_Store', mimeType: 'application/octet-stream' }), false);
  assert.equal(isImageFile({ name: '._001.jpg', mimeType: 'image/jpeg' }), false);
  assert.equal(isImageFile({ name: 'vector.svg', mimeType: 'image/svg+xml' }), false);
  assert.equal(isImageFile({ name: 'layer.psd', mimeType: 'image/vnd.adobe.photoshop' }), false);
  assert.equal(isImageFile({ name: 'notes.pdf', mimeType: 'application/pdf' }), false);
});

// =========================================================================
// Group 3: Sharp 1600px / WebP q78, EXIF Orientation 6 rotation, withoutEnlargement
// =========================================================================
test('Group 3: sharp processors enforce 1600px/q78, EXIF Orientation 6 rotation, 20px LQIP, and withoutEnlargement', async () => {
  assert.equal(GALLERY_MAX_EDGE, 1600);
  assert.equal(GALLERY_WEBP_QUALITY, 78);
  assert.equal(THUMB_MAX_EDGE, 20);
  assert.equal(THUMB_WEBP_QUALITY, 30);
  assert.equal(HERO_MAX_EDGE, 1600);
  assert.equal(HERO_WEBP_QUALITY, 80);
  assert.equal(ABOUT_MAX_EDGE, 1600);
  assert.equal(ABOUT_WEBP_QUALITY, 80);

  // 2400x1600 JPEG with EXIF Orientation 6 (90° CW -> physical portrait 1067x1600)
  const rotatedInput = await makeTestJpeg(2400, 1600, { r: 234, g: 236, b: 235 }, 6);

  const gallery = await processGalleryImage(rotatedInput);
  assert.equal(gallery.width, 1067);
  assert.equal(gallery.height, 1600);
  assert.equal(gallery.aspectRatio, 0.6669);
  assert.ok(gallery.aspectRatio < 1);
  assert.ok(gallery.thumb.startsWith('data:image/webp;base64,'));
  const galleryMeta = await sharp(gallery.buffer).metadata();
  assert.equal(galleryMeta.format, 'webp');
  assert.equal(galleryMeta.width, 1067);
  assert.equal(galleryMeta.height, 1600);

  const hero = await processHeroImage(rotatedInput);
  assert.equal(hero.width, 1067);
  assert.equal(hero.height, 1600);

  const about = await processAboutImage(rotatedInput);
  assert.equal(about.width, 1067);
  assert.equal(about.height, 1600);

  // Smaller input (800x533) must NOT be enlarged
  const smallInput = await makeTestJpeg(800, 533);
  const smallOut = await processGalleryImage(smallInput);
  assert.equal(smallOut.width, 800);
  assert.equal(smallOut.height, 533);
  assert.equal(smallOut.aspectRatio, Number((800 / 533).toFixed(4)));
});

// =========================================================================
// Group 4: Safety guard matrix & Manifest baseline helper
// =========================================================================
test('Group 4: assertSafetyGuard and getBaselinePhotoCount protect both local-seed and google-drive modes', () => {
  // 0 photos ALWAYS blocked, even with allowMassDelete=true
  assert.throws(() => assertSafetyGuard({ oldCount: 100, newCount: 0, allowMassDelete: false }), /SAFETY_GUARD/);
  assert.throws(() => assertSafetyGuard({ oldCount: 100, newCount: 0, allowMassDelete: true }), /SAFETY_GUARD/);
  assert.throws(() => assertSafetyGuard({ oldCount: 0, newCount: 0, allowMassDelete: true }), /SAFETY_GUARD/);

  // >50% drop blocked unless allowMassDelete=true
  assert.throws(() => assertSafetyGuard({ oldCount: 1548, newCount: 180, allowMassDelete: false }), /SAFETY_GUARD/);
  assert.throws(() => assertSafetyGuard({ oldCount: 100, newCount: 49, allowMassDelete: false }), /SAFETY_GUARD/);
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 100, newCount: 49, allowMassDelete: true }));
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 100, newCount: 50, allowMassDelete: false }));
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 1548, newCount: 1548, allowMassDelete: false }));
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 0, newCount: 5, allowMassDelete: false }));

  // Baseline calculation across local-seed (empty gallery map) & google-drive
  assert.equal(
    getBaselinePhotoCount({ baselinePhotoCount: 1548, gallery: {} }, { photos: [] }),
    1548
  );
  assert.equal(
    getBaselinePhotoCount({ baselinePhotoCount: 0, gallery: {} }, { photos: new Array(36) }),
    36
  );
  assert.equal(
    isCompressionSpecMatch({ compression: { maxEdge: 1600, quality: 78, format: 'webp', thumbMaxEdge: 20 } }),
    true
  );
  assert.equal(
    isCompressionSpecMatch({ compression: { maxEdge: 1920, quality: 82, format: 'webp', thumbMaxEdge: 20 } }),
    false
  );
});

// =========================================================================
// Group 5: Local seed integration (unreferenced exclusion + stale dim healing)
// =========================================================================
test('Group 5: runLocalSeed compresses only referenced photos, heals stale dims, and writes Manifest v2', async () => {
  const tmpDir = makeTempDir('gibson-seed-test-');
  const srcGalleryDir = path.join(tmpDir, 'src-gallery');
  const targetDir = path.join(tmpDir, 'stage');
  fs.mkdirSync(srcGalleryDir, { recursive: true });

  try {
    // 3 referenced photos (1 stale 1920x1272 declared as 1920x1357, 1 small portrait 848x1280, 1 landscape 1572x1042)
    fs.writeFileSync(path.join(srcGalleryDir, 'roll12_stale.webp'), await makeTestWebp(1920, 1272));
    fs.writeFileSync(path.join(srcGalleryDir, 'roll2_portrait.webp'), await makeTestWebp(848, 1280));
    fs.writeFileSync(path.join(srcGalleryDir, 'roll1_small.webp'), await makeTestWebp(1572, 1042));
    // 2 unreferenced leftover files that MUST be ignored
    fs.writeFileSync(path.join(srcGalleryDir, 'leftover_1.webp'), await makeTestWebp(400, 300));
    fs.writeFileSync(path.join(srcGalleryDir, 'leftover_2.webp'), await makeTestWebp(400, 300));

    const sourcePhotosJsonPath = path.join(tmpDir, 'photos.json');
    fs.writeFileSync(
      sourcePhotosJsonPath,
      JSON.stringify({
        categories: [
          { id: '1-北大武', name: '1 北大武' },
          { id: '2', name: '2' },
          { id: '12', name: '12' }
        ],
        photos: [
          {
            id: 1,
            src: '/images/gallery/roll1_small.webp',
            thumb: 'data:image/webp;base64,old',
            title: 'Roll1 #1',
            category: '1-北大武',
            categoryName: '1 北大武',
            width: 1572,
            height: 1042,
            aspectRatio: 1.5086,
            sortOrder: 1
          },
          {
            id: 2,
            src: '/images/gallery/roll2_portrait.webp',
            thumb: 'data:image/webp;base64,old',
            title: 'Roll2 Portrait',
            category: '2',
            categoryName: '2',
            width: 848,
            height: 1280,
            aspectRatio: 0.6625,
            sortOrder: 2
          },
          {
            id: 3,
            src: '/images/gallery/roll12_stale.webp',
            thumb: 'data:image/webp;base64,old',
            title: 'Roll12 Stale',
            category: '12',
            categoryName: '12',
            width: 1920,
            height: 1357, // stale metadata
            aspectRatio: 1.5092,
            sortOrder: 3,
            hero: true,
            heroOrder: 1
          }
        ]
      })
    );

    // Dry run must write ZERO files
    const drySummary = await runLocalSeed({
      sourcePhotosJsonPath,
      sourceGalleryDir: srcGalleryDir,
      targetDir,
      concurrency: 2,
      dryRun: true,
      logger: silentLogger
    });
    assert.equal(drySummary.dryRun, true);
    assert.equal(drySummary.photos, 3);
    assert.equal(fs.existsSync(targetDir), false);

    // Real seed run
    const summary = await runLocalSeed({
      sourcePhotosJsonPath,
      sourceGalleryDir: srcGalleryDir,
      targetDir,
      concurrency: 2,
      dryRun: false,
      logger: silentLogger
    });
    assert.equal(summary.rolls, 3);
    assert.equal(summary.photos, 3);

    const writtenFiles = fs.readdirSync(path.join(targetDir, 'images/gallery')).sort();
    assert.equal(writtenFiles.length, 3);
    assert.ok(writtenFiles.every((f) => /^seed_000[1-3]_[0-9a-f]{8}\.webp$/.test(f)));

    const outPhotos = readPhotosJson(targetDir);
    assert.equal(outPhotos.categories.length, 3);
    assert.equal(outPhotos.photos.length, 3);
    assert.ok(outPhotos.photos.every((p) => p.src.startsWith('./images/gallery/seed_')));
    assert.ok(outPhotos.photos.every((p) => p.thumb.startsWith('data:image/webp;base64,')));

    // Verify Roll 1 not enlarged, Roll 2 portrait preserved, Roll 12 stale dim healed to 1600x1060
    assert.equal(outPhotos.photos[0].width, 1572);
    assert.equal(outPhotos.photos[0].height, 1042);
    assert.equal(outPhotos.photos[1].width, 848);
    assert.equal(outPhotos.photos[1].height, 1280);
    assert.equal(outPhotos.photos[2].width, 1600);
    assert.equal(outPhotos.photos[2].height, 1060);
    assert.equal(outPhotos.photos[2].aspectRatio, 1.5094);
    assert.equal('hero' in outPhotos.photos[2], false);

    const manifest = readSyncManifest(targetDir);
    assert.equal(manifest.version, 2);
    assert.equal(manifest.mode, 'local-seed');
    assert.equal(manifest.baselinePhotoCount, 3);
    assert.equal(manifest.seededGalleryFiles.length, 3);
    assert.deepEqual(manifest.gallery, {});
    assert.equal(manifest.hero.source, 'bundled');
    assert.equal(manifest.about, null);

    const lastSync = readLastSync(targetDir);
    assert.equal(lastSync.mode, 'local-seed');
    assert.equal(lastSync.photos, 3);
    assert.ok(lastSync.syncedAt);

    // Fail-fast check when a referenced file is missing
    fs.unlinkSync(path.join(srcGalleryDir, 'roll1_small.webp'));
    await assert.rejects(
      () => runLocalSeed({ sourcePhotosJsonPath, sourceGalleryDir: srcGalleryDir, targetDir, logger: silentLogger }),
      /Missing 1 referenced source photo/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// Group 6: Seed -> First Drive sync transition (safety guard, dry-run, clean prune)
// =========================================================================
test('Group 6: seed -> first Drive sync blocks <50%, previews cleanly in dry-run, and prunes all seed_*.webp on real run', async () => {
  const tmpDir = makeTempDir('gibson-transition-test-');
  const srcGalleryDir = path.join(tmpDir, 'src-gallery');
  const targetDir = path.join(tmpDir, 'stage');
  const summaryMdPath = path.join(tmpDir, 'step-summary.md');
  fs.mkdirSync(srcGalleryDir, { recursive: true });

  try {
    const tinyWebp = await makeTestWebp(320, 213);
    const tinyJpeg = await makeTestJpeg(320, 213);
    const photosFixture = [];
    for (let i = 1; i <= 25; i++) {
      const name = `photo_${i}.webp`;
      fs.writeFileSync(path.join(srcGalleryDir, name), tinyWebp);
      photosFixture.push({
        id: i,
        src: `/images/gallery/${name}`,
        thumb: '',
        title: `Photo ${i}`,
        category: '1-北大武',
        categoryName: '1 北大武',
        width: 320,
        height: 213,
        aspectRatio: 1.5023,
        sortOrder: i
      });
    }
    const sourcePhotosJsonPath = path.join(tmpDir, 'photos.json');
    fs.writeFileSync(
      sourcePhotosJsonPath,
      JSON.stringify({ categories: [{ id: '1-北大武', name: '1 北大武' }], photos: photosFixture })
    );

    // Step 1: Local seed 25 photos
    await runLocalSeed({
      sourcePhotosJsonPath,
      sourceGalleryDir: srcGalleryDir,
      targetDir,
      concurrency: 4,
      logger: silentLogger
    });
    const seededFilesBefore = fs.readdirSync(path.join(targetDir, 'images/gallery')).sort();
    assert.equal(seededFilesBefore.length, 25);
    assert.ok(seededFilesBefore.every((f) => f.startsWith('seed_')));

    const makeDriveFiles = (n) =>
      Array.from({ length: n }, (_, i) => ({
        id: `drvF${i + 1}`,
        name: `${String(i + 1).padStart(3, '0')}.jpg`,
        md5Checksum: `${String(i + 1).padStart(8, '0')}aabbccdd`
      }));

    let scanResult = { rolls: [], heroFiles: [], aboutFile: null };
    const downloads = [];
    const mockDrive = {
      async scanArchiveRoot() {
        return scanResult;
      },
      async downloadFileBuffer(id) {
        downloads.push(id);
        return tinyJpeg;
      }
    };

    // Subcase 6a: 0 photos -> ALWAYS blocked even with allowMassDelete=true
    scanResult = { rolls: [], heroFiles: [], aboutFile: null };
    await assert.rejects(
      () => runDriveSync({ targetDir, driveClient: mockDrive, allowMassDelete: true, logger: silentLogger }),
      /SAFETY_GUARD/
    );
    assert.deepEqual(fs.readdirSync(path.join(targetDir, 'images/gallery')).sort(), seededFilesBefore);

    // Subcase 6b: 5 photos (<50% of 25) -> blocked without allowMassDelete, seeded files untouched
    scanResult = {
      rolls: [{ id: 'r1', name: '1 北大武', files: makeDriveFiles(5) }],
      heroFiles: [],
      aboutFile: null
    };
    await assert.rejects(
      () => runDriveSync({ targetDir, driveClient: mockDrive, allowMassDelete: false, logger: silentLogger }),
      /SAFETY_GUARD/
    );
    assert.equal(downloads.length, 0);
    assert.deepEqual(fs.readdirSync(path.join(targetDir, 'images/gallery')).sort(), seededFilesBefore);

    // Subcase 6c: 25 photos in dryRun -> 0 downloads, 0 files touched, reports 25 to process & 25 to prune
    scanResult = {
      rolls: [{ id: 'r1', name: '1 北大武', files: makeDriveFiles(25) }],
      heroFiles: [],
      aboutFile: null
    };
    const dryRes = await runDriveSync({
      targetDir,
      driveClient: mockDrive,
      dryRun: true,
      logger: silentLogger,
      stepSummaryPath: summaryMdPath
    });
    assert.equal(downloads.length, 0);
    assert.equal(dryRes.processedGallery, 25);
    assert.equal(dryRes.prunedFiles, 25);
    assert.equal(readSyncManifest(targetDir).mode, 'local-seed');
    assert.deepEqual(fs.readdirSync(path.join(targetDir, 'images/gallery')).sort(), seededFilesBefore);
    assert.ok(fs.readFileSync(summaryMdPath, 'utf8').includes('DRY RUN'));

    // Subcase 6d: 25 photos real run -> transitions to google-drive and prunes ALL 25 seed_*.webp!
    const realRes = await runDriveSync({
      targetDir,
      driveClient: mockDrive,
      dryRun: false,
      trigger: 'workflow_dispatch',
      logger: silentLogger
    });
    assert.equal(downloads.length, 25);
    assert.equal(realRes.photos, 25);
    assert.equal(realRes.processedGallery, 25);
    assert.equal(realRes.prunedFiles, 25);

    const galleryFilesAfter = fs.readdirSync(path.join(targetDir, 'images/gallery')).sort();
    assert.equal(galleryFilesAfter.length, 25);
    assert.equal(galleryFilesAfter.filter((f) => f.startsWith('seed_')).length, 0);
    assert.ok(galleryFilesAfter.every((f) => f.startsWith('gd_')));

    const manifestAfter = readSyncManifest(targetDir);
    assert.equal(manifestAfter.mode, 'google-drive');
    assert.deepEqual(manifestAfter.seededGalleryFiles, []);
    assert.equal(manifestAfter.baselinePhotoCount, 25);
    assert.equal(Object.keys(manifestAfter.gallery).length, 25);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// Group 7: Full incremental Drive sync lifecycle (keepalive, self-heal, rename, edit, delete, _hero, _about)
// =========================================================================
test('Group 7: incremental Drive sync handles keepalive, self-heal, shortcuts, rename, edit, delete, _hero, and _about without pruning about-me.jpg', async () => {
  const tmpDir = makeTempDir('gibson-lifecycle-test-');
  const targetDir = path.join(tmpDir, 'stage');
  fs.mkdirSync(path.join(targetDir, 'images/about'), { recursive: true });
  // Bundled fallback portrait MUST NEVER be pruned
  const bundledAboutPath = path.join(targetDir, 'images/about/about-me.jpg');
  fs.writeFileSync(bundledAboutPath, await makeTestJpeg(200, 300));

  try {
    const sampleImg = await makeTestJpeg(400, 266);
    const downloads = [];
    const warnings = [];
    const testLogger = {
      log() {},
      warn(msg) {
        warnings.push(String(msg));
      },
      error() {}
    };

    let driveScan = {
      rolls: [
        {
          id: 'roll-1',
          name: '1 北大武',
          files: [
            { id: 'f1', name: '001.jpg', md5Checksum: 'aaaa1111aaaa1111' },
            { id: 'f2', name: '002.jpg', md5Checksum: 'bbbb2222bbbb2222' },
            // Shortcut referencing the exact same file ID f1 -> must NOT download twice
            { id: 'f1', name: '001-shortcut.jpg', md5Checksum: 'aaaa1111aaaa1111' }
          ]
        },
        {
          id: 'roll-2',
          name: '2',
          files: [{ id: 'f3', name: '001.jpg', md5Checksum: 'cccc3333cccc3333' }]
        }
      ],
      heroFiles: [
        { id: 'h1', name: '1.jpg', md5Checksum: '1111aaaa1111aaaa' },
        { id: 'h2', name: '2.jpg', md5Checksum: '2222bbbb2222bbbb' },
        { id: 'h3', name: '3.jpg', md5Checksum: '3333cccc3333cccc' }
      ],
      aboutFile: { id: 'a1', name: 'me.jpg', md5Checksum: '9999eeee9999eeee' }
    };

    const mockDrive = {
      async scanArchiveRoot() {
        return driveScan;
      },
      async downloadFileBuffer(id) {
        downloads.push(id);
        return sampleImg;
      }
    };

    // Run 1: Initial sync with _hero (3) and _about (1) + shortcut deduplication
    const s1 = await runDriveSync({ targetDir, driveClient: mockDrive, trigger: 'manual', logger: testLogger });
    assert.equal(s1.rolls, 2);
    assert.equal(s1.processedGallery, 3); // f1 deduplicated!
    assert.equal(s1.processedHero, 3);
    assert.equal(s1.heroSource, 'drive');
    assert.equal(s1.processedAbout, 1);
    assert.equal(s1.aboutSource, 'drive');
    assert.equal(downloads.filter((id) => id === 'f1').length, 1);
    assert.equal(fs.existsSync(bundledAboutPath), true);

    const p1 = readPhotosJson(targetDir);
    assert.ok(p1.aboutImage.startsWith('./images/about/about-me_a1_9999eeee.webp'));
    assert.ok(fs.existsSync(path.join(targetDir, 'images/hero-1.webp')));
    assert.ok(fs.existsSync(path.join(targetDir, 'images/hero-2.webp')));
    assert.ok(fs.existsSync(path.join(targetDir, 'images/hero-3.webp')));

    const lastSync1 = readLastSync(targetDir);
    await new Promise((r) => setTimeout(r, 15));

    // Run 2: 0-change no-op -> 0 downloads, keepalive last-sync.json timestamp refreshed!
    downloads.length = 0;
    const s2 = await runDriveSync({ targetDir, driveClient: mockDrive, trigger: 'schedule', logger: testLogger });
    assert.equal(downloads.length, 0);
    assert.equal(s2.reusedGallery, 3);
    assert.equal(s2.processedGallery, 0);
    assert.equal(s2.processedHero, 0);
    assert.equal(s2.processedAbout, 0);
    assert.equal(s2.photosJsonChanged, false);
    const lastSync2 = readLastSync(targetDir);
    assert.notEqual(lastSync2.syncedAt, lastSync1.syncedAt);
    assert.equal(lastSync2.trigger, 'schedule');

    // Run 3: Missing cached file on disk -> self-heals ONLY that 1 file!
    const f2Path = path.join(targetDir, 'images/gallery/gd_f2_bbbb2222.webp');
    assert.equal(fs.existsSync(f2Path), true);
    fs.unlinkSync(f2Path);
    downloads.length = 0;
    const s3 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: testLogger });
    assert.deepEqual(downloads, ['f2']);
    assert.equal(s3.reusedGallery, 2);
    assert.equal(s3.processedGallery, 1);
    assert.equal(fs.existsSync(f2Path), true);

    // Run 4: Rename roll 2 -> "2 台南" -> 0 downloads, photos.json updated
    driveScan = {
      ...driveScan,
      rolls: [
        {
          id: 'roll-1',
          name: '1 北大武',
          files: [
            { id: 'f1', name: '001.jpg', md5Checksum: 'aaaa1111aaaa1111' },
            { id: 'f2', name: '002.jpg', md5Checksum: 'bbbb2222bbbb2222' }
          ]
        },
        {
          id: 'roll-2',
          name: '2 台南',
          files: [{ id: 'f3', name: '001.jpg', md5Checksum: 'cccc3333cccc3333' }]
        }
      ]
    };
    downloads.length = 0;
    const s4 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: testLogger });
    assert.equal(downloads.length, 0);
    assert.equal(s4.photosJsonChanged, true);
    assert.equal(readPhotosJson(targetDir).categories[1].name, '2 台南');

    // Run 5: Edit f1 (new md5) + delete f2 + incomplete _hero (2 files) + updated _about
    driveScan = {
      rolls: [
        {
          id: 'roll-1',
          name: '1 北大武',
          files: [{ id: 'f1', name: '001.jpg', md5Checksum: 'dddd4444dddd4444' }]
        },
        {
          id: 'roll-2',
          name: '2 台南',
          files: [{ id: 'f3', name: '001.jpg', md5Checksum: 'cccc3333cccc3333' }]
        }
      ],
      heroFiles: [
        { id: 'h1', name: '1.jpg', md5Checksum: '1111aaaa1111aaaa' },
        { id: 'h2', name: '2.jpg', md5Checksum: '2222bbbb2222bbbb' }
      ],
      aboutFile: { id: 'a1', name: 'me.jpg', md5Checksum: '8888ffff8888ffff' }
    };
    downloads.length = 0;
    warnings.length = 0;
    const s5 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: testLogger });
    assert.deepEqual(downloads.sort(), ['a1', 'f1']);
    assert.equal(s5.photos, 2);
    assert.equal(s5.prunedFiles, 3); // old f1, deleted f2, old about-me_a1_9999eeee.webp
    assert.equal(fs.existsSync(path.join(targetDir, 'images/gallery/gd_f1_dddd4444.webp')), true);
    assert.equal(fs.existsSync(path.join(targetDir, 'images/gallery/gd_f1_aaaa1111.webp')), false);
    assert.equal(fs.existsSync(f2Path), false);
    // Incomplete _hero (<3) warned and preserved existing Drive hero
    assert.ok(warnings.some((w) => w.includes('_hero folder has 2 image(s)')));
    assert.equal(readSyncManifest(targetDir).hero.source, 'drive');
    // Updated _about pruned old webp, kept new webp, and NEVER pruned about-me.jpg
    assert.equal(fs.existsSync(path.join(targetDir, 'images/about/about-me_a1_9999eeee.webp')), false);
    assert.equal(fs.existsSync(path.join(targetDir, 'images/about/about-me_a1_8888ffff.webp')), true);
    assert.equal(fs.existsSync(bundledAboutPath), true);

    // Run 6: Remove _hero & _about from Drive -> hero reverts to 'bundled', aboutImage omitted, old about webp pruned, about-me.jpg STILL intact!
    driveScan = {
      ...driveScan,
      heroFiles: [],
      aboutFile: null
    };
    downloads.length = 0;
    const s6 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: testLogger });
    assert.equal(downloads.length, 0);
    assert.equal(s6.heroSource, 'bundled');
    assert.equal(s6.aboutSource, 'bundled');
    assert.equal('aboutImage' in readPhotosJson(targetDir), false);
    assert.equal(fs.existsSync(path.join(targetDir, 'images/about/about-me_a1_8888ffff.webp')), false);
    assert.equal(fs.existsSync(bundledAboutPath), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// Group 8: Zero-dependency frontend overlay (allowlist, preservation, hero guard)
// =========================================================================
test('Group 8: overlayFrontend copies exact allowlist, excludes dev/CI files, and preserves synced media/data & Drive hero', () => {
  const tmpDir = makeTempDir('gibson-overlay-test-');
  const targetDir = path.join(tmpDir, 'stage');
  fs.mkdirSync(path.join(targetDir, 'images/gallery'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'images/about'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'data'), { recursive: true });

  try {
    // Seed synced gallery, custom Drive _about, custom Drive _hero, and data files
    fs.writeFileSync(path.join(targetDir, 'images/gallery/gd_abc_12345678.webp'), 'gallery-bytes');
    fs.writeFileSync(path.join(targetDir, 'images/about/about-me_a1_9999eeee.webp'), 'drive-about');
    fs.writeFileSync(path.join(targetDir, 'images/hero-1.webp'), 'drive-hero-1');
    fs.writeFileSync(path.join(targetDir, 'images/hero-2.webp'), 'drive-hero-2');
    fs.writeFileSync(path.join(targetDir, 'images/hero-3.webp'), 'drive-hero-3');
    fs.writeFileSync(path.join(targetDir, 'data/photos.json'), '{"categories":[],"photos":[{"id":999}]}');
    fs.writeFileSync(
      path.join(targetDir, 'data/sync-manifest.json'),
      JSON.stringify({
        version: 2,
        mode: 'google-drive',
        hero: {
          source: 'drive',
          version: 'abc1234567',
          slots: [
            { slot: 1, relPath: 'images/hero-1.webp' },
            { slot: 2, relPath: 'images/hero-2.webp' },
            { slot: 3, relPath: 'images/hero-3.webp' }
          ]
        }
      })
    );
    fs.writeFileSync(path.join(targetDir, 'data/last-sync.json'), '{"syncedAt":"2026-12-25T00:00:00Z"}');

    // Run 1: Drive hero is active -> hero-1..3.webp MUST be preserved
    const res1 = overlayFrontend({ sourceDir: REPO_ROOT, targetDir, logger: silentLogger });
    assert.equal(res1.preservedDriveHero, true);
    assert.equal(res1.bootstrappedPhotosJson, false);

    // Allowlisted frontend files copied
    for (const rel of [
      'index.html',
      'style.css',
      'app.js',
      'blueprint-3d.js',
      '.nojekyll',
      '.gitattributes',
      'images/admin-trigger.webp',
      'images/about/about-me.jpg'
    ]) {
      assert.equal(fs.existsSync(path.join(targetDir, rel)), true, `Expected copied file ${rel}`);
    }
    assert.equal(fs.readFileSync(path.join(targetDir, '.gitattributes'), 'utf8'), '*.webp -delta\n');

    // Disallowed main-only files NEVER copied
    for (const forbidden of [
      'sync',
      '.github',
      'docs',
      'Dockerfile',
      '.dockerignore',
      'nginx.conf.template',
      'app.json',
      'README.md',
      '.gitignore',
      '.git'
    ]) {
      assert.equal(fs.existsSync(path.join(targetDir, forbidden)), false, `Forbidden file leaked: ${forbidden}`);
    }

    // Synced gallery, data, Drive _about, and Drive _hero strictly preserved
    assert.equal(fs.readFileSync(path.join(targetDir, 'images/gallery/gd_abc_12345678.webp'), 'utf8'), 'gallery-bytes');
    assert.equal(fs.readFileSync(path.join(targetDir, 'images/about/about-me_a1_9999eeee.webp'), 'utf8'), 'drive-about');
    assert.equal(fs.readFileSync(path.join(targetDir, 'data/photos.json'), 'utf8'), '{"categories":[],"photos":[{"id":999}]}');
    assert.equal(fs.readFileSync(path.join(targetDir, 'data/last-sync.json'), 'utf8'), '{"syncedAt":"2026-12-25T00:00:00Z"}');
    assert.equal(fs.readFileSync(path.join(targetDir, 'images/hero-1.webp'), 'utf8'), 'drive-hero-1');

    // Run 2: Switch manifest hero source to 'bundled' -> hero-1..3.webp updated from main
    fs.writeFileSync(
      path.join(targetDir, 'data/sync-manifest.json'),
      JSON.stringify({ version: 2, mode: 'google-drive', hero: { source: 'bundled', version: '', slots: [] } })
    );
    const res2 = overlayFrontend({ sourceDir: REPO_ROOT, targetDir, logger: silentLogger });
    assert.equal(res2.preservedDriveHero, false);
    assert.equal(
      fs.statSync(path.join(targetDir, 'images/hero-1.webp')).size,
      fs.statSync(path.join(REPO_ROOT, 'images/hero-1.webp')).size
    );

    // Run 3: Empty targetDir bootstraps data/photos.json from main
    const freshTarget = path.join(tmpDir, 'fresh');
    const res3 = overlayFrontend({ sourceDir: REPO_ROOT, targetDir: freshTarget, logger: silentLogger });
    assert.equal(res3.bootstrappedPhotosJson, true);
    assert.equal(fs.existsSync(path.join(freshTarget, 'data/photos.json')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// Group 9: Regression — Shortcut-heavy archive (9 unique + 11 shortcuts = 20 slots)
// =========================================================================
test('Group 9: shortcut-heavy archive succeeds on Run 1 and zero-change Run 2 with 0 downloads and no false SAFETY_GUARD', async () => {
  const tmpDir = makeTempDir('gibson-shortcuts-test-');
  const targetDir = path.join(tmpDir, 'stage');

  try {
    const sampleImg = await makeTestJpeg(400, 266);
    const uniqueFiles = Array.from({ length: 9 }, (_, i) => ({
      id: `uniq-${i + 1}`,
      name: `photo_${String(i + 1).padStart(2, '0')}.jpg`,
      md5Checksum: `${String(i + 1).padStart(8, '0')}11223344`
    }));
    // 11 cross-roll shortcuts pointing to the 9 unique files -> 20 total slots
    const shortcutFiles = Array.from({ length: 11 }, (_, i) => ({
      id: uniqueFiles[i % uniqueFiles.length].id,
      name: `fav_${String(i + 1).padStart(2, '0')}.jpg`,
      md5Checksum: uniqueFiles[i % uniqueFiles.length].md5Checksum
    }));

    const scanPayload = {
      rolls: [
        { id: 'roll-1', name: '1 北大武', files: uniqueFiles },
        { id: 'roll-2', name: '2 精選', files: shortcutFiles }
      ],
      heroFiles: [],
      aboutFile: null
    };

    const downloads = [];
    const mockDrive = {
      async scanArchiveRoot() {
        return scanPayload;
      },
      async downloadFileBuffer(id) {
        downloads.push(id);
        return sampleImg;
      }
    };

    // Run 1: Initial sync processes 9 unique files and emits 20 photo slots
    const r1 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: silentLogger });
    assert.equal(r1.rolls, 2);
    assert.equal(r1.photos, 20);
    assert.equal(r1.processedGallery, 9);
    assert.equal(downloads.length, 9);

    const m1 = readSyncManifest(targetDir);
    assert.equal(m1.baselinePhotoCount, 20);
    assert.equal(Object.keys(m1.gallery).length, 9);
    assert.equal(readPhotosJson(targetDir).photos.length, 20);

    // Run 2: Zero changes in Drive -> MUST succeed with 0 downloads (no false SAFETY_GUARD!)
    downloads.length = 0;
    const r2 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: silentLogger });
    assert.equal(downloads.length, 0);
    assert.equal(r2.reusedGallery, 9);
    assert.equal(r2.processedGallery, 0);
    assert.equal(r2.photos, 20);
    assert.equal(r2.photosJsonChanged, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// Group 10: Regression — overlayFrontend 0-byte Drive hero fallback resets manifest & allows Drive sync self-heal
// =========================================================================
test('Group 10: overlayFrontend resets manifest.hero to bundled on 0-byte Drive hero so subsequent runDriveSync self-heals all 3 slides', async () => {
  const tmpDir = makeTempDir('gibson-hero-heal-test-');
  const targetDir = path.join(tmpDir, 'stage');

  try {
    const driveGalleryImg = await makeTestJpeg(400, 266, { r: 20, g: 30, b: 40 });
    const driveHeroImgs = {
      h1: await makeTestJpeg(600, 400, { r: 180, g: 40, b: 40 }),
      h2: await makeTestJpeg(600, 400, { r: 40, g: 180, b: 40 }),
      h3: await makeTestJpeg(600, 400, { r: 40, g: 40, b: 180 })
    };
    const driveAboutImg = await makeTestJpeg(300, 400, { r: 90, g: 90, b: 90 });

    const scanPayload = {
      rolls: [
        {
          id: 'roll-1',
          name: '1 北大武',
          files: [{ id: 'g1', name: '001.jpg', md5Checksum: 'aaaa1111aaaa1111' }]
        }
      ],
      heroFiles: [
        { id: 'h1', name: '1.jpg', md5Checksum: '1111aaaa1111aaaa' },
        { id: 'h2', name: '2.jpg', md5Checksum: '2222bbbb2222bbbb' },
        { id: 'h3', name: '3.jpg', md5Checksum: '3333cccc3333cccc' }
      ],
      aboutFile: { id: 'a1', name: 'me.jpg', md5Checksum: '9999eeee9999eeee' }
    };

    const downloads = [];
    const mockDrive = {
      async scanArchiveRoot() {
        return scanPayload;
      },
      async downloadFileBuffer(id) {
        downloads.push(id);
        if (driveHeroImgs[id]) return driveHeroImgs[id];
        if (id === 'a1') return driveAboutImg;
        return driveGalleryImg;
      }
    };

    // Step 1: Initial Drive sync writes genuine Drive hero-1..3.webp
    const s1 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: silentLogger });
    assert.equal(s1.heroSource, 'drive');
    assert.equal(s1.processedHero, 3);
    const originalDriveHero1 = fs.readFileSync(path.join(targetDir, 'images/hero-1.webp'));
    const originalDriveHero2 = fs.readFileSync(path.join(targetDir, 'images/hero-2.webp'));
    const originalDriveHero3 = fs.readFileSync(path.join(targetDir, 'images/hero-3.webp'));
    const bundledHero2 = fs.readFileSync(path.join(REPO_ROOT, 'images/hero-2.webp'));
    assert.equal(originalDriveHero2.equals(bundledHero2), false);

    // Step 2: Corrupt images/hero-2.webp to 0 bytes, then run overlayFrontend
    fs.writeFileSync(path.join(targetDir, 'images/hero-2.webp'), Buffer.alloc(0));
    const overlayRes = overlayFrontend({ sourceDir: REPO_ROOT, targetDir, logger: silentLogger });
    assert.equal(overlayRes.preservedDriveHero, false);
    assert.equal(fs.readFileSync(path.join(targetDir, 'images/hero-2.webp')).equals(bundledHero2), true);

    // Manifest hero MUST be reset to bundled while preserving all other fields
    const manifestAfterOverlay = readSyncManifest(targetDir);
    assert.equal(manifestAfterOverlay.hero.source, 'bundled');
    assert.equal(manifestAfterOverlay.hero.version, '');
    assert.deepEqual(manifestAfterOverlay.hero.slots, []);
    assert.equal(manifestAfterOverlay.mode, 'google-drive');
    assert.equal(manifestAfterOverlay.baselinePhotoCount, 1);
    assert.ok(manifestAfterOverlay.gallery.g1);
    assert.equal(manifestAfterOverlay.about?.driveFileId, 'a1');

    // Step 3: Next runDriveSync with the exact same 3 Drive _hero files MUST self-heal all 3 slides
    downloads.length = 0;
    const s2 = await runDriveSync({ targetDir, driveClient: mockDrive, logger: silentLogger });
    assert.equal(s2.processedHero, 3);
    assert.equal(s2.heroSource, 'drive');
    assert.deepEqual(downloads.sort(), ['h1', 'h2', 'h3']);
    assert.equal(readSyncManifest(targetDir).hero.source, 'drive');
    assert.equal(fs.readFileSync(path.join(targetDir, 'images/hero-1.webp')).equals(originalDriveHero1), true);
    assert.equal(fs.readFileSync(path.join(targetDir, 'images/hero-2.webp')).equals(originalDriveHero2), true);
    assert.equal(fs.readFileSync(path.join(targetDir, 'images/hero-3.webp')).equals(originalDriveHero3), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// Group 11: Regression — Odd-baseline >50% safety guard & blank photo.id coercion
// =========================================================================
test('Group 11: assertSafetyGuard blocks >50% drop on odd baselines while allowing exact 50%, and runLocalSeed handles null/empty photo.id safely', async () => {
  // Odd baseline >50% drops MUST throw SAFETY_GUARD
  assert.throws(() => assertSafetyGuard({ oldCount: 25, newCount: 12, allowMassDelete: false }), /SAFETY_GUARD/);
  assert.throws(() => assertSafetyGuard({ oldCount: 21, newCount: 10, allowMassDelete: false }), /SAFETY_GUARD/);
  // <50% drop on odd baseline and exact 50% on even baseline remain allowed
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 25, newCount: 13, allowMassDelete: false }));
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 100, newCount: 50, allowMassDelete: false }));

  // Tightened photo.id coercion in runLocalSeed (null / '' / undefined must fall back to idx + 1, not 0)
  const tmpDir = makeTempDir('gibson-id-coercion-test-');
  const srcGalleryDir = path.join(tmpDir, 'src-gallery');
  const targetDir = path.join(tmpDir, 'stage');
  fs.mkdirSync(srcGalleryDir, { recursive: true });
  try {
    const imgBuf = await makeTestWebp(300, 200);
    fs.writeFileSync(path.join(srcGalleryDir, 'a.webp'), imgBuf);
    fs.writeFileSync(path.join(srcGalleryDir, 'b.webp'), imgBuf);
    fs.writeFileSync(path.join(srcGalleryDir, 'c.webp'), imgBuf);
    const sourcePhotosJsonPath = path.join(tmpDir, 'photos.json');
    fs.writeFileSync(
      sourcePhotosJsonPath,
      JSON.stringify({
        categories: [{ id: '1-test', name: '1 test' }],
        photos: [
          { id: null, src: '/images/gallery/a.webp', category: '1-test', categoryName: '1 test' },
          { id: '', src: '/images/gallery/b.webp', category: '1-test', categoryName: '1 test' },
          { src: '/images/gallery/c.webp', category: '1-test', categoryName: '1 test' }
        ]
      })
    );
    await runLocalSeed({ sourcePhotosJsonPath, sourceGalleryDir: srcGalleryDir, targetDir, logger: silentLogger });
    const seeded = readPhotosJson(targetDir);
    assert.deepEqual(
      seeded.photos.map((p) => p.id),
      [1, 2, 3]
    );
    const files = fs.readdirSync(path.join(targetDir, 'images/gallery')).sort();
    assert.equal(files.some((f) => f.startsWith('seed_0000_')), false);
    assert.equal(files.length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// Group 12: Regression — Post-decode SAFETY_GUARD abort cleans up newly written gd_*.webp files
// =========================================================================
test('Group 12: post-decode SAFETY_GUARD abort cleans up newly written gd_*.webp files and leaves baseline untouched', async () => {
  const tmpDir = makeTempDir('gibson-postdecode-cleanup-test-');
  const srcGalleryDir = path.join(tmpDir, 'src-gallery');
  const targetDir = path.join(tmpDir, 'stage');
  fs.mkdirSync(srcGalleryDir, { recursive: true });

  try {
    const tinyWebp = await makeTestWebp(320, 213);
    const validJpeg = await makeTestJpeg(320, 213);
    const corruptBuf = Buffer.from('not-a-valid-image-payload');

    const photosFixture = [];
    for (let i = 1; i <= 25; i++) {
      const name = `seed_src_${i}.webp`;
      fs.writeFileSync(path.join(srcGalleryDir, name), tinyWebp);
      photosFixture.push({
        id: i,
        src: `/images/gallery/${name}`,
        thumb: '',
        title: `Seed ${i}`,
        category: '1-北大武',
        categoryName: '1 北大武',
        width: 320,
        height: 213,
        aspectRatio: 1.5023,
        sortOrder: i
      });
    }
    const sourcePhotosJsonPath = path.join(tmpDir, 'photos.json');
    fs.writeFileSync(
      sourcePhotosJsonPath,
      JSON.stringify({ categories: [{ id: '1-北大武', name: '1 北大武' }], photos: photosFixture })
    );

    // Seed 25 baseline files
    await runLocalSeed({
      sourcePhotosJsonPath,
      sourceGalleryDir: srcGalleryDir,
      targetDir,
      concurrency: 4,
      logger: silentLogger
    });
    const galleryDir = path.join(targetDir, 'images/gallery');
    const filesBefore = fs.readdirSync(galleryDir).sort();
    const photosJsonBefore = fs.readFileSync(path.join(targetDir, 'data/photos.json'), 'utf8');
    const manifestBefore = fs.readFileSync(path.join(targetDir, 'data/sync-manifest.json'), 'utf8');

    // Scan 25 Drive files: first 10 decode validly (writing gd_*.webp), remaining 15 return corrupt buffers -> 10 < 12.5 triggers post-decode SAFETY_GUARD!
    const driveFiles = Array.from({ length: 25 }, (_, i) => ({
      id: `drv-${i + 1}`,
      name: `${String(i + 1).padStart(3, '0')}.jpg`,
      md5Checksum: `${String(i + 1).padStart(8, '0')}deadbeef`
    }));
    const validIds = new Set(driveFiles.slice(0, 10).map((f) => f.id));

    const mockDrive = {
      async scanArchiveRoot() {
        return {
          rolls: [{ id: 'r1', name: '1 北大武', files: driveFiles }],
          heroFiles: [],
          aboutFile: null
        };
      },
      async downloadFileBuffer(id) {
        return validIds.has(id) ? validJpeg : corruptBuf;
      }
    };

    await assert.rejects(
      () => runDriveSync({ targetDir, driveClient: mockDrive, concurrency: 4, logger: silentLogger }),
      /SAFETY_GUARD/
    );

    // Zero dangling newly written gd_*.webp files on disk, and metadata strictly preserved
    const filesAfter = fs.readdirSync(galleryDir).sort();
    assert.deepEqual(filesAfter, filesBefore);
    assert.equal(filesAfter.filter((f) => f.startsWith('gd_')).length, 0);
    assert.equal(fs.readFileSync(path.join(targetDir, 'data/photos.json'), 'utf8'), photosJsonBefore);
    assert.equal(fs.readFileSync(path.join(targetDir, 'data/sync-manifest.json'), 'utf8'), manifestBefore);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
