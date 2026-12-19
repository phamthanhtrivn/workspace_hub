import assert from "node:assert/strict";
import test from "node:test";
import {
  clearDocumentTitleAlerts,
  composeDocumentTitle,
  incrementDocumentTitleAlert,
  removeDocumentTitleAlert,
  setRouteDocumentTitle,
} from "./document-title";

test("the newest alert message replaces older ones and counts add up", () => {
  clearDocumentTitleAlerts();
  incrementDocumentTitleAlert("messages", "Lan sent you a message");
  incrementDocumentTitleAlert("notifications", "Minh sent you a notification");
  incrementDocumentTitleAlert("messages", "Lan mentioned you");

  const title = composeDocumentTitle("/messages", true);
  assert.match(title, /^\(3\) Lan mentioned you \| /);

  removeDocumentTitleAlert("messages");
  assert.match(composeDocumentTitle("/messages", true), /^\(1\) Minh sent you a notification \| /);

  clearDocumentTitleAlerts();
  assert.doesNotMatch(composeDocumentTitle("/messages", true), /^\(/);
});

test("route document title overrides only the matching pathname and falls back cleanly", () => {
  clearDocumentTitleAlerts();
  assert.equal(
    composeDocumentTitle("/projects/abc-123"),
    "Project Details | WorkspaceHub",
  );

  setRouteDocumentTitle("/projects/abc-123", "Website Redesign");
  assert.equal(
    composeDocumentTitle("/projects/abc-123"),
    "Website Redesign | WorkspaceHub",
  );
  assert.equal(
    composeDocumentTitle("/projects"),
    "Projects | WorkspaceHub",
  );

  setRouteDocumentTitle("/projects/abc-123", null);
  assert.equal(
    composeDocumentTitle("/projects/abc-123"),
    "Project Details | WorkspaceHub",
  );
});
