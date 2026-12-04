import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { MAX_IMAGE_BYTES } from '../../storage/image-storage.service';
import type { UploadedImageFile } from '../../storage/uploaded-image-file';
import {
  PlatformAuthGuard,
  PlatformCsrfGuard,
  type PlatformRequest,
} from '../platform-guards';
import { unwrap } from './onboarding-cases.controller';
import { OnboardingCasesService } from './onboarding-cases.service';
import { OnboardingMenuImagesService } from './onboarding-menu-images.service';

/** Recovery of an unavailable staged image after the menu was published (explicit operator decision). */
class ResolveImageBody {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;

  @IsIn(['OMIT', 'REPLACE'])
  action!: 'OMIT' | 'REPLACE';

  @IsOptional()
  @IsUUID()
  replacementImageId?: string;
}

class SuggestionRowDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/)
  rowId!: string;

  @IsIn(['PRODUCT', 'CATEGORY'])
  kind!: 'PRODUCT' | 'CATEGORY';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  names!: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  descriptions?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  categoryNames?: string[];
}

class SuggestionsBody {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SuggestionRowDto)
  rows!: SuggestionRowDto[];
}

class LibraryQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  query?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(48)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100_000)
  offset?: number;
}

/**
 * Menu workspace images of an onboarding case (`/api/v1/platform/onboarding-cases/:caseId/menu-images`):
 * staged operator uploads, case-scoped food library suggestions and browsing. Platform session + Origin only.
 */
@Controller('platform/onboarding-cases/:caseId/menu-images')
@UseGuards(PlatformCsrfGuard, PlatformAuthGuard)
export class OnboardingMenuImagesController {
  constructor(
    private readonly images: OnboardingMenuImagesService,
    private readonly cases: OnboardingCasesService,
  ) {}

  @Get()
  async list(@Param('caseId') caseId: string) {
    return { data: await this.images.list(caseId) };
  }

  @Post()
  @UseInterceptors(
    FileInterceptor('image', { limits: { fileSize: MAX_IMAGE_BYTES * 2 } }),
  )
  async upload(
    @Param('caseId') caseId: string,
    @UploadedFile() file: UploadedImageFile | undefined,
    @Req() request: PlatformRequest,
  ) {
    return {
      data: await this.images.stage(request.platformAdmin, caseId, file),
    };
  }

  @Post('suggestions')
  @HttpCode(HttpStatus.OK)
  async suggestions(
    @Param('caseId') caseId: string,
    @Body() body: SuggestionsBody,
  ) {
    await this.images.requireWorkspace(caseId);
    return { data: await this.images.suggestions(body.rows) };
  }

  @Get('library')
  async library(@Param('caseId') caseId: string, @Query() query: LibraryQuery) {
    await this.images.requireWorkspace(caseId);
    return {
      data: await this.images.browseLibrary({
        query: query.query,
        limit: query.limit ?? 24,
        offset: query.offset ?? 0,
      }),
    };
  }

  @Get(':imageId/preview')
  async preview(
    @Param('caseId') caseId: string,
    @Param('imageId') imageId: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.images.preview(caseId, imageId);
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('Content-Length', String(file.buffer.length));
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(file.buffer);
  }

  @Post(':imageId/resolve')
  @HttpCode(HttpStatus.OK)
  async resolve(
    @Param('caseId') caseId: string,
    @Param('imageId') imageId: string,
    @Body() body: ResolveImageBody,
    @Req() request: PlatformRequest,
  ) {
    const outcome = await this.images.resolveUnavailable(
      request.platformAdmin,
      caseId,
      imageId,
      body,
    );
    return unwrap(
      outcome.outcome === 'ok' ? await this.cases.get(caseId) : outcome,
    );
  }

  @Delete(':imageId')
  async remove(
    @Param('caseId') caseId: string,
    @Param('imageId') imageId: string,
    @Req() request: PlatformRequest,
  ) {
    await this.images.remove(request.platformAdmin, caseId, imageId);
    return { data: { removed: true } };
  }
}
