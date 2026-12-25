import { google } from 'googleapis';
import {
  classifyTopLevelFolder,
  compareNatural,
  isImageFile,
  withRetry
} from './utils.mjs';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

/**
 * Create an authenticated read-only Google Drive v3 client using a Service Account.
 */
export function createDriveClient(serviceAccount) {
  const auth = new google.auth.JWT({
    email: serviceAccount.client_email,
    key: serviceAccount.private_key,
    scopes: ['https://www.googleapis.com/auth/drive.readonly']
  });
  const drive = google.drive({ version: 'v3', auth });

  /**
   * List all non-trashed direct children of a folder with full pagination.
   */
  async function listChildren(folderId) {
    const items = [];
    let pageToken;
    do {
      const res = await withRetry(
        () =>
          drive.files.list({
            q: `'${folderId}' in parents and trashed = false`,
            fields:
              'nextPageToken, files(id, name, mimeType, md5Checksum, modifiedTime, size, shortcutDetails(targetId, targetMimeType))',
            pageSize: 1000,
            pageToken,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true
          }),
        { label: `drive.files.list(${folderId})` }
      );
      if (Array.isArray(res.data.files)) {
        items.push(...res.data.files);
      }
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken);
    return items;
  }

  /**
   * Resolve a shortcut target file metadata if a user placed a Drive shortcut.
   */
  async function resolveFileMetadata(fileId) {
    const res = await withRetry(
      () =>
        drive.files.get({
          fileId,
          fields: 'id, name, mimeType, md5Checksum, modifiedTime, size, trashed',
          supportsAllDrives: true
        }),
      { label: `drive.files.get(${fileId})` }
    );
    return res.data;
  }

  /**
   * Recursively collect all image files under a folder (up to maxDepth, loop-safe).
   */
  async function collectImagesRecursive(folderId, { maxDepth = 3, visited = new Set(), depth = 0 } = {}) {
    if (visited.has(folderId) || depth > maxDepth) return [];
    visited.add(folderId);

    const children = await listChildren(folderId);
    const images = [];
    const subfolders = [];

    for (const item of children) {
      if (item.mimeType === FOLDER_MIME) {
        if (!item.name.startsWith('_') && !item.name.startsWith('.')) {
          subfolders.push(item);
        }
      } else if (item.mimeType === SHORTCUT_MIME && item.shortcutDetails?.targetId) {
        const targetMime = item.shortcutDetails.targetMimeType;
        if (targetMime === FOLDER_MIME && !item.name.startsWith('_') && !item.name.startsWith('.')) {
          subfolders.push({ id: item.shortcutDetails.targetId, name: item.name });
        } else {
          try {
            const target = await resolveFileMetadata(item.shortcutDetails.targetId);
            if (target && !target.trashed && isImageFile(target)) {
              images.push({ ...target, name: item.name || target.name });
            }
          } catch (err) {
            console.warn(`[drive] Skipping inaccessible shortcut "${item.name}": ${err.message}`);
          }
        }
      } else if (isImageFile(item)) {
        images.push(item);
      }
    }

    images.sort((a, b) => compareNatural(a.name, b.name));
    subfolders.sort((a, b) => compareNatural(a.name, b.name));

    for (const sub of subfolders) {
      const nested = await collectImagesRecursive(sub.id, {
        maxDepth,
        visited,
        depth: depth + 1
      });
      images.push(...nested);
    }

    return images;
  }

  /**
   * Scan the root GibsonFilm Drive folder into { rolls, heroFiles, aboutFile }.
   */
  async function scanArchiveRoot(rootFolderId) {
    const topItems = await listChildren(rootFolderId);
    const rollFolders = [];
    let heroFolderId = null;
    let aboutFolderId = null;
    const rootLooseImages = [];

    for (const item of topItems) {
      let effectiveFolder = null;
      if (item.mimeType === FOLDER_MIME) {
        effectiveFolder = { id: item.id, name: item.name };
      } else if (
        item.mimeType === SHORTCUT_MIME &&
        item.shortcutDetails?.targetMimeType === FOLDER_MIME &&
        item.shortcutDetails?.targetId
      ) {
        effectiveFolder = { id: item.shortcutDetails.targetId, name: item.name };
      } else if (isImageFile(item)) {
        rootLooseImages.push(item);
      }

      if (!effectiveFolder) continue;
      const kind = classifyTopLevelFolder(effectiveFolder.name);
      if (kind === 'hero') {
        heroFolderId = effectiveFolder.id;
      } else if (kind === 'about') {
        aboutFolderId = effectiveFolder.id;
      } else if (kind === 'roll') {
        rollFolders.push(effectiveFolder);
      }
    }

    rollFolders.sort((a, b) => compareNatural(a.name, b.name));

    const rolls = [];
    for (const folder of rollFolders) {
      const files = await collectImagesRecursive(folder.id);
      if (files.length > 0) {
        rolls.push({
          id: folder.id,
          name: folder.name,
          files
        });
      }
    }

    if (rootLooseImages.length > 0) {
      rootLooseImages.sort((a, b) => compareNatural(a.name, b.name));
      rolls.push({
        id: `${rootFolderId}_uncategorized`,
        name: 'Uncategorized',
        files: rootLooseImages
      });
    }

    const heroFiles = heroFolderId ? (await collectImagesRecursive(heroFolderId, { maxDepth: 1 })).slice(0, 3) : [];
    const aboutFiles = aboutFolderId ? await collectImagesRecursive(aboutFolderId, { maxDepth: 1 }) : [];

    return {
      rolls,
      heroFiles,
      aboutFile: aboutFiles[0] || null
    };
  }

  /**
   * Download a Drive file's binary contents into a Buffer.
   */
  async function downloadFileBuffer(fileId) {
    return withRetry(
      async () => {
        const res = await drive.files.get(
          { fileId, alt: 'media', supportsAllDrives: true },
          { responseType: 'arraybuffer' }
        );
        return Buffer.from(res.data);
      },
      { label: `drive.download(${fileId})` }
    );
  }

  return {
    listChildren,
    scanArchiveRoot,
    downloadFileBuffer
  };
}
