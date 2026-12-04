const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ForbiddenException } = require("@nestjs/common");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const {
  createSourceLoader,
} = require("../../../../../../tests/support/typescript.cjs");
const load = createSourceLoader(resolve(__dirname, "../../.."));
const scope = {
  taskId: randomUUID(),
  projectId: randomUUID(),
  audience: "mine",
};
const actor = { id: randomUUID(), email: "reader@example.test" };
const doc = {
  documentId: randomUUID(),
  versionId: randomUUID(),
  revision: "r1",
};
const other = randomUUID(),
  comment = randomUUID();
function fixture() {
  const state = { linked: true, revision: "r1", canRead: true };
  const module = load("src/modules/work-assistant/task-evidence.ts", {
    "../../infrastructure/integrations/work-context.client": {
      workContextRequest: async (_, path, body) => {
        assert.equal(body.userId, actor.id);
        assert.equal(body.taskId, scope.taskId);
        if (path === "task-access")
          return { documentIds: state.linked ? [doc.documentId] : [] };
        return {
          id: scope.taskId,
          projectId: scope.projectId,
          title: "Task",
          status: "OPEN",
          priority: "HIGH",
          description: "x".repeat(500),
          dueDate: null,
          startDate: null,
          assignees: ["Owner"],
          checklists: Array.from({ length: 7 }, (_, i) => ({
            title: "step " + i,
            completed: false,
          })),
          children: [],
          dependenciesTo: [],
          partialComments: false,
          comments: [
            {
              id: comment,
              author: "A",
              createdAt: "2026-01-01",
              content: "Use PDF",
            },
          ],
          documentAttachments: [
            { documentItemId: other, name: "private.txt" },
            { documentItemId: doc.documentId, name: "spec.pdf" },
          ],
        };
      },
    },
    "../../infrastructure/integrations/document.client": {
      resolveDocuments: async (_, refs, download, signal, projectId) => {
        assert.equal(projectId, scope.projectId);
        if (!state.canRead || refs[0].documentId !== doc.documentId)
          throw new ForbiddenException("Access denied");
        return [
          {
            ...doc,
            revision: state.revision,
            name: "spec.pdf",
            downloadUrl: "private",
            sizeBytes: 10,
          },
        ];
      },
    },
    "../sources/source-download": {
      downloadSource: async () => Buffer.from("file"),
    },
    "../../infrastructure/integrations/rag.client": {
      rag: async () => ({ pages: [{ page: 2, text: "Criterion" }] }),
    },
    "../conversation-ai/attachment-summary": {
      extractionSchema: { parse: (v) => ({ ...v, images: [] }) },
      attachmentExcerpts: (pages) => ({ excerpts: pages, truncated: false }),
    },
  });
  return { state, ...module };
}

test("task evidence preserves details, comment URLs and file pages when a sibling file is denied", async () => {
  const { readTaskEvidence } = fixture();
  const { evidence, revisions } = await readTaskEvidence(
    actor,
    scope,
    "Compare spec.pdf",
    randomUUID(),
    new AbortController().signal,
  );
  assert.equal(evidence.facts.description.length, 500);
  assert.equal(evidence.facts.checklists.length, 7);
  assert.ok(evidence.comments[0].url.endsWith("commentId=" + comment));
  assert.equal(evidence.files[0].pages[0].page, 2);
  assert.equal(evidence.files[1].status, "removed or access denied");
  assert.deepEqual(revisions, [doc]);
  assert.ok(!JSON.stringify(evidence).includes("downloadUrl"));
});
test("removed, replaced and revoked task files invalidate evidence", async () => {
  const { authorizeTaskEvidence, state } = fixture();
  await authorizeTaskEvidence(actor, scope, [doc]);
  state.linked = false;
  await assert.rejects(authorizeTaskEvidence(actor, scope, [doc]));
  state.linked = true;
  state.revision = "r2";
  await assert.rejects(authorizeTaskEvidence(actor, scope, [doc]));
  state.revision = "r1";
  state.canRead = false;
  await assert.rejects(authorizeTaskEvidence(actor, scope, [doc]));
});
test("task sessions require both IDs and general contexts reject task IDs", () => {
  const { conversationContextSchema: schema } = load(
    "src/modules/work-assistant/work-assistant.schemas.ts",
  );
  const task = {
    contextType: "task_detail",
    projectId: scope.projectId,
    taskId: scope.taskId,
  };
  assert.ok(schema.safeParse(task).success);
  for (const invalid of [
    { ...task, projectId: undefined },
    { ...task, taskId: undefined },
    { ...task, contextType: "project_detail" },
  ])
    assert.equal(schema.safeParse(invalid).success, false);
});
test("long evidence remains bounded and marked partial", () => {
  const { fitTaskEvidence } = load(
    "src/modules/work-assistant/task-evidence-budget.ts",
  );
  const input = {
    facts: { title: "Test", description: "x".repeat(16000) },
    comments: [],
    files: [],
    partial: false,
  };
  const fitted = fitTaskEvidence(input, 2000);
  assert.ok(Buffer.byteLength(JSON.stringify(fitted)) <= 2000);
  assert.equal(fitted.partial, true);
  assert.equal(input.facts.description.length, 16000);
});

test("cached task access stays stable until a file changes version or permission", async () => {
  const { state, taskPermissionState } = fixture();
  const original = await taskPermissionState(actor, scope);
  assert.deepEqual(await taskPermissionState(actor, scope), original);
  state.revision = "r2";
  const updated = await taskPermissionState(actor, scope);
  assert.notDeepEqual(updated, original);
  state.canRead = false;
  assert.notDeepEqual(await taskPermissionState(actor, scope), updated);
});
