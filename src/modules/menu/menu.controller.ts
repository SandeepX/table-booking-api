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
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentUser,
  OptionalCurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { MenuItem, Role } from '../../generated/prisma/client';
import { BookingResponseDto } from '../bookings/dto/booking-response.dto';
import { BookingWithRelations } from '../bookings/bookings.repository';
import {
  CreateMenuItemDto,
  ListMenuQueryDto,
  MenuItemResponseDto,
  PreOrderItemsDto,
  UpdateMenuItemDto,
} from './dto/menu.dto';
import { MenuService } from './menu.service';

@ApiTags('Menu')
@Controller()
export class MenuController {
  constructor(private readonly menuService: MenuService) {}

  @Public()
  @Get('menu')
  @ApiOperation({ summary: 'List menu items for a branch (public: active items only unless includeInactive=true)' })
  @ApiOkResponse({ type: [MenuItemResponseDto] })
  list(
    @Query() query: ListMenuQueryDto,
    @OptionalCurrentUser() user: AuthenticatedUser | null,
  ): Promise<MenuItem[]> {
    return this.menuService.list(query, user);
  }

  @Post('menu')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add a menu item (admin)' })
  @ApiCreatedResponse({ type: MenuItemResponseDto })
  @ApiBadRequestResponse()
  @ApiForbiddenResponse()
  create(@Body() dto: CreateMenuItemDto): Promise<MenuItem> {
    return this.menuService.create(dto);
  }

  @Patch('menu/:id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a menu item price, availability or details (admin)' })
  @ApiOkResponse({ type: MenuItemResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMenuItemDto,
  ): Promise<MenuItem> {
    return this.menuService.update(id, dto);
  }

  @Delete('menu/:id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Retire a menu item (soft delete, admin)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  async deactivate(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.menuService.deactivate(id);
  }

  @Put('bookings/:id/items')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Replace the pre-ordered menu items for a booking (own booking before start, or staff)',
  })
  @ApiOkResponse({ type: BookingResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  preOrder(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PreOrderItemsDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BookingWithRelations> {
    return this.menuService.preOrder(id, dto, user);
  }
}
