import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { foodImageTransaction } from './food-library-transaction';
import { readImageDimensions } from '../../storage/image-dimensions';
import { assertValidImageUpload } from '../../storage/image-file-validator';
import { ImageStorageService } from '../../storage/image-storage.service';
import type { UploadedImageFile } from '../../storage/uploaded-image-file';
import type {
  BulkFoodImageDto,
  FoodImageListQueryDto,
  FoodTagListQueryDto,
  ReviewFoodImageDto,
} from './food-library.dto';
import { normalizeFoodText, suggestFoodTagCodes } from './food-tag-matcher';

export const FOOD_IMAGE_INCLUDE = {
  tags: { include: { tag: true } },
  category: { include: { group: true } },
  subcategory: true,
} as const;
type Asset = Prisma.FoodImageAssetGetPayload<{
  include: typeof FOOD_IMAGE_INCLUDE;
}>;
type Tag = {
  id: string;
  code: string;
  group: string;
  nameAr: string;
  nameEn: string;
  nameIt: string;
};
type ImportProposal = {
  presentation: NonNullable<BulkFoodImageDto['presentation']>;
  sectors: NonNullable<BulkFoodImageDto['sectors']>;
  tagIds: string[];
  recordAudit: (imageId: string, tx: Prisma.TransactionClient) => Promise<void>;
};

const bad = (code: string, message: string) =>
  new BadRequestException({ error: { code, message } });
const notFound = () =>
  new NotFoundException({
    error: { code: 'FOOD_IMAGE_NOT_FOUND', message: 'Image not found.' },
  });
const blocked = (code: string, message: string) =>
  new ConflictException({ error: { code, message } });

export function foodImageView(asset: Asset) {
  return {
    id: asset.id,
    name: asset.name,
    nameAr: asset.nameAr,
    nameEn: asset.nameEn,
    nameIt: asset.nameIt,
    revision: asset.revision,
    taxonomyManaged: asset.taxonomyManaged,
    categoryId: asset.categoryId,
    subcategoryId: asset.subcategoryId,
    group: asset.category?.group ?? null,
    category: asset.category
      ? {
          id: asset.category.id,
          code: asset.category.code,
          nameAr: asset.category.nameAr,
          nameEn: asset.category.nameEn,
          nameIt: asset.category.nameIt,
          groupId: asset.category.groupId,
          sortOrder: asset.category.sortOrder,
        }
      : null,
    subcategory: asset.subcategory,
    originalFilename: asset.originalFilename,
    assetPath: asset.assetPath,
    status: asset.status,
    presentation: asset.presentation,
    sectors: asset.sectors,
    tags: asset.tags.map(({ tag }) => ({
      id: tag.id,
      code: tag.code,
      group: tag.group,
      nameAr: tag.nameAr,
      nameEn: tag.nameEn,
      nameIt: tag.nameIt,
    })),
    reviewedAt: asset.reviewedAt?.toISOString() ?? null,
    publishedAt: asset.publishedAt?.toISOString() ?? null,
    createdAt: asset.createdAt.toISOString(),
  };
}

function tagView(tag: Tag) {
  return {
    id: tag.id,
    code: tag.code,
    group: tag.group,
    nameAr: tag.nameAr,
    nameEn: tag.nameEn,
    nameIt: tag.nameIt,
  };
}

@Injectable()
export class FoodLibraryService {
  private readonly logger = new Logger(FoodLibraryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ImageStorageService,
  ) {}

  async tags(query: FoodTagListQueryDto) {
    const normalized = normalizeFoodText(query.search ?? '');
    const rows = await this.prisma.foodTag.findMany({
      where: normalized
        ? {
            aliases: { some: { normalized: { contains: normalized } } },
          }
        : {},
      orderBy: { code: 'asc' },
      take: query.limit ?? 30,
    });
    return rows.map(tagView);
  }

  async suggestedTags(name: string) {
    const rows = await this.prisma.foodTag.findMany({
      include: { aliases: { select: { term: true } } },
    });
    const codes = suggestFoodTagCodes(
      name,
      rows.map((row) => ({
        code: row.code,
        aliases: row.aliases.map((alias) => alias.term),
      })),
    );
    return rows.filter((tag) => codes.includes(tag.code)).map(tagView);
  }

  async list(query: FoodImageListQueryDto) {
    const search = (query.search ?? '').trim();
    const normalized = normalizeFoodText(search);
    const matchedTagIds = normalized
      ? (
          await this.prisma.foodTag.findMany({
            where: {
              aliases: { some: { normalized: { contains: normalized } } },
            },
            select: { id: true },
          })
        ).map((tag) => tag.id)
      : [];
    const where: Prisma.FoodImageAssetWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.presentation ? { presentation: query.presentation } : {}),
      ...(query.sector ? { sectors: { has: query.sector } } : {}),
      ...(query.groupId ? { category: { groupId: query.groupId } } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.subcategoryId ? { subcategoryId: query.subcategoryId } : {}),
      AND: [
        ...(query.classification === 'UNCLASSIFIED'
          ? [{ categoryId: null }]
          : []),
        ...(query.classification === 'CLASSIFIED'
          ? [{ categoryId: { not: null } }]
          : []),
        ...(query.tagIds ?? []).map((tagId) => ({ tags: { some: { tagId } } })),
      ],
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { nameAr: { contains: search, mode: 'insensitive' } },
              { nameEn: { contains: search, mode: 'insensitive' } },
              { nameIt: { contains: search, mode: 'insensitive' } },
              { tags: { some: { tagId: { in: matchedTagIds } } } },
            ],
          }
        : {}),
    };
    const page = query.page ?? 1,
      pageSize = query.pageSize ?? 24;
    const [items, total] = await Promise.all([
      this.prisma.foodImageAsset.findMany({
        where,
        include: FOOD_IMAGE_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.foodImageAsset.count({ where }),
    ]);
    return { items: items.map(foodImageView), page, pageSize, total };
  }

  async get(id: string) {
    const asset = await this.prisma.foodImageAsset.findUnique({
      where: { id },
      include: FOOD_IMAGE_INCLUDE,
    });
    if (!asset) throw notFound();
    return foodImageView(asset);
  }

  async fileForPreview(id: string) {
    const asset = await this.prisma.foodImageAsset.findUnique({
      where: { id },
      select: { assetPath: true, mimeType: true },
    });
    if (
      !asset ||
      !/^\/media\/[a-f0-9-]+\.(jpg|png|webp)$/.test(asset.assetPath)
    ) {
      throw notFound();
    }
    return {
      filename: asset.assetPath.slice('/media/'.length),
      mimeType: asset.mimeType,
    };
  }

  async upload(file: UploadedImageFile | undefined, proposal?: ImportProposal) {
    assertValidImageUpload(file);
    const size = readImageDimensions(file.buffer, file.mimetype);
    if (
      !size ||
      size.width > 6000 ||
      size.height > 6000 ||
      size.width * size.height > 24_000_000
    ) {
      throw bad(
        'FOOD_IMAGE_DIMENSIONS_INVALID',
        'Image dimensions are invalid or too large.',
      );
    }
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const duplicate = await this.prisma.foodImageAsset.findUnique({
      where: { sha256 },
      select: { id: true },
    });
    if (duplicate)
      throw blocked(
        'FOOD_IMAGE_DUPLICATE',
        'This image is already in the library.',
      );

    const tagIds = [...new Set(proposal?.tagIds ?? [])];
    const sectors = [...new Set(proposal?.sectors ?? [])];
    if (
      proposal &&
      (!tagIds.length ||
        tagIds.length > 30 ||
        !sectors.length ||
        proposal.presentation === 'UNSPECIFIED')
    )
      throw bad(
        'FOOD_IMPORT_METADATA_INVALID',
        'The import proposal must contain valid legacy metadata and tags.',
      );

    // Filename is only metadata and the initial review title; storage always creates a UUID path.
    const originalFilename = basename(
      file.originalname.replace(/\\/g, '/'),
    ).slice(0, 255);
    const name =
      originalFilename
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .trim()
        .slice(0, 160) || 'Untitled image';
    const suggestions = await this.suggestedTags(name);
    const saved = await this.storage.saveImage(file.buffer, file.mimetype);
    let importBodyCompleted = false;
    try {
      const data = {
        name,
        originalFilename,
        assetPath: saved.assetPath,
        sha256,
        mimeType: file.mimetype,
        sizeBytes: file.size,
      };
      const image = proposal
        ? await foodImageTransaction(this.prisma, async (tx) => {
            if (
              (await tx.foodTag.count({ where: { id: { in: tagIds } } })) !==
              tagIds.length
            )
              throw bad('FOOD_TAG_UNKNOWN', 'Unknown import proposal tag.');
            const created = await tx.foodImageAsset.create({
              data: {
                ...data,
                presentation: proposal.presentation,
                sectors,
                revision: 1,
                tags: {
                  create: tagIds.map((tagId) => ({
                    tag: { connect: { id: tagId } },
                  })),
                },
              },
              include: FOOD_IMAGE_INCLUDE,
            });
            await proposal.recordAudit(created.id, tx);
            importBodyCompleted = true;
            return created;
          })
        : await this.prisma.foodImageAsset.create({
            data,
            include: FOOD_IMAGE_INCLUDE,
          });
      return { image: foodImageView(image), suggestions };
    } catch (error: unknown) {
      // An import callback that failed before completion cannot have committed.
      // A unique-constraint rejection is also known to have failed. For an
      // uncertain commit outcome, retain the file rather than racing a commit.
      const duplicateRejected =
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002';
      if ((proposal && !importBodyCompleted) || duplicateRejected) {
        try {
          const owner = await this.prisma.foodImageAsset.findUnique({
            where: { assetPath: saved.assetPath },
            select: { id: true },
          });
          if (!owner) await this.storage.deleteImageBestEffort(saved.assetPath);
        } catch {
          this.logger.warn(
            'New food image retained for storage reconciliation.',
          );
        }
      } else {
        this.logger.warn('New food image retained for storage reconciliation.');
      }
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw blocked(
          'FOOD_IMAGE_DUPLICATE',
          'This image is already in the library.',
        );
      }
      throw error;
    }
  }

  async assertImportedDuplicate(imageId: string) {
    const [asset, audit] = await Promise.all([
      this.prisma.foodImageAsset.findUnique({ where: { id: imageId } }),
      this.prisma.platformAuditLog.findFirst({
        where: {
          action: 'platform.food_image_imported',
          details: { path: ['imageId'], equals: imageId },
        },
        select: { id: true },
      }),
    ]);
    if (!asset || !audit || !(await this.storage.verifyImageIntegrity(asset)))
      throw blocked(
        'FOOD_IMPORT_RECONCILIATION_REQUIRED',
        'Existing image lacks import evidence or valid media. Review it manually; no metadata was overwritten.',
      );
  }

  // Legacy writers are kept for internal compatibility during the
  // staged cutover. They cannot overwrite taxonomy-managed metadata.
  async review(id: string, dto: ReviewFoodImageDto, adminId: string) {
    const tagIds = [...new Set(dto.tagIds)];
    const sectors = [...new Set(dto.sectors)];
    if (dto.name.trim().length < 2 || !tagIds.length || !sectors.length)
      throw bad(
        'FOOD_LEGACY_METADATA_REQUIRED',
        'Choose a name, tags and a suitable sector.',
      );

    const updated = await foodImageTransaction(this.prisma, async (tx) => {
      const current = await tx.foodImageAsset.findUnique({ where: { id } });
      if (!current) throw notFound();
      if (current.status === 'ARCHIVED')
        throw blocked(
          'FOOD_IMAGE_ARCHIVED',
          'Restore the image before editing it.',
        );
      if (current.taxonomyManaged)
        throw blocked(
          'FOOD_IMAGE_TAXONOMY_REQUIRED',
          'Use the taxonomy editor for this image.',
        );
      const validTags = await tx.foodTag.count({
        where: { id: { in: tagIds } },
      });
      if (validTags !== tagIds.length)
        throw bad(
          'FOOD_TAG_UNKNOWN',
          'Select tags from the approved dictionary.',
        );
      // Update the image revision before replacing its tags.
      await tx.foodImageAsset.update({
        where: { id },
        data: {
          name: dto.name.trim(),
          presentation: dto.presentation,
          sectors,
          reviewedAt: new Date(),
          reviewedByAdminId: adminId,
          status: 'DRAFT',
          publishedAt: null,
          revision: { increment: 1 },
        },
      });
      await tx.foodImageTag.deleteMany({ where: { imageId: id } });
      await tx.foodImageTag.createMany({
        data: tagIds.map((tagId) => ({ imageId: id, tagId })),
      });
      return tx.foodImageAsset.findUniqueOrThrow({
        where: { id },
        include: FOOD_IMAGE_INCLUDE,
      });
    });
    return foodImageView(updated);
  }

  /** Legacy importer compatibility. Shared changes invalidate review. */
  async bulkApply(dto: BulkFoodImageDto) {
    if (!dto.presentation && !dto.sectors && !dto.addTagIds?.length)
      throw bad(
        'FOOD_BULK_EMPTY',
        'Choose a state, sector or tag before applying.',
      );
    const ids = [...new Set(dto.ids)].sort();
    const tagIds = [...new Set(dto.addTagIds ?? [])];
    await foodImageTransaction(this.prisma, async (tx) => {
      const rows = await tx.foodImageAsset.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true, taxonomyManaged: true },
      });
      if (rows.length !== ids.length) throw notFound();
      if (rows.some((row) => row.status === 'ARCHIVED'))
        throw blocked(
          'FOOD_IMAGE_ARCHIVED',
          'Restore archived images before editing.',
        );
      if (rows.some((row) => row.taxonomyManaged))
        throw blocked(
          'FOOD_IMAGE_TAXONOMY_REQUIRED',
          'Use the taxonomy editor for these images.',
        );
      if (
        tagIds.length &&
        (await tx.foodTag.count({ where: { id: { in: tagIds } } })) !==
          tagIds.length
      )
        throw bad('FOOD_TAG_UNKNOWN', 'Select known tags from the dictionary.');
      await tx.foodImageAsset.updateMany({
        where: { id: { in: ids } },
        data: {
          ...(dto.presentation ? { presentation: dto.presentation } : {}),
          ...(dto.sectors ? { sectors: [...new Set(dto.sectors)] } : {}),
          status: 'DRAFT',
          reviewedAt: null,
          reviewedByAdminId: null,
          publishedAt: null,
          revision: { increment: 1 },
        },
      });
      if (tagIds.length)
        await tx.foodImageTag.createMany({
          data: ids.flatMap((imageId) =>
            tagIds.map((tagId) => ({ imageId, tagId })),
          ),
          skipDuplicates: true,
        });
    });
    return { updated: ids.length };
  }

  /** Retired publication path. Kept as a fail-closed compatibility method. */
  publish(rawIds: string[]): Promise<never> {
    return Promise.reject(
      blocked(
        'FOOD_IMAGE_TAXONOMY_REQUIRED',
        `Use taxonomy approval for the ${rawIds.length} selected image(s).`,
      ),
    );
  }

  async archive(id: string) {
    await foodImageTransaction(this.prisma, async (tx) => {
      const exists = await tx.foodImageAsset.findUnique({
        where: { id },
        select: { id: true, taxonomyManaged: true },
      });
      if (!exists) throw notFound();
      if (exists.taxonomyManaged)
        throw blocked(
          'FOOD_IMAGE_TAXONOMY_REQUIRED',
          'Use the taxonomy lifecycle for this image.',
        );
      await tx.foodImageAsset.update({
        where: { id },
        data: { status: 'ARCHIVED', revision: { increment: 1 } },
      });
    });
    // Files are deliberately retained. Archiving must never unlink shared storage.
    return { id, status: 'ARCHIVED' as const };
  }

  async restore(id: string) {
    await foodImageTransaction(this.prisma, async (tx) => {
      const exists = await tx.foodImageAsset.findUnique({
        where: { id },
        select: { id: true, status: true, taxonomyManaged: true },
      });
      if (!exists) throw notFound();
      if (exists.taxonomyManaged)
        throw blocked(
          'FOOD_IMAGE_TAXONOMY_REQUIRED',
          'Use the taxonomy lifecycle for this image.',
        );
      if (exists.status !== 'ARCHIVED')
        throw blocked(
          'FOOD_IMAGE_NOT_ARCHIVED',
          'Only archived images can be restored.',
        );
      await tx.foodImageAsset.update({
        where: { id },
        data: {
          status: 'DRAFT',
          reviewedAt: null,
          reviewedByAdminId: null,
          publishedAt: null,
          revision: { increment: 1 },
        },
      });
    });
    return { id, status: 'DRAFT' as const };
  }
}
