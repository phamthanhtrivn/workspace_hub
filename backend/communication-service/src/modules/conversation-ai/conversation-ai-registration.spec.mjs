import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ConversationAiService } = require('./conversation-ai.service.ts');
const {
  MessageMutationService,
} = require('../message/message-mutation.service.ts');
const {
  DirectMessageMutationService,
} = require('../direct-message/direct-message-mutation.service.ts');

test('channel, DM and thread registration creates one request per message despite repeated mentions', async () => {
  const previous = process.env.CONVERSATION_AI_ENABLED;
  process.env.CONVERSATION_AI_ENABLED = 'true';
  try {
    for (const chatType of ['CHANNEL', 'DIRECT_MESSAGE']) {
      for (const threadParentId of [null, 'thread']) {
        const statements = [];
        const tx = {
          $queryRaw: async () => [{ count: 0n }],
          $executeRaw: async (sql, ...values) => {
            statements.push({ sql: sql.join('?'), values });
          },
          message: { findUnique: async () => null, findFirst: async () => null },
          directMessage: {
            findUnique: async () => null,
            findFirst: async () => null,
          },
          media: { findMany: async () => [] },
          directMedia: { findMany: async () => [] },
        };
        const service = new ConversationAiService({}, {});
        const message = {
          id: 'new-message',
          type: 'TEXT',
          content: 'Help @AI Bot explain @ai',
          threadParentId,
        };
        await service.register(message, 'sender', 'chat', chatType, tx);
        const inserts = statements.filter((statement) =>
          statement.sql.includes('INSERT INTO conversation_ai_requests'),
        );
        assert.equal(inserts.length, 1);
        assert.equal(inserts[0].values[0], message.id);
        assert.equal(inserts[0].values[3], chatType);
        assert.match(inserts[0].sql, /ON CONFLICT DO NOTHING/);
        let wakes = 0;
        service.wake = () => wakes++;
        service.notify(message);
        service.notify({ ...message, content: '`@AI Bot`' });
        assert.equal(wakes, 1);
        statements.length = 0;
        await service.register(
          { ...message, content: '> @AI Bot quoted only' },
          'sender',
          'chat',
          chatType,
          tx,
        );
        await service.register(
          { ...message, type: 'AI' },
          'sender',
          'chat',
          chatType,
          tx,
        );
        assert.equal(statements.length, 0);
        process.env.CONVERSATION_AI_ENABLED = 'false';
        await service.register(message, 'sender', 'chat', chatType, tx);
        assert.equal(statements.length, 0);
        process.env.CONVERSATION_AI_ENABLED = 'true';
      }
    }
  } finally {
    if (previous === undefined) delete process.env.CONVERSATION_AI_ENABLED;
    else process.env.CONVERSATION_AI_ENABLED = previous;
  }
});

test('adding a mention by editing a channel/DM message or thread reply does not register or dispatch AI', async () => {
  for (const threadParentId of [null, 'thread']) {
    let aiCalls = 0;
    const ai = { register: () => aiCalls++, notify: () => aiCalls++ };
    const original = {
      id: 'existing',
      senderId: 'sender',
      type: 'TEXT',
      content: 'Original',
      createdAt: new Date(),
      threadParentId,
    };
    const updates = [];
    const messages = {
      findUnique: async () => original,
      update: async ({ data }) => {
        updates.push(data);
        return { ...original, ...data };
      },
    };
    const prisma = { message: messages, directMessage: messages };
    const channel = new MessageMutationService(prisma, {}, ai, {}, {});
    const direct = new DirectMessageMutationService(
      {},
      {},
      prisma,
      ai,
      {},
      {},
      { mapDirectMessage: (message) => message },
      { publishDirectMessageUpdate: async () => {} },
      { getOwnedDirectMessage: async () => original, assertWithin24Hours() {} },
      {},
      {},
    );
    await channel.editMessage(original.id, 'Please @AI Bot explain', 'sender');
    await direct.editDirectMessage(
      original.id,
      'Please @AI Bot explain',
      'sender',
    );
    assert.equal(updates.length, 2);
    assert.ok(
      updates.every(
        (update) => update.edited && update.content.includes('@AI Bot'),
      ),
    );
    assert.equal(aiCalls, 0);
  }
});

test('a thread mention without an attachment uses the thread root document as context', async () => {
  const previous = process.env.CONVERSATION_AI_ENABLED;
  process.env.CONVERSATION_AI_ENABLED = 'true';
  try {
    for (const chatType of ['CHANNEL', 'DIRECT_MESSAGE']) {
      const rootId = '11111111-1111-4111-8111-111111111111';
      const mediaId = '22222222-2222-4222-8222-222222222222';
      const rootMessage = {
        id: rootId,
        deletedAt: null,
        recalled: false,
        threadParentId: null,
        channelId: 'chat',
        conversationId: 'chat',
        medias: [
          { id: 'image', name: 'photo.png', sizeBytes: 10 },
          { id: mediaId, name: 'report.pdf', sizeBytes: 1024 },
        ],
      };
      if (chatType === 'DIRECT_MESSAGE') delete rootMessage.channelId;
      else delete rootMessage.conversationId;
      const statements = [];
      const tx = {
        $queryRaw: async () => [{ count: 0n }],
        $executeRaw: async (sql, ...values) => {
          statements.push({ sql: sql.join('?'), values });
        },
        message: { findFirst: async () => rootMessage },
        directMessage: { findFirst: async () => rootMessage },
        media: { findMany: async () => [] },
        directMedia: { findMany: async () => [] },
      };
      const service = new ConversationAiService({}, {});
      service.summaryMedia = async () => ({
        id: mediaId,
        messageId: rootId,
        name: 'report.pdf',
        s3Key: `chat-media/chat/${mediaId}_report.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        message: { ...rootMessage },
      });
      await service.register(
        {
          id: 'reply',
          type: 'TEXT',
          content: '@AI Bot tóm tắt tài liệu',
          threadParentId: rootId,
        },
        'sender',
        'chat',
        chatType,
        tx,
      );
      const insert = statements.find((statement) =>
        statement.sql.includes('INSERT INTO conversation_ai_requests'),
      );
      assert.ok(insert);
      assert.ok(insert.values.includes(mediaId));
    }
  } finally {
    if (previous === undefined) delete process.env.CONVERSATION_AI_ENABLED;
    else process.env.CONVERSATION_AI_ENABLED = previous;
  }
});

function contextTx({ ownMedias = [], previous = null }) {
  const statements = [];
  return {
    statements,
    tx: {
      $queryRaw: async () => [{ count: 0n }],
      $executeRaw: async (sql, ...values) => {
        statements.push({ sql: sql.join('?'), values });
      },
      message: { findFirst: async () => previous },
      directMessage: { findFirst: async () => previous },
      media: { findMany: async () => ownMedias },
      directMedia: { findMany: async () => ownMedias },
    },
  };
}

function stubSummaryMedia(service, mediaId) {
  service.summaryMedia = async () => ({
    id: mediaId,
    messageId: 'source',
    name: 'report.pdf',
    s3Key: `chat-media/chat/${mediaId}_report.pdf`,
    mimeType: 'application/pdf',
    sizeBytes: 1024,
    message: {
      id: 'source',
      deletedAt: null,
      recalled: false,
      threadParentId: null,
      channelId: 'chat',
      conversationId: 'chat',
    },
  });
}

function insertedValues(statements) {
  return statements.find((statement) =>
    statement.sql.includes('INSERT INTO conversation_ai_requests'),
  ).values;
}

async function withAiEnabled(run) {
  const previous = process.env.CONVERSATION_AI_ENABLED;
  process.env.CONVERSATION_AI_ENABLED = 'true';
  try {
    await run();
  } finally {
    if (previous === undefined) delete process.env.CONVERSATION_AI_ENABLED;
    else process.env.CONVERSATION_AI_ENABLED = previous;
  }
}

const mediaId = '33333333-3333-4333-8333-333333333333';
const now = new Date('2026-12-04T10:00:00Z');
const question = {
  id: 'question',
  type: 'TEXT',
  content: '@AI Bot tóm tắt file này',
  threadParentId: null,
  createdAt: now,
};

test('a file attached to the @AI Bot message itself becomes the AI context', async () => {
  await withAiEnabled(async () => {
    for (const chatType of ['CHANNEL', 'DIRECT_MESSAGE']) {
      const { tx, statements } = contextTx({
        ownMedias: [
          { id: 'image', name: 'photo.png', sizeBytes: 10 },
          { id: mediaId, name: 'report.pdf', sizeBytes: 1024 },
        ],
      });
      const service = new ConversationAiService({}, {});
      stubSummaryMedia(service, mediaId);
      await service.register(question, 'sender', 'chat', chatType, tx);
      assert.ok(insertedValues(statements).includes(mediaId));
    }
  });
});

test('a file the same sender sent just before the question becomes the AI context', async () => {
  await withAiEnabled(async () => {
    const previous = {
      deletedAt: null,
      recalled: false,
      senderId: 'sender',
      threadParentId: null,
      createdAt: new Date(now.getTime() - 60_000),
      medias: [{ id: mediaId, name: 'report.pdf', sizeBytes: 1024 }],
    };
    const { tx, statements } = contextTx({ previous });
    const service = new ConversationAiService({}, {});
    stubSummaryMedia(service, mediaId);
    await service.register(question, 'sender', 'chat', 'CHANNEL', tx);
    assert.ok(insertedValues(statements).includes(mediaId));
  });
});

test("another sender's file or an old file is not used as AI context", async () => {
  await withAiEnabled(async () => {
    const base = {
      deletedAt: null,
      recalled: false,
      senderId: 'sender',
      threadParentId: null,
      createdAt: new Date(now.getTime() - 60_000),
      medias: [{ id: mediaId, name: 'report.pdf', sizeBytes: 1024 }],
    };
    for (const previous of [
      { ...base, senderId: 'someone-else' },
      { ...base, createdAt: new Date(now.getTime() - 11 * 60_000) },
      { ...base, recalled: true },
    ]) {
      const { tx, statements } = contextTx({ previous });
      const service = new ConversationAiService({}, {});
      stubSummaryMedia(service, mediaId);
      await service.register(question, 'sender', 'chat', 'CHANNEL', tx);
      assert.ok(!insertedValues(statements).includes(mediaId));
    }
  });
});
