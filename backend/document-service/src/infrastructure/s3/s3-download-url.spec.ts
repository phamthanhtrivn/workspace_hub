import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S3Client } from '@aws-sdk/client-s3';
import { S3Service } from './s3.service';
import type { UploadIntentService } from './upload-intent.service';

// Presigning is local signing only; fixed config keeps it independent of CI env.
function service() {
  const s3 = new S3Service({} as UploadIntentService);
  Object.assign(s3 as unknown as Record<string, unknown>, {
    bucketName: 'test-bucket',
    s3Client: new S3Client({
      region: 'ap-southeast-1',
      credentials: { accessKeyId: 'test-key', secretAccessKey: 'test-secret' },
    }),
  });

  return s3;
}

async function presign(contentType?: string | null) {
  const url = await service().generatePresignedDownloadUrl(
    'documents/test-only',
    'ghi-chu.md',
    60,
    true,
    contentType,
  );

  return new URL(url).searchParams.get('response-content-type');
}

void test('presigned downloads of text files declare UTF-8', async () => {
  assert.equal(await presign('text/markdown'), 'text/markdown; charset=utf-8');
});

void test('presigned downloads leave other content types to the stored value', async () => {
  assert.equal(await presign('application/pdf'), 'application/pdf');
  assert.equal(await presign(undefined), null);
});
