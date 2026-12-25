import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {
  processAboutImage,
  processGalleryImage,
  processHeroImage
} from '../lib/image.mjs';
import {
  assertSafetyGuard,
  assignCategoryIds,
  classifyTopLevelFolder,
  compareNatural,
  extractDriveFolderId,
  generateSiteConfigJs,
  parseServiceAccountJson
} from '../lib/utils.mjs';
import { runSync } from '../sync-drive-to-r2.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function createInMemoryR2() {
  const store = new Map();
  let corsCalls = 0;

  return {
    store,
    get corsCalls() {
      return corsCalls;
    },
    async getJson(key) {
      const entry = store.get(key);
      if (!entry) return null;
      return JSON.parse(entry.buffer.toString('utf8'));
    },
    async putBuffer(key, buffer, opts) {
      store.set(key, { buffer: Buffer.from(buffer), opts });
    },
    async putJson(key, data, opts) {
      store.set(key, {
        buffer: Buffer.from(JSON.stringify(data, null, 2), 'utf8'),
        opts
      });
    },
    async listKeys(prefix) {
      return Array.from(store.keys()).filter((k) => k.startsWith(prefix));
    },
    async deleteKeys(keys) {
      let n = 0;
      for (const k of keys) {
        if (store.delete(k)) n++;
      }
      return n;
    },
    async ensureCors() {
      corsCalls++;
      return true;
    }
  };
}

test('natural sort matches all 41 real GibsonFilm roll names exactly', () => {
  const realPhotosJson = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'data/photos.json'), 'utf8')
  );
  const expectedNames = realPhotosJson.categories.map((c) => c.name);
  const shuffled = [...expectedNames].reverse();
  const sorted = shuffled.sort(compareNatural);
  assert.deepEqual(sorted, expectedNames);
});

test('assignCategoryIds disambiguates colliding folder names cleanly', () => {
  const map = assignCategoryIds([
    { id: 'folderAAA111', name: '21!' },
    { id: 'folderBBB222', name: '21' }
  ]);
  assert.equal(map.size, 2);
  assert.notEqual(map.get('folderAAA111'), map.get('folderBBB222'));
});

test('extractDriveFolderId accepts raw IDs and full Google Drive URLs', () => {
  assert.equal(extractDriveFolderId('1AbCdEfGh_123'), '1AbCdEfGh_123');
  assert.equal(
    extractDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGh_123?usp=sharing'),
    '1AbCdEfGh_123'
  );
  assert.equal(
    extractDriveFolderId('https://drive.google.com/open?id=1XyZ987-654'),
    '1XyZ987-654'
  );
});

test('parseServiceAccountJson accepts both raw JSON and Base64 JSON', () => {
  const sample = { client_email: 'bot@proj.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n' };
  const raw = JSON.stringify(sample);
  const b64 = Buffer.from(raw, 'utf8').toString('base64');
  assert.equal(parseServiceAccountJson(raw).client_email, sample.client_email);
  assert.equal(parseServiceAccountJson(b64).client_email, sample.client_email);
  assert.throws(() => parseServiceAccountJson('not-json'), /Failed to parse/);
});

test('classifyTopLevelFolder recognizes _hero, _about, ignored _drafts, and roll folders', () => {
  assert.equal(classifyTopLevelFolder('_hero'), 'hero');
  assert.equal(classifyTopLevelFolder('_HERO'), 'hero');
  assert.equal(classifyTopLevelFolder('_about'), 'about');
  assert.equal(classifyTopLevelFolder('_drafts'), 'ignore');
  assert.equal(classifyTopLevelFolder('.DS_Store'), 'ignore');
  assert.equal(classifyTopLevelFolder('46 日本京都'), 'roll');
});

test('assertSafetyGuard blocks 0-photo wipe and >50% accidental deletion unless allowed', () => {
  assert.throws(() => assertSafetyGuard({ oldCount: 100, newCount: 0 }), /SAFETY_GUARD/);
  assert.throws(() => assertSafetyGuard({ oldCount: 100, newCount: 40 }), /SAFETY_GUARD/);
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 100, newCount: 40, allowMassDelete: true }));
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 100, newCount: 60 }));
  assert.doesNotThrow(() => assertSafetyGuard({ oldCount: 0, newCount: 5 }));
});

test('sharp image processors auto-rotate EXIF orientation and output WebP + 20px LQIP', async () => {
  // Create a 2400x1600 JPEG with EXIF Orientation 6 (90° CW -> should become portrait 1280x1920!)
  const rotatedInput = await sharp({
    create: { width: 2400, height: 1600, channels: 3, background: { r: 234, g: 236, b: 235 } }
  })
    .jpeg({ quality: 85 })
    .withMetadata({ orientation: 6 })
    .toBuffer();

  const gallery = await processGalleryImage(rotatedInput);
  assert.equal(gallery.width, 1280);
  assert.equal(gallery.height, 1920);
  assert.ok(gallery.aspectRatio < 1);
  assert.ok(gallery.thumb.startsWith('data:image/webp;base64,'));
  assert.ok(gallery.buffer.length > 0);

  const hero = await processHeroImage(rotatedInput);
  assert.equal(hero.height, 2000);

  const about = await processAboutImage(rotatedInput);
  assert.equal(about.height, 1600);
});

test('runSync handles full sync, incremental no-op, roll rename, deletion pruning, _hero/_about, and site-config.js', async () => {
  const sampleImg = await sharp({
    create: { width: 800, height: 533, channels: 3, background: { r: 30, g: 30, b: 30 } }
  })
    .jpeg({ quality: 80 })
    .toBuffer();

  const r2 = createInMemoryR2();
  const downloads = [];
  let driveScanState = {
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
      return driveScanState;
    },
    async downloadFileBuffer(id) {
      downloads.push(id);
      return sampleImg;
    }
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gibson-sync-test-'));
  const siteConfigPath = path.join(tmpDir, 'site-config.js');

  try {
    // Run 1: Initial full sync
    const s1 = await runSync({
      drive: mockDrive,
      r2,
      rootFolderId: 'root-123',
      r2PublicBase: 'https://pub-demo.r2.dev/',
      siteConfigPath
    });
    assert.equal(s1.rolls, 2);
    assert.equal(s1.photos, 3);
    assert.equal(s1.uploadedGallery, 3);
    assert.equal(s1.uploadedHero, 3);
    assert.equal(s1.uploadedAbout, 1);
    assert.equal(s1.useR2Hero, true);
    assert.equal(s1.siteConfigUpdated, true);
    assert.equal(r2.corsCalls, 1);

    const published1 = await r2.getJson('data/photos.json');
    assert.equal(published1.categories.length, 2);
    assert.equal(published1.photos.length, 3);
    assert.ok(published1.aboutImage.startsWith('/images/about/about-me_a1_'));
    assert.ok(fs.readFileSync(siteConfigPath, 'utf8').includes('https://pub-demo.r2.dev'));

    // Run 2: Exact no-op (0 downloads, 0 JSON writes, 0 site-config writes)
    downloads.length = 0;
    const s2 = await runSync({
      drive: mockDrive,
      r2,
      rootFolderId: 'root-123',
      r2PublicBase: 'https://pub-demo.r2.dev',
      siteConfigPath
    });
    assert.equal(downloads.length, 0);
    assert.equal(s2.reusedGallery, 3);
    assert.equal(s2.uploadedGallery, 0);
    assert.equal(s2.uploadedHero, 0);
    assert.equal(s2.uploadedAbout, 0);
    assert.equal(s2.photosJsonChanged, false);
    assert.equal(s2.siteConfigUpdated, false);

    // Run 3: Rename roll 2 -> "2 台南" & delete f2 from roll 1 (0 new downloads, 1 pruned R2 key!)
    driveScanState = {
      ...driveScanState,
      rolls: [
        {
          id: 'roll-1',
          name: '1 北大武',
          files: [{ id: 'f1', name: '001.jpg', md5Checksum: 'aaaa1111aaaa1111' }]
        },
        {
          id: 'roll-2',
          name: '2 台南',
          files: [{ id: 'f3', name: '001.jpg', md5Checksum: 'cccc3333cccc3333' }]
        }
      ]
    };
    const s3 = await runSync({
      drive: mockDrive,
      r2,
      rootFolderId: 'root-123',
      r2PublicBase: 'https://pub-demo.r2.dev',
      siteConfigPath
    });
    assert.equal(downloads.length, 0);
    assert.equal(s3.photos, 2);
    assert.equal(s3.prunedKeys, 1);
    assert.equal(s3.photosJsonChanged, true);
    assert.equal(s3.siteConfigUpdated, false);
    assert.equal(r2.store.has('images/gallery/f2_bbbb2222.webp'), false);

    const published3 = await r2.getJson('data/photos.json');
    assert.equal(published3.categories[1].name, '2 台南');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('generateSiteConfigJs produces clean fallback config when r2PublicBase is empty', () => {
  const txt = generateSiteConfigJs({ r2PublicBase: '', useR2Hero: true, heroVersion: 'abc' });
  assert.ok(txt.includes('"r2PublicBase": ""'));
  assert.ok(txt.includes('"useR2Hero": false'));
});
