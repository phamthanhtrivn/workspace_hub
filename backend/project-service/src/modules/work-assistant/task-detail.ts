import { ForbiddenException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/prisma/prisma.service";

const COMMENT_LIMIT = 30;
// Leave headroom for the integration client's 350 KB response limit.
const TASK_RESPONSE_BYTES = 300_000;
const commentFields = {
  id: true,
  authorId: true,
  createdAt: true,
  content: true,
} as const;
export async function readTaskDetail(
  prisma: PrismaService,
  where: Prisma.TaskWhereInput,
  question: string,
) {
  const task = await prisma.task.findFirst({
    where,
    select: {
      id: true,
      projectId: true,
      title: true,
      description: true,
      priority: true,
      status: true,
      dueDate: true,
      startDate: true,
      assignees: { select: { userId: true } },
      checklists: {
        orderBy: { rank: "asc" },
        select: { title: true, completed: true },
      },
      children: {
        where: { deletedAt: null },
        select: { id: true, title: true, status: true },
      },
      dependenciesTo: {
        where: { predecessor: { deletedAt: null } },
        select: { predecessor: { select: { title: true, status: true } } },
      },
      documentAttachments: {
        orderBy: { createdAt: "asc" },
        select: { documentItemId: true, name: true },
      },
      comments: {
        take: COMMENT_LIMIT,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: commentFields,
      },
      _count: { select: { comments: true } },
    },
  });
  if (!task) throw new ForbiddenException();
  const terms = question
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length >= 4)
    .slice(0, 8);
  const older =
    task._count.comments > COMMENT_LIMIT && terms.length
      ? await prisma.taskComment.findMany({
          where: {
            task: where,
            id: { notIn: task.comments.map((c) => c.id) },
            OR: terms.map((term) => ({
              content: { contains: term, mode: "insensitive" as const },
            })),
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: COMMENT_LIMIT,
          select: commentFields,
        })
      : [];
  const comments = [...older, ...task.comments];
  const profiles = await prisma.userProfileSnapshot.findMany({
    where: {
      userId: {
        in: [
          ...new Set([
            ...task.assignees.map((a) => a.userId),
            ...comments.map((c) => c.authorId),
          ]),
        ],
      },
    },
    select: { userId: true, fullName: true },
  });
  const names = new Map(profiles.map((p) => [p.userId, p.fullName]));
  const detail = {
    ...task,
    assignees: task.assignees.map((a) => names.get(a.userId) || a.userId),
    comments: comments.map((c) => ({
      ...c,
      author: names.get(c.authorId) || c.authorId,
    })),
    partialComments: comments.length < task._count.comments,
    partialDetail: false,
  };
  // Keep normal tasks intact. Oversized threads still yield useful task facts.
  while (Buffer.byteLength(JSON.stringify(detail)) > TASK_RESPONSE_BYTES) {
    detail.partialDetail = true;
    const sections = [detail.comments, detail.children, detail.checklists, detail.dependenciesTo,
      detail.documentAttachments, detail.assignees].filter(section => section.length);
    const largest = sections.sort((a,b) =>
      Buffer.byteLength(JSON.stringify(b)) - Buffer.byteLength(JSON.stringify(a)))[0];
    if (detail.description && (!largest || Buffer.byteLength(detail.description) > Buffer.byteLength(JSON.stringify(largest)))) {
      const keep = Math.floor(detail.description.length / 4);
      detail.description = keep ? detail.description.slice(0, keep) + " [...] " + detail.description.slice(-keep) : null;
    } else if (largest) {
      largest.splice(Math.floor(largest.length / 2));
      detail.partialComments ||= largest === detail.comments;
    } else break;
  }
  return detail;
}
