import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { NotebookBridgeController } from './notebook-bridge.module';

test('task documents require access to the matching project before issuing download URLs', async () => {
  const previous = process.env.AI_DOCUMENT_SERVICE_KEY;
  const key = randomUUID();
  process.env.AI_DOCUMENT_SERVICE_KEY = key;
  try {
    const projectId = randomUUID(),
      userId = randomUUID(),
      documentId = randomUUID();
    let reads = 0,
      downloads = 0,
      allowed = true;
    const item = {
      id: documentId,
      projectId,
      type: 'FILE',
      name: 'report.pdf',
      isArchived: false,
      ownerUserId: randomUUID(),
      shares: [],
      s3Key: 'restored-v1',
      versions: [
        { id: randomUUID(), s3Key: 'new-upload-v2', sizeBytes: 30n },
        { id: randomUUID(), s3Key: 'restored-v1', sizeBytes: 20n },
      ],
    };
    const controller = new NotebookBridgeController(
      {
        checkPermission: async () => {
          reads++;
          if (!allowed) throw new ForbiddenException();
          return item;
        },
      } as never,
      { documentItem: { findUnique: async () => item } } as never,
      {
        generatePresignedDownloadUrl: async () => {
          downloads++;
          return 'download';
        },
      } as never,
    );
    const body = {
      userId,
      userEmail: 'member@example.test',
      refs: [{ documentId }],
      projectId,
      download: true,
    };
    await assert.rejects(controller.resolve(key, body), ForbiddenException);
    await assert.rejects(
      controller.resolveTaskFiles(key, { ...body, projectId: randomUUID() }),
      ForbiddenException,
    );
    assert.equal(downloads, 0);
    assert.equal(
      (await controller.resolveTaskFiles(key, body)).data[0].versionId,
      item.versions[1].id,
    );
    allowed = false;
    await assert.rejects(
      controller.resolveTaskFiles(key, body),
      ForbiddenException,
    );
    assert.equal(reads, 2);
    assert.equal(downloads, 1);
  } finally {
    if (previous === undefined) delete process.env.AI_DOCUMENT_SERVICE_KEY;
    else process.env.AI_DOCUMENT_SERVICE_KEY = previous;
  }
});
