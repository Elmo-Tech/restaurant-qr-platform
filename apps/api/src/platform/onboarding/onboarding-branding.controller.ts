import {
  BadRequestException,
  Body,
  CallHandler,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
  Param,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';
import type { Response } from 'express';
import { catchError, throwError, type Observable } from 'rxjs';
import type { UploadedImageFile } from '../../storage/uploaded-image-file';
import {
  PlatformAuthGuard,
  PlatformCsrfGuard,
  type PlatformRequest,
} from '../platform-guards';
import {
  BRANDING_ERROR,
  BRANDING_PARSER_LIMIT_BYTES,
  brandingKindFromParam,
  extensionForMime,
  type BrandingKind,
} from './onboarding-branding';
import { OnboardingBrandingService } from './onboarding-branding.service';
import { unwrap } from './onboarding-cases.controller';
import type { OnboardingCaseView } from './onboarding-cases.service';

class BrandingRevisionBody {
  // Multipart fields arrive as strings.
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

function stable(
  code: string,
  message: string,
  status = HttpStatus.BAD_REQUEST,
) {
  return new HttpException({ error: { code, message } }, status);
}

/** The upload parser's own refusals become the stable Staff image errors instead of raw framework exceptions. */
@Injectable()
class BrandingUploadErrorsInterceptor implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next.handle().pipe(
      catchError((error: unknown) => {
        const body =
          error instanceof HttpException ? error.getResponse() : undefined;
        const fromParser =
          typeof body === 'object' &&
          body !== null &&
          typeof (body as { error?: unknown }).error === 'string';
        if (fromParser && error instanceof PayloadTooLargeException)
          return throwError(() =>
            stable('IMAGE_TOO_LARGE', 'Image must be 5 MB or smaller.'),
          );
        if (fromParser && error instanceof BadRequestException)
          return throwError(() =>
            stable('IMAGE_REQUIRED', 'Upload one image file.'),
          );
        return throwError(() => error);
      }),
    );
  }
}

function kindOf(param: string): BrandingKind {
  const kind = brandingKindFromParam(param);
  if (!kind)
    throw stable(
      BRANDING_ERROR.notFound,
      'There is no branding image of this kind on the case.',
      HttpStatus.NOT_FOUND,
    );
  return kind;
}

/**
 * Onboarding branding (logo / cover) under `/api/v1/platform/onboarding-cases/:caseId/branding/:kind` where `kind`
 * is `logo` or `cover`. Same guards, revision and audit rules as the case controller. No client path or URL is ever
 * accepted: the only input is the image bytes (multipart field `image`) and the case revision.
 */
@Controller('platform/onboarding-cases')
@UseGuards(PlatformCsrfGuard)
export class OnboardingBrandingController {
  constructor(private readonly branding: OnboardingBrandingService) {}

  @Post(':caseId/branding/:kind')
  @HttpCode(HttpStatus.OK)
  @UseGuards(PlatformAuthGuard)
  @UseInterceptors(
    BrandingUploadErrorsInterceptor,
    FileInterceptor('image', {
      limits: {
        fileSize: BRANDING_PARSER_LIMIT_BYTES,
        files: 1,
        fields: 1,
        fieldSize: 32,
      },
    }),
  )
  async upload(
    @Param('caseId') caseId: string,
    @Param('kind') kind: string,
    @Body() body: BrandingRevisionBody,
    @UploadedFile() file: UploadedImageFile | undefined,
    @Req() request: PlatformRequest,
  ): Promise<{ data: OnboardingCaseView }> {
    return unwrap(
      await this.branding.stage(
        request.platformAdmin,
        caseId,
        kindOf(kind),
        body.revision,
        file,
      ),
    );
  }

  @Delete(':caseId/branding/:kind')
  @HttpCode(HttpStatus.OK)
  @UseGuards(PlatformAuthGuard)
  async remove(
    @Param('caseId') caseId: string,
    @Param('kind') kind: string,
    @Body() body: BrandingRevisionBody,
    @Req() request: PlatformRequest,
  ): Promise<{ data: OnboardingCaseView }> {
    return unwrap(
      await this.branding.remove(
        request.platformAdmin,
        caseId,
        kindOf(kind),
        body.revision,
      ),
    );
  }

  /** Authenticated, Platform-only bytes for the console preview. There is no public URL for a staged asset. */
  @Get(':caseId/branding/:kind/preview')
  @UseGuards(PlatformAuthGuard)
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  async preview(
    @Param('caseId') caseId: string,
    @Param('kind') kind: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const asset = await this.branding.preview(caseId, kindOf(kind));
    response.setHeader(
      'Content-Disposition',
      `inline; filename="${kind}.${extensionForMime(asset.contentType) ?? 'bin'}"`,
    );
    return new StreamableFile(asset.buffer, {
      type: asset.contentType,
      length: asset.buffer.length,
    });
  }
}
