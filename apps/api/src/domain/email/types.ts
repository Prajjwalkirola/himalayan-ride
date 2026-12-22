export type EmailEvent =
  | 'BOOKING_REQUESTED'
  | 'QUOTATION_ISSUED'
  | 'QUOTATION_ACCEPTED'
  | 'BOOKING_CONFIRMED'
  | 'PAYMENT_RECEIVED'
  | 'BOOKING_CANCELLED'
  | 'TRACKING_RECOVERY'
  | 'JOURNEY_COMPLETED'
  | 'BOOKING_UPDATE';

export interface EmailBrand {
  name: string;
  tagline: string;
  senderName: string;
  senderEmail: string;
  replyTo: string;
  phone: string;
  website: string;
  logoUrl?: string;
  logoCid?: string;
  location: string;
}

export interface EmailBooking {
  reference: string;
  customerName: string;
  customerEmail: string;

  status: string;

  vehicle?: string;
  pickup?: string;
  destination?: string;

  requestedStart?: number;
  requestedEnd?: number;
  passengers?: number;

  totalPaise?: number;
  advancePaise?: number;
  paidPaise?: number;

  quotationExpiresAt?: number;

  trackingLink?: string | null;
}

export interface EmailDetail {
  label: string;
  value: string;
}

export interface EmailTemplate {
  subject: string;
  heading: string;
  message: string;

  statusLabel: string;
  statusColor: string;

  buttonLabel: string;
  buttonUrl?: string | undefined;

  details: EmailDetail[];
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface MimeEmail {
  inlineLogo?: { cid: string; base64: string };
  fromName: string;
  fromEmail: string;
  replyTo: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}
