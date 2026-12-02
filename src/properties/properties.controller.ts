import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { z } from 'zod';
import { CurrentAgent, type AuthUser } from '../auth/auth.guard.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import {
  detectImageType,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_REQUEST,
} from '../common/uploads.js';
import { MatchingService } from '../matching/matching.service.js';
import { PropertiesService } from './properties.service.js';
import {
  PropertyFiltersSchema,
  PropertyInputSchema,
  PropertyPatchSchema,
  type PropertyFilters,
} from './property-filters.js';
import { tr } from '../common/i18n.js';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

@Controller('properties')
export class PropertiesController {
  constructor(
    private readonly properties: PropertiesService,
    private readonly matching: MatchingService,
  ) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(PropertyFiltersSchema))
    filters: PropertyFilters,
  ) {
    return this.properties.list(filters);
  }

  @Get('locations')
  locations() {
    return this.properties.locations();
  }

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.properties.getDetail(id);
  }

  @Get(':id/matches')
  matches(@Param('id', ParseIntPipe) id: number) {
    return this.matching.clientsForProperty(id);
  }

  @Post()
  create(
    @Body(new ZodValidationPipe(PropertyInputSchema))
    body: z.infer<typeof PropertyInputSchema>,
    @CurrentAgent() agent: AuthUser,
  ) {
    return this.properties.create(body, agent.id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(PropertyPatchSchema))
    body: z.infer<typeof PropertyPatchSchema>,
  ) {
    return this.properties.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseIntPipe) id: number, @CurrentAgent() agent: AuthUser) {
    return this.properties.remove(id, agent);
  }

  @Post(':id/images')
  @UseInterceptors(
    // Files stay in memory until their content has been checked and the
    // property is known to exist: nothing unverified ever touches the disk.
    FilesInterceptor('images', MAX_IMAGES_PER_REQUEST, {
      limits: { fileSize: MAX_IMAGE_BYTES },
      fileFilter: (_req, file, cb) =>
        IMAGE_TYPES.has(file.mimetype)
          ? cb(null, true)
          : cb(new BadRequestException(tr('Formato de imagen no admitido', 'Unsupported image format')), false),
      storage: memoryStorage(),
    }),
  )
  async uploadImages(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    if (!files?.length) throw new BadRequestException(tr('No se recibieron imágenes', 'No images received'));
    const images = files.map((f) => ({ data: f.buffer, type: detectImageType(f.buffer) }));
    if (images.some((i) => !i.type)) {
      throw new BadRequestException(tr('Formato de imagen no admitido', 'Unsupported image format'));
    }
    return this.properties.addImages(
      id,
      images.map((i) => ({ data: i.data, type: i.type! })),
    );
  }
}
