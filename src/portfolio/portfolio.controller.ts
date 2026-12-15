import { Roles } from 'src/auth/roles.decorator';
import { PortfolioService } from './portfolio.service';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Req,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { RolesGuard } from 'src/auth/roles.guard';
import { LinkPortfolioServiceDto } from './dto/link-portfolio-service.dto';
@Controller('portfolio')
export class PortfolioController {
  constructor(private portService: PortfolioService) {}

  @Post(':id/portfolio')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload image to portfolio' })
  @UseInterceptors(FileInterceptor('file'))
  async uploadPortfolio(
    @UploadedFile() file: Express.Multer.File,
    @Param('id') id: string,
  ) {
    return this.portService.uploadPortfolio(file, id);
  }

  @Get(':id/portfolio')
  @ApiOperation({
    summary: 'Public portfolio for a nail tech, including each design’s price',
  })
  @ApiOkResponse({
    description:
      'Designs newest first. service is null when the design has no technician price.',
  })
  async getPortfolio(@Param('id') id: string) {
    return this.portService.getPortfolioByTechId(id);
  }

  @Patch('designs/:designId/service')
  @UseGuards(RolesGuard)
  @Roles('NAIL_TECH', 'ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Link a design to this technician’s service, or clear the price',
  })
  @ApiBody({ type: LinkPortfolioServiceDto })
  async linkDesign(
    @Req() req: { user: { id: string; role: string } },
    @Param('designId', ParseUUIDPipe) designId: string,
    @Body() body: LinkPortfolioServiceDto,
  ) {
    return this.portService.linkDesign(
      req.user,
      designId,
      body.technicianServiceId,
    );
  }
}
