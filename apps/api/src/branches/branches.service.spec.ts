import {
  BranchesService,
  type ActivatedBranch,
  type ActivateBranchInput,
  type AuthorizedBranchScope,
  type BranchListItem,
  type CreateBranchInput,
  type CreatedBranch,
  type UpdateBranchInput,
  type UpdatedBranch,
} from './branches.service';

interface FindManyBranchArgs {
  where: Record<string, unknown>;
  orderBy: Record<string, unknown>;
  select: Record<string, unknown>;
}

interface FindManyAssignmentArgs {
  where: Record<string, unknown>;
  orderBy: Record<string, unknown>;
  select: Record<string, unknown>;
}

interface CreateBranchArgs {
  data: Record<string, unknown>;
  select: Record<string, unknown>;
}

interface UpdateBranchArgs {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
  select: Record<string, unknown>;
}

/** What Prisma returns: the stored columns, before the service adds the effective `whatsappRouting`. */
type Stored<T> = Omit<T, 'whatsappRouting'>;

type BranchUpdateResult = ActivatedBranch | Stored<UpdatedBranch>;

/** The Restaurant in these tests has its own WhatsApp number; a Branch without an override uses it. */
const RESTAURANT_NUMBER = '+201000000000';
const RESTAURANT_ROUTING = {
  override: null,
  restaurantNumber: RESTAURANT_NUMBER,
  effectiveNumber: RESTAURANT_NUMBER,
  source: 'RESTAURANT',
  matchesRestaurantNumber: true,
  tracking: 'RESTAURANT_CONNECTION',
} as const;

const ALL_BRANCHES_SCOPE: AuthorizedBranchScope = {
  restaurantId: 'restaurant-1',
  membershipId: 'membership-1',
  allBranches: true,
};

const SCOPED_MEMBERSHIP_SCOPE: AuthorizedBranchScope = {
  restaurantId: 'restaurant-1',
  membershipId: 'membership-1',
  allBranches: false,
};

describe('BranchesService', () => {
  let prisma: {
    branch: {
      findMany: jest.Mock<Promise<Stored<BranchListItem>[]>, [FindManyBranchArgs]>;
    };
    restaurantMembershipBranch: {
      findMany: jest.Mock<
        Promise<{ branch: Stored<BranchListItem> }[]>,
        [FindManyAssignmentArgs]
      >;
    };
  } & {
    branch: {
      findMany: jest.Mock<Promise<Stored<BranchListItem>[]>, [FindManyBranchArgs]>;
      create: jest.Mock<Promise<Stored<CreatedBranch>>, [CreateBranchArgs]>;
      update: jest.Mock<Promise<BranchUpdateResult>, [UpdateBranchArgs]>;
    };
    restaurant: { findUniqueOrThrow: jest.Mock; findUnique: jest.Mock };
    $queryRaw: jest.Mock<Promise<unknown>, [string[], ...unknown[]]>;
    branchTranslation: { upsert: jest.Mock; deleteMany: jest.Mock };
    $transaction: jest.Mock;
  };

  const TRANSLATIONS_SELECT = {
    select: { locale: true, name: true },
    orderBy: { locale: 'asc' },
  };
  let service: BranchesService;

  const CREATE_INPUT: CreateBranchInput = {
    restaurantId: 'restaurant-1',
    name: 'Maadi',
    timezone: 'Africa/Cairo',
    phone: null,
    address: null,
    whatsappNumber: null,
  };

  const ACTIVATE_INPUT: ActivateBranchInput = { branchId: 'branch-1' };

  const UPDATED_BRANCH: Stored<UpdatedBranch> = {
    id: 'branch-1',
    name: 'Maadi',
    translations: [{ locale: 'en', name: 'Maadi' }],
    status: 'ACTIVE',
    timezone: 'Africa/Cairo',
    phone: null,
    address: null,
    whatsappNumber: null,
  };

  beforeEach(() => {
    prisma = {
      branch: {
        findMany: jest
          .fn<Promise<Stored<BranchListItem>[]>, [FindManyBranchArgs]>()
          .mockResolvedValue([]),
        create: jest
          .fn<Promise<Stored<CreatedBranch>>, [CreateBranchArgs]>()
          .mockResolvedValue({
            id: 'new-branch-id',
            name: 'Maadi',
            translations: [{ locale: 'en', name: 'Maadi' }],
            status: 'INACTIVE',
            timezone: 'Africa/Cairo',
            phone: null,
            address: null,
            whatsappNumber: null,
          }),
        update: jest
          .fn<Promise<BranchUpdateResult>, [UpdateBranchArgs]>()
          .mockResolvedValue({ id: 'branch-1', status: 'ACTIVE' }),
      },
      restaurantMembershipBranch: {
        findMany: jest
          .fn<Promise<{ branch: Stored<BranchListItem> }[]>, [FindManyAssignmentArgs]>()
          .mockResolvedValue([]),
      },
      restaurant: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ defaultLocale: 'en' }),
        findUnique: jest.fn().mockResolvedValue({ whatsappNumber: RESTAURANT_NUMBER }),
      },
      branchTranslation: {
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $queryRaw: jest.fn(),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(
      (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
    );
    service = new BranchesService(prisma as never);
  });

  describe('allBranches = true', () => {
    it('queries branch.findMany scoped to restaurantId', async () => {
      await service.listBranches(ALL_BRANCHES_SCOPE);

      expect(prisma.branch.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { restaurantId: 'restaurant-1' } }),
      );
      expect(prisma.restaurantMembershipBranch.findMany).not.toHaveBeenCalled();
    });

    it('selects only id, name, translations, status, timezone, phone and address, ordered by id ascending', async () => {
      await service.listBranches(ALL_BRANCHES_SCOPE);

      const args = prisma.branch.findMany.mock.calls[0][0];
      expect(args.select).toEqual({
        id: true,
        name: true,
        status: true,
        timezone: true,
        phone: true,
        address: true,
        whatsappNumber: true,
        translations: TRANSLATIONS_SELECT,
      });
      expect(args.orderBy).toEqual({ id: 'asc' });
    });

    it('does not filter by status -- INACTIVE Branches are included', async () => {
      await service.listBranches(ALL_BRANCHES_SCOPE);

      const args = prisma.branch.findMany.mock.calls[0][0];
      expect(args.where).not.toHaveProperty('status');
    });

    it('returns what Prisma resolves plus each Branch effective WhatsApp routing', async () => {
      const rows: Stored<BranchListItem>[] = [
        { id: 'b1', name: 'Maadi', translations: [], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null },
        { id: 'b2', name: 'Nasr City', translations: [], status: 'INACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null },
      ];
      prisma.branch.findMany.mockResolvedValue(rows);

      const result = await service.listBranches(ALL_BRANCHES_SCOPE);

      expect(result).toEqual(
        rows.map((row) => ({ ...row, whatsappRouting: RESTAURANT_ROUTING })),
      );
    });
  });

  describe('allBranches = false', () => {
    it('queries restaurantMembershipBranch.findMany, not branch.findMany', async () => {
      await service.listBranches(SCOPED_MEMBERSHIP_SCOPE);

      expect(prisma.restaurantMembershipBranch.findMany).toHaveBeenCalled();
      expect(prisma.branch.findMany).not.toHaveBeenCalled();
    });

    it('scopes by BOTH restaurantMembershipId AND branch.restaurantId (AUTH_TENANCY_SPEC.md #61A)', async () => {
      await service.listBranches(SCOPED_MEMBERSHIP_SCOPE);

      const args = prisma.restaurantMembershipBranch.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        restaurantMembershipId: 'membership-1',
        branch: { restaurantId: 'restaurant-1' },
      });
    });

    it('selects only the nested branch id/name/status/timezone/phone/address', async () => {
      await service.listBranches(SCOPED_MEMBERSHIP_SCOPE);

      const args = prisma.restaurantMembershipBranch.findMany.mock.calls[0][0];
      expect(args.select).toEqual({
        branch: {
          select: {
            id: true,
            name: true,
            status: true,
            timezone: true,
            phone: true,
            address: true,
            whatsappNumber: true,
            translations: TRANSLATIONS_SELECT,
          },
        },
      });
    });

    it('maps assignment rows to their branch objects', async () => {
      prisma.restaurantMembershipBranch.findMany.mockResolvedValue([
        { branch: { id: 'b1', name: 'Maadi', translations: [], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null } },
        { branch: { id: 'b2', name: 'Nasr City', translations: [], status: 'INACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null } },
      ]);

      const result = await service.listBranches(SCOPED_MEMBERSHIP_SCOPE);

      expect(result).toEqual([
        { id: 'b1', name: 'Maadi', translations: [], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null, whatsappRouting: RESTAURANT_ROUTING },
        { id: 'b2', name: 'Nasr City', translations: [], status: 'INACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null, whatsappRouting: RESTAURANT_ROUTING },
      ]);
    });

    it('zero assignments -> empty array, never falls back to all Restaurant Branches', async () => {
      prisma.restaurantMembershipBranch.findMany.mockResolvedValue([]);

      const result = await service.listBranches(SCOPED_MEMBERSHIP_SCOPE);

      expect(result).toEqual([]);
      expect(prisma.branch.findMany).not.toHaveBeenCalled();
    });
  });

  describe('createBranch', () => {
    it('persists restaurantId from the input, not any other source', async () => {
      await service.createBranch(CREATE_INPUT);

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.data.restaurantId).toBe('restaurant-1');
    });

    it('always persists status INACTIVE regardless of input', async () => {
      await service.createBranch(CREATE_INPUT);

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.data.status).toBe('INACTIVE');
    });

    it('generates a publicId with the branch-<UUID> shape', async () => {
      await service.createBranch(CREATE_INPUT);

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.data.publicId).toMatch(/^branch-[0-9a-f-]{36}$/i);
    });

    it('publicId is independent from Branch.id -- never derived from it', async () => {
      await service.createBranch(CREATE_INPUT);

      const args = prisma.branch.create.mock.calls[0][0];
      // Nothing in the created data ties publicId's value to any id field --
      // it is generated standalone before the row exists.
      expect(args.data.publicId).not.toContain('new-branch-id');
    });

    it('persists name, timezone, phone, and address exactly as given', async () => {
      await service.createBranch({
        restaurantId: 'restaurant-1',
        name: 'Nasr City',
        timezone: 'Africa/Cairo',
        phone: '+20 100 000 0000',
        address: '1 Nile Street',
      });

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.data.name).toBe('Nasr City');
      expect(args.data.timezone).toBe('Africa/Cairo');
      expect(args.data.phone).toBe('+20 100 000 0000');
      expect(args.data.address).toBe('1 Nile Street');
    });

    it('persists null phone/address as null, not undefined or empty string', async () => {
      await service.createBranch(CREATE_INPUT);

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.data.phone).toBeNull();
      expect(args.data.address).toBeNull();
    });

    it('builds the Prisma data object with exactly the expected keys -- never a spread of the input', async () => {
      await service.createBranch(CREATE_INPUT);

      const args = prisma.branch.create.mock.calls[0][0];
      expect(Object.keys(args.data).sort()).toEqual(
        [
          'address',
          'name',
          'phone',
          'publicId',
          'restaurantId',
          'status',
          'timezone',
          'translations',
          'whatsappNumber',
        ].sort(),
      );
    });

    it('selects only the safe response fields -- never restaurantId, publicId, createdAt, or updatedAt', async () => {
      await service.createBranch(CREATE_INPUT);

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.select).toEqual({
        id: true,
        name: true,
        translations: TRANSLATIONS_SELECT,
        status: true,
        timezone: true,
        phone: true,
        address: true,
        whatsappNumber: true,
      });
    });

    it('returns what Prisma resolves plus the effective WhatsApp routing', async () => {
      const created: Stored<CreatedBranch> = {
        id: 'b1',
        name: 'Maadi',
        translations: [{ locale: 'en', name: 'Maadi' }],
        status: 'INACTIVE',
        timezone: 'Africa/Cairo',
        phone: null,
        address: null,
        whatsappNumber: null,
      };
      prisma.branch.create.mockResolvedValue(created);

      const result = await service.createBranch(CREATE_INPUT);

      expect(result).toEqual({
        outcome: 'created',
        data: { ...created, whatsappRouting: RESTAURANT_ROUTING },
      });
    });

    it('writes the default-locale row from name and keeps other locales from translations', async () => {
      await service.createBranch({
        ...CREATE_INPUT,
        name: 'Maadi',
        translations: [{ locale: 'ar', name: 'المعادي' }],
      });

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.data.name).toBe('Maadi');
      expect(args.data.translations).toEqual({
        create: [
          { locale: 'ar', name: 'المعادي' },
          { locale: 'en', name: 'Maadi' },
        ],
      });
    });

    it('the default-locale translation is authoritative for the legacy name', async () => {
      await service.createBranch({
        ...CREATE_INPUT,
        name: 'ignored',
        translations: [{ locale: 'en', name: 'Maadi Branch' }],
      });

      const args = prisma.branch.create.mock.calls[0][0];
      expect(args.data.name).toBe('Maadi Branch');
    });

    it('refuses a blank default-locale translation and creates nothing', async () => {
      const result = await service.createBranch({
        ...CREATE_INPUT,
        translations: [{ locale: 'en', name: '' }],
      });

      expect(result).toEqual({ outcome: 'defaultNameRequired' });
      expect(prisma.branch.create).not.toHaveBeenCalled();
    });
  });

  describe('activateBranch', () => {
    it('A. sets the exact target Branch status to ACTIVE', async () => {
      await service.activateBranch(ACTIVATE_INPUT);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: 'branch-1' });
      expect(args.data).toEqual({ status: 'ACTIVE' });
    });

    it('B. selects/returns exactly id and status', async () => {
      await service.activateBranch(ACTIVATE_INPUT);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.select).toEqual({ id: true, status: true });
    });

    it('B. returns whatever Prisma resolves, unmodified', async () => {
      const activated: ActivatedBranch = { id: 'branch-1', status: 'ACTIVE' };
      prisma.branch.update.mockResolvedValue(activated);

      const result = await service.activateBranch(ACTIVATE_INPUT);

      expect(result).toEqual(activated);
    });

    it('C. an already-ACTIVE target may be activated again successfully', async () => {
      prisma.branch.update.mockResolvedValue({
        id: 'branch-1',
        status: 'ACTIVE',
      });

      await expect(service.activateBranch(ACTIVATE_INPUT)).resolves.toEqual({
        id: 'branch-1',
        status: 'ACTIVE',
      });
    });

    it('D. never touches Table or QrCode', async () => {
      const prismaWithTableQr = prisma as unknown as {
        table?: unknown;
        qrCode?: unknown;
      };

      await service.activateBranch(ACTIVATE_INPUT);

      expect(prismaWithTableQr.table).toBeUndefined();
      expect(prismaWithTableQr.qrCode).toBeUndefined();
    });

    it('E. the persisted status is always the literal ACTIVE, never taken from input', async () => {
      // ActivateBranchInput has no status field at all -- there is nothing
      // for the service to read even if it wanted to. Asserting the data
      // object's only key is `status: 'ACTIVE'` proves it is server-derived.
      await service.activateBranch(ACTIVATE_INPUT);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(Object.keys(args.data)).toEqual(['status']);
      expect(args.data.status).toBe('ACTIVE');
    });

    it('F. performs no Membership/authorization query', async () => {
      await service.activateBranch(ACTIVATE_INPUT);

      expect(prisma.restaurantMembershipBranch.findMany).not.toHaveBeenCalled();
    });
  });

  describe('deactivateBranch', () => {
    it('A. sets the exact target Branch status to INACTIVE', async () => {
      await service.deactivateBranch(ACTIVATE_INPUT);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: 'branch-1' });
      expect(args.data).toEqual({ status: 'INACTIVE' });
    });

    it('B. selects/returns exactly id and status', async () => {
      await service.deactivateBranch(ACTIVATE_INPUT);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.select).toEqual({ id: true, status: true });
    });

    it('C. an already-INACTIVE target may be deactivated again successfully (idempotent)', async () => {
      prisma.branch.update.mockResolvedValue({ id: 'branch-1', status: 'INACTIVE' });

      await expect(service.deactivateBranch(ACTIVATE_INPUT)).resolves.toEqual({
        id: 'branch-1',
        status: 'INACTIVE',
      });
    });

    it('D. never touches Table, QrCode, DeliveryZone, or RestaurantMembershipBranch -- historical references stay valid', async () => {
      const prismaWithOthers = prisma as unknown as {
        table?: unknown;
        qrCode?: unknown;
        deliveryZone?: unknown;
      };

      await service.deactivateBranch(ACTIVATE_INPUT);

      expect(prismaWithOthers.table).toBeUndefined();
      expect(prismaWithOthers.qrCode).toBeUndefined();
      expect(prismaWithOthers.deliveryZone).toBeUndefined();
      expect(prisma.restaurantMembershipBranch.findMany).not.toHaveBeenCalled();
      expect(
        (prisma.restaurantMembershipBranch as unknown as { update?: unknown }).update,
      ).toBeUndefined();
    });

    it('E. the persisted status is always the literal INACTIVE, never taken from input', async () => {
      await service.deactivateBranch(ACTIVATE_INPUT);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(Object.keys(args.data)).toEqual(['status']);
      expect(args.data.status).toBe('INACTIVE');
    });
  });

  describe('updateBranch', () => {
    beforeEach(() => {
      prisma.branch.update.mockResolvedValue(UPDATED_BRANCH);
    });

    it('A. persists a supplied name', async () => {
      const input: UpdateBranchInput = {
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Nasr City',
      };

      await service.updateBranch(input);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: 'branch-1' });
      expect(args.data.name).toBe('Nasr City');
    });

    it('B. persists a supplied timezone', async () => {
      const input: UpdateBranchInput = {
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        timezone: 'Africa/Cairo',
      };

      await service.updateBranch(input);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.data.timezone).toBe('Africa/Cairo');
    });

    it('C. phone: null clears phone', async () => {
      const input: UpdateBranchInput = {
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        phone: null,
      };

      await service.updateBranch(input);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.data).toHaveProperty('phone', null);
    });

    it('D. address: null clears address', async () => {
      const input: UpdateBranchInput = {
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        address: null,
      };

      await service.updateBranch(input);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.data).toHaveProperty('address', null);
    });

    it('E. omitted fields are not present in the Prisma update data', async () => {
      const input: UpdateBranchInput = {
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Nasr City',
      };

      await service.updateBranch(input);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(Object.keys(args.data)).toEqual(['name']);
    });

    it('F. status is never present in the Prisma update data', async () => {
      const input: UpdateBranchInput = {
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Nasr City',
        timezone: 'Africa/Cairo',
        phone: null,
        address: null,
      };

      await service.updateBranch(input);

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.data).not.toHaveProperty('status');
    });

    it('G. selects exactly id, name, status, timezone, phone, address, whatsappNumber', async () => {
      await service.updateBranch({ restaurantId: 'restaurant-1', branchId: 'branch-1' });

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.select).toEqual({
        id: true,
        name: true,
        translations: TRANSLATIONS_SELECT,
        status: true,
        timezone: true,
        phone: true,
        address: true,
        whatsappNumber: true,
      });
    });

    it('H. an empty update (all fields omitted) still succeeds with an empty data object', async () => {
      const result = await service.updateBranch({ restaurantId: 'restaurant-1', branchId: 'branch-1' });

      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.data).toEqual({});
      expect(result).toEqual({
        outcome: 'updated',
        data: { ...UPDATED_BRANCH, whatsappRouting: RESTAURANT_ROUTING },
      });
    });

    it('I. performs no Membership/authorization query', async () => {
      await service.updateBranch({
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Nasr City',
      });

      expect(prisma.restaurantMembershipBranch.findMany).not.toHaveBeenCalled();
    });

    it('J. never touches Table or QrCode', async () => {
      const prismaWithTableQr = prisma as unknown as {
        table?: unknown;
        qrCode?: unknown;
      };

      await service.updateBranch({
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Nasr City',
      });

      expect(prismaWithTableQr.table).toBeUndefined();
      expect(prismaWithTableQr.qrCode).toBeUndefined();
    });

    it('returns whatever Prisma resolves, unmodified', async () => {
      prisma.branch.update.mockResolvedValue(UPDATED_BRANCH);

      const result = await service.updateBranch({
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Maadi',
      });

      expect(result).toEqual({
        outcome: 'updated',
        data: { ...UPDATED_BRANCH, whatsappRouting: RESTAURANT_ROUTING },
      });
    });

    it('K. upserts supplied locale names and keeps the default-locale row in step with name', async () => {
      await service.updateBranch({
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Maadi',
        translations: [{ locale: 'ar', name: 'المعادي' }],
      });

      const upserts = prisma.branchTranslation.upsert.mock.calls.map(
        (call: [{ where: unknown; create: { locale: string; name: string } }]) =>
          call[0].create,
      );
      expect(upserts).toEqual([
        { branchId: 'branch-1', locale: 'ar', name: 'المعادي' },
        { branchId: 'branch-1', locale: 'en', name: 'Maadi' },
      ]);
      expect(prisma.branchTranslation.deleteMany).not.toHaveBeenCalled();
    });

    it('L. an empty non-default name removes only that locale, scoped to the authorized Branch', async () => {
      await service.updateBranch({
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        translations: [{ locale: 'ar', name: '' }],
      });

      expect(prisma.branchTranslation.deleteMany).toHaveBeenCalledWith({
        where: { branchId: 'branch-1', locale: { in: ['ar'] } },
      });
      expect(prisma.branchTranslation.upsert).not.toHaveBeenCalled();
      const args = prisma.branch.update.mock.calls[0][0];
      expect(args.data).toEqual({});
    });

    it('M. a blank default-locale translation is refused and nothing is written', async () => {
      const result = await service.updateBranch({
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        translations: [{ locale: 'en', name: '' }],
      });

      expect(result).toEqual({ outcome: 'defaultNameRequired' });
      expect(prisma.branch.update).not.toHaveBeenCalled();
      expect(prisma.branchTranslation.upsert).not.toHaveBeenCalled();
    });

    it('N. reads the default locale only from the caller Restaurant', async () => {
      await service.updateBranch({
        restaurantId: 'restaurant-1',
        branchId: 'branch-1',
        name: 'Maadi',
      });

      expect(prisma.restaurant.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: 'restaurant-1' },
        select: { defaultLocale: true },
      });
    });
  });
  describe('Branch WhatsApp number (routing override)', () => {
    const CREATED_ROW = {
      id: 'b1',
      name: 'Maadi',
      translations: [{ locale: 'en', name: 'Maadi' }],
      status: 'INACTIVE' as const,
      timezone: 'Africa/Cairo',
      phone: null,
      address: null,
    };
    const UPDATE_BASE = { restaurantId: 'restaurant-1', branchId: 'branch-1' };

    /** What the locked read inside `updateBranch` returns: the stored Branch number and the Restaurant fallback. */
    function lockedUpdateState(branchNumber: string | null, restaurantNumber: string | null = RESTAURANT_NUMBER) {
      prisma.$queryRaw.mockResolvedValue([
        { branch_number: branchNumber, restaurant_number: restaurantNumber },
      ]);
    }
    /** What the locked read inside `createBranch` returns: the Restaurant fallback. */
    function lockedCreateState(restaurantNumber: string | null = RESTAURANT_NUMBER) {
      prisma.$queryRaw.mockResolvedValue([{ restaurant_number: restaurantNumber }]);
    }
    const pair = (currentNumber: string | null, nextNumber: string | null) => ({
      currentNumber,
      nextNumber,
    });

    it('creates with a confirmed, normalized international number: effective, routed and untracked', async () => {
      lockedCreateState();
      prisma.branch.create.mockResolvedValue({ ...CREATED_ROW, whatsappNumber: '+201111111111' });

      const result = await service.createBranch({
        ...CREATE_INPUT,
        whatsappNumber: '+20 (111) 111-1111',
        confirmedWhatsappDestination: pair(RESTAURANT_NUMBER, '+201111111111'),
      });

      expect(prisma.branch.create.mock.calls[0][0].data.whatsappNumber).toBe('+201111111111');
      expect(result).toMatchObject({
        outcome: 'created',
        data: {
          whatsappNumber: '+201111111111',
          whatsappRouting: {
            override: '+201111111111',
            restaurantNumber: RESTAURANT_NUMBER,
            effectiveNumber: '+201111111111',
            source: 'BRANCH',
            matchesRestaurantNumber: false,
            tracking: 'NOT_CONNECTED',
          },
        },
      });
    });

    it('creating without a number stores NULL (inherits the Restaurant number): no lock, no confirmation', async () => {
      await service.createBranch(CREATE_INPUT);
      expect(prisma.branch.create.mock.calls[0][0].data.whatsappNumber).toBeNull();
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('creating with a number that differs from the inherited one requires confirmation and writes nothing', async () => {
      lockedCreateState();
      const result = await service.createBranch({ ...CREATE_INPUT, whatsappNumber: '+201111111111' });
      expect(result).toEqual({
        outcome: 'destinationConfirmationRequired',
        current: RESTAURANT_NUMBER,
        next: '+201111111111',
      });
      expect(prisma.branch.create).not.toHaveBeenCalled();
    });

    it('creating: a confirmation for a stale fallback is refused with the fresh pair (fallback changed meanwhile)', async () => {
      // The form was confirmed against the OLD Restaurant number; the locked read sees the new one.
      lockedCreateState('+201222222222');
      const result = await service.createBranch({
        ...CREATE_INPUT,
        whatsappNumber: '+201111111111',
        confirmedWhatsappDestination: pair(RESTAURANT_NUMBER, '+201111111111'),
      });
      expect(result).toEqual({
        outcome: 'destinationConfirmationRequired',
        current: '+201222222222',
        next: '+201111111111',
      });
      expect(prisma.branch.create).not.toHaveBeenCalled();
    });

    it('creating with a number equal to the Restaurant number changes nothing and needs no confirmation', async () => {
      lockedCreateState();
      prisma.branch.create.mockResolvedValue({ ...CREATED_ROW, whatsappNumber: RESTAURANT_NUMBER });
      const result = await service.createBranch({
        ...CREATE_INPUT,
        whatsappNumber: '+20 100 000 0000',
      });
      expect(result).toMatchObject({
        outcome: 'created',
        data: {
          whatsappRouting: {
            source: 'BRANCH',
            matchesRestaurantNumber: true,
            tracking: 'RESTAURANT_CONNECTION',
          },
        },
      });
    });

    it('creating takes the check and the insert in ONE transaction, Restaurant row locked first', async () => {
      lockedCreateState();
      await service.createBranch({
        ...CREATE_INPUT,
        whatsappNumber: '+201111111111',
        confirmedWhatsappDestination: pair(RESTAURANT_NUMBER, '+201111111111'),
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.branch.create.mock.invocationCallOrder[0],
      );
      const sql = prisma.$queryRaw.mock.calls[0][0].join(' ');
      expect(sql).toMatch(/FROM restaurants/);
      expect(sql).toMatch(/FOR SHARE/);
    });

    it.each(['01012345678', '+12', 'call me', '+20 1012 abc', '+1234567890123456'])(
      'refuses the invalid number %p with the Restaurant contact rules and writes nothing',
      async (bad) => {
        expect(await service.createBranch({ ...CREATE_INPUT, whatsappNumber: bad })).toEqual({
          outcome: 'invalidWhatsappNumber',
        });
        expect(await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: bad })).toEqual({
          outcome: 'invalidWhatsappNumber',
        });
        expect(prisma.branch.create).not.toHaveBeenCalled();
        expect(prisma.branch.update).not.toHaveBeenCalled();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
      },
    );

    it('update: omitted leaves the number untouched: no lock, no confirmation', async () => {
      prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: null });
      await service.updateBranch({ ...UPDATE_BASE, name: 'Maadi' });
      expect(prisma.branch.update.mock.calls[0][0].data).not.toHaveProperty('whatsappNumber');
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    describe('changed or cleared effective destination needs explicit, pair-bound confirmation (DEC-078)', () => {
      it('setting a different number is refused without confirmation and nothing is written', async () => {
        lockedUpdateState(null);
        const result = await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: '+971 50 123 4567' });
        expect(result).toEqual({
          outcome: 'destinationConfirmationRequired',
          current: RESTAURANT_NUMBER,
          next: '+971501234567',
        });
        expect(prisma.branch.update).not.toHaveBeenCalled();
      });

      it('...and is saved when the exact current -> next pair is confirmed', async () => {
        lockedUpdateState(null);
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: '+971501234567' });
        const result = await service.updateBranch({
          ...UPDATE_BASE,
          whatsappNumber: '+971 50 123 4567',
          confirmedWhatsappDestination: pair('+20 100 000 0000', '+971 50 123 4567'),
        });
        expect(result.outcome).toBe('updated');
        expect(prisma.branch.update.mock.calls[0][0].data).toEqual({ whatsappNumber: '+971501234567' });
      });

      it('check and write share ONE transaction with the Branch and Restaurant rows locked before any write', async () => {
        lockedUpdateState(null);
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: '+971501234567' });
        await service.updateBranch({
          ...UPDATE_BASE,
          whatsappNumber: '+971501234567',
          confirmedWhatsappDestination: pair(RESTAURANT_NUMBER, '+971501234567'),
        });
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
          prisma.branch.update.mock.invocationCallOrder[0],
        );
        const sql = prisma.$queryRaw.mock.calls[0][0].join(' ');
        expect(sql).toMatch(/FOR UPDATE OF b FOR SHARE OF r/);
        expect(sql).toMatch(/b\.restaurant_id =/);
        // Both ids reach the query: a Branch of another Restaurant can never be read.
        expect(prisma.$queryRaw.mock.calls[0].slice(1)).toEqual(['branch-1', 'restaurant-1']);
      });

      it('a confirmation for a pair that no longer exists is refused with the AUTHORITATIVE pair (concurrent editor)', async () => {
        // The form confirmed "restaurant -> +9715..."; another editor meanwhile gave the Branch its own number.
        lockedUpdateState('+201333333333');
        const stale = await service.updateBranch({
          ...UPDATE_BASE,
          whatsappNumber: '+971501234567',
          confirmedWhatsappDestination: pair(RESTAURANT_NUMBER, '+971501234567'),
        });
        expect(stale).toEqual({
          outcome: 'destinationConfirmationRequired',
          current: '+201333333333',
          next: '+971501234567',
        });
        expect(prisma.branch.update).not.toHaveBeenCalled();
        // Confirming the fresh pair is what saves.
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: '+971501234567' });
        const fresh = await service.updateBranch({
          ...UPDATE_BASE,
          whatsappNumber: '+971501234567',
          confirmedWhatsappDestination: pair('+201333333333', '+971501234567'),
        });
        expect(fresh.outcome).toBe('updated');
      });

      it('a confirmation for a stale Restaurant fallback is refused (reset after the fallback changed)', async () => {
        // The form confirmed "+2011 -> restaurant +2010..."; the Restaurant number changed meanwhile.
        lockedUpdateState('+971501234567', '+201555555555');
        const result = await service.updateBranch({
          ...UPDATE_BASE,
          whatsappNumber: null,
          confirmedWhatsappDestination: pair('+971501234567', RESTAURANT_NUMBER),
        });
        expect(result).toEqual({
          outcome: 'destinationConfirmationRequired',
          current: '+971501234567',
          next: '+201555555555',
        });
        expect(prisma.branch.update).not.toHaveBeenCalled();
      });

      it('the pair is bound on BOTH sides: either side changing needs a fresh confirmation', async () => {
        lockedUpdateState(null);
        for (const wrong of [
          pair('+201999999999', '+971501234567'), // wrong current
          pair(RESTAURANT_NUMBER, '+201999999999'), // wrong next
          pair(null, '+971501234567'), // "no destination" is not the real current
          pair(RESTAURANT_NUMBER, null),
        ]) {
          const result = await service.updateBranch({
            ...UPDATE_BASE,
            whatsappNumber: '+971501234567',
            confirmedWhatsappDestination: wrong,
          });
          expect(result.outcome).toBe('destinationConfirmationRequired');
        }
        expect(prisma.branch.update).not.toHaveBeenCalled();
      });

      it('clearing an override that differs from the Restaurant number is a changed destination', async () => {
        lockedUpdateState('+971501234567');
        const result = await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: null });
        expect(result).toEqual({
          outcome: 'destinationConfirmationRequired',
          current: '+971501234567',
          next: RESTAURANT_NUMBER,
        });
        expect(prisma.branch.update).not.toHaveBeenCalled();

        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: null });
        await service.updateBranch({
          ...UPDATE_BASE,
          whatsappNumber: null,
          confirmedWhatsappDestination: pair('+971501234567', RESTAURANT_NUMBER),
        });
        expect(prisma.branch.update.mock.calls[0][0].data).toEqual({ whatsappNumber: null });
      });

      it('replacing one override with another is a change', async () => {
        lockedUpdateState('+971501234567');
        expect(
          await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: '+201111111111' }),
        ).toMatchObject({
          outcome: 'destinationConfirmationRequired',
          current: '+971501234567',
          next: '+201111111111',
        });
      });

      it('re-saving the same number (any formatting) is not a change; a supplied confirmation is ignored', async () => {
        lockedUpdateState('+971501234567');
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: '+971501234567' });
        expect(
          (await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: '+971 (50) 123-4567' })).outcome,
        ).toBe('updated');
        lockedUpdateState(null);
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: null });
        expect(
          (
            await service.updateBranch({
              ...UPDATE_BASE,
              whatsappNumber: null,
              confirmedWhatsappDestination: pair('+999', '+888'),
            })
          ).outcome,
        ).toBe('updated');
      });

      it('same-number: an override equal to the Restaurant primary number, or clearing it, changes no destination', async () => {
        lockedUpdateState(null);
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: RESTAURANT_NUMBER });
        const set = await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: '+20 100 000 0000' });
        expect(set.outcome).toBe('updated');
        expect(set).toMatchObject({
          data: { whatsappRouting: { source: 'BRANCH', matchesRestaurantNumber: true, tracking: 'RESTAURANT_CONNECTION' } },
        });
        lockedUpdateState(RESTAURANT_NUMBER);
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: null });
        expect((await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: null })).outcome).toBe(
          'updated',
        );
      });

      it('a missing Restaurant number makes any new override a change and clearing one a loss of destination', async () => {
        lockedUpdateState(null, null);
        expect(
          await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: '+971501234567' }),
        ).toEqual({ outcome: 'destinationConfirmationRequired', current: null, next: '+971501234567' });
        lockedUpdateState('+971501234567', null);
        expect(await service.updateBranch({ ...UPDATE_BASE, whatsappNumber: null })).toEqual({
          outcome: 'destinationConfirmationRequired',
          current: '+971501234567',
          next: null,
        });
        // "no destination" can itself be the confirmed side.
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: null });
        expect(
          (
            await service.updateBranch({
              ...UPDATE_BASE,
              whatsappNumber: null,
              confirmedWhatsappDestination: pair('+971501234567', null),
            })
          ).outcome,
        ).toBe('updated');
      });

      it('uses the locked Restaurant number (not a later read) for the returned routing view', async () => {
        lockedUpdateState(null, '+201444444444');
        prisma.branch.update.mockResolvedValue({ ...UPDATED_BRANCH, whatsappNumber: '+971501234567' });
        const result = await service.updateBranch({
          ...UPDATE_BASE,
          whatsappNumber: '+971501234567',
          confirmedWhatsappDestination: pair('+201444444444', '+971501234567'),
        });
        expect(result).toMatchObject({
          data: { whatsappRouting: { restaurantNumber: '+201444444444' } },
        });
        expect(prisma.restaurant.findUnique).not.toHaveBeenCalled();
      });
    });

    it('reports no destination when neither the Branch nor the Restaurant has a number', async () => {
      prisma.restaurant.findUnique.mockResolvedValue({ whatsappNumber: null });
      prisma.branch.findMany.mockResolvedValue([
        { id: 'b1', name: 'Maadi', translations: [], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null },
      ]);

      const [branch] = await service.listBranches(ALL_BRANCHES_SCOPE);

      expect(branch.whatsappRouting).toEqual({
        override: null,
        restaurantNumber: null,
        effectiveNumber: null,
        source: 'NONE',
        matchesRestaurantNumber: false,
        tracking: 'NONE',
      });
    });

    it('lists the number a Branch override shadows, and keeps scoping the Restaurant lookup to the caller', async () => {
      prisma.branch.findMany.mockResolvedValue([
        { id: 'b1', name: 'A', translations: [], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: '+201222222222' },
        { id: 'b2', name: 'B', translations: [], status: 'INACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: null },
        { id: 'b3', name: 'C', translations: [], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null, whatsappNumber: '+20 100 000 0000' },
      ]);

      const result = await service.listBranches(ALL_BRANCHES_SCOPE);

      expect(prisma.restaurant.findUnique).toHaveBeenCalledWith({
        where: { id: 'restaurant-1' },
        select: { whatsappNumber: true },
      });
      expect(
        result.map((row) => [
          row.whatsappRouting.source,
          row.whatsappRouting.effectiveNumber,
          row.whatsappRouting.matchesRestaurantNumber,
          row.whatsappRouting.tracking,
        ]),
      ).toEqual([
        ['BRANCH', '+201222222222', false, 'NOT_CONNECTED'],
        ['RESTAURANT', RESTAURANT_NUMBER, true, 'RESTAURANT_CONNECTION'],
        ['BRANCH', '+201000000000', true, 'RESTAURANT_CONNECTION'],
      ]);
    });
  });
});
