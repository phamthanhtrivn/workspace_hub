import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider } from "react-redux";
import { store } from "@/store/store";
import {
  ContextNotificationListItem,
  ContextNotificationModal,
} from "./context-notification-renderer";
import {
  NotificationType,
  type Notification,
} from "../../types/notification.types";

test("permission-change list items show one readable transition instead of a raw current permission", () => {
  const notification: Notification = {
    id: "notification",
    recipientId: "recipient",
    senderName: "Owner",
    type: NotificationType.DOCUMENT_PERMISSION_UPDATED,
    title: "Document sharing permission changed",
    content: "Your permission: EDITOR.",
    createdAt: "2026-11-11T00:00:00Z",
    updatedAt: "2026-11-11T00:00:00Z",
    isRead: false,
    metadata: {
      documentName: "Report.pdf",
      itemType: "FILE",
      previousPermission: "VIEWER",
      permission: "EDITOR",
    },
  };
  const markup = renderToStaticMarkup(
    <ContextNotificationListItem
      notification={notification}
      onClick={() => undefined}
    />,
  );
  assert.ok(markup.includes("Permission: Viewer → Editor"));
  assert.doesNotMatch(markup, /Your permission: EDITOR|Previous permission/);
});

test("PROJECT_DUE_SOON renders title/content without A workspace member fallback when sender is absent", () => {
  const notification: Notification = {
    id: "due-soon-1",
    recipientId: "owner-1",
    type: (NotificationType as Record<string, NotificationType>)
      .PROJECT_DUE_SOON,
    title: 'Project "Alpha" is due soon',
    content: 'Project "Alpha" ends in 7 days.',
    link: "/projects/proj-1",
    createdAt: "2026-12-19T00:00:00Z",
    updatedAt: "2026-12-19T00:00:00Z",
    isRead: false,
    metadata: {
      projectId: "proj-1",
      projectName: "Alpha",
      daysRemaining: 7,
    },
  };

  const client = new QueryClient();
  const listMarkup = renderToStaticMarkup(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <ContextNotificationListItem
          notification={notification}
          onClick={() => undefined}
        />
      </QueryClientProvider>
    </Provider>,
  );
  assert.ok(listMarkup.includes("Alpha"));
  assert.doesNotMatch(listMarkup, /A workspace member/);
  assert.ok(ContextNotificationModal);
});
