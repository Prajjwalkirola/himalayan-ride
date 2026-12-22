import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { migrate, newLocalDatabase } from './local-d1';
import { publicModule } from '../../src/domain/business-modules';
import type { BookingBindings } from '../../src/domain/public-booking';
let platform: Awaited<ReturnType<typeof newLocalDatabase>>;
let env: BookingBindings;
const origin = 'https://example.test';
const contact = {
  action: 'contact',
  name: 'Fixture',
  email: 'fixture@example.test',
  body: 'Question',
  turnstileToken: 'fixture-token',
};
beforeEach(async () => {
  platform = await newLocalDatabase();
  env = {
    DB: platform.env.DB,
    TURNSTILE_SECRET_KEY: 'synthetic-secret',
    TURNSTILE_HOSTNAME: 'example.test',
  };
  await migrate(env.DB);
}, 30000);
afterEach(async () => {
  vi.unstubAllGlobals();
  await platform?.dispose();
});
function mock(result: unknown, status = 200) {
  return vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(result), { status })),
  );
}
function submit(body: unknown) {
  return publicModule(
    env,
    new Request(origin + '/api/v1/public/modules', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}
async function count() {
  return env.DB.prepare(
    'SELECT COUNT(*) AS n FROM contact_inquiries',
  ).first<number>('n');
}
const valid = { success: true, hostname: 'example.test', action: 'contact' };
it('rejects missing token', async () => {
  mock(valid);
  await expect(
    submit({ ...contact, turnstileToken: undefined }),
  ).rejects.toMatchObject({ status: 400 });
  expect(await count()).toBe(0);
});
it('rejects invalid or replayed token reported by provider', async () => {
  mock({ success: false, 'error-codes': ['timeout-or-duplicate'] });
  await expect(submit(contact)).rejects.toMatchObject({ status: 400 });
  expect(await count()).toBe(0);
});
it('rejects wrong hostname', async () => {
  mock({ ...valid, hostname: 'other.test' });
  await expect(submit(contact)).rejects.toMatchObject({ status: 400 });
  expect(await count()).toBe(0);
});
it('rejects wrong action', async () => {
  mock({ ...valid, action: 'photo' });
  await expect(submit(contact)).rejects.toMatchObject({ status: 400 });
  expect(await count()).toBe(0);
});
it('rejects test secret on production hostname', async () => {
  mock(valid);
  env.TURNSTILE_SECRET_KEY = '1x0000000000000000000000000000000AA';
  await expect(submit(contact)).rejects.toMatchObject({ status: 503 });
  expect(await count()).toBe(0);
});
it('rejects missing secret', async () => {
  mock(valid);
  delete env.TURNSTILE_SECRET_KEY;
  await expect(submit(contact)).rejects.toMatchObject({ status: 503 });
  expect(await count()).toBe(0);
});
it('fails closed on provider outage', async () => {
  mock({}, 503);
  await expect(submit(contact)).rejects.toMatchObject({ status: 503 });
  expect(await count()).toBe(0);
});
it('persists verified contact', async () => {
  mock(valid);
  await submit(contact);
  expect(await count()).toBe(1);
});
it('persists verified photography', async () => {
  mock({ ...valid, action: 'photo' });
  const start = Math.floor(Date.now() / 1000) + 86400;
  await submit({
    ...contact,
    action: 'photo',
    phone: '+12025550123',
    service: 'Wedding',
    venue: 'Fixture',
    start,
    end: start + 3600,
  });
  expect(
    await env.DB.prepare('SELECT COUNT(*) AS n FROM photo_requests').first('n'),
  ).toBe(1);
});
it('requires separate verification for recovery and review', async () => {
  mock(valid);
  for (const action of ['recover', 'review'])
    await expect(
      submit({ action, token: 'a'.repeat(64) }),
    ).rejects.toMatchObject({ status: 400 });
});
