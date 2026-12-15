import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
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
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthenticatedRequest } from 'src/auth/authenticated-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import type { PublicUser } from 'src/auth/auth.types';
import { ImageService } from './image.service';
import {
  fileBuffer,
  imageFileInterceptor,
  ImageUploadExceptionFilter,
} from './image.upload';
import { OptionalJwtAuthGuard } from './optional-jwt.guard';

interface MaybeUserRequest extends Request {
  user?: PublicUser;
}

const imageUpload = {
  schema: {
    type: 'object',
    required: ['file'],
    properties: { file: { type: 'string', format: 'binary' } },
  },
};

@ApiTags('images')
@Controller('images')
export class ImageController {
  constructor(private readonly images: ImageService) {}

  @Post('avatar')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody(imageUpload)
  @ApiOkResponse({ description: 'Profile image uploaded or replaced' })
  @UseFilters(ImageUploadExceptionFilter)
  @UseInterceptors(imageFileInterceptor())
  uploadAvatar(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.images.uploadAvatar(req.user.id, fileBuffer(file));
  }

  @Post('cover')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody(imageUpload)
  @ApiOkResponse({ description: 'Business cover image uploaded or replaced' })
  @UseFilters(ImageUploadExceptionFilter)
  @UseInterceptors(imageFileInterceptor())
  uploadCover(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.images.uploadCover(req.user.id, fileBuffer(file));
  }

  @Post('portfolio/:designId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody(imageUpload)
  @ApiOkResponse({ description: 'Photo added to a portfolio design' })
  @UseFilters(ImageUploadExceptionFilter)
  @UseInterceptors(imageFileInterceptor())
  addPortfolioPhoto(
    @Req() req: AuthenticatedRequest,
    @Param('designId', ParseUUIDPipe) designId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.images.addPortfolioPhoto(
      req.user.id,
      designId,
      fileBuffer(file),
    );
  }

  @Post('inspiration')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody(imageUpload)
  @ApiOkResponse({ description: 'Private client inspiration image stored' })
  @UseFilters(ImageUploadExceptionFilter)
  @UseInterceptors(imageFileInterceptor())
  uploadInspiration(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.images.uploadInspiration(req.user.id, fileBuffer(file));
  }

  @Post('appointments/:appointmentId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody(imageUpload)
  @ApiOkResponse({ description: 'Private appointment reference image stored' })
  @UseFilters(ImageUploadExceptionFilter)
  @UseInterceptors(imageFileInterceptor())
  uploadAppointmentReference(
    @Req() req: AuthenticatedRequest,
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.images.uploadAppointmentReference(
      req.user.id,
      appointmentId,
      fileBuffer(file),
    );
  }

  @Post('maintenance/cleanup')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOkResponse({
    description:
      'Deletes unreferenced uploads in the managed prefixes after the grace period',
  })
  cleanup() {
    return this.images.cleanupOrphanedUploads();
  }

  @Post(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody(imageUpload)
  @ApiOkResponse({ description: 'Owned image replaced' })
  @UseFilters(ImageUploadExceptionFilter)
  @UseInterceptors(imageFileInterceptor())
  replace(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.images.replace(req.user.id, id, fileBuffer(file));
  }

  @Get(':id/content')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOkResponse({ description: 'Image bytes. Private images require access.' })
  async content(
    @Req() req: MaybeUserRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const file = await this.images.read(req.user?.id, id, 'full');
    this.send(res, file);
  }

  @Get(':id/thumbnail')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOkResponse({
    description: 'Thumbnail bytes. Private images require access.',
  })
  async thumbnail(
    @Req() req: MaybeUserRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const file = await this.images.read(req.user?.id, id, 'thumb');
    this.send(res, file);
  }

  @Get(':id')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOkResponse({
    description: 'Image metadata. Private images require access.',
  })
  metadata(
    @Req() req: MaybeUserRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.images.getMetadata(req.user?.id, id);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('access-token')
  @ApiOkResponse({ description: 'Owned image deleted' })
  remove(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.images.remove(req.user.id, id);
  }

  private send(
    res: Response,
    file: {
      contentType: string;
      body: Buffer;
      visibility: 'PUBLIC' | 'PRIVATE';
    },
  ): void {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Cache-Control',
      file.visibility === 'PUBLIC'
        ? 'public, max-age=3600'
        : 'private, no-store',
    );
    res.send(file.body);
  }
}
