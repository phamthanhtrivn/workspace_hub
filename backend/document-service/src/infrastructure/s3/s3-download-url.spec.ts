import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S3Service } from './s3.service';
import type { UploadIntentService } from './upload-intent.service';

async function presign(contentType?: string | null) {
  const service = new S3Service({} as UploadIntentService);
  const url = await service.generatePresignedDownloadUrl(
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
