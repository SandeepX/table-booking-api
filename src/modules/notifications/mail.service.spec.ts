import { ConfigService } from '@nestjs/config';
import { BookingStatus } from '../../generated/prisma/client';
import type { BookingWithRelations } from '../bookings/bookings.repository';
import { MailService } from './mail.service';

function makeConfig(transport: 'json' | 'smtp' = 'json'): ConfigService {
  const values: Record<string, unknown> = {
    MAIL_TRANSPORT: transport,
    MAIL_HOST: 'localhost',
    MAIL_PORT: 1025,
    MAIL_SECURE: false,
    MAIL_FROM: 'Table Booking <no-reply@tablebooking.test>',
  };
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

function makeBooking(): BookingWithRelations {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    customerId: '22222222-2222-4222-8222-222222222222',
    tableId: '33333333-3333-4333-8333-333333333333',
    startsAt: new Date('2026-12-30T12:15:00.000Z'), // 18:00 NPT
    endsAt: new Date('2026-12-30T14:15:00.000Z'),
    partySize: 3,
    status: BookingStatus.CONFIRMED,
    depositAmountPaisa: 150_000,
    paymentDueAt: null,
    notes: 'Window seat <b>please</b>',
    cancelledAt: null,
    cancelledById: null,
    cancellationReason: null,
    completedAt: null,
    createdAt: new Date('2026-12-25T10:00:00.000Z'),
    updatedAt: new Date('2026-12-25T10:00:00.000Z'),
    table: { id: '33333333-3333-4333-8333-333333333333', name: 'T1', capacity: 4, area: 'Window' },
    customer: {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Test Customer',
      email: 'customer@example.com',
    },
  };
}

describe('MailService', () => {
  it('renders and records booking confirmation emails with the json transport in tests', async () => {
    const service = new MailService(makeConfig('json'));
    const booking = makeBooking();

    await service.sendBookingConfirmation(booking);

    expect(service.sentMessages).toHaveLength(1);
    const mail = service.sentMessages[0];
    expect(mail.to).toBe('customer@example.com');
    expect(mail.subject).toContain('Your table booking is confirmed: T1');
    expect(mail.subject).toContain('30 Dec 2026');
    expect(mail.text).toContain(booking.id);
    expect(mail.text).toContain('Table: T1 (Window)');
    expect(mail.text).toContain('Party size: 3');
    expect(mail.text).toContain('Deposit paid: NPR 1,500.00');
    expect(mail.text).toContain('18:00');
    expect(mail.text).toContain('Notes: Window seat <b>please</b>');
    expect(mail.html).toContain('T1 (Window)');
    expect(mail.html).toContain('NPR 1,500.00');
    // HTML escapes user-supplied content.
    expect(mail.html).toContain('Window seat &lt;b&gt;please&lt;/b&gt;');
    expect(mail.html).not.toContain('<b>please</b>');
  });

  it('supports bookings without notes or area', async () => {
    const service = new MailService(makeConfig('json'));
    const booking = makeBooking();
    booking.notes = null;
    booking.table = { ...booking.table, area: null };

    await service.sendBookingConfirmation(booking);

    expect(service.sentMessages[0].text).toContain('Table: T1\n');
    expect(service.sentMessages[0].text).toContain('Notes: -');
  });
});
