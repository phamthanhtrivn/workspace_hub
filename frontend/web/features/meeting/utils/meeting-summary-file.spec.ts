import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMeetingSummaryFile } from "./meeting-summary-file";

test("a meeting summary becomes a Markdown file a notebook accepts", async () => {
  const file = buildMeetingSummaryFile("Sprint: plan/review?", " Decisions ");
  assert.equal(file.name, "Sprint plan review - meeting summary.md");
  assert.equal(file.type, "text/markdown");
  assert.equal(
    await file.text(),
    "# Sprint: plan/review? - meeting summary\n\nDecisions\n",
  );
});

test("blank or very long titles still produce a safe file name", () => {
  assert.equal(
    buildMeetingSummaryFile("  ", "Notes").name,
    "Meeting - meeting summary.md",
  );
  assert.ok(
    buildMeetingSummaryFile("a".repeat(400), "Notes").name.length <= 300,
  );
});
