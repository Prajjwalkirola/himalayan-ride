import { trackingToken } from './customer';

import { renderEmail } from './email/layout';
import { renderOwnerNotification } from './email/owner-notification';

import {
  emailBrand,
  normalizeEmailEvent,
  createEmailTemplate,
} from './email/templates';

import {
  mailConfigured,
  sendMail,
  MailDeliveryError,
  type MailConfiguration,
} from './email/transport';
import {
  EMAIL_LOGO_CID,
  EMAIL_RELAY_LOGO_CID,
  EMAIL_LOGO_BASE64,
} from './email/logo';
import { validEmail } from './email/utils';

import type { EmailBooking } from './email/types';

import {
  trackingConfigured,
  validateStoredTracking,
  type TrackingRecord,
} from './tracking-security';

// ======================================================
// CONFIGURATION
// ======================================================

export interface MailBindings extends MailConfiguration {
  DB: D1Database;
  CUSTOMER_TRACKING_SECRET?: string;
  CUSTOMER_SITE_URL?: string;
  OWNER_NOTIFICATION_EMAIL?: string;
}

const MAX_ATTEMPTS = 5;
const PROCESSING_TIMEOUT = 900;

// ======================================================
// SHARED EMAIL UTILITIES
// ======================================================

function retryDelay(attempt: number, error: unknown): number {
  return error instanceof MailDeliveryError && error.category === 'RATE_LIMIT'
    ? 24 * 60 * 60
    : Math.min(3600, 60 * 2 ** attempt);
}

function failedStatus(attempt: number, error: unknown) {
  return attempt >= MAX_ATTEMPTS ||
    (error instanceof MailDeliveryError && error.permanent)
    ? 'DEAD_LETTER'
    : 'FAILED';
}

function customerSite(env: MailBindings): URL | null {
  if (!env.CUSTOMER_SITE_URL) {
    return null;
  }

  try {
    const site = new URL(env.CUSTOMER_SITE_URL);

    const localDevelopment =
      site.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(site.hostname);

    if (
      (site.protocol !== 'https:' && !localDevelopment) ||
      site.username ||
      site.password ||
      site.search ||
      site.hash
    ) {
      return null;
    }

    return site;
  } catch {
    return null;
  }
}

// ======================================================
// OWNER NOTIFICATIONS
// ======================================================

export async function deliverNotifications(env: MailBindings) {
  const db = env.DB;

  const recipient = env.OWNER_NOTIFICATION_EMAIL;

  if (!mailConfigured(env) || !recipient || !validEmail(recipient)) {
    return;
  }

  const now = Math.floor(Date.now() / 1000);

  const rows = await db
    .prepare(
      `
    SELECT
      id,
      event_type,
      booking_id

    FROM notification_outbox

    WHERE attempt_count < 5 AND ((
      status IN ('PENDING', 'FAILED')
      AND next_attempt_at <= ?
    )

    OR (
      status = 'PROCESSING'
      AND last_attempt_at < ?
    ))

    LIMIT 5
  `,
    )
    .bind(now, now - PROCESSING_TIMEOUT)
    .all<{
      id: string;
      event_type: string;
      booking_id: string;
    }>();

  for (const row of rows.results) {
    // Atomically claim the notification.

    const claim = await db
      .prepare(
        `
      UPDATE notification_outbox

      SET
        status = 'PROCESSING',
        attempt_count = attempt_count + 1,
        last_attempt_at = ?

      WHERE id = ?
        AND attempt_count < 5

        AND (

          (
            status IN ('PENDING', 'FAILED')
            AND next_attempt_at <= ?
          )

          OR

          (
            status = 'PROCESSING'
            AND last_attempt_at < ?
          )
        )

      RETURNING attempt_count
    `,
      )
      .bind(now, row.id, now, now - PROCESSING_TIMEOUT)
      .first<number>('attempt_count');

    if (!claim) {
      continue;
    }

    try {
      // Customer contact details remain private
      // inside the authenticated owner dashboard.

      const pack = await db
        .prepare(
          'SELECT title,duration,listed_price_paise,customized FROM package_booking_details WHERE booking_id=?',
        )
        .bind(row.booking_id)
        .first<{
          title: string;
          duration: string;
          listed_price_paise: number | null;
          customized: number;
        }>();
      const newRequest = row.event_type === 'BOOKING_REQUESTED';
      const heading = newRequest
        ? pack
          ? 'New tour package request'
          : 'New booking request'
        : pack
          ? 'Tour package booking update'
          : 'Booking update';
      const subject = 'Laadli Travels | ' + heading;
      const body =
        `${newRequest ? 'A new request is waiting for your review.' : 'A booking has been confirmed.'}\r\nInternal reference: ${row.booking_id}` +
        (pack
          ? `\r\nPackage: ${pack.title}\r\nDuration: ${pack.duration}\r\nListed package fare: ${pack.listed_price_paise === null ? 'Custom quotation' : (pack.listed_price_paise / 100).toFixed(2) + ' INR'}\r\nCustomization review: ${pack.customized ? 'Required' : 'Standard package'}`
          : '');

      const brand = emailBrand(env);
      const rendered = renderOwnerNotification(
        subject,
        heading,
        body,
        customerSite(env),
      );
      await sendMail(env, 'owner:' + row.id, {
        to: recipient,
        fromName: brand.senderName,
        fromEmail: brand.senderEmail,
        replyTo: brand.replyTo,
        ...rendered,
      });

      await db
        .prepare(
          `
        UPDATE notification_outbox

        SET
          status = 'SENT',
          completed_at = ?,
          error_category = NULL

        WHERE id = ?
          AND attempt_count = ?
      `,
        )
        .bind(Math.floor(Date.now() / 1000), row.id, claim)
        .run();
    } catch (error) {
      await db
        .prepare(
          `
        UPDATE notification_outbox

        SET
          status = ?,
          next_attempt_at = ?,
          error_category = ?

        WHERE id = ?
          AND attempt_count = ?
      `,
        )
        .bind(
          failedStatus(claim, error),

          now + retryDelay(claim, error),
          error instanceof MailDeliveryError ? error.category : 'PROVIDER',

          row.id,
          claim,
        )
        .run();
    }
  }
  await db
    .prepare(
      "UPDATE notification_outbox SET status='DEAD_LETTER',error_category='UNKNOWN' WHERE status='PROCESSING' AND attempt_count>=5 AND last_attempt_at<?",
    )
    .bind(now - PROCESSING_TIMEOUT)
    .run();
}

// ======================================================
// CUSTOMER TRACKING LINK
// ======================================================

async function privateTrackingLink(
  env: MailBindings,
  site: URL,
  bookingId: string,
  reference: string,
): Promise<string | null> {
  if (!trackingConfigured(env)) {
    return null;
  }

  const booking = await env.DB.prepare(
    `
    SELECT
      created_at,
      requested_end,
      terminal_at,
      retention_eligible_at,
      tracking_token_hash,
      tracking_expires_at

    FROM bookings

    WHERE id = ?
      AND public_reference = ?
  `,
  )
    .bind(bookingId, reference)
    .first<TrackingRecord>();

  if (!booking) {
    return null;
  }

  const token = await trackingToken(env, reference);

  if (!(await validateStoredTracking(booking, token))) {
    return null;
  }

  const link = new URL('/booking/track', site);

  // Keep private credentials in the URL fragment,
  // rather than the query string.

  link.hash = new URLSearchParams({
    reference,
    token,
  }).toString();

  return link.href;
}

// ======================================================
// CUSTOMER NOTIFICATIONS
// ======================================================

export async function deliverCustomerNotifications(env: MailBindings) {
  if (!trackingConfigured(env) || !mailConfigured(env)) {
    return;
  }

  const site = customerSite(env);

  if (!site) {
    return;
  }

  const db = env.DB;

  const now = Math.floor(Date.now() / 1000);

  const rows = await db
    .prepare(
      `
    SELECT
      n.id,
      n.event,
      b.id AS booking_id,
      b.public_reference,
      b.customer_email

    FROM customer_outbox n

    JOIN bookings b
      ON b.id = n.booking_id

    WHERE n.attempts < 5 AND (

      (
        n.status IN ('PENDING', 'FAILED')
        AND n.due <= ?
      )

      OR

      (
        n.status = 'PROCESSING'
        AND n.due <= ?
      )
    )

    AND (
      b.retention_eligible_at IS NULL
      OR b.retention_eligible_at > ?
    )

    LIMIT 5
  `,
    )
    .bind(now, now, now)
    .all<{
      id: string;
      event: string;
      booking_id: string;
      public_reference: string;
      customer_email: string;
    }>();

  for (const row of rows.results) {
    // Prevent simultaneous delivery of the same email.

    const claim = await db
      .prepare(
        `
      UPDATE customer_outbox

      SET
        status = 'PROCESSING',
        attempts = attempts + 1,
        due = ?

      WHERE id = ?

        AND status IN (
          'PENDING',
          'FAILED',
          'PROCESSING'
        )

        AND due <= ?
        AND attempts < 5

      RETURNING attempts
    `,
      )
      .bind(now + PROCESSING_TIMEOUT, row.id, now)
      .first<number>('attempts');

    if (!claim) {
      continue;
    }

    try {
      // Recheck customer information before delivery.

      const current = await db
        .prepare(
          `
        SELECT
          b.customer_email,
          b.customer_name,
          b.status,
          b.pickup,
          b.destination,
          b.requested_start,
          b.requested_end,
          b.passengers,
          v.display_name AS vehicle_name,
          d.driver_name, d.driver_phone, coalesce(d.registration_number,v.registration_number) AS registration_number

        FROM bookings b

        LEFT JOIN vehicles v
          ON v.id = b.vehicle_id
        LEFT JOIN booking_driver_details d ON d.booking_id=b.id

        WHERE b.id = ?

          AND (
            b.retention_eligible_at IS NULL
            OR b.retention_eligible_at > unixepoch()
          )
      `,
        )
        .bind(row.booking_id)
        .first<{
          customer_email: string | null;
          customer_name: string;
          status: string;
          pickup: string;
          destination: string;
          requested_start: number;
          requested_end: number;
          passengers: number;
          vehicle_name: string | null;
          registration_number: string | null;
          driver_name: string | null;
          driver_phone: string | null;
        }>();

      // Validate customer email.

      if (
        !current ||
        !current.customer_email ||
        !validEmail(current.customer_email)
      ) {
        await db
          .prepare(
            `
          UPDATE customer_outbox

          SET status = 'DEAD_LETTER'

          WHERE id = ?
            AND attempts = ?
        `,
          )
          .bind(row.id, claim)
          .run();

        continue;
      }

      // Validate the stored hash and expiry before
      // including any private tracking credentials.

      const link = await privateTrackingLink(
        env,
        site,
        row.booking_id,
        row.public_reference,
      );

      // Recovery emails must contain a valid link.
      // Never send an expired or invalid recovery link.

      if (normalizeEmailEvent(row.event) === 'TRACKING_RECOVERY' && !link) {
        await db
          .prepare(
            `
          UPDATE customer_outbox

          SET status = 'DEAD_LETTER'

          WHERE id = ?
            AND attempts = ?
        `,
          )
          .bind(row.id, claim)
          .run();

        continue;
      }

      // ------------------------------------------------
      // Automatic quotation information
      // ------------------------------------------------

      const quotation =
        normalizeEmailEvent(row.event) === 'QUOTATION_ISSUED'
          ? await db
              .prepare(
                `
              SELECT
                total_paise,
                advance_paise,
                expires_at

              FROM quotations

              WHERE booking_id = ?

                AND status = 'ISSUED'

                AND expires_at > unixepoch()

              ORDER BY revision DESC

              LIMIT 1
            `,
              )
              .bind(row.booking_id)
              .first<{
                total_paise: number;
                advance_paise: number | null;
                expires_at: number;
              }>()
          : normalizeEmailEvent(row.event) === 'BOOKING_CONFIRMED'
            ? await db
                .prepare(
                  `SELECT q.total_paise,q.advance_paise,q.expires_at FROM vehicle_reservations r JOIN quotations q ON q.id=r.quotation_id WHERE r.booking_id=?`,
                )
                .bind(row.booking_id)
                .first<{
                  total_paise: number;
                  advance_paise: number | null;
                  expires_at: number;
                }>()
            : null;

      const booking: EmailBooking = {
        reference: row.public_reference,
        customerName: current.customer_name,
        customerEmail: current.customer_email,
        status: current.status,
        pickup: current.pickup,
        destination: current.destination,
        requestedStart: current.requested_start,
        requestedEnd: current.requested_end,
        passengers: current.passengers,
        trackingLink: link,
        ...(current.vehicle_name ? { vehicle: current.vehicle_name } : {}),
        ...(current.registration_number
          ? { registrationNumber: current.registration_number }
          : {}),
        ...(current.driver_name &&
        ['CONFIRMED', 'IN_PROGRESS'].includes(current.status)
          ? { driverName: current.driver_name }
          : {}),
        ...(current.driver_phone &&
        ['CONFIRMED', 'IN_PROGRESS'].includes(current.status)
          ? { driverPhone: current.driver_phone }
          : {}),
        ...(quotation
          ? {
              totalPaise: quotation.total_paise,
              ...(quotation.advance_paise !== null
                ? { advancePaise: quotation.advance_paise }
                : {}),
              quotationExpiresAt: quotation.expires_at,
            }
          : {}),
      };

      let event = normalizeEmailEvent(row.event);
      if (
        event === 'BOOKING_CONFIRMED' &&
        current.status === 'IN_PROGRESS' &&
        current.driver_name &&
        current.driver_phone
      )
        event = 'DRIVER_DETAILS_UPDATED';
      // Avoid sending stale confirmation or quotation instructions.
      if (
        (event === 'BOOKING_CONFIRMED' && current.status !== 'CONFIRMED') ||
        (event === 'DRIVER_DETAILS_UPDATED' &&
          (!['CONFIRMED', 'IN_PROGRESS'].includes(current.status) ||
            !current.driver_name ||
            !current.driver_phone)) ||
        (event === 'QUOTATION_ISSUED' && !quotation) ||
        ([
          'BOOKING_REQUESTED',
          'QUOTATION_ISSUED',
          'QUOTATION_ACCEPTED',
        ].includes(event) &&
          [
            'CONFIRMED',
            'CANCELLED',
            'COMPLETED',
            'REJECTED',
            'EXPIRED',
          ].includes(current.status))
      ) {
        event = 'BOOKING_UPDATE';
      }
      const template = createEmailTemplate(event, booking);
      const pack = await db
        .prepare(
          'SELECT title,duration,listed_price_paise,itinerary,customized FROM package_booking_details WHERE booking_id=?',
        )
        .bind(row.booking_id)
        .first<{
          title: string;
          duration: string;
          listed_price_paise: number | null;
          itinerary: string;
          customized: number;
        }>();
      if (pack) {
        template.subject = 'Tour package | ' + template.subject;
        template.details.unshift(
          { label: 'Package', value: pack.title },
          { label: 'Duration', value: pack.duration },
          {
            label: 'Listed package fare',
            value:
              pack.listed_price_paise === null
                ? 'Custom quotation'
                : 'INR ' + (pack.listed_price_paise / 100).toFixed(2),
          },
          {
            label: 'Original itinerary',
            value: pack.itinerary || 'To be agreed',
          },
        );
        if (pack.customized)
          template.details.push({
            label: 'Customization',
            value: 'Changes subject to owner quotation and confirmation',
          });
      }
      const logoCid =
        env.MAIL_TRANSPORT === 'apps-script'
          ? EMAIL_RELAY_LOGO_CID
          : EMAIL_LOGO_CID;
      const brand = emailBrand(env);
      const rendered = renderEmail({ ...brand, logoCid }, booking, template);
      await sendMail(env, 'customer:' + row.id, {
        fromName: brand.senderName,
        fromEmail: brand.senderEmail,
        replyTo: brand.replyTo,
        to: current.customer_email,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        inlineLogo: { cid: logoCid, base64: EMAIL_LOGO_BASE64 },
      });

      // ------------------------------------------------
      // Mark successful delivery
      // ------------------------------------------------

      await db
        .prepare(
          `
        UPDATE customer_outbox

        SET status = 'SENT'

        WHERE id = ?
          AND attempts = ?
      `,
        )
        .bind(row.id, claim)
        .run();
    } catch (error) {
      // ------------------------------------------------
      // Schedule retry or dead-letter failed delivery
      // ------------------------------------------------

      await db
        .prepare(
          `
        UPDATE customer_outbox

        SET
          status = ?,
          due = ?

        WHERE id = ?
          AND attempts = ?
      `,
        )
        .bind(
          failedStatus(claim, error),

          now + retryDelay(claim, error),

          row.id,
          claim,
        )
        .run();
    }
  }
  await db
    .prepare(
      "UPDATE customer_outbox SET status='DEAD_LETTER' WHERE status='PROCESSING' AND attempts>=5 AND due<=?",
    )
    .bind(now)
    .run();
}

// Photography events are recorded by database triggers and delivered independently.
export async function deliverPhotographyNotifications(env: MailBindings) {
  if (!mailConfigured(env)) return;
  const db = env.DB,
    now = Math.floor(Date.now() / 1000);
  const rows = await db
    .prepare(
      "SELECT id,request_id,event,recipient_kind FROM photography_outbox WHERE status IN ('PENDING','FAILED','PROCESSING') AND due<=? AND attempts<5 LIMIT 5",
    )
    .bind(now)
    .all<{
      id: string;
      request_id: string;
      event: string;
      recipient_kind: string;
    }>();
  for (const row of rows.results) {
    const claim = await db
      .prepare(
        "UPDATE photography_outbox SET status='PROCESSING',attempts=attempts+1,due=? WHERE id=? AND due<=? AND status IN ('PENDING','FAILED','PROCESSING') AND attempts<5 RETURNING attempts",
      )
      .bind(now + 900, row.id, now)
      .first<number>('attempts');
    if (!claim) continue;
    try {
      const photo = await db
        .prepare(
          'SELECT email,service,venue,start,end,notes,status FROM photo_requests WHERE id=?',
        )
        .bind(row.request_id)
        .first<{
          email: string;
          service: string;
          venue: string;
          start: number;
          end: number;
          notes: string;
          status: string;
        }>();
      const recipient =
        row.recipient_kind === 'OWNER'
          ? env.OWNER_NOTIFICATION_EMAIL
          : photo?.email;
      if (!photo || !recipient || !validEmail(recipient))
        throw Error('Missing recipient');
      const status =
        row.event === 'REQUESTED'
          ? 'Request received'
          : row.event === 'CONFIRMED'
            ? 'Confirmed'
            : row.event === 'COMPLETED'
              ? 'Completed'
              : 'Cancelled';
      const isFilm = [
        'Travel film',
        'Cinematic reel',
        'Scenic video',
        'Couple travel film',
      ].includes(photo.service);
      const category = isFilm ? 'Travel Films' : 'Photography';
      const subject = 'Laadli Travels ' + category + ' - ' + status;
      const body =
        row.recipient_kind === 'OWNER'
          ? `${category} request ${row.request_id}. Sign in to the owner dashboard to view details.`
          : `${category} service: ${photo.service}\nStatus: ${photo.status}\nVenue: ${photo.venue}\nStart (IST): ${new Date(photo.start * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}\nEnd (IST): ${new Date(photo.end * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}\nDescription: ${photo.notes || 'Not provided'}\nReference: ${row.request_id}`;
      await sendMail(env, 'photo:' + row.id, {
        to: recipient,
        subject,
        text: body,
      });
      await db
        .prepare(
          "UPDATE photography_outbox SET status='SENT' WHERE id=? AND attempts=?",
        )
        .bind(row.id, claim)
        .run();
    } catch (error) {
      await db
        .prepare(
          'UPDATE photography_outbox SET status=?,due=? WHERE id=? AND attempts=?',
        )
        .bind(
          failedStatus(claim, error),
          now + retryDelay(claim, error),
          row.id,
          claim,
        )
        .run();
    }
  }
  // Recover a final attempt abandoned after claiming; do not retry beyond the bound.
  await db
    .prepare(
      "UPDATE photography_outbox SET status='DEAD_LETTER' WHERE status='PROCESSING' AND attempts>=5 AND due<=?",
    )
    .bind(now)
    .run();
}

// Add-on requests have their own bounded owner-notification state.
// No free-form customer text or private tracking credential is sent in the mail.
export async function deliverBookingAdditionNotifications(env: MailBindings) {
  const recipient = env.OWNER_NOTIFICATION_EMAIL;
  if (!mailConfigured(env) || !recipient || !validEmail(recipient)) return;
  const db = env.DB;
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .prepare(
      "SELECT booking_id,id FROM booking_additions WHERE mail_status IN ('PENDING','FAILED','PROCESSING') AND mail_due<=? AND mail_attempts<5 LIMIT 5",
    )
    .bind(now)
    .all<{ booking_id: string; id: string }>();
  for (const row of rows.results) {
    const claim = await db
      .prepare(
        "UPDATE booking_additions SET mail_status='PROCESSING',mail_attempts=mail_attempts+1,mail_due=? WHERE booking_id=? AND id=? AND mail_due<=? AND mail_status IN ('PENDING','FAILED','PROCESSING') AND mail_attempts<5 RETURNING mail_attempts",
      )
      .bind(now + PROCESSING_TIMEOUT, row.booking_id, row.id, now)
      .first<number>('mail_attempts');
    if (!claim) continue;
    try {
      const booking = await db
        .prepare(
          'SELECT public_reference FROM bookings WHERE id=? AND (retention_eligible_at IS NULL OR retention_eligible_at>unixepoch())',
        )
        .bind(row.booking_id)
        .first<string>('public_reference');
      if (!booking || !/^HR-[A-F0-9]{24}$/.test(booking))
        throw Error('Unavailable');
      await sendMail(env, 'addition:' + row.booking_id + ':' + row.id, {
        to: recipient,
        subject: 'Laadli Travels booking addition request',
        text: `An addition was requested for booking ${booking}. Sign in to the owner dashboard and open Booking additions to review it.`,
      });
      await db
        .prepare(
          "UPDATE booking_additions SET mail_status='SENT' WHERE booking_id=? AND id=? AND mail_attempts=?",
        )
        .bind(row.booking_id, row.id, claim)
        .run();
    } catch (error) {
      await db
        .prepare(
          'UPDATE booking_additions SET mail_status=?,mail_due=? WHERE booking_id=? AND id=? AND mail_attempts=?',
        )
        .bind(
          failedStatus(claim, error),
          now + retryDelay(claim, error),
          row.booking_id,
          row.id,
          claim,
        )
        .run();
    }
  }
  await db
    .prepare(
      "UPDATE booking_additions SET mail_status='DEAD_LETTER' WHERE mail_status='PROCESSING' AND mail_attempts>=5 AND mail_due<=?",
    )
    .bind(now)
    .run();
}

// Owner quotation responses have their own durable queue. They use the same
// configured mail transport and safe retry categories as other notifications.
export async function deliverQuotationResponses(env: MailBindings) {
  const db = env.DB;
  const recipient = env.OWNER_NOTIFICATION_EMAIL;
  if (!mailConfigured(env) || !recipient || !validEmail(recipient)) return;
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .prepare(
      `
    SELECT n.quote_id, n.event, b.public_reference, q.revision, q.total_paise
    FROM owner_quotation_outbox n
    JOIN bookings b ON b.id=n.booking_id JOIN quotations q ON q.id=n.quote_id
    WHERE n.status IN ('PENDING','FAILED','PROCESSING') AND n.attempts<5 AND n.due<=?
    AND (b.retention_eligible_at IS NULL OR b.retention_eligible_at>?)
    ORDER BY n.created_at,n.quote_id LIMIT 5
  `,
    )
    .bind(now, now)
    .all<{
      quote_id: string;
      event: 'ACCEPTED' | 'DECLINED';
      public_reference: string;
      revision: number;
      total_paise: number;
    }>();
  for (const row of rows.results) {
    const claim = await db
      .prepare(
        `UPDATE owner_quotation_outbox SET status='PROCESSING', attempts=attempts+1,due=? WHERE quote_id=? AND status IN ('PENDING','FAILED','PROCESSING') AND attempts<5 AND due<=? RETURNING attempts`,
      )
      .bind(now + PROCESSING_TIMEOUT, row.quote_id, now)
      .first<number>('attempts');
    if (!claim) continue;
    try {
      const accepted = row.event === 'ACCEPTED';
      const heading = accepted
        ? 'Customer accepted quotation'
        : 'Customer declined quotation';
      const rendered = renderOwnerNotification(
        'Laadli Travels | ' + heading,
        heading,
        `Booking reference: ${row.public_reference}\r\nQuotation revision: ${row.revision}\r\nFare: INR ${(row.total_paise / 100).toFixed(2)}\r\n${accepted ? 'The customer has accepted this quotation online. Review the latest quotation and vehicle availability before confirming the reservation.' : 'The customer has declined this quotation. Review the booking before issuing a revised quotation.'}`,
        customerSite(env),
      );
      const brand = emailBrand(env);
      await sendMail(env, 'owner-quote:' + row.quote_id, {
        to: recipient,
        fromName: brand.senderName,
        fromEmail: brand.senderEmail,
        replyTo: brand.replyTo,
        ...rendered,
      });
      await db
        .prepare(
          "UPDATE owner_quotation_outbox SET status='SENT',error_category=NULL WHERE quote_id=? AND attempts=?",
        )
        .bind(row.quote_id, claim)
        .run();
    } catch (error) {
      await db
        .prepare(
          'UPDATE owner_quotation_outbox SET status=?,due=?,error_category=? WHERE quote_id=? AND attempts=?',
        )
        .bind(
          failedStatus(claim, error),
          now + retryDelay(claim, error),
          error instanceof MailDeliveryError ? error.category : 'PROVIDER',
          row.quote_id,
          claim,
        )
        .run();
    }
  }
  await db
    .prepare(
      "UPDATE owner_quotation_outbox SET status='DEAD_LETTER',error_category='UNKNOWN' WHERE status='PROCESSING' AND attempts>=5 AND due<=?",
    )
    .bind(now)
    .run();
}
