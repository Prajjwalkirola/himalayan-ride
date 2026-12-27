import type {
  EmailBrand,
  EmailBooking,
  EmailEvent,
  EmailDetail,
  EmailTemplate,
} from './types';

import { formatCurrency, formatDateTime, safeUrl } from './utils';
import { publicContact, type MailConfiguration } from './transport';

// ======================================================
// BUSINESS BRANDING
// ======================================================

export function emailBrand(env: MailConfiguration): EmailBrand {
  const contact = publicContact(env);
  return {
    name: 'Laadli Travels',
    tagline: 'Explore the Himalayas with us',
    senderName: 'Laadli Travels | Reservations',
    senderEmail: env.MAIL_FROM_EMAIL ?? '',
    replyTo: contact.email,
    phone: contact.phone,
    website: 'https://laadlitravels.pages.dev',
    logoUrl: 'https://laadlitravels.pages.dev/images/email-brand.png',
    location: 'Bhimtal · Nainital · Uttarakhand',
  };
}

// ======================================================
// EVENT NORMALIZATION
// ======================================================

export function normalizeEmailEvent(event: string): EmailEvent {
  const key = event
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

  switch (key) {
    case 'BOOKING_REQUESTED':
    case 'BOOKING_REQUEST_RECEIVED':
    case 'BOOKING_RECEIVED':
    case 'BOOKING_PENDING':
      return 'BOOKING_REQUESTED';

    case 'QUOTATION_ISSUED':
      return 'QUOTATION_ISSUED';

    case 'QUOTATION_ACCEPTED':
      return 'QUOTATION_ACCEPTED';

    case 'CONFIRMED':
    case 'BOOKING_CONFIRMED':
      return 'BOOKING_CONFIRMED';

    case 'DRIVER_DETAILS_UPDATED':
      return 'DRIVER_DETAILS_UPDATED';

    case 'PAYMENT_RECEIVED':
    case 'PAYMENT_RECORDED':
      return 'PAYMENT_RECEIVED';

    case 'CANCELLED':
    case 'BOOKING_CANCELLED':
      return 'BOOKING_CANCELLED';

    case 'TRACKING_LINK_REQUESTED':
    case 'TRACKING_RECOVERY':
      return 'TRACKING_RECOVERY';

    case 'COMPLETED':
    case 'BOOKING_COMPLETED':
    case 'JOURNEY_COMPLETED':
      return 'JOURNEY_COMPLETED';

    default:
      return 'BOOKING_UPDATE';
  }
}

// ======================================================
// COMMON BOOKING DETAILS
// ======================================================

function bookingDetails(booking: EmailBooking): EmailDetail[] {
  const details: EmailDetail[] = [];

  if (booking.vehicle) {
    details.push({
      label: 'Vehicle',
      value: booking.vehicle,
    });
  }

  if (booking.pickup) {
    details.push({
      label: 'Pickup',
      value: booking.pickup,
    });
  }

  if (booking.destination) {
    details.push({
      label: 'Destination',
      value: booking.destination,
    });
  }

  if (booking.requestedStart !== undefined) {
    details.push({
      label: 'Pickup date & time',
      value: formatDateTime(booking.requestedStart),
    });
  }

  if (booking.requestedEnd !== undefined) {
    details.push({
      label: 'Estimated trip end',
      value: formatDateTime(booking.requestedEnd),
    });
  }

  if (booking.passengers !== undefined) {
    details.push({
      label: 'Passengers',
      value: String(booking.passengers),
    });
  }

  return details;
}

// ======================================================
// EVENT-SPECIFIC EMAIL CONTENT
// ======================================================

export function createEmailTemplate(
  event: EmailEvent,
  booking: EmailBooking,
): EmailTemplate {
  const details = bookingDetails(booking);
  if (
    ['BOOKING_CONFIRMED', 'DRIVER_DETAILS_UPDATED'].includes(event) &&
    ['CONFIRMED', 'IN_PROGRESS'].includes(booking.status)
  ) {
    if (booking.registrationNumber)
      details.push({
        label: 'Vehicle registration',
        value: booking.registrationNumber,
      });
    if (booking.driverName)
      details.push({ label: 'Driver', value: booking.driverName });
    if (booking.driverPhone)
      details.push({ label: 'Driver phone', value: booking.driverPhone });
  }

  const trackingLink = safeUrl(booking.trackingLink);

  const reference = booking.reference;

  const common = {
    buttonUrl: trackingLink,
    details,
  };

  switch (event) {
    // --------------------------------------------------
    // BOOKING REQUEST
    // --------------------------------------------------

    case 'BOOKING_REQUESTED':
      return {
        ...common,

        subject: `Booking Request Received | ${reference}`,

        heading: 'Booking Request Received',

        message:
          'Thank you for choosing Laadli Travels. ' +
          'We have received your travel request. ' +
          'Our reservations team will review your ' +
          'journey details shortly.',

        statusLabel: 'Pending approval',
        statusColor: '#A67C24',

        buttonLabel: 'Track My Request',
      };

    // --------------------------------------------------
    // QUOTATION ISSUED
    // --------------------------------------------------

    case 'QUOTATION_ISSUED':
      if (booking.totalPaise !== undefined) {
        details.push({
          label: 'Quoted fare',
          value: formatCurrency(booking.totalPaise),
        });
      }

      if (booking.advancePaise !== undefined) {
        details.push({
          label: 'Requested advance',
          value: formatCurrency(booking.advancePaise),
        });
      }

      if (booking.quotationExpiresAt !== undefined) {
        details.push({
          label: 'Quotation valid until',
          value: formatDateTime(booking.quotationExpiresAt),
        });
      }

      return {
        ...common,

        subject: `Your Travel Quotation Is Ready | ${reference}`,

        heading: 'Your Travel Quotation Is Ready',

        message:
          'We have prepared a quotation for your ' +
          'upcoming journey. Please review the fare ' +
          'and accept your quotation to proceed. ' +
          'Final owner confirmation is still required.',

        statusLabel: 'Awaiting acceptance',
        statusColor: '#A67C24',

        buttonLabel: 'Review Quotation',
      };

    // --------------------------------------------------
    // QUOTATION ACCEPTED
    // --------------------------------------------------

    case 'QUOTATION_ACCEPTED':
      return {
        ...common,

        subject: `Quotation Accepted | ${reference}`,

        heading: 'Quotation Accepted',

        message:
          'Your quotation acceptance has been received. ' +
          'Our reservations team will complete the ' +
          'remaining booking arrangements.',

        statusLabel: 'Awaiting confirmation',
        statusColor: '#A67C24',

        buttonLabel: 'View My Booking',
      };

    // --------------------------------------------------
    // BOOKING CONFIRMED
    // --------------------------------------------------

    case 'BOOKING_CONFIRMED':
      if (booking.totalPaise !== undefined)
        details.push({
          label: 'Confirmed fare',
          value: formatCurrency(booking.totalPaise),
        });
      if (booking.advancePaise !== undefined)
        details.push({
          label: 'Requested advance',
          value: formatCurrency(booking.advancePaise),
        });
      return {
        ...common,

        subject: `Booking Confirmed - Laadli Travels | ${reference}`,

        heading: 'Your Booking Is Confirmed!',

        message:
          'Thank you for choosing Laadli Travels. ' +
          'Your upcoming journey has been confirmed. ' +
          'We look forward to travelling with you.',

        statusLabel: 'Confirmed',
        statusColor: '#258353',

        buttonLabel: 'View My Booking',
      };

    case 'DRIVER_DETAILS_UPDATED':
      return {
        ...common,
        subject: `Driver Details Updated - Laadli Travels | ${reference}`,
        heading: 'Your Driver Details Have Been Updated',
        message:
          'Please use the updated vehicle and driver contact details for your trip. You can also view the latest information in your private booking page.',
        statusLabel: 'Driver details updated',
        statusColor: '#258353',
        buttonLabel: 'View My Booking',
      };

    // --------------------------------------------------
    // PAYMENT RECEIVED
    // --------------------------------------------------

    case 'PAYMENT_RECEIVED':
      if (booking.paidPaise !== undefined) {
        details.push({
          label: 'Recorded payment',
          value: formatCurrency(booking.paidPaise),
        });
      }

      return {
        ...common,

        subject: `Payment Received | ${reference}`,

        heading: 'Payment Received',

        message:
          'Thank you. A payment has been recorded ' +
          'against your booking. You can review your ' +
          'latest payment and booking details below.',

        statusLabel: 'Payment recorded',
        statusColor: '#258353',

        buttonLabel: 'View Payment Details',
      };

    // --------------------------------------------------
    // BOOKING CANCELLED
    // --------------------------------------------------

    case 'BOOKING_CANCELLED':
      return {
        ...common,

        subject: `Booking Cancellation Notice | ${reference}`,

        heading: 'Booking Cancelled',

        message:
          'Your booking has been cancelled. ' +
          'Please contact our reservations team ' +
          'if you require further assistance.',

        statusLabel: 'Cancelled',
        statusColor: '#B54747',

        buttonLabel: 'View Booking Details',
      };

    // --------------------------------------------------
    // PRIVATE TRACKING RECOVERY
    // --------------------------------------------------

    case 'TRACKING_RECOVERY':
      return {
        ...common,

        details: [],

        subject: `Your Private Booking Access Link | ${reference}`,

        heading: 'Your Private Booking Link',

        message:
          'We received a request to recover access ' +
          'to your booking. Use the secure link below ' +
          'to view your latest booking information. ' +
          'If you did not request this email, you may ignore it.',

        statusLabel: 'Access recovery',
        statusColor: '#14283D',

        buttonLabel: 'Access My Booking',
      };

    // --------------------------------------------------
    // JOURNEY COMPLETED
    // --------------------------------------------------

    case 'JOURNEY_COMPLETED':
      return {
        ...common,

        subject: `Thank You for Travelling With Us | ${reference}`,

        heading: 'Thank You for Travelling With Us',

        message:
          'We hope you enjoyed your journey with ' +
          'Laadli Travels. Thank you for trusting us ' +
          'with your travel arrangements. Please share your experience using the private booking link below. Your feedback helps us improve.',

        statusLabel: 'Completed',
        statusColor: '#258353',

        buttonLabel: 'Rate Your Journey',
      };

    // --------------------------------------------------
    // FALLBACK BOOKING UPDATE
    // --------------------------------------------------

    default:
      return {
        ...common,

        subject: `Booking Update - Laadli Travels | ${reference}`,

        heading: 'Your Booking Has an Update',

        message:
          'There is an update regarding your booking. ' +
          'Please use your private booking link to ' +
          'review the latest information.',

        statusLabel: booking.status.replaceAll('_', ' '),
        statusColor: '#14283D',

        buttonLabel: 'View My Booking',
      };
  }
}
