import {
  Body,
  Controller,
  ConflictException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  ImageStorageService,
  MAX_IMAGE_BYTES,
} from '../../storage/image-storage.service';
import type { UploadedImageFile } from '../../storage/uploaded-image-file';
import { PlatformAuditService } from '../platform-audit.service';
import {
  PlatformAuthGuard,
  PlatformCsrfGuard,
  type PlatformRequest,
} from '../platform-guards';
import {
  FoodImageBatchDto,
  FoodImagePermanentDeleteDto,
  FoodImageMetadataDto,
  FoodImageTaxonomyBulkDto,
  FoodImageListQueryDto,
  FoodTagListQueryDto,
  FoodTagSuggestQueryDto,
} from './food-library.dto';
import { FoodLibraryService } from './food-library.service';
import { FoodImageTaxonomyService } from './food-image-taxonomy.service';
import { FoodImageDeletionService } from './food-image-deletion.service';
import { FoodTagDictionaryService } from './food-tag-dictionary.service';
import {
  FoodTagCatalogQueryDto,
  FoodTagWriteDto,
} from './food-tag-dictionary.dto';

/** Separate Platform session/Origin; never a Restaurant Staff or Guest endpoint. */
@Controller('platform/food-images')
@UseGuards(PlatformCsrfGuard, PlatformAuthGuard)
export class PlatformFoodImagesController {
  constructor(
    private readonly library: FoodLibraryService,
    private readonly taxonomy: FoodImageTaxonomyService,
    private readonly deletion: FoodImageDeletionService,
    private readonly storage: ImageStorageService,
    private readonly audit: PlatformAuditService,
  ) {}

  @Get()
  async list(@Query() query: FoodImageListQueryDto) {
    return { data: await this.library.list(query) };
  }

  @Get('taxonomy')
  async taxonomyCatalog() {
    return { data: await this.taxonomy.taxonomy() };
  }

  @Patch(':id/metadata')
  async saveMetadata(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FoodImageMetadataDto,
    @Req() request: PlatformRequest,
  ) {
    return {
      data: await this.taxonomy.saveMetadata(id, dto, request.platformAdmin),
    };
  }

  @Post('taxonomy-bulk-apply')
  @HttpCode(HttpStatus.OK)
  async taxonomyBulkApply(
    @Body() dto: FoodImageTaxonomyBulkDto,
    @Req() request: PlatformRequest,
  ) {
    return { data: await this.taxonomy.bulkApply(dto, request.platformAdmin) };
  }

  @Post('approve-and-publish')
  @HttpCode(HttpStatus.OK)
  async approveAndPublish(
    @Body() dto: FoodImageBatchDto,
    @Req() request: PlatformRequest,
  ) {
    return {
      data: await this.taxonomy.approveAndPublish(dto, request.platformAdmin),
    };
  }

  @Post('bulk-archive')
  @HttpCode(HttpStatus.OK)
  async bulkArchive(
    @Body() dto: FoodImageBatchDto,
    @Req() request: PlatformRequest,
  ) {
    return { data: await this.taxonomy.archive(dto, request.platformAdmin) };
  }

  @Post('bulk-restore')
  @HttpCode(HttpStatus.OK)
  async bulkRestore(
    @Body() dto: FoodImageBatchDto,
    @Req() request: PlatformRequest,
  ) {
    return { data: await this.taxonomy.restore(dto, request.platformAdmin) };
  }

  @Get('pending-deletions')
  async pendingDeletions() {
    return { data: await this.deletion.pending() };
  }

  @Post(':id/permanent-delete')
  @HttpCode(HttpStatus.OK)
  async permanentlyDelete(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FoodImagePermanentDeleteDto,
    @Req() request: PlatformRequest,
  ) {
    return {
      data: await this.deletion.remove(id, dto, request.platformAdmin),
    };
  }

  @Post(':id/retry-delete-cleanup')
  @HttpCode(HttpStatus.OK)
  async retryDeleteCleanup(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() request: PlatformRequest,
  ) {
    return { data: await this.deletion.retry(id, request.platformAdmin) };
  }

  @Get(':id/preview')
  @Header('Cache-Control', 'private, no-store')
  async preview(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Res() response: Response,
  ): Promise<void> {
    // The console's host routes /api/v1/platform to Nest, but may not route /media.
    // Stream through the authenticated platform API, never trust a client file path.
    const file = await this.library.fileForPreview(id);
    response.type(file.mimeType);
    response.sendFile(file.filename, {
      root: this.storage.getUploadDir(),
      dotfiles: 'deny',
    });
  }

  @Get(':id')
  async get(@Param('id', new ParseUUIDPipe({ version: '4' })) id: string) {
    return { data: await this.library.get(id) };
  }

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('image', { limits: { fileSize: MAX_IMAGE_BYTES * 2 } }),
  )
  async upload(
    @UploadedFile() file: UploadedImageFile | undefined,
    @Req() request: PlatformRequest,
  ) {
    const result = await this.library.upload(file);
    await this.audit.record({
      admin: request.platformAdmin,
      action: 'platform.food_image_uploaded',
      details: { imageId: result.image.id },
    });
    return { data: result };
  }

  // Internal importers can still create legacy draft proposals. HTTP callers
  // cannot bypass the revision-checked taxonomy lifecycle.
  @Post(['bulk-apply', 'publish', ':id/review', ':id/archive', ':id/restore'])
  legacyMutation(): never {
    throw new ConflictException({
      error: {
        code: 'FOOD_IMAGE_TAXONOMY_REQUIRED',
        message: 'Use the taxonomy editor and approval lifecycle.',
      },
    });
  }
}

/** Searchable central dictionary (AR/EN/IT). No restaurant can create arbitrary global tags. */
@Controller('platform/food-tags')
@UseGuards(PlatformCsrfGuard, PlatformAuthGuard)
export class PlatformFoodTagsController {
  constructor(
    private readonly library: FoodLibraryService,
    private readonly dictionary: FoodTagDictionaryService,
    private readonly audit: PlatformAuditService,
  ) {}

  @Get('catalog')
  async catalog(@Query() query: FoodTagCatalogQueryDto) {
    return { data: await this.dictionary.catalog(query) };
  }

  @Post()
  async create(@Body() dto: FoodTagWriteDto, @Req() request: PlatformRequest) {
    const created = await this.dictionary.create(dto);
    await this.audit.record({
      admin: request.platformAdmin,
      action: 'platform.food_tag_created',
      details: { tagId: created.id, code: created.code },
    });
    return { data: created };
  }

  @Patch(':id')
  async update(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() dto: FoodTagWriteDto,
    @Req() request: PlatformRequest,
  ) {
    const changed = await this.dictionary.update(id, dto);
    await this.audit.record({
      admin: request.platformAdmin,
      action: 'platform.food_tag_updated',
      details: { tagId: changed.id, code: changed.code },
    });
    return { data: changed };
  }

  @Get()
  async list(@Query() query: FoodTagListQueryDto) {
    return { data: await this.library.tags(query) };
  }

  @Get('suggest')
  async suggest(@Query() query: FoodTagSuggestQueryDto) {
    return { data: await this.library.suggestedTags(query.name) };
  }
}
