import { createHash } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Prisma } from '../generated/prisma/client';
import { foodImageTransaction } from '../platform/food-library/food-library-transaction';
import { ImageStorageService, isFoodLibraryDeletionPath } from '../storage/image-storage.service';
import { normalizeFoodText } from '../platform/food-library/food-tag-matcher';
import type { FoodImagePickerDto } from './food-image-picker.dto';
import { FoodImageMatcher, type ImageMatchContext, type MatchableFoodImage } from './food-image-matcher';

type Db = Prisma.TransactionClient;
const MAX_CATALOG = 1000;
const MAX_DICTIONARY = 5000;
export const MAX_IMAGE_MATCH_ROWS = 880;

export interface ImageCandidate {
  imageId: string;
  expectedRevision: number;
  assetPath: string;
}

export interface ImageMatchRow {
  rowId: string;
  context: ImageMatchContext;
}

export interface ImageSelection {
  rowId: string;
  imageId: string;
  expectedRevision: number;
  contextKey: string;
  manual?: boolean;
}

interface CatalogImage extends MatchableFoodImage {
  sizeBytes: number;
  sha256: string;
  mimeType: string;
}

/** The ONE definition of an assignable library image (also used by the Platform onboarding workspace). */
export const eligible = {
  status: 'PUBLISHED',
  taxonomyManaged: true,
  categoryId: { not: null },
  reviewedAt: { not: null },
  reviewedByAdminId: { not: null },
  publishedAt: { not: null },
  tags: { some: {} },
} satisfies Prisma.FoodImageAssetWhereInput;

const labelSelect = { nameAr: true, nameEn: true, nameIt: true } as const;
const pickerPageSize = 24;
const assetSelect = {
  id: true, revision: true, assetPath: true, name: true,
  ...labelSelect, sizeBytes: true, sha256: true, mimeType: true,
  category: { select: labelSelect }, subcategory: { select: labelSelect },
  tags: { select: { tag: { select: { code: true } } } },
} satisfies Prisma.FoodImageAssetSelect;
type AssetRow = Prisma.FoodImageAssetGetPayload<{ select: typeof assetSelect }>;
function labels(row: { nameAr: string | null; nameEn: string | null; nameIt: string | null } | null): string[] {
  return row ? [row.nameAr, row.nameEn, row.nameIt].filter((value): value is string => Boolean(value)) : [];
}

function canonicalTexts(values: readonly string[] = []): string[] {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))].sort();
}

export function imageContextKey(context: ImageMatchContext): string {
  return createHash('sha256').update(JSON.stringify([
    context.kind,
    canonicalTexts(context.names),
    canonicalTexts(context.categoryNames),
    canonicalTexts(context.descriptions),
  ])).digest('hex');
}

function unavailable(rowIds?: string[]): ConflictException {
  return new ConflictException({
    error: {
      code: 'FOOD_IMAGE_SELECTION_CHANGED',
      message: 'A selected image or its matching context changed. Review the images again or continue without them.',
      ...(rowIds?.length ? { details: { rowIds } } : {}),
    },
  });
}

function missing(): NotFoundException {
  return new NotFoundException({
    error: { code: 'MENU_IMAGE_TARGET_NOT_FOUND', message: 'Menu item not found.' },
  });
}

function catalogLimit(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    error: { code: 'FOOD_IMAGE_MATCHING_UNAVAILABLE', message: 'Image suggestions are temporarily unavailable.' },
  });
}

@Injectable()
export class FoodImageMatchingService {
  constructor(private readonly prisma: PrismaService, private readonly storage: ImageStorageService) {}

  private async catalog(db: Db) {
    // One bounded dictionary and catalog read per request, not per product.
    const [tags, assets] = await Promise.all([
      db.foodTag.findMany({
        take: MAX_DICTIONARY + 1,
        orderBy: { id: 'asc' },
        select: { code: true, group: true, ...labelSelect, aliases: { select: { term: true } } },
      }),
      db.foodImageAsset.findMany({
        where: eligible,
        orderBy: { id: 'asc' },
        take: MAX_CATALOG + 1,
        select: assetSelect,
      }),
    ]);
    if (tags.length > MAX_DICTIONARY || assets.length > MAX_CATALOG) throw catalogLimit();
    const matcher = new FoodImageMatcher(tags.map((tag) => ({
      code: tag.code, group: tag.group,
      aliases: [...labels(tag), ...tag.aliases.map((alias) => alias.term)],
    })));
    const images = this.catalogImages(assets);
    return { matcher, images, byId: new Map(images.map((image) => [image.id, image])) };
  }

  private catalogImages(assets: readonly AssetRow[]): CatalogImage[] {
    return assets.filter((asset) => isFoodLibraryDeletionPath(asset.assetPath)).map((asset) => ({
      id: asset.id, revision: asset.revision, assetPath: asset.assetPath,
      sizeBytes: asset.sizeBytes, sha256: asset.sha256, mimeType: asset.mimeType,
      names: [asset.name, ...labels(asset)],
      categoryNames: labels(asset.category),
      subcategoryNames: labels(asset.subcategory),
      tagCodes: asset.tags.map(({ tag }) => tag.code),
    }));
  }

  private async verified(images: readonly CatalogImage[]): Promise<Set<string>> {
    const unique = [...new Map(images.map((image) => [image.id, image])).values()];
    const good = new Set<string>();
    // Bound concurrent file hashing and deduplicate reuse across draft rows.
    for (let i = 0; i < unique.length; i += 4) {
      await Promise.all(unique.slice(i, i + 4).map(async (image) => {
        if (await this.storage.verifyImageIntegrity(image)) good.add(image.id);
      }));
    }
    return good;
  }

  async suggestRows(rows: readonly ImageMatchRow[]) {
    if (rows.length > MAX_IMAGE_MATCH_ROWS) throw catalogLimit();
    if (!rows.length) return [];
    const { matcher, images, byId } = await this.catalog(this.prisma);
    const matches = rows.map((row) => ({
      rowId: row.rowId,
      contextKey: imageContextKey(row.context),
      matches: matcher.match(row.context, images),
    }));
    const verified = await this.verified(matches.flatMap((row) =>
      row.matches.map((image) => byId.get(image.id)!),
    ));
    return matches.map(({ rowId, contextKey, matches: candidates }) => ({
      rowId,
      contextKey,
      candidates: candidates.filter((image) => verified.has(image.id)).map((image): ImageCandidate => ({
        imageId: image.id, expectedRevision: image.revision, assetPath: image.assetPath,
      })),
    }));
  }

  private async editorContext(restaurantId: string, context: ImageMatchContext, categoryId?: string) {
    let categoryNames: string[] = [];
    if (context.kind === 'PRODUCT' && categoryId) {
      const [category, locales] = await Promise.all([
        this.prisma.category.findFirst({
          where: { id: categoryId, restaurantId },
          select: { translations: { select: { locale: true, name: true } } },
        }),
        this.prisma.restaurantLocale.findMany({
          where: { restaurantId, isActive: true }, select: { locale: true },
        }),
      ]);
      if (!category) throw missing();
      const active = new Set(locales.map((row) => row.locale));
      categoryNames = category.translations.filter((row) => active.has(row.locale)).map((row) => row.name);
    }
    return { ...context, categoryNames };
  }

  async suggestOne(restaurantId: string, context: ImageMatchContext, categoryId?: string) {
    const [result] = await this.suggestRows([{ rowId: 'editor', context: await this.editorContext(restaurantId, context, categoryId) }]);
    return result;
  }

  async pickerOptions() {
    const [groups, categories, subcategories, tags] = await Promise.all([
      this.prisma.foodImageGroup.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { id: true, ...labelSelect } }),
      this.prisma.foodImageCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { id: true, groupId: true, ...labelSelect } }),
      this.prisma.foodImageSubcategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { id: true, categoryId: true, ...labelSelect } }),
      this.prisma.foodTag.findMany({ take: MAX_DICTIONARY + 1, orderBy: { code: 'asc' }, select: { id: true, ...labelSelect } }),
    ]);
    if (tags.length > MAX_DICTIONARY) throw catalogLimit();
    return { groups, categories, subcategories, tags };
  }

  async pickerForEditor(restaurantId: string, context: ImageMatchContext, categoryId: string | undefined, query: FoodImagePickerDto) {
    return this.picker(await this.editorContext(restaurantId, context, categoryId), query);
  }

  async picker(context: ImageMatchContext, query: FoodImagePickerDto) {
    const page = query.page ?? 1;
    const skip = (page - 1) * pickerPageSize;
    const contextKey = imageContextKey(context);
    let rows: { image: CatalogImage; tier: 'EXACT' | 'CONTEXTUAL' | 'CATEGORY' | 'LIBRARY' }[];
    let hasMore: boolean;
    if (query.mode === 'ALTERNATIVES') {
      const { matcher, images, byId } = await this.catalog(this.prisma);
      const ranked = matcher.rankAlternatives(context, images);
      hasMore = ranked.length > skip + pickerPageSize;
      rows = ranked.slice(skip, skip + pickerPageSize).map(({ image, tier }) => ({ image: byId.get(image.id)!, tier }));
    } else {
      const search = query.search?.trim();
      const normalized = search ? normalizeFoodText(search) : '';
      const where: Prisma.FoodImageAssetWhereInput = {
        ...eligible,
        ...(query.groupId ? { category: { groupId: query.groupId } } : {}),
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(query.subcategoryId ? { subcategoryId: query.subcategoryId } : {}),
        AND: [
          ...(query.tagIds ?? []).map(tagId => ({ tags: { some: { tagId } } })),
          ...(search ? [{
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { nameAr: { contains: search, mode: 'insensitive' as const } },
              { nameEn: { contains: search, mode: 'insensitive' as const } },
              { nameIt: { contains: search, mode: 'insensitive' as const } },
              { tags: { some: { tag: { OR: [
                { nameAr: { contains: search, mode: 'insensitive' as const } },
                { nameEn: { contains: search, mode: 'insensitive' as const } },
                { nameIt: { contains: search, mode: 'insensitive' as const } },
                ...(normalized ? [{ aliases: { some: { normalized: { contains: normalized } } } }] : []),
              ] } } } },
            ],
          }] : []),
        ],
      };
      const assets = await this.prisma.foodImageAsset.findMany({
        where, orderBy: { id: 'asc' }, skip, take: pickerPageSize + 1, select: assetSelect,
      });
      hasMore = assets.length > pickerPageSize;
      rows = this.catalogImages(assets.slice(0, pickerPageSize)).map(image => ({ image, tier: 'LIBRARY' }));
    }
    const verified = await this.verified(rows.map(row => row.image));
    return {
      contextKey, page, hasMore,
      candidates: rows.filter(row => verified.has(row.image.id)).map(({ image, tier }) => ({
        imageId: image.id, expectedRevision: image.revision, assetPath: image.assetPath,
        name: image.names[0], tier, manual: true as const,
      })),
    };
  }

  /** Revalidate chosen rows against fresh authoritative context; acquire
   * library locks in stable order before any referencing row is written. */
  async resolveSelections(tx: Db, rows: readonly ImageMatchRow[], selections: readonly ImageSelection[]): Promise<Map<string, CatalogImage>> {
    if (!selections.length) return new Map();
    if (selections.length > MAX_IMAGE_MATCH_ROWS || new Set(selections.map((s) => s.rowId)).size !== selections.length)
      throw unavailable();
    const contexts = new Map(rows.map((row) => [row.rowId, row.context]));
    // Strict automatic selections still need the original three-result
    // matcher. Explicit manual selections are eligible independently of rank.
    // Fetch manual IDs directly so browsing a larger catalogue is not
    // constrained by the automatic matcher's catalogue-size cap.
    const strict = selections.some(selection => !selection.manual) ? await this.catalog(tx) : null;
    const manualIds = selections.filter(selection => selection.manual).map(selection => selection.imageId);
    const manualAssets = manualIds.length ? await tx.foodImageAsset.findMany({
      where: { ...eligible, id: { in: [...new Set(manualIds)] } },
      select: assetSelect,
    }) : [];
    const manualById = new Map(this.catalogImages(manualAssets).map(image => [image.id, image]));
    const result = new Map<string, CatalogImage>();
    for (const selection of selections) {
      const context = contexts.get(selection.rowId);
      const image = selection.manual ? manualById.get(selection.imageId) : strict?.byId.get(selection.imageId);
      if (!context) throw unavailable();
      if (imageContextKey(context) !== selection.contextKey ||
          !image || image.revision !== selection.expectedRevision ||
          (!selection.manual && !strict?.matcher.match(context, strict.images).some((candidate) => candidate.id === image.id)))
        throw unavailable([selection.rowId]);
      result.set(selection.rowId, image);
    }
    const unique = [...new Map([...result.values()].map((image) => [image.id, image])).values()];
    const ids = unique.map((image) => Prisma.sql`${image.id}::uuid`);
    const locked = await tx.$queryRaw<{ id: string; revision: number; status: string }[]>`
      SELECT id, revision, status::text AS status FROM public.food_image_assets
      WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE
    `;
    const revisions = new Map(locked.filter((row) => row.status === 'PUBLISHED').map((row) => [row.id, row.revision]));
    const changed = [...result].filter(([, image]) => revisions.get(image.id) !== image.revision).map(([rowId]) => rowId);
    if (changed.length) throw unavailable(changed);
    const good = await this.verified(unique);
    const invalid = [...result].filter(([, image]) => !good.has(image.id)).map(([rowId]) => rowId);
    if (invalid.length) throw unavailable(invalid);
    return result;
  }

  async authorizePath(tx: Db, image: CatalogImage | undefined): Promise<string | null> {
    if (!image) return null;
    await tx.$queryRaw`SELECT set_config('wayta.food_library_assignment', ${image.assetPath + ':' + image.revision}, true)`;
    return image.assetPath;
  }

  async assign(input: {
    restaurantId: string;
    entityId: string;
    kind: ImageMatchContext['kind'];
    imageId: string;
    expectedRevision: number;
    expectedCurrentImageAssetPath?: string | null;
    contextKey: string;
    manual?: boolean;
  }) {
    const result = await foodImageTransaction(this.prisma, async (tx) => {
      const active = new Set((await tx.restaurantLocale.findMany({
        where: { restaurantId: input.restaurantId, isActive: true },
        select: { locale: true },
      })).map((locale) => locale.locale));
      const names = (translations: { locale: string; name: string }[]) =>
        translations.filter((tr) => active.has(tr.locale)).map((tr) => tr.name);
      const descriptions = (translations: { locale: string; description: string | null }[]) =>
        translations.filter((tr) => active.has(tr.locale)).flatMap((tr) => tr.description ? [tr.description] : []);
      const where = { id: input.entityId, restaurantId: input.restaurantId };
      let previous: string | null;
      let context: ImageMatchContext;
      if (input.kind === 'PRODUCT') {
        const product = await tx.product.findFirst({
          where,
          select: {
            primaryImageAssetPath: true,
            translations: { select: { locale: true, name: true, description: true } },
            category: { select: { translations: { select: { locale: true, name: true } } } },
          },
        });
        if (!product) throw missing();
        previous = product.primaryImageAssetPath;
        context = { kind: 'PRODUCT', names: names(product.translations), descriptions: descriptions(product.translations), categoryNames: names(product.category.translations) };
      } else {
        const category = await tx.category.findFirst({
          where,
          select: { imageAssetPath: true, translations: { select: { locale: true, name: true } } },
        });
        if (!category) throw missing();
        previous = category.imageAssetPath;
        context = { kind: 'CATEGORY', names: names(category.translations) };
      }
      if (previous !== (input.expectedCurrentImageAssetPath ?? null)) throw unavailable();
      const selected = await this.resolveSelections(tx, [{ rowId: input.entityId, context }], [{
        rowId: input.entityId, imageId: input.imageId, expectedRevision: input.expectedRevision,
        contextKey: input.contextKey,
        manual: input.manual,
      }]);
      const path = await this.authorizePath(tx, selected.get(input.entityId));
      if (!path) throw unavailable();
      const write = input.kind === 'PRODUCT'
        ? await tx.product.updateMany({ where: { ...where, primaryImageAssetPath: previous }, data: { primaryImageAssetPath: path } })
        : await tx.category.updateMany({ where: { ...where, imageAssetPath: previous }, data: { imageAssetPath: path } });
      if (write.count !== 1) throw unavailable();
      return { assetPath: path, previous };
    });
    if (result.previous !== result.assetPath) await this.storage.deleteImageBestEffort(result.previous);
    return { assetPath: result.assetPath };
  }
}
