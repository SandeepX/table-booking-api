import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiFoundResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { CreatePaymentDto } from './dto/create-payment.dto';
import {
  InitiatePaymentResponseDto,
  PaymentResponseDto,
} from './dto/payment-response.dto';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller()
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('bookings/:bookingId/payments')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Initiate the deposit payment for a PENDING_PAYMENT booking (own booking or staff/admin)',
    description:
      'ESEWA returns signed POST form fields to submit to the eSewa ePay v2 form URL. KHALTI creates a hosted checkout via the Khalti API and returns a GET payment URL.',
  })
  @ApiParam({ name: 'bookingId', format: 'uuid' })
  @ApiCreatedResponse({ type: InitiatePaymentResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  initiate(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: CreatePaymentDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<InitiatePaymentResponseDto> {
    return this.paymentsService.initiate(bookingId, dto, user);
  }

  @Get('payments/:id')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Get a payment (own payment or any for staff/admin). INITIATED payments are lazily reconciled with the gateway.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: PaymentResponseDto })
  @ApiNotFoundResponse()
  getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaymentResponseDto> {
    return this.paymentsService.getById(id, user);
  }

  @Get('payments/callbacks/esewa')
  @Public()
  @ApiOperation({
    summary: 'eSewa ePay v2 redirect callback (browser redirect, then 302 to frontend)',
    description:
      'On success eSewa appends base64 `data` with an HMAC signature which is verified server-side. Failure redirects are confirmed through the eSewa status API. Always responds with a 302 redirect to PAYMENT_SUCCESS_REDIRECT_URL or PAYMENT_FAILURE_REDIRECT_URL.',
  })
  @ApiFoundResponse({ description: 'Redirect to the frontend result page' })
  async esewaCallback(
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    const redirectUrl = await this.paymentsService.handleEsewaCallback(query);
    res.redirect(HttpStatus.FOUND, redirectUrl);
  }

  @Get('payments/callbacks/khalti')
  @Public()
  @ApiOperation({
    summary: 'Khalti KPG-2 return URL callback (browser redirect, then 302 to frontend)',
    description:
      'Verifies the payment with the Khalti lookup API (only Completed with matching amount counts). Always responds with a 302 redirect to PAYMENT_SUCCESS_REDIRECT_URL or PAYMENT_FAILURE_REDIRECT_URL.',
  })
  @ApiFoundResponse({ description: 'Redirect to the frontend result page' })
  async khaltiCallback(
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    const redirectUrl = await this.paymentsService.handleKhaltiCallback(query);
    res.redirect(HttpStatus.FOUND, redirectUrl);
  }
}
