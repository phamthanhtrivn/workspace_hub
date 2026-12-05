/* eslint-disable @typescript-eslint/require-await -- Test doubles implement asynchronous service contracts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request } from 'express';
import { applyIdentityHeaders } from '../../common/auth/identity-headers';
import { MeetingController } from './meeting.controller';
import type { MeetingService } from './meeting.service';
import type { MeetingMessageService } from './services/meeting-message.service';

const VIETNAMESE_NAME = 'Việt Nhân Trần';
const AVATAR_URL = 'https://example.test/avatars/việt.png';
const USER_ID = '1508fb0f-5461-47cc-bfbf-901089fd67b3';

void test('meeting creation keeps a Vietnamese name from the verified identity headers', async () => {
  const request = { headers: {} } as Request;
  applyIdentityHeaders(request, {
    sub: USER_ID,
    fullName: VIETNAMESE_NAME,
    avatarUrl: AVATAR_URL,
  });

  const received: Array<{ userName?: string; avatarUrl?: string }> = [];
  const meetingService = {
    createInstantMeeting: async (input: {
      userName?: string;
      avatarUrl?: string;
    }) => {
      received.push(input);

      return {};
    },
  } as unknown as MeetingService;
  const controller = new MeetingController(
    meetingService,
    {} as MeetingMessageService,
  );

  await controller.createInstantMeeting(
    request.headers['x-user-id'] as string,
    request.headers['x-user-name'] as string,
    request.headers['x-user-avatar'] as string,
    {},
  );

  assert.equal(received.length, 1);
  assert.equal(received[0].userName, VIETNAMESE_NAME);
  assert.equal(received[0].avatarUrl, AVATAR_URL);
});
