const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ConflictException, ServiceUnavailableException } = require('@nestjs/common');
const { ProjectInvitationEmailService } = require('./project-invitation-email.service');
const { InvitationEmailOutcome, INVITATION_EMAIL } = require('./constants/invitation-email.constants');

function fakePrisma() {
  const rows = new Map();
  const matches = (row, where) => Object.entries(where).every(([key, value]) =>
    value instanceof Date ? row[key]?.getTime() === value.getTime() : row[key] === value);
  const apply = (row, data) => {
    for (const [key, value] of Object.entries(data)) {
      row[key] = value && typeof value === 'object' && 'increment' in value ? row[key] + value.increment : value;
    }
  };
  return {
    rows,
    invitationEmailDelivery: {
      async upsert({ where, create }) {
        if (!rows.has(where.invitationId)) {
          rows.set(where.invitationId, { id: where.invitationId, status: 'PENDING', attempts: 0, claimedAt: null, ...create });
        }
        return { ...rows.get(where.invitationId) };
      },
      async updateMany({ where, data }) {
        const row = [...rows.values()].find((candidate) => matches(candidate, where));
        if (!row) return { count: 0 };
        apply(row, data);
        return { count: 1 };
      },
      async update({ where, data }) {
        const row = [...rows.values()].find((candidate) => candidate.id === where.id);
        apply(row, data);
        return { ...row };
      },
    },
  };
}

function fakeEmail(send) {
  const sent = [];
  return {
    sent,
    prepareProjectInvitationEmail: (dto) => ({ mail: { to: dto.recipientEmail } }),
    async sendPrepared(prepared) { sent.push(prepared.mail.to); await send?.(sent.length); },
  };
}

const dto = {
  invitationId: 'invitation-1', recipientEmail: 'member@example.invalid',
  projectName: 'Thesis', acceptUrl: 'https://workspace.example/invitations/1',
};

test('a retried invitation request never emails the recipient twice', async () => {
  const email = fakeEmail();
  const service = new ProjectInvitationEmailService(fakePrisma(), email);
  assert.equal(await service.deliver(dto), InvitationEmailOutcome.SENT);
  assert.equal(await service.deliver(dto), InvitationEmailOutcome.ALREADY_SENT);
  assert.equal(await service.deliver(dto), InvitationEmailOutcome.ALREADY_SENT);
  assert.deepEqual(email.sent, [dto.recipientEmail]);
});

test('a retry that arrives while the first SMTP send is running is rejected as retryable', async () => {
  const release = Promise.withResolvers();
  const email = fakeEmail(() => release.promise);
  const service = new ProjectInvitationEmailService(fakePrisma(), email);
  const first = service.deliver(dto);
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(service.deliver(dto), (error) => error instanceof ConflictException);
  release.resolve();
  assert.equal(await first, InvitationEmailOutcome.SENT);
  assert.equal(email.sent.length, 1);
});

test('an expired claim becomes unknown and is not resent', async () => {
  const prisma = fakePrisma();
  const email = fakeEmail();
  const service = new ProjectInvitationEmailService(prisma, email);
  await prisma.invitationEmailDelivery.upsert({ where: { invitationId: dto.invitationId }, create: { invitationId: dto.invitationId } });
  Object.assign(prisma.rows.get(dto.invitationId), {
    status: 'PROCESSING', attempts: 1, claimedAt: new Date(Date.now() - INVITATION_EMAIL.LEASE_MS - 1_000),
  });
  assert.equal(await service.deliver(dto), InvitationEmailOutcome.UNKNOWN);
  assert.equal(prisma.rows.get(dto.invitationId).status, 'UNKNOWN');
  assert.equal(email.sent.length, 0);
});

test('an uncertain SMTP outcome is never resent, a definite rejection can be retried', async () => {
  const uncertain = fakeEmail(() => { throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT', command: 'DATA' }); });
  const uncertainService = new ProjectInvitationEmailService(fakePrisma(), uncertain);
  assert.equal(await uncertainService.deliver(dto), InvitationEmailOutcome.UNKNOWN);
  assert.equal(await uncertainService.deliver(dto), InvitationEmailOutcome.UNKNOWN);
  assert.equal(uncertain.sent.length, 1);

  const rejected = fakeEmail((attempt) => { if (attempt === 1) throw Object.assign(new Error('busy'), { responseCode: 451 }); });
  const rejectedService = new ProjectInvitationEmailService(fakePrisma(), rejected);
  await assert.rejects(rejectedService.deliver(dto), (error) => error instanceof ServiceUnavailableException);
  assert.equal(await rejectedService.deliver(dto), InvitationEmailOutcome.SENT);
  assert.equal(rejected.sent.length, 2);
});
