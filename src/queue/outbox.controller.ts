import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from 'src/auth/roles.decorator';
import { RolesGuard } from 'src/auth/roles.guard';
import { JobDispatch } from './job-dispatch';

@Controller('admin/notification-outbox')
@ApiTags('notifications')
@ApiBearerAuth('access-token')
@UseGuards(RolesGuard)
@Roles('ADMIN')
export class OutboxController {
  constructor(private readonly jobs: JobDispatch) {}

  @Get()
  @ApiOperation({
    summary: 'List notification outbox rows that exhausted their retries',
  })
  list() {
    return this.jobs.listDeadLetters();
  }

  @Post(':id/replay')
  @ApiOperation({ summary: 'Replay one exhausted notification outbox row' })
  async replay(@Param('id') id: string) {
    try {
      return await this.jobs.replay(id);
    } catch (error: unknown) {
      if (
        error instanceof Error &&
        error.message === 'That outbox row cannot be replayed'
      ) {
        throw new NotFoundException(error.message);
      }
      throw new BadRequestException('That outbox row could not be replayed');
    }
  }
}
