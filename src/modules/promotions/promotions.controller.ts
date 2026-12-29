import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../generated/prisma/client';
import {
  CreateSpecialEventDto,
  ListEventsQueryDto,
  UpdateSpecialEventDto,
} from './dto/event.dto';
import {
  CreatePromoCodeDto,
  UpdatePromoCodeDto,
} from './dto/promo.dto';
import { PromotionsService } from './promotions.service';

@ApiTags('Promotions')
@ApiBearerAuth()
@Roles(Role.ADMIN)
@Controller('promo-codes')
export class PromoCodesController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  @ApiOperation({ summary: 'List all promo codes (admin)' })
  list() {
    return this.promotions.listPromoCodes();
  }

  @Post()
  @ApiOperation({ summary: 'Create a promo code (admin)' })
  @ApiCreatedResponse()
  @ApiBadRequestResponse()
  @ApiConflictResponse()
  @ApiForbiddenResponse()
  create(@Body() dto: CreatePromoCodeDto) {
    return this.promotions.createPromoCode(dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a promo code (admin)' })
  @ApiOkResponse()
  @ApiNotFoundResponse()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePromoCodeDto,
  ) {
    return this.promotions.updatePromoCode(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate a promo code (admin)' })
  @ApiOkResponse()
  @ApiNotFoundResponse()
  deactivate(@Param('id', ParseUUIDPipe) id: string) {
    return this.promotions.deactivatePromoCode(id);
  }
}

@ApiTags('Events')
@Controller('events')
export class EventsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary:
      'List active special events and festival set menus for a branch and date (public)',
  })
  @ApiOkResponse()
  @ApiBadRequestResponse()
  list(@Query() query: ListEventsQueryDto) {
    return this.promotions.listEvents(query);
  }

  @Get('admin/all')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all special events including inactive (admin)' })
  @ApiForbiddenResponse()
  listAll() {
    return this.promotions.listAllEvents();
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a special event or festival set menu (admin)' })
  @ApiCreatedResponse()
  @ApiBadRequestResponse()
  @ApiForbiddenResponse()
  create(@Body() dto: CreateSpecialEventDto) {
    return this.promotions.createEvent(dto);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a special event (admin)' })
  @ApiOkResponse()
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSpecialEventDto,
  ) {
    return this.promotions.updateEvent(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate a special event (admin)' })
  @ApiOkResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  deactivate(@Param('id', ParseUUIDPipe) id: string) {
    return this.promotions.deactivateEvent(id);
  }
}
