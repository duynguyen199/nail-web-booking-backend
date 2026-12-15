import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './authenticated-request';
import type { PublicUser } from './auth.types';
import {
  AccountStatusDto,
  RoleChangeDto,
  TechnicianStatusDto,
} from './dto/role-change.dto';
import { EmailDto } from './dto/email.dto';
import { ProvisionAdminDto } from './dto/provision-admin.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SignInDTO } from './dto/auth-sigin-credentials.dto';
import { TokenDto } from './dto/token.dto';
import { UpdateMeDto } from './dto/update-me.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiCreatedResponse({
    description: 'Account created. Verify email before sign-in.',
  })
  register(@Body() dto: RegisterDto): Promise<PublicUser> {
    return this.authService.register(dto);
  }

  @Post('signup')
  @ApiCreatedResponse({
    description:
      'Same as POST /auth/register. Public roles are CLIENT and NAIL_TECH only.',
  })
  signup(@Body() dto: RegisterDto): Promise<PublicUser> {
    return this.authService.register(dto);
  }

  @Post('verify-email')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Email verified' })
  verifyEmail(@Body() dto: TokenDto): Promise<PublicUser> {
    return this.authService.verifyEmail(dto.token);
  }

  @Post('resend-verification')
  @HttpCode(204)
  resendVerification(@Body() dto: EmailDto): Promise<void> {
    return this.authService.resendVerification(dto.email);
  }

  @Post('signin')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Signed in with username or email' })
  @ApiUnauthorizedResponse({ description: 'Wrong username or password' })
  @ApiForbiddenResponse({ description: 'Unverified or inactive account' })
  signIn(@Body() dto: SignInDTO) {
    return this.authService.signin(dto.username, dto.password);
  }

  @Post('forgot-password')
  @HttpCode(204)
  forgotPassword(@Body() dto: EmailDto): Promise<void> {
    return this.authService.forgotPassword(dto.email);
  }

  @Post('reset-password')
  @HttpCode(204)
  resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    return this.authService.resetPassword(dto.token, dto.password);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Body() dto: RefreshTokenDto): Promise<void> {
    return this.authService.logout(dto.refreshToken);
  }

  @Post('logout-all')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  logoutAll(@Req() req: AuthenticatedRequest): Promise<void> {
    return this.authService.logoutAll(req.user.id);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOkResponse({ description: 'Current user' })
  me(@Req() req: AuthenticatedRequest): PublicUser {
    return req.user;
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  updateMe(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateMeDto,
  ): Promise<PublicUser> {
    return this.authService.updateMe(req.user.id, dto);
  }

  @Post('admins')
  @ApiCreatedResponse({
    description:
      'Admin created with the server provision key. Not public registration.',
  })
  provisionAdmin(
    @Headers('x-admin-provision-key') provisionKey: string | undefined,
    @Body() dto: ProvisionAdminDto,
  ): Promise<PublicUser> {
    return this.authService.provisionAdmin(provisionKey ?? '', dto);
  }

  @Patch('users/:id/role')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth('access-token')
  setRole(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoleChangeDto,
  ): Promise<PublicUser> {
    return this.authService.setRole(req.user.id, id, dto.role);
  }

  @Patch('users/:id/technician-status')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth('access-token')
  setTechnicianStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TechnicianStatusDto,
  ): Promise<PublicUser> {
    return this.authService.setTechnicianStatus(req.user.id, id, dto.status);
  }

  @Patch('users/:id/account-status')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth('access-token')
  setAccountStatus(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccountStatusDto,
  ): Promise<PublicUser> {
    return this.authService.setAccountStatus(req.user.id, id, dto.status);
  }

  @Post('admin-only')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  @ApiBearerAuth('access-token')
  @ApiOkResponse({ description: 'Admin-only action' })
  adminOnly(@Req() req: AuthenticatedRequest) {
    return { message: 'This is an admin-only route', user: req.user };
  }
}
