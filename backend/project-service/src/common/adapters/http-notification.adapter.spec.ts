import { test } from "node:test";
import * as assert from "node:assert/strict";
import { HttpNotificationAdapter } from "./http-notification.adapter";
import { HttpJsonClient } from "./http-json.client";
import type { RuntimeConfigService } from "../config/runtime-config.service";

test("invitation email calls wait for SMTP instead of the short default service timeout", async (context) => {
  const config = {
    httpTimeoutMs: 5_000,
    emailHttpTimeoutMs: 45_000,
    notificationServiceUrl: "http://notification.invalid",
    notificationServiceKey: "test-key",
  } as unknown as RuntimeConfigService;
  const timeouts: number[] = [];
  const originalTimeout = AbortSignal.timeout;
  const originalFetch = globalThis.fetch;
  context.after(() => {
    AbortSignal.timeout = originalTimeout;
    globalThis.fetch = originalFetch;
  });
  AbortSignal.timeout = (milliseconds: number) => {
    timeouts.push(milliseconds);
    return new AbortController().signal;
  };
  globalThis.fetch = async () => new Response(null, { status: 204 });

  const adapter = new HttpNotificationAdapter(
    new HttpJsonClient(config),
    config,
    {} as never,
  );
  await adapter.sendInvitationEmail({
    invitationId: "invitation-1",
    recipientEmail: "member@example.invalid",
    projectName: "Thesis",
    acceptUrl: "https://workspace.example/invitations/1",
  } as never);
  await adapter.updateProjectInvitationStatus("invitation-1", "recipient", "ACCEPTED");

  assert.deepEqual(timeouts, [45_000, 5_000]);
});
