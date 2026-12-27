import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mailConfigured,
  sendMail,
} from '../../apps/api/src/domain/email/transport';
import { EMAIL_LOGO_BASE64 } from '../../apps/api/src/domain/email/logo';

const env = {
  MAIL_TRANSPORT: 'apps-script',
  APPS_SCRIPT_MAIL_URL: 'https://script.google.com/macros/s/synthetic/exec',
  APPS_SCRIPT_MAIL_SECRET: 'a'.repeat(64),
};
const message = {
  to: 'customer@example.test',
  subject: 'Synthetic booking',
  text: 'Hello, synthetic traveler.',
  html: '<p>Synthetic</p><img src="cid:laadli-brand">',
  inlineLogo: { cid: 'laadli-brand', base64: EMAIL_LOGO_BASE64 },
};

function fakeRelay() {
  const properties = new Map([
    ['MAIL_RELAY_SECRET', env.APPS_SCRIPT_MAIL_SECRET],
  ]);
  const sent = vi.fn();
  const quota = vi.fn(() => 100);
  const lock = { tryLock: vi.fn(() => true), releaseLock: vi.fn() };
  const context = {
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (body: string) => ({
        setMimeType: () =>
          new Response(body, {
            headers: { 'Content-Type': 'application/json' },
          }),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => properties.get(key) ?? null,
        setProperty: (key: string, value: string) => properties.set(key, value),
        getProperties: () => Object.fromEntries(properties),
        deleteProperty: (key: string) => properties.delete(key),
      }),
    },
    Utilities: {
      Charset: { UTF_8: 'utf8' },
      computeHmacSha256Signature: (payload: string, key: string) =>
        Array.from(createHmac('sha256', key).update(payload).digest(), (b) =>
          b > 127 ? b - 256 : b,
        ),
      base64Decode: (b64: string) => Array.from(Buffer.from(b64, 'base64')),
      newBlob: (bytes: number[], type: string, name: string) => ({
        bytes,
        type,
        name,
      }),
    },
    LockService: { getScriptLock: () => lock },
    MailApp: { sendEmail: sent, getRemainingDailyQuota: quota },
  };
  const post = runInNewContext(
    readFileSync(
      new URL('../../scripts/mail-relay/Code.gs', import.meta.url),
      'utf8',
    ) + '\ndoPost;',
    context,
  ) as (e: { postData: { contents: string } }) => Response;
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
    post({ postData: { contents: String(init?.body) } }),
  );
  vi.stubGlobal('fetch', fetch);
  return { properties, sent, quota, lock, fetch, post };
}

function signed(
  id: string,
  overrides = {},
  timestamp = Math.floor(Date.now() / 1000),
) {
  const payload = JSON.stringify({ id, ...message, ...overrides });
  const signature = createHmac('sha256', env.APPS_SCRIPT_MAIL_SECRET)
    .update(`v1\n${timestamp}\n${payload}`)
    .digest('hex');
  return { payload, signature, ts: timestamp };
}

afterEach(() => vi.unstubAllGlobals());

describe('Apps Script mail transport', () => {
  it('selects a configured provider explicitly and rejects unsafe URLs', () => {
    expect(mailConfigured(env)).toBe(true);
    expect(
      mailConfigured({
        ...env,
        APPS_SCRIPT_MAIL_URL: 'https://evil.test/macros/s/synthetic/exec',
      }),
    ).toBe(false);
    expect(
      mailConfigured({
        ...env,
        APPS_SCRIPT_MAIL_URL: env.APPS_SCRIPT_MAIL_URL + '?secret=1',
      }),
    ).toBe(false);
    expect(mailConfigured({ ...env, APPS_SCRIPT_MAIL_SECRET: 'short' })).toBe(
      false,
    );
    expect(mailConfigured({ ...env, MAIL_TRANSPORT: 'other' })).toBe(false);
    expect(
      mailConfigured({
        GMAIL_CLIENT_ID: 'id',
        GMAIL_CLIENT_SECRET: 'secret',
        GMAIL_REFRESH_TOKEN: 'refresh',
        MAIL_FROM_EMAIL: 'sender@example.test',
      }),
    ).toBe(true);
  });

  it('signs structured mail and deduplicates a replay using the actual relay code', async () => {
    const relay = fakeRelay();
    await sendMail(env, 'customer:fixture', message);
    await sendMail(env, 'customer:fixture', {
      ...message,
      subject: 'Updated template',
    });
    expect(relay.sent).toHaveBeenCalledTimes(1);
    expect(relay.sent.mock.calls[0]?.[0]).toMatchObject({
      to: message.to,
      htmlBody: message.html,
      body: message.text,
      inlineImages: {
        'laadli-brand': { type: 'image/png', name: 'email-brand.png' },
      },
    });
    expect([...relay.properties.values()].join(' ')).not.toContain(message.to);
    expect([...relay.properties.values()].join(' ')).not.toContain(
      message.text,
    );
  });

  it('rejects forged, expired, modified and multi-recipient requests before sending', async () => {
    const relay = fakeRelay();
    const id = 'b'.repeat(64);
    const original = signed(id);
    for (const envelope of [
      { ...original, signature: 'c'.repeat(64) },
      {
        ...original,
        payload: original.payload.replace('Synthetic booking', 'Modified'),
      },
      signed(id, {}, Math.floor(Date.now() / 1000) - 301),
      signed(id, { to: 'one@example.test,two@example.test' }),
      signed(id, { subject: 'A\r\nBcc: other@example.test' }),
    ]) {
      const result = await relay
        .post({ postData: { contents: JSON.stringify(envelope) } })
        .json();
      expect(result).toMatchObject({ status: 'INVALID' });
    }
    expect(relay.sent).not.toHaveBeenCalled();
  });

  it('permits retry after quota exhaustion, but never automatically repeats an uncertain send', async () => {
    const relay = fakeRelay();
    relay.quota.mockReturnValue(0);
    await expect(sendMail(env, 'quota', message)).rejects.toMatchObject({
      category: 'RATE_LIMIT',
    });
    expect(relay.sent).not.toHaveBeenCalled();
    relay.quota.mockReturnValue(100);
    await sendMail(env, 'quota', message);
    relay.sent.mockImplementationOnce(() => {
      throw Error('Synthetic ambiguous provider outcome');
    });
    await expect(sendMail(env, 'ambiguous', message)).rejects.toMatchObject({
      category: 'UNKNOWN',
      permanent: true,
    });
    await expect(sendMail(env, 'ambiguous', message)).rejects.toMatchObject({
      category: 'UNKNOWN',
      permanent: true,
    });
    expect(relay.sent).toHaveBeenCalledTimes(2);
  });

  it('uses GET without mail or credentials for the permitted ContentService redirect', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === env.APPS_SCRIPT_MAIL_URL) {
        const id = JSON.parse(JSON.parse(String(init?.body)).payload).id;
        return new Response(null, {
          status: 302,
          headers: {
            Location:
              'https://script.googleusercontent.com/macros/echo?id=' + id,
          },
        });
      }
      expect(init?.method).toBe('GET');
      expect(init?.body).toBeUndefined();
      expect(init?.headers).toBeUndefined();
      return Response.json({
        id: new URL(url).searchParams.get('id'),
        status: 'SENT',
      });
    });
    vi.stubGlobal('fetch', fetch);
    await sendMail(env, 'redirect', message);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('never forwards requests to another origin or silently falls back to Gmail', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.test/' },
        }),
    );
    vi.stubGlobal('fetch', fetch);
    await expect(
      sendMail(
        {
          ...env,
          GMAIL_CLIENT_ID: 'id',
          GMAIL_CLIENT_SECRET: 'secret',
          GMAIL_REFRESH_TOKEN: 'refresh',
          MAIL_FROM_EMAIL: 'sender@example.test',
        },
        'unsafe',
        message,
      ),
    ).rejects.toMatchObject({ category: 'CONFIGURATION' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid acknowledgement', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ id: 'wrong', status: 'SENT' })),
    );
    await expect(sendMail(env, 'invalid', message)).rejects.toMatchObject({
      category: 'PROVIDER',
    });
  });
});

it('uses a configured public reply address without sending the private Gmail sender binding', async () => {
  const relay = fakeRelay();
  await sendMail(
    {
      ...env,
      PUBLIC_BUSINESS_EMAIL: 'support@example.test',
      MAIL_FROM_EMAIL: 'private@example.test',
    },
    'configured-reply',
    message,
  );
  expect(relay.sent).toHaveBeenCalledTimes(1);
  expect(relay.sent.mock.calls[0]?.[0]).toMatchObject({
    replyTo: 'support@example.test',
  });
  expect(JSON.stringify(relay.sent.mock.calls)).not.toContain(
    'private@example.test',
  );
});

it('requires a valid configured Gmail sender and rejects multi-recipient relay reply headers', async () => {
  expect(
    mailConfigured({
      GMAIL_CLIENT_ID: 'id',
      GMAIL_CLIENT_SECRET: 'secret',
      GMAIL_REFRESH_TOKEN: 'refresh',
    }),
  ).toBe(false);
  const relay = fakeRelay();
  const invalid = signed('f'.repeat(64), {
    replyTo: 'one@example.test,two@example.test',
  });
  expect(
    await relay
      .post({ postData: { contents: JSON.stringify(invalid) } })
      .json(),
  ).toMatchObject({ status: 'INVALID' });
  expect(relay.sent).not.toHaveBeenCalled();
});
