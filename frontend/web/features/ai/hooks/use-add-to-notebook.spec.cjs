/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS regression harness. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const {
  createSourceLoader,
} = require("../../../../../tests/support/typescript.cjs");
const load = createSourceLoader(path.resolve(__dirname, "../../.."));

function fixture({ sources = [], addCopies, uploadFiles } = {}) {
  const states = [];
  const refs = [];
  const calls = { addCopies: [], completed: 0, refreshed: 0, uploads: [] };
  let index = 0;
  let refIndex = 0;
  const { useAddToNotebook } = load(
    "features/ai/hooks/use-add-to-notebook.ts",
    {
      react: {
        ...React,
        useRef: (value) => (refs[refIndex++] ??= { current: value }),
        useState: (value) => {
          const key = index++;
          if (!(key in states)) states[key] = value;

          return [
            states[key],
            (update) => {
              states[key] =
                typeof update === "function" ? update(states[key]) : update;
            },
          ];
        },
      },
      "@/store/store": {
        store: { getState: () => ({ auth: { userId: "owner" } }) },
      },
      "@/lib/permission-feedback": {
        getActionErrorMessage: (_cause, fallback) => fallback,
      },
      "@/features/documents/utils/file-copy-attempt": {
        fileCopyAttempt: async () => ({
          operationId: "operation-1",
          complete: () => {
            calls.completed++;
          },
        }),
      },
      "../api/notebooks.api": {
        notebooksApi: {
          addCopies: async (...args) => {
            calls.addCopies.push(args);
            await addCopies?.();
          },
        },
      },
      "./use-source-upload": {
        useSourceUpload: () => ({
          uploadFiles: async (files) => {
            calls.uploads.push(files);

            return uploadFiles ? uploadFiles() : true;
          },
          error: "",
          rejections: [],
          stage: null,
        }),
      },
    },
  );
  const render = () => {
    index = 0;
    refIndex = 0;

    return useAddToNotebook("notebook-1", sources, async () => {
      calls.refreshed++;
    });
  };

  return { render, calls };
}
const documentInput = {
  kind: "document",
  documentId: "doc-1",
  name: "plan.pdf",
  sizeBytes: 1024,
};

test("a Documents file is copied once with a stable operation and refreshes the notebook", async () => {
  const f = fixture();
  await f.render().add(documentInput);
  assert.deepEqual(f.calls.addCopies[0], [
    "notebook-1",
    [{ id: "doc-1" }],
    "operation-1",
  ]);
  assert.equal(f.calls.completed, 1);
  assert.equal(f.calls.refreshed, 1);
  assert.equal(f.render().status, "added");
});

test("a file that is already a notebook source is rejected before any copy", async () => {
  const f = fixture({ sources: [{ document_id: "doc-1", size_bytes: 10 }] });
  await f.render().add(documentInput);
  const state = f.render();
  assert.equal(f.calls.addCopies.length, 0);
  assert.equal(state.status, "idle");
  assert.match(state.error, /already/);
});

test("an unsupported Documents file is rejected with the notebook upload rules", async () => {
  const f = fixture();
  await f.render().add({ ...documentInput, name: "movie.mp4" });
  assert.equal(f.calls.addCopies.length, 0);
  assert.match(f.render().error, /PDF, DOCX, TXT, MD/);
});

test("a failed copy keeps the attempt for retry and reports the error", async () => {
  const f = fixture({
    addCopies: async () => {
      throw new Error("copy failed");
    },
  });
  await f.render().add(documentInput);
  const state = f.render();
  assert.equal(f.calls.completed, 0);
  assert.equal(state.status, "idle");
  assert.equal(state.error, "copy failed");
});

test("a raw file goes through the notebook upload flow and reports its result", async () => {
  const ok = fixture();
  const file = { kind: "file", file: { name: "note.md", size: 5 } };
  await ok.render().add(file);
  assert.deepEqual(ok.calls.uploads[0], [file.file]);
  assert.equal(ok.render().status, "added");
  const failed = fixture({ uploadFiles: async () => false });
  await failed.render().add(file);
  assert.equal(failed.render().status, "idle");
});
