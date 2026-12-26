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

/**
 * Sends transactional email through SMTP (Mailpit in development) or renders
 * it as JSON to the logs when MAIL_TRANSPORT=json (tests / local debugging).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly transportName: 'smtp' | 'json';
  /** Captured in test environments so e2e tests can assert on delivered mail. */
  readonly sentMessages: SentMail[] = [];

  constructor(config: ConfigService) {
    this.from = config.get<string>(
      'MAIL_FROM',
      'Table Booking <no-reply@tablebooking.local>',
    );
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

  async sendBookingConfirmation(booking: BookingWithRelations): Promise<void> {
    const startsAt = formatNpt(booking.startsAt);
    const endsAt = formatNpt(booking.endsAt);
    const deposit = formatNpr(booking.depositAmountPaisa);
    const subject = `Booking confirmed: ${booking.table.name} on ${formatNpt(booking.startsAt)}`;
    const notesLine = booking.notes
      ? `Notes: ${booking.notes}`
      : 'Notes: -';

    const text = [
      `Hi ${booking.customer.name},`,
      '',
      `Your table booking is confirmed. Booking reference: ${booking.id}`,
      '',
      `Table: ${booking.table.name}${booking.table.area ? ` (${booking.table.area})` : ''}`,
      `Date & time: ${startsAt} - ${endsAt} (Nepal time)`,
      `Party size: ${booking.partySize}`,
      `Deposit paid: ${deposit}`,
      notesLine,
      '',
      'Please arrive on time. Contact the restaurant if you need to change your booking.',
      '',
      'Table Booking',
    ].join('\n');

    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>Hi ${escapeHtml(booking.customer.name)},</p>
        <p>Your table booking is <strong>confirmed</strong>.</p>
        <p style="font-size: 13px; color: #6b7280;">Booking reference: ${escapeHtml(booking.id)}</p>
        <table cellpadding="6" cellspacing="0" style="border-collapse: collapse; border: 1px solid #e5e7eb;">
          <tr><td style="color:#6b7280;">Table</td><td>${escapeHtml(booking.table.name)}${booking.table.area ? ` (${escapeHtml(booking.table.area)})` : ''}</td></tr>
          <tr><td style="color:#6b7280;">Date &amp; time</td><td>${escapeHtml(startsAt)} - ${escapeHtml(endsAt)} (Nepal time)</td></tr>
          <tr><td style="color:#6b7280;">Party size</td><td>${booking.partySize}</td></tr>
          <tr><td style="color:#6b7280;">Deposit paid</td><td>${escapeHtml(deposit)}</td></tr>
          <tr><td style="color:#6b7280;">Notes</td><td>${booking.notes ? escapeHtml(booking.notes) : '-'}</td></tr>
        </table>
        <p>Please arrive on time. Contact the restaurant if you need to change your booking.</p>
        <p>Table Booking</p>
      </div>
    `.trim();

    const info = await this.transporter.sendMail({
      from: this.from,
      to: booking.customer.email,
      subject,
      text,
      html,
    });

    if (this.transportName === 'json') {
      this.logger.log(
        `[mail:json] to=${booking.customer.email} subject="${subject}"`,
      );
    }

    this.logger.log(
      `Booking confirmation email delivered to ${booking.customer.email} for booking ${booking.id}`,
    );

    if (process.env.NODE_ENV === 'test') {
      this.sentMessages.push({
        to: booking.customer.email,
        subject,
        text,
        html,
        messageId: info.messageId,
        sentAt: new Date(),
      });
    }
  }
}
