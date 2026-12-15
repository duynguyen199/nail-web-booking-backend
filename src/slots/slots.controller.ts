import { Controller, Get, Query, SetMetadata } from '@nestjs/common';
import { ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { SlotsService } from './slots.service';

@ApiTags('Slots')
@Controller('slots')
export class SlotsController {
  constructor(private readonly slotService: SlotsService) {}
  @Get()
  @SetMetadata('isPublic', true)
  @ApiQuery({ name: 'techId', required: true })
  @ApiQuery({ name: 'serviceId', required: true })
  @ApiQuery({
    name: 'date',
    required: true,
    description:
      'Technician-local calendar date, YYYY-MM-DD. A full timestamp is converted into that time zone.',
  })
  @ApiQuery({
    name: 'portfolioImageId',
    required: false,
    description:
      'Optional design. It must be linked to this technician and service.',
  })
  @ApiOkResponse({
    description:
      'Open slots for the technician user id. techId may be a user id or a profile id; the response techId is always the user id. A slot that ends exactly at closing is included. price, durationMinutes, and currency come from that technician.',
  })
  async getSlots(
    @Query('techId') techId: string,
    @Query('serviceId') serviceId: string,
    @Query('date') date: string,
    @Query('portfolioImageId') portfolioImageId?: string,
  ) {
    return this.slotService.getAvailableSlots(
      techId,
      serviceId,
      date,
      portfolioImageId,
    );
  }
}
