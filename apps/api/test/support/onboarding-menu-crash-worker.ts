import { assertSandboxDatabase, SANDBOX_URL } from './sandbox-guard';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/database/prisma.service';
import { ImageStorageService } from '../../src/storage/image-storage.service';
import { OnboardingMenuImageStorage } from '../../src/platform/onboarding/onboarding-menu-image-storage';
import { OnboardingMenuImagesService } from '../../src/platform/onboarding/onboarding-menu-images.service';
import { OnboardingMenuWriterService } from '../../src/platform/onboarding/onboarding-menu-writer.service';
import { FoodImageMatchingService } from '../../src/menu/food-image-matching.service';
import { PlatformAuditService } from '../../src/platform/platform-audit.service';
import type { PlatformAdminPrincipal } from '../../src/platform/platform-auth.service';

async function main() {
  await assertSandboxDatabase();
  const input = JSON.parse(process.env.ONBOARDING_CRASH_FIXTURE!) as {
    uploadDir: string;
    caseId: string;
    provisioningKey: string;
    admin: PlatformAdminPrincipal;
    phase: 'before-commit' | 'after-commit' | 'after-link';
  };
  const prisma = new PrismaService(
    new ConfigService({ DATABASE_URL: SANDBOX_URL }),
  );
  const audit = new PlatformAuditService(prisma);
  const files = new ImageStorageService(
    new ConfigService({ UPLOAD_LOCAL_DIR: input.uploadDir }) as never,
    prisma,
  );
  const staging = new OnboardingMenuImageStorage(files);
  const images = new OnboardingMenuImagesService(
    prisma,
    audit,
    staging,
    files,
    new FoodImageMatchingService(prisma, files),
  );
  if (input.phase === 'before-commit') {
    audit.record = async () => {
      process.send?.('checkpoint');
      return new Promise<never>(() => undefined);
    };
  } else if (input.phase === 'after-commit') {
    images.finalizePublished = async () => {
      process.send?.('checkpoint');
      return new Promise<number>(() => undefined);
    };
  } else {
    const promote = staging.promote.bind(staging);
    staging.promote = async (row) => {
      await promote(row);
      process.send?.('checkpoint');
      return new Promise<string>(() => undefined);
    };
  }
  const writer = new OnboardingMenuWriterService(prisma, audit, images);
  await writer.publish(input.admin, input);
  throw new Error('Worker passed the crash checkpoint unexpectedly.');
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
