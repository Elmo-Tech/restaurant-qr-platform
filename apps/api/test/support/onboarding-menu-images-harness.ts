import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../src/database/prisma.service';
import { FoodImageMatchingService } from '../../src/menu/food-image-matching.service';
import { OnboardingMenuImageStorage } from '../../src/platform/onboarding/onboarding-menu-image-storage';
import { OnboardingMenuImagesService } from '../../src/platform/onboarding/onboarding-menu-images.service';
import type { PlatformAuditService } from '../../src/platform/platform-audit.service';
import { ImageStorageService } from '../../src/storage/image-storage.service';

/** Real image services over a disposable upload directory, for specs that build services without Nest DI. */
export function createMenuImagesHarness(
  prisma: PrismaService,
  audit: PlatformAuditService,
) {
  const uploadDir = mkdtempSync(join(tmpdir(), 'onboarding-menu-images-'));
  const files = new ImageStorageService(
    new ConfigService({ UPLOAD_LOCAL_DIR: uploadDir }) as never,
    prisma,
  );
  const staging = new OnboardingMenuImageStorage(files);
  const matching = new FoodImageMatchingService(prisma, files);
  const images = new OnboardingMenuImagesService(
    prisma,
    audit,
    staging,
    files,
    matching,
  );
  return { uploadDir, files, staging, images };
}
