import { Prisma } from '@prisma/client';

/** Documents the AI Bot can read (same limits as attachment summaries). */
export const AI_DOCUMENT_NAME_PATTERN = /\.(pdf|docx|txt|md)$/i;
export const AI_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
/** A file sent just before an @AI Bot question counts as its context. */
export const AI_RECENT_DOCUMENT_WINDOW_MS = 10 * 60 * 1000;

type ChatType = 'CHANNEL' | 'DIRECT_MESSAGE';
type MediaCandidate = { id: string; name: string; sizeBytes: number };
type MessageCandidate = {
  deletedAt: Date | null;
  recalled: boolean;
  senderId: string;
  threadParentId: string | null;
  createdAt: Date;
  medias: MediaCandidate[];
};

export function isAiReadableDocument(media: {
  name?: string | null;
  sizeBytes: number;
}) {
  return (
    !!media.name &&
    media.name.length <= 300 &&
    AI_DOCUMENT_NAME_PATTERN.test(media.name) &&
    Number.isSafeInteger(media.sizeBytes) &&
    media.sizeBytes > 0 &&
    media.sizeBytes <= AI_DOCUMENT_MAX_BYTES
  );
}

function firstReadable(medias: MediaCandidate[]) {
  return medias.find(isAiReadableDocument)?.id;
}

function readMedias(
  tx: Prisma.TransactionClient,
  chatType: ChatType,
  messageId: string,
): Promise<MediaCandidate[]> {
  return chatType === 'CHANNEL'
    ? tx.media.findMany({ where: { messageId } })
    : tx.directMedia.findMany({ where: { messageId } });
}

function readThreadRoot(
  tx: Prisma.TransactionClient,
  chatType: ChatType,
  chatId: string,
  rootId: string,
): Promise<MessageCandidate | null> {
  return chatType === 'CHANNEL'
    ? tx.message.findFirst({
        where: { id: rootId, channelId: chatId },
        include: { medias: true },
      })
    : tx.directMessage.findFirst({
        where: { id: rootId, conversationId: chatId },
        include: { medias: true },
      });
}

function readPreviousMessage(
  tx: Prisma.TransactionClient,
  chatType: ChatType,
  chatId: string,
  message: { id: string; threadParentId?: string | null; createdAt: Date },
): Promise<MessageCandidate | null> {
  const where = {
    id: { not: message.id },
    threadParentId: message.threadParentId ?? null,
    createdAt: { lte: message.createdAt },
  };
  const orderBy = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

  return chatType === 'CHANNEL'
    ? tx.message.findFirst({
        where: { ...where, channelId: chatId },
        orderBy,
        include: { medias: true },
      })
    : tx.directMessage.findFirst({
        where: { ...where, conversationId: chatId },
        orderBy,
        include: { medias: true },
      });
}

function isAvailable(
  message: MessageCandidate | null,
): message is MessageCandidate {
  return !!message && !message.deletedAt && !message.recalled;
}

/**
 * Picks the document an @AI Bot question is about when no attachment was chosen:
 * 1. a file attached to the question itself,
 * 2. in a thread, the root message's file,
 * 3. the same sender's file in the immediately previous message (same level, recent).
 */
export async function findContextDocumentId(
  tx: Prisma.TransactionClient,
  chatType: ChatType,
  chatId: string,
  actorId: string,
  message: { id: string; threadParentId?: string | null; createdAt?: Date },
): Promise<string | undefined> {
  const own = firstReadable(await readMedias(tx, chatType, message.id));
  if (own) return own;

  if (message.threadParentId) {
    const root = await readThreadRoot(
      tx,
      chatType,
      chatId,
      message.threadParentId,
    );
    const rootDocument =
      isAvailable(root) && !root.threadParentId
        ? firstReadable(root.medias)
        : undefined;
    if (rootDocument) return rootDocument;
  }

  const createdAt = message.createdAt ?? new Date();
  const previous = await readPreviousMessage(tx, chatType, chatId, {
    ...message,
    createdAt,
  });
  if (
    !isAvailable(previous) ||
    previous.senderId !== actorId ||
    createdAt.getTime() - previous.createdAt.getTime() >
      AI_RECENT_DOCUMENT_WINDOW_MS
  )
    return undefined;

  return firstReadable(previous.medias);
}
