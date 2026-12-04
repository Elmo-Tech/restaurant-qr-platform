import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../database/prisma.service';
import type { PlatformAuditService } from '../platform-audit.service';
import type { PlatformAdminPrincipal } from '../platform-auth.service';
import type { OnboardingMenuImagesService } from './onboarding-menu-images.service';
import { OnboardingMenuWriterService } from './onboarding-menu-writer.service';

describe('OnboardingMenuWriterService import expiry at publication', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const caseId = randomUUID();
  const provisioningKey = randomUUID();
  const restaurantId = randomUUID();
  const packageId = randomUUID();
  const draft = {
    menus: [
      {
        translations: [{ locale: 'en', name: 'Menu' }],
        categories: [
          {
            translations: [{ locale: 'en', name: 'Category' }],
            products: [
              {
                translations: [{ locale: 'en', name: 'Product' }],
                price: '10.00',
                variants: [],
                modifierGroups: [],
              },
            ],
          },
        ],
      },
    ],
  };

  afterEach(() => jest.useRealTimers());

  it.each([
    ['draft', 'ONBOARDING_IMPORT_EXPIRED'],
    ['grant', 'ONBOARDING_IMPORT_GRANT_REQUIRED'],
    ['manual', 'published'],
  ])(
    'checks %s provenance and expiry after image resolution',
    async (expiring, code) => {
      jest.useFakeTimers().setSystemTime(now);
      const soon = new Date(now.getTime() + 1000);
      const later = new Date(now.getTime() + 60_000);
      const row = {
        id: caseId,
        provisioningKey,
        status: 'MENU_SETUP',
        mode: 'REAL',
        revision: 1,
        restaurantId,
        restaurantProvisionedAt: now,
        packageId,
        menuDraft: draft,
        menuPublishedAt: null,
        menuProvenance: expiring === 'manual' ? 'MANUAL' : 'IMPORTED',
        importReviewed: true,
        importExpiresAt: expiring === 'grant' ? later : soon,
        importGrantId: expiring === 'manual' ? null : randomUUID(),
        importGrantExpiresAt: expiring === 'grant' ? soon : later,
        importGrantRevokedAt: null,
      };
      const menuCreate = jest.fn();
      const caseUpdate = jest.fn().mockResolvedValue({ revision: 2 });
      const auditRecord = jest.fn();
      const finalize = jest.fn();
      const tx = {
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([{ id: caseId }])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ locale: 'en' }]),
        onboardingCase: {
          findUniqueOrThrow: jest.fn().mockResolvedValue(row),
          update: caseUpdate,
        },
        restaurant: {
          findUnique: jest.fn().mockResolvedValue({
            id: restaurantId,
            name: 'Restaurant',
            status: 'ACTIVE',
            isDemo: false,
            packageId,
            defaultLocale: 'en',
          }),
        },
        package: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ status: 'ACTIVE', features: [] }),
        },
        menu: { count: jest.fn().mockResolvedValue(0), createMany: menuCreate },
        menuTranslation: { createMany: jest.fn() },
        category: { createMany: jest.fn() },
        categoryTranslation: { createMany: jest.fn() },
        product: { createMany: jest.fn() },
        productTranslation: { createMany: jest.fn() },
      };
      const prisma = {
        $transaction: (callback: (arg: typeof tx) => unknown) => callback(tx),
      };
      const images = {
        resolveForPublish: jest.fn().mockImplementation(() => {
          jest.setSystemTime(soon);
          return Promise.resolve({ ok: true, staged: [], library: new Map() });
        }),
        pathsForPublish: jest.fn().mockReturnValue(new Map()),
        finalizePublished: finalize,
      };
      const writer = new OnboardingMenuWriterService(
        prisma as unknown as PrismaService,
        { record: auditRecord } as unknown as PlatformAuditService,
        images as unknown as OnboardingMenuImagesService,
      );
      const result = await writer.publish(
        { adminId: randomUUID() } as PlatformAdminPrincipal,
        { caseId, provisioningKey },
      );
      expect(images.resolveForPublish).toHaveBeenCalledTimes(1);
      if (expiring === 'manual') {
        expect(result).toEqual({ outcome: 'published' });
        expect(menuCreate).toHaveBeenCalledTimes(1);
        expect(finalize).toHaveBeenCalledTimes(1);
      } else {
        expect(result).toEqual({ outcome: 'refused', code });
        expect(menuCreate).not.toHaveBeenCalled();
        expect(caseUpdate).not.toHaveBeenCalled();
        expect(auditRecord).not.toHaveBeenCalled();
        expect(finalize).not.toHaveBeenCalled();
      }
    },
  );
});
