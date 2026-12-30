import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';
import QRCode from 'qrcode';
import type { BookingWithRelations } from '../bookings/bookings.repository';
import {
  Language,
  authEmailCopy,
  bookingEmailCopy,
  normalizeLanguage,
  waitlistEmailCopy,
} from './messages';

export interface SentMail {
  to: string;
  subject: string;
  text: string;
  html: string;
  messageId?: string;
  sentAt: Date;
}

interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid: string;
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
    const lang = normalizeLanguage(booking.language);
    const copy = bookingEmailCopy[lang];
    const heading = copy.heading[kind];
    const subject = `${heading}: ${booking.table.name} on ${formatNpt(booking.startsAt)}`;
    const details: Array<[string, string]> = [
      [copy.labels.reference, booking.id],
      [
        copy.labels.table,
        `${booking.table.name}${booking.table.area ? ` (${booking.table.area})` : ''}`,
      ],
      [copy.labels.dateTime, copy.dateTimeValue(startsAt, endsAt)],
      [copy.labels.partySize, String(booking.partySize)],
    ];
    if (booking.depositAmountPaisa > 0) {
      details.push([copy.labels.deposit, formatNpr(booking.depositAmountPaisa)]);
    }
    if (booking.notes) details.push([copy.labels.notes, booking.notes]);
    if (kind === 'cancellation' && booking.cancellationReason) {
      details.push([copy.labels.cancellationReason, booking.cancellationReason]);
    }
    const showQr = kind === 'confirmation' && Boolean(booking.checkInCode);
    if (showQr && booking.checkInCode) {
      details.push([copy.labels.checkInCode, booking.checkInCode]);
    }

    const refundLine =
      kind === 'cancellation'
        ? booking.payments.find((payment) => payment.refundStatus !== 'NONE')
            ?.refundStatus === 'PENDING'
          ? copy.refundPending
          : copy.refundNotEligible
        : null;

    const closing = copy.closing[kind];

    const text = [
      copy.hello(recipient.name),
      '',
      heading,
      '',
      ...details.map(([label, value]) => `${label}: ${value}`),
      ...(refundLine ? ['', refundLine] : []),
      ...(showQr ? ['', copy.qrHint] : []),
      '',
      closing,
      '',
      copy.brand,
    ].join('\n');

    const attachments: MailAttachment[] = [];
    let qrBlock = '';
    if (showQr && booking.checkInCode) {
      const qrPng = await QRCode.toBuffer(`AANGAN:${booking.checkInCode}`, {
        type: 'png',
        width: 240,
        margin: 1,
      });
      attachments.push({
        filename: 'aangan-check-in-qr.png',
        content: qrPng,
        contentType: 'image/png',
        cid: 'checkin-qr@aangan',
      });
      qrBlock = `<div style="margin-top:16px;"><img src="cid:checkin-qr@aangan" width="180" height="180" alt="Check-in QR code" /><p style="color:#6b7280;">${escapeHtml(copy.qrHint)}</p></div>`;
    }

    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>${escapeHtml(copy.hello(recipient.name))}</p>
        <p><strong>${escapeHtml(heading)}</strong>.</p>
        <table cellpadding="6" cellspacing="0" style="border-collapse: collapse; border: 1px solid #e5e7eb;">
          ${details
            .map(
              ([label, value]) =>
                `<tr><td style="color:#6b7280;">${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`,
            )
            .join('')}
        </table>
        ${qrBlock}
        ${refundLine ? `<p>${escapeHtml(refundLine)}</p>` : ''}
        <p>${escapeHtml(closing)}</p>
        <p>${escapeHtml(copy.brand)}</p>
      </div>
    `.trim();

    await this.deliver({
      to: recipient.email,
      subject,
      text,
      html,
      label: `${kind} email`,
      ...(attachments.length > 0 ? { attachments } : {}),
    });
  }

  async sendBookingConfirmation(booking: BookingWithRelations): Promise<void> {
    await this.sendBookingEmail(booking, 'confirmation');
  }

  async sendEmailVerification(
    to: string,
    name: string,
    token: string,
    language?: string,
  ): Promise<void> {
    const lang: Language = normalizeLanguage(language);
    const copy = authEmailCopy[lang];
    const link = `${this.frontendUrl}/verify-email?token=${encodeURIComponent(token)}`;
    const subject = copy.verifySubject;
    const text = [
      copy.hello(name),
      '',
      copy.verifyBody,
      link,
      '',
      copy.verifyFoot,
      '',
      copy.brand,
    ].join('\n');
    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>${escapeHtml(copy.hello(name))}</p>
        <p>${escapeHtml(copy.verifyBody)}</p>
        <p><a href="${escapeHtml(link)}">${escapeHtml(copy.verifyLink)}</a></p>
        <p>${escapeHtml(copy.verifyFoot)}</p>
        <p>${escapeHtml(copy.brand)}</p>
      </div>
    `.trim();
    await this.deliver({ to, subject, text, html, label: 'email verification' });
  }

  async sendWaitlistOpening(
    to: string,
    name: string,
    startsAt: Date,
    partySize: number,
    language?: string,
  ): Promise<void> {
    const lang: Language = normalizeLanguage(language);
    const copy = waitlistEmailCopy[lang];
    const when = formatNpt(startsAt);
    const link = `${this.frontendUrl}/`;
    const subject = copy.subject(when);
    const body = copy.body(partySize, when);
    const text = [
      copy.hello(name),
      '',
      body,
      '',
      `${copy.link}: ${link}`,
      '',
      copy.hold,
      '',
      copy.brand,
    ].join('\n');
    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>${escapeHtml(copy.hello(name))}</p>
        <p>${escapeHtml(body)}</p>
        <p><a href="${escapeHtml(link)}">${escapeHtml(copy.link)}</a> ${escapeHtml(copy.afterLink)}</p>
        <p>${escapeHtml(copy.hold)}</p>
        <p>${escapeHtml(copy.brand)}</p>
      </div>
    `.trim();
    await this.deliver({ to, subject, text, html, label: 'waitlist opening' });
  }

  async sendPasswordReset(
    to: string,
    name: string,
    token: string,
    language?: string,
  ): Promise<void> {
    const lang: Language = normalizeLanguage(language);
    const copy = authEmailCopy[lang];
    const link = `${this.frontendUrl}/reset-password?token=${encodeURIComponent(token)}`;
    const subject = copy.resetSubject;
    const text = [
      copy.hello(name),
      '',
      copy.resetBody,
      link,
      '',
      copy.resetFoot,
      '',
      copy.brand,
    ].join('\n');
    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; line-height: 1.5; color: #1f2937;">
        <p>${escapeHtml(copy.hello(name))}</p>
        <p>${escapeHtml(copy.resetBody)}</p>
        <p><a href="${escapeHtml(link)}">${escapeHtml(copy.resetLink)}</a></p>
        <p>${escapeHtml(copy.resetFoot)}</p>
        <p>${escapeHtml(copy.brand)}</p>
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
    attachments?: MailAttachment[];
  }): Promise<void> {
    const info = await this.transporter.sendMail({
      from: this.from,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      ...(mail.attachments
        ? {
            attachments: mail.attachments.map((attachment) => ({
              filename: attachment.filename,
              content: attachment.content,
              contentType: attachment.contentType,
              cid: attachment.cid,
            })),
          }
        : {}),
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
