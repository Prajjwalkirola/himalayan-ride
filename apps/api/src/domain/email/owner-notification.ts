import { escapeHtml, safeUrl } from './utils';
import type { RenderedEmail } from './types';

// The destination is derived from the operator's configured website origin.
// It is a normal authenticated admin page, never a magic-login/token URL.
export function renderOwnerNotification(
  subject: string,
  heading: string,
  body: string,
  site: URL | null,
): RenderedEmail {
  const adminUrl = site
    ? safeUrl(new URL('/admin', site.origin).href)
    : undefined;
  const e = escapeHtml;
  const details = body
    .split(/\r\n|\r|\n/)
    .map(
      (line) =>
        `<p style="margin:0 0 8px;overflow-wrap:anywhere">${e(line)}</p>`,
    )
    .join('');
  const action = adminUrl
    ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0 14px">
        <tr><td bgcolor="#d4b16b" style="border-radius:8px">
          <a href="${e(adminUrl)}" style="display:inline-block;background:#d4b16b;color:#14283d;font-weight:bold;padding:14px 23px;border-radius:8px;text-decoration:none">Open Admin Dashboard &rarr;</a>
        </td></tr>
      </table>
      <p style="font-size:13px;color:#52616b">Sign in using your existing admin account. If you're already signed in, your workspace will open directly.</p>
      <p style="font-size:12px;color:#52616b;overflow-wrap:anywhere">If the button doesn't work: <a href="${e(adminUrl)}">${e(adminUrl)}</a></p>`
    : '<p style="font-size:13px;color:#52616b">Open your usual website and sign in to the owner dashboard.</p>';
  return {
    subject,
    text: [
      heading,
      '',
      body,
      '',
      adminUrl
        ? `Open Admin Dashboard: ${adminUrl}\nYour existing admin sign-in is required unless your session is active.`
        : 'Open the owner dashboard from your usual website.',
    ].join('\r\n'),
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#f2efe8;font-family:Arial,sans-serif;color:#14283d">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2efe8">
        <tr><td align="center" style="padding:20px 12px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border-radius:12px;overflow:hidden">
            <tr><td style="background:#14283d;padding:22px 24px;color:#e7c77e;font-size:20px;font-weight:bold">LAADLI TRAVELS</td></tr>
            <tr><td style="padding:24px;font-size:15px;line-height:1.55">
              <h2 style="font-size:22px;margin:0 0 16px">${e(heading)}</h2>
              ${details}
              ${action}
            </td></tr>
          </table>
        </td></tr>
      </table></body></html>`,
  };
}
