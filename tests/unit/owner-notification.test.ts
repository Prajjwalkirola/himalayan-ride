import { describe, expect, it } from 'vitest';
import { renderOwnerNotification } from '../../apps/api/src/domain/email/owner-notification';

describe('owner notification admin link', () => {
  it('uses the configured origin and a fixed authenticated admin path', () => {
    const rendered = renderOwnerNotification(
      'Booking',
      'New booking request',
      'Review a booking',
      new URL('https://example.test/other-path'),
    );
    expect(rendered.html).toContain('href="https://example.test/admin"');
    expect(rendered.text).toContain('https://example.test/admin');
    expect(rendered.html).not.toContain('/other-path');
  });

  it('escapes package data in HTML and rejects an insecure remote URL', () => {
    const rendered = renderOwnerNotification(
      'Booking',
      'New booking request',
      '<img src=x onerror=alert(1)>',
      new URL('http://example.test'),
    );
    expect(rendered.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).not.toContain('href=');
    expect(rendered.text).not.toContain('http://example.test');
  });
});
