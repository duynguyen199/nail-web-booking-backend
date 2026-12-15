import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import type { TechnicianProfileView } from 'src/profiles/profile.types';
import { CreateNailTechProfileDto } from './dto/create-nail-tech-profile.dto';
import { NailTechProfileService } from './nail-tech-profile.service';

@Controller('nail-tech-profile')
@ApiTags('nail-tech-profile')
export class NailTechProfileController {
  constructor(
    private readonly nailTechProfileService: NailTechProfileService,
  ) {}

  @Post('create')
  @UseGuards(JwtAuthGuard)
  @ApiOkResponse({
    description:
      'Technician profile created. Picture and cover fields are URLs. Portfolio images stay on /portfolio and catalog services stay on /services.',
  })
  @ApiBody({ type: CreateNailTechProfileDto })
  @ApiBearerAuth('access-token')
  createNailTechProfile(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateNailTechProfileDto,
  ): Promise<TechnicianProfileView> {
    if (dto.userId !== req.user.id) {
      throw new ForbiddenException('You can only create your own profile');
    }
    return this.nailTechProfileService.createNailTechProfile(req.user.id, dto);
  }

  @Get()
  @ApiOkResponse({
    description: 'Approved technicians. Pending technicians are omitted.',
  })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 10 })
  @ApiQuery({ name: 'sortYearOfExp', required: false, example: 'asc' })
  @ApiQuery({ name: 'yearOfExp', required: false, example: 5 })
  getTechProfiles(
    @Query('page') page = 1,
    @Query('limit') limit = 10,
    @Query('sortYearOfExp') sortYearOfExp: 'asc' | 'desc' = 'asc',
    @Query('yearOfExp') yearOfExp?: number,
  ) {
    return this.nailTechProfileService.getAllTech(
      Number(page),
      Number(limit),
      sortYearOfExp,
      yearOfExp === undefined ? undefined : Number(yearOfExp),
    );
  }

  @Get(':id')
  @ApiOkResponse({ description: 'Public technician profile and portfolio' })
  @ApiParam({ name: 'id', format: 'uuid' })
  getTechById(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<TechnicianProfileView> {
    return this.nailTechProfileService.getTechById(id);
  }
}
