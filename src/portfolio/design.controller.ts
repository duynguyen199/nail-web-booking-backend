import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ExploreDesignsQuery } from './dto/explore-designs.query';
import { ReorderPhotosDto } from './dto/reorder-photos.dto';
import { UpdateDesignDto } from './dto/update-design.dto';
import { PortfolioService } from './portfolio.service';

@ApiTags('designs')
@Controller('designs')
export class DesignController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get('mine')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Designs owned by the signed-in technician, including drafts',
  })
  @ApiOkResponse({
    description:
      'Draft, private, published, and archived designs. Deleted designs are omitted.',
  })
  mine(@Req() req: AuthenticatedRequest) {
    return this.portfolio.listMine(req.user);
  }

  @Get()
  @ApiOperation({
    summary: 'Public design discovery',
  })
  @ApiOkResponse({
    description:
      'Published public designs. color, shape, length, and category combine with AND. Sort is newest, oldest, price_asc, or price_desc.',
  })
  explore(@Query() query: ExploreDesignsQuery) {
    return this.portfolio.explore(query);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Update design details or visibility' })
  update(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDesignDto,
  ) {
    return this.portfolio.updateDesign(req.user, id, dto);
  }

  @Post(':id/publish')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Publish a design' })
  publish(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.portfolio.setPublication(req.user, id, 'PUBLISHED');
  }

  @Post(':id/archive')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Archive a design' })
  archive(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.portfolio.setPublication(req.user, id, 'ARCHIVED');
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Hide a design without removing appointment history',
  })
  @ApiOkResponse({
    description:
      'Soft-deletes the design. Appointment price snapshots and the design link stay in place.',
  })
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.portfolio.deleteDesign(req.user, id);
  }

  @Patch(':id/photos')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Reorder design photos and choose the cover' })
  reorder(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReorderPhotosDto,
  ) {
    return this.portfolio.reorderPhotos(
      req.user,
      id,
      dto.photoIds,
      dto.coverPhotoId,
    );
  }
}
