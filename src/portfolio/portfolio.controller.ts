import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import {
  ImageUploadExceptionFilter,
  imageFileInterceptor,
} from 'src/images/image.upload';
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
    summary: 'List portfolio designs and their photos for a technician',
  })
  getPortfolio(@Param('id', ParseUUIDPipe) id: string) {
    return this.portService.getPortfolioByTechId(id);
  }
}
