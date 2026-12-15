import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { AdminService } from './admin.service';
import { CreateDesignReportDto } from './dto/design-report.dto';

@ApiTags('design-reports')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('design-reports')
export class DesignReportController {
  constructor(private readonly admin: AdminService) {}

  @Post()
  @ApiOkResponse({ description: 'Portfolio design reported for review' })
  report(@Req() req: AuthenticatedRequest, @Body() dto: CreateDesignReportDto) {
    return this.admin.reportDesign(req.user.id, dto.designId, dto.reason);
  }
}
