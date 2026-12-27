import type {
  EmailBrand,
  EmailBooking,
  EmailTemplate,
  RenderedEmail,
} from './types';

import { escapeHtml, firstName, safeUrl } from './utils';

// ======================================================
// LAADLI TRAVELS EMAIL DESIGN SYSTEM
// ======================================================

const colors = {
  navy: '#14283D',
  gold: '#E7C77E',
  ivory: '#F7F4EC',
  white: '#FFFFFF',
  background: '#F2EFE8',
  text: '#1F2937',
  muted: '#666666',
  border: '#DDDDDD',
  success: '#258353',
} as const;

// ======================================================
// EMAIL LAYOUT
// ======================================================

export function renderEmail(
  brand: EmailBrand,
  booking: EmailBooking,
  template: EmailTemplate,
): RenderedEmail {
  const e = escapeHtml;

  const logoUrl =
    brand.logoCid && /^[A-Za-z0-9._@-]+$/.test(brand.logoCid)
      ? `cid:${brand.logoCid}`
      : safeUrl(brand.logoUrl);
  const website = safeUrl(brand.website);
  const buttonUrl = safeUrl(template.buttonUrl);

  const statusColor = /^#[0-9a-fA-F]{6}$/.test(template.statusColor)
    ? template.statusColor
    : colors.navy;

  const customer = firstName(booking.customerName);

  const logo = logoUrl
    ? `
      <img
        src="${e(logoUrl)}"
        width="80"
        height="60"
        alt="Laadli Travels logo"
        style="
          display:block;
          margin:0 auto 12px;
          border:0;
          outline:none;
        "
      />
    `
    : '';

  const details = template.details
    .map(
      (detail) => `
    <tr>
      <td
        valign="top"
        style="
          padding:8px 0;
          font-size:13px;
          color:${colors.muted};
          width:40%;
        "
      >
        ${e(detail.label)}
      </td>

      <td
        valign="top"
        align="right"
        style="
          padding:8px 0;
          font-size:15px;
          color:${colors.text};
          overflow-wrap:anywhere;
          word-break:break-word;
        "
      >
        ${e(detail.value)}
      </td>
    </tr>
  `,
    )
    .join('');

  const action = buttonUrl
    ? `
      <table
        role="presentation"
        width="100%"
        cellspacing="0"
        cellpadding="0"
        border="0"
        style="margin-top:14px;"
      >
        <tr>
          <td
            align="center"
            bgcolor="${colors.navy}"
            style="border-radius:8px;"
          >
            <a
              href="${e(buttonUrl)}"
              style="
                display:block;
                padding:17px 20px;
                font-size:15px;
                font-weight:bold;
                text-decoration:none;
                color:${colors.gold};
                border-radius:8px;
              "
            >
              ${e(template.buttonLabel)}
            </a>
          </td>
        </tr>
      </table>

      <p style="
        text-align:center;
        color:${colors.muted};
        font-size:12px;
        line-height:1.6;
        margin:12px 0 0;
      ">
        For your security, please do not share
        your private booking link.
      </p>
    `
    : `
      <p style="
        padding:12px;
        background:${colors.ivory};
        color:${colors.muted};
        font-size:13px;
        line-height:1.6;
      ">
        Private booking access is currently unavailable.
        Please contact our reservations team.
      </p>
    `;

  const confirmed = template.statusLabel.toLowerCase() === 'confirmed';

  const statusIcon = confirmed ? '&#10003;' : '&#8505;';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />

  <meta
    name="viewport"
    content="width=device-width, initial-scale=1.0"
  />

  <title>${e(template.subject)}</title>
</head>

<body style="
  margin:0;
  padding:0;
  background:${colors.background};
  font-family:Arial,Helvetica,sans-serif;
  color:${colors.text};
  -webkit-text-size-adjust:100%;
">

  <table
    role="presentation"
    width="100%"
    cellspacing="0"
    cellpadding="0"
    border="0"
    bgcolor="${colors.background}"
  >
    <tr>
      <td align="center" style="padding:16px 8px;">

        <table
          role="presentation"
          width="100%"
          cellspacing="0"
          cellpadding="0"
          border="0"
          bgcolor="${colors.white}"
          style="
            max-width:720px;
            border:1px solid #E5E5E5;
          "
        >

          <!-- BRAND HEADER -->

          <tr>
            <td
              align="center"
              bgcolor="${colors.navy}"
              style="padding:26px 16px 22px;"
            >

              ${logo}

              <h1 style="
                color:${colors.gold};
                font-size:24px;
                font-weight:bold;
                margin:0;
                line-height:1.3;
              ">
                ${e(brand.name.toUpperCase())}
              </h1>

              <p style="
                color:${colors.white};
                font-size:11px;
                margin:6px 0 0;
                line-height:1.5;
              ">
                ${e(brand.tagline.toUpperCase())}
              </p>

            </td>
          </tr>

          <!-- EMAIL CONTENT -->

          <tr>
            <td style="padding:20px 16px;">

              <!-- STATUS ICON -->

              <table
                role="presentation"
                cellspacing="0"
                cellpadding="0"
                border="0"
                align="center"
              >
                <tr>
                  <td
                    align="center"
                    style="
                      width:26px;
                      height:26px;
                      border:2px solid ${statusColor};
                      border-radius:50%;
                      color:${statusColor};
                      font-size:19px;
                      font-weight:bold;
                      line-height:26px;
                    "
                  >
                    ${statusIcon}
                  </td>
                </tr>
              </table>

              <!-- MAIN HEADING -->

              <h2 style="
                text-align:center;
                font-size:21px;
                font-weight:600;
                color:${colors.navy};
                margin:16px 0 22px;
                line-height:1.4;
              ">
                ${e(template.heading)}
              </h2>

              <p style="
                font-size:15px;
                line-height:1.7;
                margin:0 0 12px;
              ">
                Dear ${e(customer)},
              </p>

              <p style="
                font-size:15px;
                line-height:1.8;
                margin:0 0 16px;
              ">
                ${e(template.message)}
              </p>

              <!-- BOOKING DETAILS CARD -->

              <table
                role="presentation"
                width="100%"
                cellspacing="0"
                cellpadding="0"
                border="0"
                bgcolor="${colors.ivory}"
                style="border-radius:10px;"
              >
                <tr>
                  <td style="padding:14px;">

                    <p style="
                      margin:0 0 12px;
                      font-size:12px;
                      color:${colors.muted};
                    ">
                      BOOKING REFERENCE
                    </p>

                    <p style="
                      margin:0 0 18px;
                      font-size:17px;
                      font-weight:600;
                      color:${colors.navy};
                      overflow-wrap:anywhere;
                      word-break:break-all;
                    ">
                      ${e(booking.reference)}
                    </p>

                    <table
                      role="presentation"
                      width="100%"
                      cellspacing="0"
                      cellpadding="0"
                      border="0"
                      style="
                        border-top:1px solid ${colors.border};
                        padding-top:8px;
                      "
                    >
                      <tr>
                        <td style="
                          padding:10px 0;
                          font-size:13px;
                          color:${colors.muted};
                        ">
                          Status
                        </td>

                        <td
                          align="right"
                          style="
                            padding:10px 0;
                            font-size:15px;
                            font-weight:600;
                            color:${statusColor};
                          "
                        >
                          ${e(template.statusLabel)}
                        </td>
                      </tr>

                      ${details}

                    </table>

                  </td>
                </tr>
              </table>

              <!-- TRACKING BUTTON -->

              ${action}

              <!-- SUPPORT SECTION -->

              <div style="
                border-top:1px solid ${colors.border};
                margin-top:22px;
                padding-top:20px;
              ">

                <p style="
                  font-size:15px;
                  font-weight:600;
                  margin:0 0 12px;
                ">
                  We're here to help.
                </p>

                ${
                  brand.phone
                    ? `<p style="font-size:13px;line-height:1.8;margin:0;">
                  <a href="tel:${e(brand.phone)}" style="color:${colors.navy};text-decoration:none;">${e(brand.phone)}</a>
                </p>`
                    : ''
                }

                ${
                  brand.replyTo
                    ? `<p style="
                  font-size:13px;
                  line-height:1.8;
                  margin:4px 0;
                ">
                  <a
                    href="mailto:${e(brand.replyTo)}"
                    style="
                      color:${colors.navy};
                      text-decoration:none;
                    "
                  >
                    ${e(brand.replyTo)}
                  </a>
                </p>`
                    : ''
                }
                ${!brand.phone && !brand.replyTo && website ? `<p><a href="${e(website)}">Visit our website</a></p>` : ''}

              </div>

            </td>
          </tr>

          <!-- BRAND FOOTER -->

          <tr>
            <td
              align="center"
              bgcolor="${colors.navy}"
              style="padding:22px 16px;"
            >

              <p style="
                font-size:16px;
                font-weight:bold;
                color:${colors.gold};
                margin:0 0 8px;
              ">
                ${e(brand.name)}
              </p>

              <p style="
                font-size:12px;
                color:${colors.white};
                margin:0 0 8px;
              ">
                ${e(brand.location)}
              </p>

              ${
                website
                  ? `
                <a
                  href="${e(website)}"
                  style="
                    color:${colors.gold};
                    font-size:12px;
                    text-decoration:none;
                  "
                >
                  ${e(new URL(website).hostname)}
                </a>
              `
                  : ''
              }

              <p style="
                font-size:10px;
                line-height:1.6;
                color:#D0D5DB;
                margin:16px 0 0;
              ">
                This is a transactional email related
                to your booking or booking access request.
              </p>

            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>

</body>
</html>
`;

  // ====================================================
  // PLAIN-TEXT ALTERNATIVE
  // ====================================================

  const text = [
    brand.name.toUpperCase(),
    brand.tagline,
    '',
    template.heading,
    '',
    `Dear ${customer},`,
    '',
    template.message,
    '',
    `Booking reference: ${booking.reference}`,
    `Status: ${template.statusLabel}`,
    ...template.details.map((detail) => `${detail.label}: ${detail.value}`),
    '',
    buttonUrl
      ? `${template.buttonLabel}: ${buttonUrl}`
      : 'Private booking access is currently unavailable.',
    '',
    buttonUrl
      ? 'Please do not share your private booking link.'
      : 'Please contact our reservations team.',
    '',
    "We're here to help.",
    brand.phone,
    brand.replyTo,
    '',
    brand.name,
    brand.location,
    website ?? '',
  ].join('\r\n');

  return {
    subject: template.subject,
    html,
    text,
  };
}
