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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import {
  CurrentUser,
  OptionalCurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { Role } from '../../generated/prisma/client';
import { BookingResponseDto } from '../bookings/dto/booking-response.dto';
import { BookingWithRelations } from '../bookings/bookings.repository';
import {
  CreateMenuItemDto,
  ListMenuQueryDto,
  MenuItemResponseDto,
  PreOrderItemsDto,
  UpdateMenuItemDto,
} from './dto/menu.dto';
import type { ImageUploadFile } from '../../infra/storage/image-storage.service';
import { MAX_IMAGE_BYTES } from '../../infra/storage/storage.utils';
import { MenuItemWithImage } from './menu.repository';
import { MenuService } from './menu.service';

const IMAGE_UPLOAD_OPTIONS = {
  storage: memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
};

const IMAGE_UPLOAD_BODY = {
  schema: {
    type: 'object',
    required: ['image'],
    properties: { image: { type: 'string', format: 'binary' } },
  },
};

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
  ): Promise<MenuItemWithImage[]> {
    return this.menuService.list(query, user);
  }

  @Post('menu')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Add a menu item (admin)' })
  @ApiCreatedResponse({ type: MenuItemResponseDto })
  @ApiBadRequestResponse()
  @ApiForbiddenResponse()
  create(@Body() dto: CreateMenuItemDto): Promise<MenuItemWithImage> {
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
  ): Promise<MenuItemWithImage> {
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

  @Post('menu/:id/image')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @UseInterceptors(FileInterceptor('image', IMAGE_UPLOAD_OPTIONS))
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMAGE_UPLOAD_BODY)
  @ApiOperation({ summary: 'Upload a menu item image (JPEG, PNG or WebP, max 2 MB, admin)' })
  @ApiCreatedResponse({ type: MenuItemResponseDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  uploadImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: ImageUploadFile,
  ): Promise<MenuItemWithImage> {
    return this.menuService.uploadImage(id, file, false);
  }

  @Put('menu/:id/image')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @UseInterceptors(FileInterceptor('image', IMAGE_UPLOAD_OPTIONS))
  @ApiConsumes('multipart/form-data')
  @ApiBody(IMAGE_UPLOAD_BODY)
  @ApiOperation({ summary: 'Replace a menu item image (JPEG, PNG or WebP, max 2 MB, admin)' })
  @ApiOkResponse({ type: MenuItemResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  replaceImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: ImageUploadFile,
  ): Promise<MenuItemWithImage> {
    return this.menuService.uploadImage(id, file, true);
  }

  @Delete('menu/:id/image')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a menu item image (admin)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiForbiddenResponse()
  async removeImage(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.menuService.deleteImage(id);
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
