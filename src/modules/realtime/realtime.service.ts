import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';

export interface RealtimeEvent {
  type:
    | 'booking.created'
    | 'booking.updated'
    | 'booking.cancelled'
    | 'table.updated';
  branchId: string;
  date?: string;
  bookingId?: string;
  tableId?: string;
  occurredAt: string;
}

@Injectable()
export class RealtimeService {
  private readonly subject = new Subject<RealtimeEvent>();
  readonly events$ = this.subject.asObservable();

  publish(event: Omit<RealtimeEvent, 'occurredAt'>): void {
    this.subject.next({ ...event, occurredAt: new Date().toISOString() });
  }
}
