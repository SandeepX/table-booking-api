import { Queue } from 'bullmq';
import {
  BOOKING_CONFIRMATION_JOB,
  NOTIFICATIONS_QUEUE,
  bookingConfirmationJobId,
} from './notifications.constants';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  it('enqueues booking confirmation jobs with dedupe id, retries and backoff', async () => {
    const queue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) };
    const service = new NotificationsService(
      queue as unknown as Queue,
    );

    await service.enqueueBookingConfirmation('booking-1');

    expect(NOTIFICATIONS_QUEUE).toBe('notifications');
    expect(bookingConfirmationJobId('booking-1')).toBe(
      'booking-confirmation_booking-1',
    );
    expect(queue.add).toHaveBeenCalledWith(
      BOOKING_CONFIRMATION_JOB,
      { bookingId: 'booking-1' },
      {
        jobId: 'booking-confirmation_booking-1',
        attempts: 5,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: { age: 3_600, count: 1_000 },
        removeOnFail: { age: 86_400, count: 1_000 },
      },
    );
  });

  it('propagates queue errors so callers can log them', async () => {
    const queue = {
      add: jest.fn().mockRejectedValue(new Error('redis down')),
    };
    const service = new NotificationsService(
      queue as unknown as Queue,
    );

    await expect(
      service.enqueueBookingConfirmation('booking-1'),
    ).rejects.toThrow('redis down');
  });
});
