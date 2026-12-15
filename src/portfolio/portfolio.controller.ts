import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import {
  ImageUploadExceptionFilter,
  imageFileInterceptor,
} from 'src/images/image.upload';
import { LinkPortfolioServiceDto } from './dto/link-portfolio-service.dto';
import { PortfolioService } from './portfolio.service';

@ApiTags('portfolio')
@Controller('portfolio')
export class PortfolioController {
  constructor(private portService: PortfolioService) {}

  @Post(':id/portfolio')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary: 'Upload a portfolio design photo for the signed-in technician',
  })
  @UseFilters(ImageUploadExceptionFilter)
  @UseInterceptors(imageFileInterceptor())
  uploadPortfolio(
    @UploadedFile() file: Express.Multer.File,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.portService.uploadPortfolio(file, id, req.user.id);
  }

  @Get(':id/portfolio')
  @ApiOperation({
    summary:
      'Public portfolio for a nail tech, including each design’s price and photos',
  })
  @ApiOkResponse({
    description:
      'Designs newest first. service is null when the design has no active technician price. photos lists the stored images for that design.',
  })
  getPortfolio(@Param('id', ParseUUIDPipe) id: string) {
    return this.portService.getPortfolioByTechId(id);
  }

  @Patch('designs/:designId/service')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Link a design to this technician’s service, or clear the price',
  })
  @ApiBody({ type: LinkPortfolioServiceDto })
  linkDesign(
    @Req() req: AuthenticatedRequest,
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
