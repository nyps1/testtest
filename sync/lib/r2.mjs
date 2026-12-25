import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3';
import { withRetry } from './utils.mjs';

/**
 * Create a Cloudflare R2 S3-compatible storage client.
 * Explicitly sets WHEN_REQUIRED checksum modes for AWS SDK v3 + R2 compatibility.
 */
export function createR2Client({ accountId, endpoint, accessKeyId, secretAccessKey, bucket }) {
  const resolvedEndpoint = endpoint || `https://${accountId}.r2.cloudflarestorage.com`;
  const s3 = new S3Client({
    region: 'auto',
    endpoint: resolvedEndpoint,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  });

  async function getJson(key) {
    try {
      const res = await withRetry(
        () => s3.send(new GetObjectCommand({ Bucket: bucket, Key: key })),
        { label: `r2.get(${key})` }
      );
      const bodyStr = await res.Body.transformToString('utf8');
      return JSON.parse(bodyStr);
    } catch (err) {
      const code = err?.name || err?.Code || '';
      const status = err?.$metadata?.httpStatusCode;
      if (status === 404 || code === 'NoSuchKey' || code === 'NotFound') {
        return null;
      }
      throw err;
    }
  }

  async function putBuffer(key, buffer, { contentType, cacheControl }) {
    await withRetry(
      () =>
        s3.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: buffer,
            ContentType: contentType,
            CacheControl: cacheControl
          })
        ),
      { label: `r2.put(${key})` }
    );
  }

  async function putJson(key, data, { cacheControl = 'public, max-age=60, must-revalidate' } = {}) {
    const body = Buffer.from(JSON.stringify(data, null, 2), 'utf8');
    await putBuffer(key, body, {
      contentType: 'application/json; charset=utf-8',
      cacheControl
    });
  }

  async function listKeys(prefix) {
    const keys = [];
    let continuationToken;
    do {
      const res = await withRetry(
        () =>
          s3.send(
            new ListObjectsV2Command({
              Bucket: bucket,
              Prefix: prefix,
              ContinuationToken: continuationToken
            })
          ),
        { label: `r2.list(${prefix})` }
      );
      if (Array.isArray(res.Contents)) {
        for (const obj of res.Contents) {
          if (obj.Key) keys.push(obj.Key);
        }
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);
    return keys;
  }

  async function deleteKeys(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return 0;
    let deleted = 0;
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000);
      await withRetry(
        () =>
          s3.send(
            new DeleteObjectsCommand({
              Bucket: bucket,
              Delete: {
                Objects: batch.map((Key) => ({ Key })),
                Quiet: true
              }
            })
          ),
        { label: `r2.delete(${batch.length} keys)` }
      );
      deleted += batch.length;
    }
    return deleted;
  }

  /**
   * Best-effort CORS configuration so GitHub Pages / custom domains can fetch
   * data/photos.json from R2. If the token is object-scoped (403), logs a clear
   * manual instruction without failing the sync.
   */
  async function ensureCors(allowedOrigins = ['*']) {
    try {
      await s3.send(
        new PutBucketCorsCommand({
          Bucket: bucket,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: allowedOrigins,
                AllowedMethods: ['GET', 'HEAD'],
                AllowedHeaders: ['*'],
                ExposeHeaders: ['ETag', 'Content-Length', 'Content-Type'],
                MaxAgeSeconds: 86400
              }
            ]
          }
        })
      );
      return true;
    } catch (err) {
      const status = err?.$metadata?.httpStatusCode;
      if (status === 403 || err?.name === 'AccessDenied') {
        console.warn(
          '[r2] API token lacks bucket-level CORS permission (403). ' +
          'Ensure R2 Bucket Settings -> CORS Policy allows GET/HEAD from your site origin (see docs/DRIVE_R2_SETUP.md).'
        );
        return false;
      }
      console.warn(`[r2] Non-fatal CORS update warning: ${err.message}`);
      return false;
    }
  }

  return {
    getJson,
    putBuffer,
    putJson,
    listKeys,
    deleteKeys,
    ensureCors
  };
}
