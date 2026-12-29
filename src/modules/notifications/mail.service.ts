import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';
import type { BookingWithRelations } from '../bookings/bookings.repository';

export interface SentMail {
  to: string;
  subject: string;
  text: string;
  html: string;
  messageId?: string;
  sentAt: Date;
}

export type BookingEmailKind =
  | 'confirmation'
  | 'reminder'
  | 'cancellation'
  | 'reschedule';

const NPR = 'NPR';

function formatNpr(paisa: number): string {
  return `${NPR} ${(paisa / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatNpt(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kathmandu',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  }).format(date);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Returns the guest's name and email for either an account or walk-in/phone booking. */
export function bookingRecipient(booking: BookingWithRelations): {
  name: string;
  email: string;
} | null {
  const name = booking.customer?.name ?? booking.guestName;
  const email = booking.customer?.email ?? booking.guestEmail;
  if (!name || !email) return null;
  return { name, email };
}

/**
 * Sends transactional email through SMTP (Mailpit in development) or renders
 * it as JSON to the logs when MAIL_TRANSPORT=json (tests / local debugging).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly frontendUrl: string;
  private readonly transportName: 'smtp' | 'json';
  /** Captured in test environments so e2e tests can assert on delivered mail. */
  readonly sentMessages: SentMail[] = [];

  constructor(config: ConfigService) {
    this.from = config.get<string>(
      'MAIL_FROM',
      'Table Booking <no-reply@tablebooking.local>',
    );
    this.frontendUrl = config
      .get<string>('FRONTEND_URL', 'http://localhost:5173')
      .replace(/\/+$/, '');
    this.transportName = config.get<'smtp' | 'json'>('MAIL_TRANSPORT', 'smtp');

    if (this.transportName === 'json') {
      this.transporter = nodemailer.createTransport({ jsonTransport: true });
    } else {
      const user = config.get<string>('MAIL_USER');
      const pass = config.get<string>('MAIL_PASSWORD');
      this.transporter = nodemailer.createTransport({
        host: config.get<string>('MAIL_HOST', 'localhost'),
        port: config.get<number>('MAIL_PORT', 1025),
        secure: config.get<boolean>('MAIL_SECURE', false),
        ...(user ? { auth: { user, pass: pass ?? '' } } : {}),
      });
    }
  }

  async sendBookingEmail(
    booking: BookingWithRelations,
    kind: BookingEmailKind,
  ): Promise<void> {
    const recipient = bookingRecipient(booking);
    if (!recipient) {
      this.logger.warn(
        `Booking ${booking.id} has no email recipient; skipping ${kind} email`,
      );
      return;
    }

    const startsAt = formatNpt(booking.startsAt);
    const endsAt = formatNpt(booking.endsAt);
    const heading: Record<BookingEmailKind, string> = {
      confirmation: 'Your table booking is confirmed',
      reminder: 'Reminder: your table is coming up soon',
      cancellation: 'Your table booking has been cancelled',
      reschedule: 'Your booking details have been updated',
    };
    const subject = `${heading[kind]}: ${booking.table.name} on ${formatNpt(booking.startsAt)}`;
    const details: Array<[string, string]> = [
      ['Booking reference', booking.id],
      [
        'Table',
        `${booking.table.name}${booking.table.area ? ` (${booking.table.area})` : ''}`,
      ],
      ['Date & time', `${startsAt} - ${endsAt} (Nepal time)`],
      ['Party size', String(booking.partySize)],
    ];
    if (booking.depositAmountPaisa > 0) {
      details.push(['Deposit', formatNpr(booking.depositAmountPaisa)]);
    }
    if (booking.notes) details.push(['Notes', booking.notes]);
    if (kind === 'cancellation' && booking.cancellationReason) {
      details.push(['Cancellation reason', booking.cancellationReason]);
    }

    const refundLine =
      kind === 'cancellation'
        ? booking.payments.find((payment) => payment.refundStatus !== 'NONE')
            ?.refundStatus === 'PENDING'
          ? 'Your paid deposit qualifies for a full refund and our team will process it shortly.'
          : 'Any deposit paid for this booking is not eligible for a refund under our cancellation policy.'
        : null;

    const closing: Record<BookingEmailKind, string> = {
      confirmation: 'Please arrive on time. Contact the restaurant if you need to change your booking.',
      reminder: 'We look forward to welcoming you. Please let us know if your plans have changed.',
      cancellation: 'You can make a new reservation anytime on our website.',
      reschedule: 'Please arrive at your updated time. Contact us if you need any further changes.',
    };

    const text = [
      `Hi ${recipient.name},`,
      '',
      heading[kind],
      '',
      ...details.map(([label, value]) => `${label}: ${value}`),
      ...(refundLine ? ['', refundLine] : []),
      '',
      closing[kind],
      '',
      'Aangan',
    ].join('\n');

    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>Hi ${escapeHtml(recipient.name)},</p>
        <p><strong>${escapeHtml(heading[kind])}</strong>.</p>
        <table cellpadding="6" cellspacing="0" style="border-collapse: collapse; border: 1px solid #e5e7eb;">
          ${details
            .map(
              ([label, value]) =>
                `<tr><td style="color:#6b7280;">${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`,
            )
            .join('')}
        </table>
        ${refundLine ? `<p>${escapeHtml(refundLine)}</p>` : ''}
        <p>${escapeHtml(closing[kind])}</p>
        <p>Aangan</p>
      </div>
    `.trim();

    await this.deliver({
      to: recipient.email,
      subject,
      text,
      html,
      label: `${kind} email`,
    });
  }

  async sendBookingConfirmation(booking: BookingWithRelations): Promise<void> {
    await this.sendBookingEmail(booking, 'confirmation');
  }

  async sendEmailVerification(
    to: string,
    name: string,
    token: string,
  ): Promise<void> {
    const link = `${this.frontendUrl}/verify-email?token=${encodeURIComponent(token)}`;
    const subject = 'Verify your Aangan email address';
    const text = [
      `Hi ${name},`,
      '',
      'Confirm your email address to finish setting up your Aangan account:',
      link,
      '',
      'This link expires in 24 hours. If you did not create an account, you can ignore this email.',
      '',
      'Aangan',
    ].join('\n');
    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>Hi ${escapeHtml(name)},</p>
        <p>Confirm your email address to finish setting up your Aangan account:</p>
        <p><a href="${escapeHtml(link)}">Verify email</a></p>
        <p>This link expires in 24 hours. If you did not create an account, you can ignore this email.</p>
        <p>Aangan</p>
      </div>
    `.trim();
    await this.deliver({ to, subject, text, html, label: 'email verification' });
  }

  async sendWaitlistOpening(
    to: string,
    name: string,
    startsAt: Date,
    partySize: number,
  ): Promise<void> {
    const when = formatNpt(startsAt);
    const link = `${this.frontendUrl}/`;
    const subject = `A table just opened up: ${when}`;
    const text = [
      `Hi ${name},`,
      '',
      `Good news. A table is now free for ${partySize} ${partySize === 1 ? 'guest' : 'guests'} around ${when} (Nepal time).`,
      '',
      `Book it now before someone else takes it: ${link}`,
      '',
      'This offer is held for 30 minutes. After that, the next guest on the waitlist is notified.',
      '',
      'Aangan',
    ].join('\n');
    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>Hi ${escapeHtml(name)},</p>
        <p>Good news. A table is now free for ${partySize} ${partySize === 1 ? 'guest' : 'guests'} around <strong>${escapeHtml(when)}</strong> (Nepal time).</p>
        <p><a href="${escapeHtml(link)}">Book it now</a> before someone else takes it.</p>
        <p>This offer is held for 30 minutes. After that, the next guest on the waitlist is notified.</p>
        <p>Aangan</p>
      </div>
    `.trim();
    await this.deliver({ to, subject, text, html, label: 'waitlist opening' });
  }

  async sendPasswordReset(
    to: string,
    name: string,
    token: string,
  ): Promise<void> {
    const link = `${this.frontendUrl}/reset-password?token=${encodeURIComponent(token)}`;
    const subject = 'Reset your Aangan password';
    const text = [
      `Hi ${name},`,
      '',
      'Use the link below to choose a new password:',
      link,
      '',
      'This link expires in 30 minutes. If you did not request a password reset, you can ignore this email.',
      '',
      'Aangan',
    ].join('\n');
    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>Hi ${escapeHtml(name)},</p>
        <p>Use the link below to choose a new password:</p>
        <p><a href="${escapeHtml(link)}">Reset password</a></p>
        <p>This link expires in 30 minutes. If you did not request a password reset, you can ignore this email.</p>
        <p>Aangan</p>
      </div>
    `.trim();
    await this.deliver({ to, subject, text, html, label: 'password reset' });
  }

  private async deliver(mail: {
    to: string;
    subject: string;
    text: string;
    html: string;
    label: string;
  }): Promise<void> {
    const info = await this.transporter.sendMail({
      from: this.from,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });

    if (this.transportName === 'json') {
      this.logger.log(
        `[mail:json] to=${mail.to} subject="${mail.subject}"`,
      );
    }
    this.logger.log(`${mail.label} delivered to ${mail.to}: "${mail.subject}"`);

    if (process.env.NODE_ENV === 'test') {
      this.sentMessages.push({
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        messageId: info.messageId,
        sentAt: new Date(),
      });
    }
  }
}
