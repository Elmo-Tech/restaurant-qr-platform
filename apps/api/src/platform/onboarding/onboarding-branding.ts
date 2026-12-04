import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { readImageDimensions } from '../../storage/image-dimensions';
import {
  assertValidCoverImageUpload,
  assertValidImageUpload,
  COVER_IMAGE_MAX_DIMENSION,
} from '../../storage/image-file-validator';
import {
  MEDIA_PUBLIC_PATH_PREFIX,
  MAX_IMAGE_BYTES,
} from '../../storage/image-storage.service';
import type { UploadedImageFile } from '../../storage/uploaded-image-file';
import type { OnboardingStatusKey } from './onboarding-transitions';

/**
 * Onboarding V2 branding (logo / cover) staged on a case before the restaurant exists.
 * Pure rules shared by the service, the view and the unit tests (docs/02-technical/ONBOARDING_V2_BRANDING.md).
 */

export const BRANDING_KINDS = ['LOGO', 'COVER'] as const;
export type BrandingKind = (typeof BRANDING_KINDS)[number];

/** Staged assets live as long as a staged menu import (`RETENTION_MS` in onboarding-menu-import.service.ts). */
export const BRANDING_RETENTION_MS = 7 * 24 * 60 * 60_000;
/** A file with no row is only an orphan after this grace, so an upload still being committed is never removed. */
export const BRANDING_ORPHAN_GRACE_MS = 60 * 60_000;
/** An EXPIRED / FILE_MISSING marker stays visible this long so the operator can re-upload or acknowledge it. */
export const BRANDING_MARKER_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const BRANDING_MAX_PIXELS = 40_000_000;
export const BRANDING_MAX_BYTES = MAX_IMAGE_BYTES;
/** A multer cap above the product limit so the stable `IMAGE_TOO_LARGE` error (not a parser error) answers. */
export const BRANDING_PARSER_LIMIT_BYTES = MAX_IMAGE_BYTES * 2;

export const BRANDING_ERROR = {
  attachFailed: 'ONBOARDING_BRANDING_ATTACH_FAILED',
  notFound: 'ONBOARDING_BRANDING_NOT_FOUND',
  /** Recovery refused: the image is not actually unavailable. */
  available: 'ONBOARDING_BRANDING_AVAILABLE',
} as const;

export type DiscardReason =
  | 'REPLACED'
  | 'REMOVED'
  | 'EXPIRED'
  | 'CASE_CANCELLED'
  | 'CASE_DELIVERED'
  | 'OWNER_VALUE_EXISTS'
  | 'FILE_MISSING';

/** Markers kept after discarding so an expired asset never silently vanishes. */
export const MARKER_REASONS: readonly DiscardReason[] = ['EXPIRED'];

const EXTENSION_BY_MIME: Record<string, 'jpg' | 'png' | 'webp'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const KIND_BY_PARAM: Record<string, BrandingKind> = {
  logo: 'LOGO',
  cover: 'COVER',
};

/** The URL segment (`logo` / `cover`) -> kind; anything else is not a branding route. */
export function brandingKindFromParam(param: string): BrandingKind | null {
  return Object.prototype.hasOwnProperty.call(KIND_BY_PARAM, param)
    ? KIND_BY_PARAM[param]
    : null;
}

export const brandingParam = (kind: BrandingKind): 'logo' | 'cover' =>
  kind === 'LOGO' ? 'logo' : 'cover';

export function extensionForMime(mime: string): 'jpg' | 'png' | 'webp' | null {
  return Object.prototype.hasOwnProperty.call(EXTENSION_BY_MIME, mime)
    ? EXTENSION_BY_MIME[mime]
    : null;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const STAGING_FILE = new RegExp(`^(${UUID})\\.(jpg|png|webp)$`);
const STAGING_TEMP_FILE = /^\.tmp-[0-9a-f-]{36}$/;

/** `<id>.<ext>` — derived only from a server-generated id and a validated MIME type. */
export function stagingFileName(id: string, mime: string): string | null {
  const extension = extensionForMime(mime);
  return extension && new RegExp(`^${UUID}$`).test(id)
    ? `${id}.${extension}`
    : null;
}

/** Final tenant media path, the same `/media/<uuid>.<ext>` convention as the Staff branding upload. */
export function finalAssetPath(id: string, mime: string): string | null {
  const name = stagingFileName(id, mime);
  return name ? `${MEDIA_PUBLIC_PATH_PREFIX}${name}` : null;
}

export function parseStagingFileName(
  name: string,
): { id: string; extension: string } | null {
  const match = STAGING_FILE.exec(name);
  return match ? { id: match[1], extension: match[2] } : null;
}

export const isStagingTempFile = (name: string): boolean =>
  STAGING_TEMP_FILE.test(name);

export interface ValidatedBrandingImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: number;
  width: number;
  height: number;
  sha256: string;
}

const refuse = (code: string, message: string): never => {
  throw new BadRequestException({ error: { code, message } });
};

/**
 * Authoritative validation of an uploaded logo / cover, reusing the Staff media rules: MIME whitelist (SVG is
 * never accepted), file signature, 5 MB, and for the cover the banner dimension / aspect-ratio rules. On top of
 * them every staged image is size-bounded in pixels and must really decode as a single frame of its claimed format.
 * The client filename and any client path are never read.
 */
export async function validateBrandingUpload(
  kind: BrandingKind,
  file: UploadedImageFile | undefined,
): Promise<ValidatedBrandingImage> {
  if (kind === 'COVER') assertValidCoverImageUpload(file);
  else assertValidImageUpload(file);
  const image = file;
  const dimensions = readImageDimensions(image.buffer, image.mimetype);
  if (dimensions === null)
    return refuse(
      'IMAGE_UNREADABLE',
      'The image could not be read. Upload a different file.',
    );
  if (
    dimensions.width > COVER_IMAGE_MAX_DIMENSION ||
    dimensions.height > COVER_IMAGE_MAX_DIMENSION ||
    dimensions.width * dimensions.height > BRANDING_MAX_PIXELS
  )
    return refuse(
      'IMAGE_DIMENSIONS_TOO_LARGE',
      `The image must be at most ${COVER_IMAGE_MAX_DIMENSION}px on each side.`,
    );
  const metadata = await sharp(image.buffer, {
    limitInputPixels: BRANDING_MAX_PIXELS,
  })
    .metadata()
    .catch(() => null);
  if (
    !metadata ||
    `image/${metadata.format}` !== image.mimetype ||
    (metadata.pages ?? 1) !== 1 ||
    metadata.width !== dimensions.width ||
    metadata.height !== dimensions.height
  )
    return refuse(
      'IMAGE_UNREADABLE',
      'The image could not be read. Upload a different file.',
    );
  // Header metadata alone accepts a truncated or corrupted body: really decode (down-scaled, so memory stays small).
  const decoded = await sharp(image.buffer, {
    limitInputPixels: BRANDING_MAX_PIXELS,
    failOn: 'error',
    sequentialRead: true,
  })
    .resize(32, 32, { fit: 'inside' })
    .toBuffer()
    .then(() => true)
    .catch(() => false);
  if (!decoded)
    return refuse(
      'IMAGE_UNREADABLE',
      'The image could not be read. Upload a different file.',
    );
  return {
    mimeType: image.mimetype as ValidatedBrandingImage['mimeType'],
    bytes: image.buffer.length,
    width: dimensions.width,
    height: dimensions.height,
    sha256: createHash('sha256').update(image.buffer).digest('hex'),
  };
}

// ----------------------------------------------------------------------------- view

/** What the console may see of one asset. NEVER a path, a storage key or the client file name. */
export interface BrandingAssetView {
  present: boolean;
  contentType: string | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
  stagedAt: string | null;
  expiresAt: string | null;
  attached: boolean;
  /** The staged asset (or its replacement slot) expired before it was attached: re-upload or acknowledge it. */
  expired: boolean;
}

export type BrandingView = Record<'logo' | 'cover', BrandingAssetView>;

export interface BrandingRow {
  id: string;
  kind: BrandingKind;
  status: 'STAGED' | 'ATTACHED' | 'DISCARDED';
  contentType: string;
  sizeBytes: number;
  width: number;
  height: number;
  stagedAt: Date;
  expiresAt: Date;
  discardReason: string | null;
  discardedAt: Date | null;
}

export interface BrandingCaseFacts {
  status: OnboardingStatusKey;
  /** The restaurant exists (the asset expiry no longer applies, only the attach step is left). */
  provisioned: boolean;
}

const EMPTY: BrandingAssetView = {
  present: false,
  contentType: null,
  bytes: null,
  width: null,
  height: null,
  stagedAt: null,
  expiresAt: null,
  attached: false,
  expired: false,
};

/** True when a STAGED row is past its expiry and the case has not committed to creating the restaurant yet. */
export const isStagedExpired = (
  row: Pick<BrandingRow, 'status' | 'expiresAt'>,
  facts: BrandingCaseFacts,
  now: Date,
): boolean =>
  row.status === 'STAGED' && !facts.provisioned && row.expiresAt <= now;

/**
 * Per kind: the active row wins; otherwise a surviving EXPIRED marker reports `expired`. The expiry is evaluated
 * here as well as by the sweep, so a view never shows an asset the attach step would refuse.
 */
export function buildBrandingView(
  rows: readonly BrandingRow[],
  facts: BrandingCaseFacts,
  now: Date,
): BrandingView {
  const one = (kind: BrandingKind): BrandingAssetView => {
    const active = rows.find(
      (row) => row.kind === kind && row.status !== 'DISCARDED',
    );
    if (active && !isStagedExpired(active, facts, now))
      return {
        present: true,
        contentType: active.contentType,
        bytes: active.sizeBytes,
        width: active.width,
        height: active.height,
        stagedAt: active.stagedAt.toISOString(),
        expiresAt: active.expiresAt.toISOString(),
        attached: active.status === 'ATTACHED',
        expired: false,
      };
    if (active)
      return {
        ...EMPTY,
        stagedAt: active.stagedAt.toISOString(),
        expiresAt: active.expiresAt.toISOString(),
        expired: true,
      };
    const marker = rows
      .filter(
        (row) =>
          row.kind === kind &&
          row.status === 'DISCARDED' &&
          row.discardReason === 'EXPIRED',
      )
      .sort(
        (a, b) =>
          (b.discardedAt?.getTime() ?? 0) - (a.discardedAt?.getTime() ?? 0),
      )[0];
    return marker
      ? {
          ...EMPTY,
          stagedAt: marker.stagedAt.toISOString(),
          expiresAt: marker.expiresAt.toISOString(),
          expired: true,
        }
      : { ...EMPTY };
  };
  return { logo: one('LOGO'), cover: one('COVER') };
}

export type BrandingProblem =
  'ONBOARDING_BRANDING_LOGO_EXPIRED' | 'ONBOARDING_BRANDING_COVER_EXPIRED';

/**
 * Non-blocking warnings (never gate review or provisioning): an asset expired before the restaurant was created,
 * so provisioning would proceed without it. Only open cases can still fix it.
 */
export function brandingProblems(
  view: BrandingView,
  facts: BrandingCaseFacts,
): BrandingProblem[] {
  if (
    facts.provisioned ||
    !['DRAFT', 'READY_FOR_REVIEW'].includes(facts.status)
  )
    return [];
  return [
    ...(view.logo.expired
      ? (['ONBOARDING_BRANDING_LOGO_EXPIRED'] as const)
      : []),
    ...(view.cover.expired
      ? (['ONBOARDING_BRANDING_COVER_EXPIRED'] as const)
      : []),
  ];
}

export const emptyBrandingView = (): BrandingView => ({
  logo: { ...EMPTY },
  cover: { ...EMPTY },
});
