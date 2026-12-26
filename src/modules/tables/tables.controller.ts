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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/request-context.interface';
import { PaginatedResult } from '../../common/dto/pagination-query.dto';
import { Role, Table } from '../../generated/prisma/client';
import { CreateTableDto } from './dto/create-table.dto';
import { ListTablesQueryDto } from './dto/list-tables-query.dto';
import { TableAvailabilityQueryDto } from './dto/table-availability-query.dto';
import {
  PaginatedTablesResponseDto,
  TableAvailabilityResponseDto,
  TableResponseDto,
} from './dto/table-response.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import { TableAvailability, TablesService } from './tables.service';

@ApiTags('Tables')
@Controller('tables')
export class TablesController {
  constructor(private readonly tablesService: TablesService) {}

  // Declared before ':id' so "availability" is not captured as a table id.
  @Public()
  @Get('availability')
  @ApiOperation({
    summary:
      'List active tables available for a time window and party size (public)',
  })
  @ApiOkResponse({ type: TableAvailabilityResponseDto })
  @ApiBadRequestResponse()
  availability(
    @Query() query: TableAvailabilityQueryDto,
  ): Promise<TableAvailability> {
    return this.tablesService.getAvailability(query);
  }

  @Get()
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'List tables with pagination and filters; admins may see inactive tables, others only active',
  })
  @ApiOkResponse({ type: PaginatedTablesResponseDto })
  list(
    @Query() query: ListTablesQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PaginatedResult<Table>> {
    return this.tablesService.list(query, user);
  }

  @Get(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a table by id (inactive tables are admin-only)' })
  @ApiOkResponse({ type: TableResponseDto })
  @ApiNotFoundResponse()
  getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Table> {
    return this.tablesService.getById(id, user);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a table (admin)' })
  @ApiCreatedResponse({ type: TableResponseDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse()
  @ApiForbiddenResponse()
  create(@Body() dto: CreateTableDto): Promise<Table> {
    return this.tablesService.create(dto);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update a table name, capacity, area or active status (admin)',
  })
  @ApiOkResponse({ type: TableResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  @ApiForbiddenResponse()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTableDto,
  ): Promise<Table> {
    return this.tablesService.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Take a table out of service (soft delete, admin)',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse()
  @ApiForbiddenResponse()
  async deactivate(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.tablesService.deactivate(id);
  }
}
