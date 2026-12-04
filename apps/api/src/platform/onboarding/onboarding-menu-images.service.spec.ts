import { OnboardingMenuImagesService } from './onboarding-menu-images.service';
import type { OnboardingMenuDraft } from './onboarding-menu';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const caseId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const image = { id, caseId, mimeType: 'image/png' };
const draft: OnboardingMenuDraft = {
  menus: [
    {
      translations: [],
      categories: [
        {
          translations: [],
          products: [
            {
              translations: [],
              price: '',
              variants: [],
              modifierGroups: [],
              image: { source: 'STAGED', imageId: id },
            },
          ],
        },
      ],
    },
  ],
};

describe('OnboardingMenuImagesService transaction boundaries', () => {
  it('checks and extends staged references through the caller transaction', async () => {
    const tx = {
      onboardingCaseMenuImage: {
        findMany: jest.fn().mockResolvedValue([{ id }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new OnboardingMenuImagesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await service.checkDraft(tx as never, caseId, draft, null, []);
    expect(tx.onboardingCaseMenuImage.findMany).toHaveBeenCalledTimes(1);
    expect(tx.onboardingCaseMenuImage.updateMany).toHaveBeenCalledTimes(1);
  });

  it('rechecks expiry and draft references under the case lock before sweeping', async () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const old = { ...image, expiresAt: new Date(0), createdAt: new Date(0) };
    const refreshed = { ...old, expiresAt: new Date(now.getTime() + 1000) };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: caseId }]),
      onboardingCase: {
        findUnique: jest.fn().mockResolvedValue({
          status: 'DRAFT',
          menuPublishedAt: null,
          menuDraft: draft,
        }),
      },
      onboardingCaseMenuImage: {
        findMany: jest.fn().mockResolvedValue([refreshed]),
        deleteMany: jest.fn(),
      },
    };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(
        async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
      ),
      onboardingCaseMenuImage: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([old])
          .mockResolvedValueOnce([{ id }]),
      },
    };
    const storage = {
      sweepPublicationReceipts: jest.fn().mockResolvedValue(undefined),
      isWritePending: jest.fn().mockResolvedValue(false),
      listFiles: jest.fn().mockResolvedValue([]),
      remove: jest.fn(),
    };
    const service = new OnboardingMenuImagesService(
      prisma as never,
      {} as never,
      storage as never,
      {} as never,
      {} as never,
    );
    expect(await service.sweep(now)).toEqual({ rows: 0, files: 0 });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.onboardingCaseMenuImage.deleteMany).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('does not delete an expired image while its upload is pending', async () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const expired = {
      ...image,
      expiresAt: new Date(0),
      createdAt: new Date(0),
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: caseId }]),
      onboardingCase: {
        findUnique: jest.fn().mockResolvedValue({
          status: 'DRAFT',
          menuPublishedAt: null,
          menuDraft: null,
        }),
      },
      onboardingCaseMenuImage: {
        findMany: jest.fn().mockResolvedValue([expired]),
        deleteMany: jest.fn(),
      },
    };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn(
        async (run: (client: typeof tx) => Promise<unknown>) => run(tx),
      ),
      onboardingCaseMenuImage: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([expired])
          .mockResolvedValueOnce([{ id }]),
      },
    };
    const storage = {
      isWritePending: jest.fn().mockResolvedValue(true),
      sweepPublicationReceipts: jest.fn().mockResolvedValue(undefined),
      listFiles: jest.fn().mockResolvedValue([]),
      remove: jest.fn(),
    };
    const service = new OnboardingMenuImagesService(
      prisma as never,
      {} as never,
      storage as never,
      {} as never,
      {} as never,
    );
    expect(await service.sweep(now)).toEqual({ rows: 0, files: 0 });
    expect(tx.onboardingCaseMenuImage.deleteMany).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('derives publication paths without exposing staged bytes', () => {
    const publicPath = jest.fn().mockReturnValue('/media/one.png');
    const service = new OnboardingMenuImagesService(
      {} as never,
      {} as never,
      { publicPath } as never,
      {} as never,
      {} as never,
    );
    expect(
      service.pathsForPublish(new Map([['one', image]]) as never).get('one'),
    ).toBe('/media/one.png');
    expect(publicPath).toHaveBeenCalledWith(id, 'image/png');
  });
});
