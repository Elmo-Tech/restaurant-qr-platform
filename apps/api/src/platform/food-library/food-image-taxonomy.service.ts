import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { ImageStorageService } from '../../storage/image-storage.service';
import { PlatformAuditService } from '../platform-audit.service';
import type { PlatformAdminPrincipal } from '../platform-auth.service';
import type {
  FoodImageBatchDto,
  FoodImageMetadataDto,
  FoodImageRevisionDto,
  FoodImageTaxonomyBulkDto,
} from './food-library.dto';
import { FOOD_IMAGE_INCLUDE, foodImageView } from './food-library.service';
import {
  foodImageChanged,
  foodImageTransaction,
} from './food-library-transaction';

type Actor = Pick<PlatformAdminPrincipal, 'adminId' | 'email'>;
type Tx = Prisma.TransactionClient;
const ROW_SELECT = {
  id: true,
  revision: true,
  name: true,
  status: true,
  categoryId: true,
  subcategoryId: true,
  taxonomyManaged: true,
  presentation: true,
  assetPath: true,
  mimeType: true,
  sizeBytes: true,
  sha256: true,
  tags: { select: { tagId: true } },
} as const;
type ImageRow = Prisma.FoodImageAssetGetPayload<{ select: typeof ROW_SELECT }>;

const bad = (code: string, message: string) =>
  new BadRequestException({ error: { code, message } });
const conflict = (code: string, message: string) =>
  new ConflictException({ error: { code, message } });
const missing = () =>
  new NotFoundException({
    error: { code: 'FOOD_IMAGE_NOT_FOUND', message: 'Image not found.' },
  });

const draftState = {
  status: 'DRAFT',
  reviewedAt: null,
  reviewedByAdminId: null,
  publishedAt: null,
} as const;
const stateCodes = ['RAW', 'COOKED', 'READY_TO_SERVE'] as const;
const optionalName = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

@Injectable()
export class FoodImageTaxonomyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly storage: ImageStorageService,
  ) {}

  /** Seeder-owned hierarchy. There are deliberately no taxonomy write routes. */
  async taxonomy() {
    return this.prisma.foodImageGroup.findMany({
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      include: {
        categories: {
          orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
          include: {
            subcategories: { orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] },
          },
        },
      },
    });
  }

  private async readBatch(
    tx: Tx,
    refs: FoodImageRevisionDto[],
  ): Promise<ImageRow[]> {
    const revisions = new Map(
      refs.map(({ id, expectedRevision }) => [id, expectedRevision]),
    );
    if (!refs.length || refs.length > 100 || revisions.size !== refs.length)
      throw bad(
        'FOOD_IMAGE_BATCH_INVALID',
        'Select up to 100 distinct images.',
      );
    const rows = await tx.foodImageAsset.findMany({
      where: { id: { in: [...revisions.keys()] } },
      select: ROW_SELECT,
      orderBy: { id: 'asc' },
    });
    if (rows.length !== refs.length) throw missing();
    if (rows.some((row) => row.revision !== revisions.get(row.id)))
      throw foodImageChanged();
    return rows;
  }

  private assertEditable(rows: ImageRow[]) {
    if (rows.some((row) => row.status === 'ARCHIVED'))
      throw conflict(
        'FOOD_IMAGE_ARCHIVED',
        'Restore archived images before editing.',
      );
  }

  private async assertClassification(
    tx: Tx,
    categoryId: string | null,
    subcategoryId: string | null,
  ) {
    if (subcategoryId && !categoryId)
      throw bad(
        'FOOD_SUBCATEGORY_INVALID',
        'Select a main category before its subcategory.',
      );
    if (
      categoryId &&
      !(await tx.foodImageCategory.findUnique({
        where: { id: categoryId },
        select: { id: true },
      }))
    )
      throw bad(
        'FOOD_CATEGORY_UNKNOWN',
        'Select a category from the library taxonomy.',
      );
    if (
      subcategoryId &&
      !(await tx.foodImageSubcategory.findFirst({
        where: { id: subcategoryId, categoryId: categoryId! },
        select: { id: true },
      }))
    )
      throw bad(
        'FOOD_SUBCATEGORY_INVALID',
        'The subcategory does not belong to the selected category.',
      );
  }

  private async assertTags(tx: Tx, tagIds: string[]) {
    if (tagIds.length > 30 || new Set(tagIds).size !== tagIds.length)
      throw bad(
        'FOOD_TAG_LIMIT',
        'Select at most 30 distinct canonical tags per image.',
      );
    if (
      tagIds.length &&
      (await tx.foodTag.count({ where: { id: { in: tagIds } } })) !==
        tagIds.length
    )
      throw bad('FOOD_TAG_UNKNOWN', 'Select known tags from the dictionary.');
  }

  private async updateRow(
    tx: Tx,
    row: ImageRow,
    data: Prisma.FoodImageAssetUncheckedUpdateManyInput,
  ) {
    const updated = await tx.foodImageAsset.updateMany({
      where: { id: row.id, revision: row.revision, status: row.status },
      data: { ...data, revision: { increment: 1 } },
    });
    if (updated.count !== 1) throw foodImageChanged();
  }

  private async replaceTags(tx: Tx, row: ImageRow, tagIds: string[]) {
    const existing = new Set(row.tags.map(({ tagId }) => tagId));
    const wanted = new Set(tagIds);
    const removed = [...existing].filter((tagId) => !wanted.has(tagId));
    const added = tagIds.filter((tagId) => !existing.has(tagId));
    if (removed.length)
      await tx.foodImageTag.deleteMany({
        where: { imageId: row.id, tagId: { in: removed } },
      });
    if (added.length)
      await tx.foodImageTag.createMany({
        data: added.map((tagId) => ({ imageId: row.id, tagId })),
      });
  }

  async saveMetadata(id: string, dto: FoodImageMetadataDto, admin: Actor) {
    const name = dto.name.trim();
    if (name.length < 2)
      throw bad('FOOD_IMAGE_NAME_REQUIRED', 'Enter a valid image name.');
    return foodImageTransaction(this.prisma, async (tx) => {
      const [row] = await this.readBatch(tx, [
        { id, expectedRevision: dto.expectedRevision },
      ]);
      this.assertEditable([row]);
      await this.assertClassification(tx, dto.categoryId, dto.subcategoryId);
      await this.assertTags(tx, dto.tagIds);
      await this.updateRow(tx, row, {
        ...draftState,
        name,
        ...(dto.nameAr !== undefined
          ? { nameAr: optionalName(dto.nameAr) }
          : {}),
        ...(dto.nameEn !== undefined
          ? { nameEn: optionalName(dto.nameEn) }
          : {}),
        ...(dto.nameIt !== undefined
          ? { nameIt: optionalName(dto.nameIt) }
          : {}),
        categoryId: dto.categoryId,
        subcategoryId: dto.subcategoryId,
        taxonomyManaged: true,
      });
      await this.replaceTags(tx, row, dto.tagIds);
      await this.audit.record(
        {
          admin,
          action: 'platform.food_image_metadata_updated',
          details: {
            imageId: id,
            categoryId: dto.categoryId,
            subcategoryId: dto.subcategoryId,
            tagCount: dto.tagIds.length,
          },
        },
        tx,
      );
      return foodImageView(
        await tx.foodImageAsset.findUniqueOrThrow({
          where: { id },
          include: FOOD_IMAGE_INCLUDE,
        }),
      );
    });
  }

  async bulkApply(dto: FoodImageTaxonomyBulkDto, admin: Actor) {
    const add = dto.addTagIds ?? [];
    const remove = new Set(dto.removeTagIds ?? []);
    if (
      dto.categoryId === undefined &&
      dto.subcategoryId === undefined &&
      !add.length &&
      !remove.size
    )
      throw bad(
        'FOOD_BULK_EMPTY',
        'Choose a category or tags before applying.',
      );
    if (dto.subcategoryId !== undefined && dto.categoryId === undefined)
      throw bad(
        'FOOD_SUBCATEGORY_INVALID',
        'Specify the category with its subcategory.',
      );
    if (add.some((id) => remove.has(id)))
      throw bad(
        'FOOD_TAG_CONFLICT',
        'A tag cannot be added and removed in the same operation.',
      );

    return foodImageTransaction(this.prisma, async (tx) => {
      const rows = await this.readBatch(tx, dto.images);
      this.assertEditable(rows);
      if (dto.categoryId !== undefined)
        await this.assertClassification(
          tx,
          dto.categoryId,
          dto.subcategoryId ?? null,
        );
      await this.assertTags(tx, add);
      await this.assertTags(tx, [...remove]);
      const stateTags = await tx.foodTag.findMany({
        where: { code: { in: [...stateCodes] } },
        select: { id: true, code: true },
      });
      const plans = rows.map((row) => {
        const tags = new Set(row.tags.map((tag) => tag.tagId));
        // Copy explicit legacy state exactly once, unless the human explicitly
        // removes it. Do not infer state from the category or other ingredients.
        if (!row.taxonomyManaged && row.presentation !== 'UNSPECIFIED') {
          const state = stateTags.find((tag) => tag.code === row.presentation);
          if (!state)
            throw conflict(
              'FOOD_STATE_TAG_MISSING',
              'Seed the presentation tags before editing legacy images.',
            );
          if (
            !remove.has(state.id) &&
            stateTags.some(
              (tag) =>
                tag.id !== state.id &&
                !remove.has(tag.id) &&
                (tags.has(tag.id) || add.includes(tag.id)),
            )
          )
            throw conflict(
              'FOOD_STATE_TAG_CONFLICT',
              'Resolve conflicting legacy state tags in the image editor.',
            );
          tags.add(state.id);
        }
        for (const tagId of remove) tags.delete(tagId);
        for (const tagId of add) tags.add(tagId);
        if (tags.size > 30)
          throw bad(
            'FOOD_TAG_LIMIT',
            'Select at most 30 distinct canonical tags per image.',
          );
        return { row, tagIds: [...tags] };
      });
      // Every row is validated before any mutation. One transaction also
      // includes the audit, so a partial batch cannot survive a failure.
      for (const { row, tagIds } of plans) {
        await this.updateRow(tx, row, {
          ...draftState,
          taxonomyManaged: true,
          ...(dto.categoryId !== undefined
            ? {
                categoryId: dto.categoryId,
                subcategoryId: dto.subcategoryId ?? null,
              }
            : {}),
        });
        await this.replaceTags(tx, row, tagIds);
      }
      await this.audit.record(
        {
          admin,
          action: 'platform.food_images_bulk_updated',
          details: {
            count: rows.length,
            imageIds: rows.map((row) => row.id),
            taxonomy: true,
          },
        },
        tx,
      );
      return { updated: rows.length };
    });
  }

  async approveAndPublish(dto: FoodImageBatchDto, admin: Actor) {
    return foodImageTransaction(this.prisma, async (tx) => {
      const rows = await this.readBatch(tx, dto.images);
      if (rows.some((row) => row.status !== 'DRAFT'))
        throw conflict(
          'FOOD_IMAGE_NOT_DRAFT',
          'Only draft images can be approved and published.',
        );
      if (
        rows.some(
          (row) =>
            !row.taxonomyManaged ||
            !row.categoryId ||
            row.name.trim().length < 2 ||
            row.tags.length === 0 ||
            row.tags.length > 30,
        )
      )
        throw conflict(
          'FOOD_IMAGE_METADATA_REQUIRED',
          'Save and verify the name, category and canonical tags before publishing.',
        );
      // Verify every file before changing any status. A missing/corrupted
      // member must not allow a partial batch publication.
      for (const row of rows) {
        if (!(await this.storage.verifyImageIntegrity(row)))
          throw conflict(
            'FOOD_IMAGE_MEDIA_INVALID',
            'A selected image file is missing or changed. Check the preview and storage.',
          );
      }
      // The database's composite foreign key guarantees child membership.
      const now = new Date();
      for (const row of rows)
        await this.updateRow(tx, row, {
          status: 'PUBLISHED',
          reviewedAt: now,
          reviewedByAdminId: admin.adminId,
          publishedAt: now,
        });
      await this.audit.record(
        {
          admin,
          action: 'platform.food_images_approved_published',
          details: { count: rows.length, imageIds: rows.map((row) => row.id) },
        },
        tx,
      );
      return { published: rows.length };
    });
  }

  async archive(dto: FoodImageBatchDto, admin: Actor) {
    return foodImageTransaction(this.prisma, async (tx) => {
      const rows = await this.readBatch(tx, dto.images);
      this.assertEditable(rows);
      for (const row of rows)
        await this.updateRow(tx, row, { status: 'ARCHIVED' });
      await this.audit.record(
        {
          admin,
          action: 'platform.food_images_bulk_archived',
          details: { count: rows.length, imageIds: rows.map((row) => row.id) },
        },
        tx,
      );
      // No file is deleted, including files referenced outside this library.
      return { archived: rows.length };
    });
  }

  async restore(dto: FoodImageBatchDto, admin: Actor) {
    return foodImageTransaction(this.prisma, async (tx) => {
      const rows = await this.readBatch(tx, dto.images);
      if (rows.some((row) => row.status !== 'ARCHIVED'))
        throw conflict(
          'FOOD_IMAGE_NOT_ARCHIVED',
          'Only archived images can be restored.',
        );
      for (const row of rows) await this.updateRow(tx, row, draftState);
      await this.audit.record(
        {
          admin,
          action: 'platform.food_images_bulk_restored',
          details: { count: rows.length, imageIds: rows.map((row) => row.id) },
        },
        tx,
      );
      return { restored: rows.length };
    });
  }
}
