import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockQuery = jest.fn();
const mockGetClient = jest.fn();
const mockPersistInbox = jest.fn();
const mockSendPush = jest.fn();

jest.unstable_mockModule('../../../src/services/database.js', () => ({
  query: mockQuery,
  getClient: mockGetClient,
}));

jest.unstable_mockModule('../../../src/services/notificationService.js', () => ({
  persistIdempotentMemberNotification: mockPersistInbox,
  sendPushNotification: mockSendPush,
}));

jest.unstable_mockModule('../../../src/utils/logger.js', () => ({
  log: { debug: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}));

const {
  enqueueTransactionalMemberEvent,
  enqueueInitiativeContributorAnnouncement,
  enqueueInitiativeSettlementNotification,
  enqueueSubscriptionSettlementNotification,
  claimNotificationOutboxJobs,
  finalizeNotificationOutboxJob,
  processNotificationOutboxBatch,
} = await import('../../../src/services/notificationOutboxService.js');

const MEMBER = '11111111-1111-4111-8111-111111111111';
const INITIATIVE = '22222222-2222-4222-8222-222222222222';
const PAYMENT = '33333333-3333-4333-8333-333333333333';
const DONATION = '44444444-4444-4444-8444-444444444444';
const NOTIFICATION = '55555555-5555-4555-8555-555555555555';
const OUTBOX = '66666666-6666-4666-8666-666666666666';
const CLAIM = '77777777-7777-4777-8777-777777777777';
const RECIPIENT = '88888888-8888-4888-8888-888888888888';

const template = {
  template_key: 'initiative_payment_confirmed',
  template_version: 1,
  language: 'ar',
  title_template: 'تم تأكيد مساهمتك',
  body_template: 'تم تأكيد مساهمتك بقيمة {{amount}} ر.س في {{initiative_title}}.',
  event_type: 'initiative_payment_confirmed',
};

const contributorTemplate = {
  template_key: 'initiative_contributor_thanked',
  template_version: 1,
  language: 'ar',
  title_template: 'شكر وتقدير 🌟',
  body_template: 'جزى الله خيرًا الأخ {{contributor_name}} على مساهمته في مبادرة «{{initiative_title}}»، ونسأل الله أن يجعلها في ميزان حسناته.',
  event_type: 'initiative_contributor_thanked',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPersistInbox.mockResolvedValue({ notificationId: NOTIFICATION, created: true });
  mockSendPush.mockResolvedValue({ success: true, messageId: 'push-1', provider: 'firebase' });
});

describe('transactional notification outbox enqueue', () => {
  test('always stores the inbox and enqueues only preference-enabled external channels', async () => {
    const client = {
      query: jest.fn((sql, params) => {
        const statement = String(sql);
        if (statement.includes('FROM notification_message_templates')) {
          return { rows: [template] };
        }
        if (statement.includes('FROM user_notification_preferences')) {
          expect(statement).toContain('initiative_payment_receipts AS event_enabled');
          return { rows: [{ enable_push: true, enable_sms: false, event_enabled: true }] };
        }
        if (statement.includes('INSERT INTO notification_outbox')) {
          expect(params[2]).toBe('push');
          expect(params[9]).toBe(`initiative-payment-settled:${PAYMENT}:push:v1`);
          expect(JSON.parse(params[7])).toEqual(expect.objectContaining({
            title: 'تم تأكيد مساهمتك',
            body: expect.stringContaining('مبادرة الاختبار'),
          }));
          return { rows: [{ id: OUTBOX, channel: 'push', status: 'pending' }] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
    };

    const result = await enqueueTransactionalMemberEvent(client, {
      memberId: MEMBER,
      logicalEventKey: `initiative-payment-settled:${PAYMENT}`,
      templateKey: 'initiative_payment_confirmed',
      templateVersion: 1,
      language: 'ar',
      templateVariables: { amount: '٥٠', initiative_title: 'مبادرة الاختبار' },
      preferenceColumn: 'initiative_payment_receipts',
      relatedId: INITIATIVE,
      relatedType: 'initiative',
      data: { payment_id: PAYMENT },
    });

    expect(mockPersistInbox).toHaveBeenCalledWith(
      MEMBER,
      expect.objectContaining({ type: 'initiative_payment_confirmed' }),
      expect.objectContaining({
        client,
        idempotencyKey: `initiative-payment-settled:${PAYMENT}`,
      }),
    );
    expect(result).toEqual(expect.objectContaining({
      notificationId: NOTIFICATION,
      inboxCreated: true,
      channels: ['push'],
    }));
  });

  test('keeps the inbox even when every external preference is disabled', async () => {
    const client = {
      query: jest.fn((sql) => {
        if (String(sql).includes('FROM notification_message_templates')) {
          return { rows: [template] };
        }
        if (String(sql).includes('FROM user_notification_preferences')) {
          return { rows: [{ enable_push: false, enable_sms: false, event_enabled: false }] };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      }),
    };

    const result = await enqueueTransactionalMemberEvent(client, {
      memberId: MEMBER,
      logicalEventKey: `initiative-payment-settled:${PAYMENT}`,
      templateKey: 'initiative_payment_confirmed',
      templateVariables: { amount: '50', initiative_title: 'مبادرة' },
      preferenceColumn: 'initiative_payment_receipts',
    });

    expect(result.channels).toEqual([]);
    expect(result.outbox).toEqual([]);
    expect(mockPersistInbox).toHaveBeenCalledTimes(1);
  });

  test('rejects sensitive fields before writing any template, inbox, or outbox row', async () => {
    const client = { query: jest.fn() };
    await expect(enqueueTransactionalMemberEvent(client, {
      memberId: MEMBER,
      logicalEventKey: 'legal:unsafe',
      templateKey: 'legal_document_signature_requested',
      templateVariables: {},
      preferenceColumn: 'document_signature_requests',
      data: { otp_code: '123456' },
    })).rejects.toMatchObject({ code: 'UNSAFE_NOTIFICATION_PAYLOAD', statusCode: 400 });
    expect(client.query).not.toHaveBeenCalled();
    expect(mockPersistInbox).not.toHaveBeenCalled();
  });

  test('builds an initiative settlement event from server-owned payment and initiative data', async () => {
    const client = {
      query: jest.fn((sql) => {
        const statement = String(sql);
        if (statement.includes('FROM initiatives')) {
          return { rows: [{ title: 'عانية اختبار' }] };
        }
        if (statement.includes('FROM notification_message_templates')) {
          return { rows: [template] };
        }
        if (statement.includes('FROM user_notification_preferences')) {
          return { rows: [{ enable_push: false, enable_sms: false, event_enabled: true }] };
        }
        if (statement.includes('FROM device_tokens')) {
          return { rows: [] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
    };
    const result = await enqueueInitiativeSettlementNotification(client, {
      payment: {
        id: PAYMENT,
        initiative_id: INITIATIVE,
        payer_id: MEMBER,
        amount: '50.00',
      },
      donation: { id: DONATION, payment_id: PAYMENT },
    });
    expect(result.notificationId).toBe(NOTIFICATION);
    expect(mockPersistInbox).toHaveBeenCalledWith(
      MEMBER,
      expect.objectContaining({
        body: expect.stringContaining('عانية اختبار'),
        data: expect.objectContaining({ donation_id: DONATION }),
      }),
      expect.objectContaining({ idempotencyKey: `initiative-payment-settled:${PAYMENT}` }),
    );
  });

  test('queues one idempotent named thank-you announcement per app member', async () => {
    const client = {
      query: jest.fn((sql) => {
        const statement = String(sql).trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {return { rows: [] };}
        if (statement.includes('JOIN members')) {
          return { rows: [{ initiative_title: 'فرجت', contributor_name: 'جارالله خشمان العواجي' }] };
        }
        if (statement.includes('FROM device_tokens')) {
          return { rows: [{ member_id: MEMBER }, { member_id: RECIPIENT }] };
        }
        if (statement.includes('FROM notification_message_templates')) {
          return { rows: [contributorTemplate] };
        }
        if (statement.includes('FROM user_notification_preferences')) {
          return { rows: [{ enable_push: false, enable_sms: false, event_enabled: true }] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValue(client);

    const result = await enqueueInitiativeContributorAnnouncement({
      payment: { id: PAYMENT, initiative_id: INITIATIVE, payer_id: MEMBER },
      donation: { id: DONATION, payment_id: PAYMENT },
    });

    expect(result).toMatchObject({ recipientCount: 2, announcementCount: 2 });
    expect(mockPersistInbox).toHaveBeenCalledTimes(2);
    expect(mockPersistInbox).toHaveBeenNthCalledWith(
      2,
      RECIPIENT,
      expect.objectContaining({
        title: 'شكر وتقدير 🌟',
        body: expect.stringContaining('جارالله خشمان العواجي'),
        type: 'initiative_contributor_thanked',
      }),
      expect.objectContaining({
        idempotencyKey: `initiative-contributor-thanked:${PAYMENT}:${RECIPIENT}`,
      }),
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('queues a private subscription receipt for the payer only', async () => {
    const subscriptionTemplate = {
      template_key: 'subscription_payment_confirmed',
      template_version: 1,
      language: 'ar',
      title_template: 'تم تأكيد دفع الاشتراك ✅',
      body_template: 'تم استلام مبلغ {{amount}} ر.س وتأكيد دفع اشتراكك بنجاح. جزاك الله خيرًا.',
      event_type: 'subscription_payment_confirmed',
    };
    const client = {
      query: jest.fn((sql) => {
        const statement = String(sql).trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {return { rows: [] };}
        if (statement.includes('FROM notification_message_templates')) {
          return { rows: [subscriptionTemplate] };
        }
        if (statement.includes('FROM user_notification_preferences')) {
          expect(statement).toContain('payment_receipts AS event_enabled');
          return { rows: [{ enable_push: false, enable_sms: false, event_enabled: true }] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValue(client);

    const result = await enqueueSubscriptionSettlementNotification({
      payment: {
        id: PAYMENT,
        payer_id: MEMBER,
        amount: '50.00',
        category: 'subscription',
        financing_plan_id: null,
        status: 'paid',
      },
    });

    expect(result.notificationId).toBe(NOTIFICATION);
    expect(mockPersistInbox).toHaveBeenCalledTimes(1);
    expect(mockPersistInbox).toHaveBeenCalledWith(
      MEMBER,
      expect.objectContaining({
        title: 'تم تأكيد دفع الاشتراك ✅',
        body: expect.stringContaining('٥٠'),
        type: 'subscription_payment_confirmed',
      }),
      expect.objectContaining({ idempotencyKey: `subscription-payment-settled:${PAYMENT}` }),
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

describe('notification outbox leases and immutable attempts', () => {
  test('claims due and expired-lease jobs with one fenced token', async () => {
    const client = {
      query: jest.fn((sql, params) => {
        const statement = String(sql).trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {
          return { rows: [] };
        }
        if (statement.startsWith('UPDATE notification_outbox') && !statement.includes('WITH due')) {
          return { rows: [] };
        }
        if (statement.includes('WITH due AS')) {
          expect(statement).toContain('FOR UPDATE SKIP LOCKED');
          expect(statement).toContain("status = 'processing'");
          expect(params).toEqual([10, CLAIM, 45]);
          return { rows: [{ id: OUTBOX, channel: 'push', attempt_count: 1 }] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValue(client);

    const result = await claimNotificationOutboxJobs({
      batchSize: 10,
      leaseSeconds: 45,
      claimToken: CLAIM,
    });

    expect(result).toEqual({
      claimToken: CLAIM,
      jobs: [{ id: OUTBOX, channel: 'push', attempt_count: 1 }],
    });
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('records one attempt and completes only the still-owned lease', async () => {
    const processingJob = {
      id: OUTBOX,
      member_id: MEMBER,
      channel: 'push',
      status: 'processing',
      attempt_count: 1,
      max_attempts: 8,
    };
    const client = {
      query: jest.fn((sql, params) => {
        const statement = String(sql).trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {
          return { rows: [] };
        }
        if (statement.startsWith('SELECT *')) {
          return { rows: [processingJob] };
        }
        if (statement.startsWith('INSERT INTO notification_delivery_attempts')) {
          expect(params.slice(0, 5)).toEqual([OUTBOX, 1, 'push', 'firebase', 'delivered']);
          return { rows: [] };
        }
        if (statement.startsWith('UPDATE notification_outbox')) {
          expect(statement).toContain('status = $1::text');
          expect(statement).toContain("$1::text = 'delivered'");
          expect(statement).toContain('$4::text IS NULL');
          expect(params[0]).toBe('delivered');
          expect(params[5]).toBe(CLAIM);
          return { rows: [{ ...processingJob, status: 'delivered', delivered_at: 'now' }] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValue(client);

    const result = await finalizeNotificationOutboxJob({
      outboxId: OUTBOX,
      claimToken: CLAIM,
      result: {
        success: true,
        provider: 'firebase',
        messageId: 'push-message-1',
        status: 'sent',
      },
    });

    expect(result.status).toBe('delivered');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('uses one stable provider collapse identity if an acknowledged push is retried', async () => {
    const job = {
      id: OUTBOX,
      member_id: MEMBER,
      channel: 'push',
      event_type: 'initiative_contributor_thanked',
      payload: { title: 'تم تأكيد مساهمتك', body: 'تم استلام المساهمة.', data: {} },
      attempt_count: 1,
      max_attempts: 8,
    };
    const client = {
      query: jest.fn((sql) => {
        const statement = String(sql).trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {return { rows: [] };}
        if (statement.startsWith('UPDATE notification_outbox') && !statement.includes('WITH due')) {
          return { rows: [] };
        }
        if (statement.includes('WITH due AS')) {return { rows: [job] };}
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
      release: jest.fn(),
    };
    const finalizeClient = {
      query: jest.fn((sql) => {
        const statement = String(sql).trim();
        if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement)) {return { rows: [] };}
        if (statement.startsWith('SELECT *')) {return { rows: [job] };}
        if (statement.startsWith('INSERT INTO notification_delivery_attempts')) {return { rows: [] };}
        if (statement.startsWith('UPDATE notification_outbox')) {
          return { rows: [{ ...job, status: 'delivered' }] };
        }
        throw new Error(`Unexpected SQL: ${statement}`);
      }),
      release: jest.fn(),
    };
    mockGetClient.mockResolvedValueOnce(client).mockResolvedValueOnce(finalizeClient);
    mockQuery.mockImplementation((sql) => {
      expect(String(sql)).toContain('general_announcements AS event_enabled');
      return { rows: [{ channel_enabled: true, event_enabled: true }] };
    });
    mockSendPush.mockResolvedValue({ success: true, provider: 'firebase', status: 'sent' });

    await processNotificationOutboxBatch({ claimToken: CLAIM });

    expect(mockSendPush).toHaveBeenCalledWith(
      MEMBER,
      { title: job.payload.title, body: job.payload.body },
      {},
      {
        android: { collapseKey: OUTBOX },
        apns: { headers: { 'apns-collapse-id': OUTBOX } },
      },
    );
  });
});
