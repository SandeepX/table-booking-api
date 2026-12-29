import {
  Controller,
  Query,
  Sse,
  MessageEvent,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Observable, interval, map, merge } from 'rxjs';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { Role } from '../../generated/prisma/client';
import { BranchesService } from '../branches/branches.service';
import { RealtimeEvent, RealtimeService } from './realtime.service';

@ApiTags('Realtime')
@ApiBearerAuth()
@Controller('bookings')
export class RealtimeController {
  constructor(
    private readonly realtime: RealtimeService,
    private readonly branches: BranchesService,
  ) {}

  @Sse('day/stream')
  @Roles(Role.STAFF, Role.ADMIN)
  @ApiOperation({
    summary:
      'Server-Sent Events stream of booking and table changes for the staff day view (branch-scoped)',
  })
  @ApiProduces('text/event-stream')
  @ApiOkResponse()
  @ApiForbiddenResponse()
  async dayStream(
    @Query('branchId') branchId: string | undefined,
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<Observable<MessageEvent>> {
    const resolvedBranchId = await this.branches.resolveAccessibleBranchId(
      actor,
      branchId || undefined,
    );

    const changes = this.realtime.events$.pipe(
      map((event: RealtimeEvent) =>
        event.branchId === resolvedBranchId ? event : null,
      ),
      map((event) =>
        event
          ? ({ data: event, type: 'change' } as MessageEvent)
          : null,
      ),
    );
    const connected = new Observable<MessageEvent>((subscriber) => {
      subscriber.next({
        data: { type: 'connected', branchId: resolvedBranchId },
        type: 'connected',
      });
    });
    const keepAlive = interval(25_000).pipe(
      map(() => ({ data: { type: 'ping' }, type: 'ping' }) as MessageEvent),
    );

    return new Observable<MessageEvent>((subscriber) => {
      const subscription = merge(
        connected,
        changes,
        keepAlive,
      ).subscribe((event) => {
        if (event) subscriber.next(event);
      });
      return () => subscription.unsubscribe();
    });
  }
}
