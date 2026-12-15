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
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { FavoriteDesignDto } from './dto/favorite-design.dto';
import { UpdateClientProfileDto } from './dto/update-client-profile.dto';
import { UpdateTechnicianProfileDto } from './dto/update-technician-profile.dto';
import type { ClientProfileView, TechnicianProfileView } from './profile.types';
import { ProfilesService } from './profiles.service';

@ApiTags('profiles')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('me/client')
  @ApiOkResponse({ description: 'Current client profile' })
  getClient(@Req() req: AuthenticatedRequest): Promise<ClientProfileView> {
    return this.profiles.getClientProfile(req.user.id);
  }

  @Patch('me/client')
  @ApiOkResponse({ description: 'Updated client profile' })
  updateClient(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateClientProfileDto,
  ): Promise<ClientProfileView> {
    return this.profiles.updateClientProfile(req.user.id, dto);
  }

  @Post('me/client/favorites')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Design added to favorites' })
  addFavorite(
    @Req() req: AuthenticatedRequest,
    @Body() dto: FavoriteDesignDto,
  ): Promise<ClientProfileView> {
    return this.profiles.addFavoriteDesign(req.user.id, dto.designId);
  }

  @Delete('me/client/favorites/:designId')
  @ApiOkResponse({ description: 'Design removed from favorites' })
  removeFavorite(
    @Req() req: AuthenticatedRequest,
    @Param('designId', ParseUUIDPipe) designId: string,
  ): Promise<ClientProfileView> {
    return this.profiles.removeFavoriteDesign(req.user.id, designId);
  }

  @Get('me/technician')
  @ApiOkResponse({
    description:
      'Current technician profile, including portfolio designs. Catalog services stay on GET /services.',
  })
  getTechnician(
    @Req() req: AuthenticatedRequest,
  ): Promise<TechnicianProfileView> {
    return this.profiles.getMyTechnicianProfile(req.user.id);
  }

  @Patch('me/technician')
  @ApiOkResponse({
    description:
      'Updated technician profile. Picture and cover are URLs. File upload is not part of this API.',
  })
  updateTechnician(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateTechnicianProfileDto,
  ): Promise<TechnicianProfileView> {
    return this.profiles.updateMyTechnicianProfile(req.user.id, dto);
  }
}
