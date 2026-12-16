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
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { Roles } from 'src/auth/roles.decorator';
import { RolesGuard } from 'src/auth/roles.guard';
import { AdminService } from './admin.service';
import { AdminNoteDto } from './dto/admin-note.dto';
import { AssignCategoryDto } from './dto/assign-category.dto';
import { AuditSearchQuery, ReportSearchQuery } from './dto/design-report.dto';
import {
  CategorySearchQuery,
  CreateCategoryDto,
  UpdateCategoryDto,
} from './dto/category.dto';
import { UserSearchQuery } from './dto/user-search.query';

@ApiTags('admin')
@ApiBearerAuth('access-token')
@UseGuards(RolesGuard)
@Roles('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  @ApiOkResponse({ description: 'Paginated user search for administrators' })
  searchUsers(@Query() query: UserSearchQuery) {
    return this.admin.searchUsers(query);
  }

  @Post('technicians/:id/approve')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Nail technician approved' })
  approve(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminNoteDto,
  ) {
    return this.admin.approveTechnician(req.user.id, id, dto.note);
  }

  @Post('technicians/:id/reject')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Nail technician rejected' })
  reject(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminNoteDto,
  ) {
    return this.admin.rejectTechnician(req.user.id, id, dto.note);
  }

  @Post('users/:id/suspend')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Account suspended and sessions revoked' })
  suspend(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminNoteDto,
  ) {
    return this.admin.suspendAccount(req.user.id, id, dto.note);
  }

  @Post('users/:id/reactivate')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Account reactivated' })
  reactivate(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminNoteDto,
  ) {
    return this.admin.reactivateAccount(req.user.id, id, dto.note);
  }

  @Get('service-categories')
  @ApiOkResponse({ description: 'Service categories' })
  listCategories(@Query() query: CategorySearchQuery) {
    return this.admin.listCategories(query);
  }

  @Post('service-categories')
  @ApiOkResponse({ description: 'Service category created' })
  createCategory(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.admin.createCategory(req.user.id, dto);
  }

  @Patch('service-categories/:id')
  @ApiOkResponse({ description: 'Service category updated' })
  updateCategory(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.admin.updateCategory(req.user.id, id, dto);
  }

  @Delete('service-categories/:id')
  @ApiOkResponse({ description: 'Unused service category deleted' })
  deleteCategory(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.admin.deleteCategory(req.user.id, id);
  }

  @Patch('services/:id/category')
  @ApiOkResponse({ description: 'Catalog service assigned to a category' })
  assignCategory(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignCategoryDto,
  ) {
    return this.admin.assignServiceCategory(req.user.id, id, dto.categoryId);
  }

  @Get('design-reports')
  @ApiOkResponse({
    description:
      'Reported portfolio designs. A removed design stays in the list with status REMOVED, designAvailable false, and the saved design url.',
  })
  listReports(@Query() query: ReportSearchQuery) {
    return this.admin.listReports(query);
  }

  @Post('design-reports/:id/dismiss')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Report dismissed and the design kept' })
  dismiss(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.admin.dismissReport(req.user.id, id);
  }

  @Post('design-reports/:id/remove')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Reported design removed' })
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.admin.removeReportedDesign(req.user.id, id);
  }

  @Get('audit-logs')
  @ApiOkResponse({
    description:
      'Administrative audit log. Each row includes actorId with actorUsername and actorName, and targetUserId with targetUsername and targetName when the action concerns a user.',
  })
  audit(@Query() query: AuditSearchQuery) {
    return this.admin.listAudit(query);
  }
}
