import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BookingWithRelations } from '../bookings/bookings.repository';
import { normalizeLanguage } from './messages';

export interface SentSms {
  to: string;
  message: string;
  sentAt: Date;
}

function formatNpt(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kathmandu',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * Sends transactional SMS through Sent (api.sent.dm), or logs it when
 * SMS_TRANSPORT=log (development/tests). In tests, sent messages are captured.
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private readonly transport: 'sent' | 'log';
  private readonly apiKey?: string;
  private readonly projectId?: string;
  private readonly frontendUrl: string;
  readonly sentMessages: SentSms[] = [];

  constructor(config: ConfigService) {
    this.transport = config.get<'sent' | 'log'>('SMS_TRANSPORT', 'log');
    this.apiKey = config.get<string>('SENT_API_KEY');
    this.projectId = config.get<string>('SENT_PROJECT_ID');
    this.frontendUrl = config
      .get<string>('FRONTEND_URL', 'http://localhost:5173')
      .replace(/\/+$/, '');
  }

  async sendBookingSms(
    booking: BookingWithRelations,
    kind: 'confirmation' | 'reminder' | 'cancellation' | 'reschedule',
  ): Promise<void> {
    const phone = booking.customer?.phone ?? booking.guestPhone;
    if (!phone) return;
    const lang = normalizeLanguage(booking.language);
    const when = formatNpt(booking.startsAt);
    const table = booking.table.name;
    const brand = lang === 'ne' ? 'आँगन' : 'Aangan';
    let message: string;
    if (lang === 'ne') {
      const body = {
        confirmation: `तपाईंको टेबल ${table} ${when} मा पक्का भयो।`,
        reminder: `सम्झना: ${when} मा तपाईंको टेबल ${table} तयार छ।`,
        cancellation: `${when} को तपाईंको टेबल ${table} बुकिङ रद्द भयो।`,
        reschedule: `तपाईंको बुकिङ अपडेट भयो: टेबल ${table}, ${when}।`,
      }[kind];
      message = `${brand}: ${body}`;
      if (kind === 'confirmation' && booking.checkInCode) {
        message += ` चेक-इन कोड: ${booking.checkInCode}`;
      }
    } else {
      const body = {
        confirmation: `Your table ${table} is confirmed for ${when}.`,
        reminder: `Reminder: your table ${table} is at ${when}.`,
        cancellation: `Your booking for table ${table} at ${when} is cancelled.`,
        reschedule: `Your booking is updated: table ${table} at ${when}.`,
      }[kind];
      message = `${brand}: ${body}`;
      if (kind === 'confirmation' && booking.checkInCode) {
        message += ` Check-in code: ${booking.checkInCode}`;
      }
    }
    await this.send(phone, message);
  }

  async sendWaitlistOpening(
    to: string,
    name: string,
    startsAt: Date,
    partySize: number,
    language?: string,
  ): Promise<void> {
    const lang = normalizeLanguage(language);
    const when = formatNpt(startsAt);
    const message =
      lang === 'ne'
        ? `आँगन: ${name}, ${when} आसपास ${partySize} जनाको टेबल खाली छ। ३० मिनेटभित्र बुक गर्नुहोस्: ${this.frontendUrl}/`
        : `Aangan: ${name}, a table for ${partySize} is free around ${when}. Book within 30 min: ${this.frontendUrl}/`;
    await this.send(to, message);
  }

  private async send(to: string, message: string): Promise<void> {
    if (this.transport === 'sent') {
      if (!this.apiKey || !this.projectId) {
        this.logger.warn(
          'SMS_TRANSPORT=sent but SENT_API_KEY or SENT_PROJECT_ID is missing; skipping SMS',
        );
        return;
      }
      const response = await fetch('https://api.sent.dm/v1/sms', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          project_id: this.projectId,
          to,
          message,
        }),
      });
      if (!response.ok) {
        throw new Error(`Sent SMS API failed with status ${response.status}`);
      }
    } else {
      this.logger.log(`[sms:log] to=${to} message="${message}"`);
    }
    if (process.env.NODE_ENV === 'test') {
      this.sentMessages.push({ to, message, sentAt: new Date() });
    }
  }
}
