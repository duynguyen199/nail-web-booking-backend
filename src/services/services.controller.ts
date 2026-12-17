import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ServicesService } from './services.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { CreateTechnicianServiceDto } from './dto/create-technician-service.dto';
import { Roles } from 'src/auth/roles.decorator';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Service } from '../types/prisma';
import { UpdateServiceDto } from './dto/update-service.dto';
import { UpdateTechnicianServiceDto } from './dto/update-technician-service.dto';
import { RolesGuard } from 'src/auth/roles.guard';
import { AuthenticatedRequest } from 'src/auth/authenticated-request';
@ApiTags('services')
@Controller('services')
export class ServicesController {
  constructor(private readonly servicesService: ServicesService) {}
  @Post('/create')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiOkResponse({ description: 'Service created successfully.' })
  @ApiBody({ type: CreateServiceDto })
  @ApiBearerAuth('access-token')
  async create(
    @Req() req: AuthenticatedRequest,
    @Body() createServiceDto: CreateServiceDto,
  ): Promise<Service> {
    if (!req.user) throw new UnauthorizedException();
    return this.servicesService.createService(createServiceDto, req.user.id);
  }

  @Post('technician')
  @HttpCode(201)
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiBody({ type: CreateTechnicianServiceDto })
  @ApiOkResponse({
    description: 'Technician price and duration saved for a catalog service.',
  })
  async createTechnicianService(
    @Req() req: { user: { id: string; role: string } },
    @Body() dto: CreateTechnicianServiceDto,
  ) {
    return this.servicesService.createTechnicianService(req.user, dto);
  }

  @Get('technician')
  @SetMetadata('isPublic', true)
  @ApiQuery({ name: 'techId', required: true, type: String })
  @ApiOkResponse({
    description: 'Prices and durations this technician has set.',
  })
  async listTechnicianServices(
    @Query('techId', new ParseUUIDPipe()) techId: string,
  ) {
    return this.servicesService.listTechnicianServices(techId);
  }

  @Get()
  @SetMetadata('isPublic', true)
  @ApiOkResponse({
    description: 'List of services retrieved successfully.',
    schema: {
      type: 'object',
      properties: {
        data: {
          type: 'array',
          items: { $ref: '#/components/schemas/Service' },
        },
        total: { type: 'number' },
        page: { type: 'number' },
        limit: { type: 'number' },
        totalPages: { type: 'number' },
      },
    },
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number for pagination',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Number of items per page',
    example: 10,
  })
  @ApiQuery({
    name: 'sortPrice',
    required: false,
    type: String,
    description: 'Sort by price (asc or desc)',
    example: 'asc',
  })
  @ApiQuery({
    name: 'price',
    required: false,
    type: Number,
    description: 'Filter by maximum price',
    example: 100,
  })
  // @ApiBearerAuth('access-token')
  async getListService(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('sortPrice') sortPrice: 'asc' | 'desc' = 'asc',
    @Query('price') price?: number,
  ) {
    return this.servicesService.getListService(page, limit, sortPrice, price);
  }

  @Patch('technician/:id')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiBody({ type: UpdateTechnicianServiceDto })
  @ApiOkResponse({
    description:
      'Updates this technician’s price, duration, or whether the offering is active. Existing appointment prices stay as booked.',
  })
  updateTechnicianService(
    @Req() req: { user: { id: string; role: string } },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTechnicianServiceDto,
  ) {
    return this.servicesService.updateTechnicianService(req.user, id, dto);
  }

  @Delete('technician/:id')
  @HttpCode(204)
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOkResponse({
    description:
      'Removes the technician offering and unlinks designs. Booked appointment prices are not rewritten.',
  })
  removeTechnicianService(
    @Req() req: { user: { id: string; role: string } },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.servicesService.removeTechnicianService(req.user, id);
  }

  @Delete('/:id')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiOkResponse({ description: 'Service removed successfully.' })
  @ApiBearerAuth('access-token')
  async removeService(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    if (!req.user) throw new UnauthorizedException();
    return this.servicesService.removeService(id, req.user.id);
  }
  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiOkResponse({ description: 'Service updated successfully.' })
  @ApiBody({ type: UpdateServiceDto })
  @ApiBearerAuth('access-token')
  async updateService(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() serviceData: UpdateServiceDto,
  ): Promise<Service> {
    if (!req.user) throw new UnauthorizedException();
    return this.servicesService.updateService(id, serviceData, req.user.id);
  }
}
