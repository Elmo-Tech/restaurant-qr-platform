import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import {
  brandingKindFromParam,
  brandingProblems,
  buildBrandingView,
  extensionForMime,
  finalAssetPath,
  isStagedExpired,
  isStagingTempFile,
  parseStagingFileName,
  stagingFileName,
  validateBrandingUpload,
  type BrandingRow,
} from './onboarding-branding';

const ID = '3f1c2a54-8d3e-4b6a-9c71-0a5b2d4e6f81';

async function image(
  width: number,
  height: number,
  format: 'png' | 'jpeg' | 'webp' = 'png',
) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 10, g: 120, b: 200 },
    },
  })
    [format]()
    .toBuffer();
}

const file = (buffer: Buffer, mimetype: string) => ({
  originalname: '../../etc/passwd.svg',
  mimetype,
  size: buffer.length,
  buffer,
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BadRequestException) {
      return (error.getResponse() as { error: { code: string } }).error.code;
    }
    throw error;
  }
  return 'ACCEPTED';
}

describe('branding identity helpers', () => {
  it('maps only logo / cover URL segments to a kind', () => {
    expect(brandingKindFromParam('logo')).toBe('LOGO');
    expect(brandingKindFromParam('cover')).toBe('COVER');
    for (const bad of ['LOGO', 'banner', '', '__proto__', 'constructor'])
      expect(brandingKindFromParam(bad)).toBeNull();
  });

  it('derives file names and the public media path only from a server uuid and a supported mime', () => {
    expect(stagingFileName(ID, 'image/png')).toBe(`${ID}.png`);
    expect(finalAssetPath(ID, 'image/webp')).toBe(`/media/${ID}.webp`);
    expect(extensionForMime('image/jpeg')).toBe('jpg');
    expect(stagingFileName(ID, 'image/svg+xml')).toBeNull();
    expect(stagingFileName('../escape', 'image/png')).toBeNull();
    expect(finalAssetPath(`${ID}/../x`, 'image/png')).toBeNull();
  });

  it('recognises only our own staging file names', () => {
    expect(parseStagingFileName(`${ID}.jpg`)).toEqual({
      id: ID,
      extension: 'jpg',
    });
    for (const bad of [
      `${ID}.svg`,
      `../${ID}.png`,
      `${ID}.png.exe`,
      'logo.png',
      `${ID.toUpperCase()}.png`,
    ])
      expect(parseStagingFileName(bad)).toBeNull();
    expect(isStagingTempFile(`.tmp-${ID}`)).toBe(true);
    expect(isStagingTempFile('.tmp-x')).toBe(false);
  });
});

describe('validateBrandingUpload', () => {
  it('accepts a PNG / JPEG / WebP logo and reports server-measured facts, ignoring the client name', async () => {
    for (const [format, mime] of [
      ['png', 'image/png'],
      ['jpeg', 'image/jpeg'],
      ['webp', 'image/webp'],
    ] as const) {
      const buffer = await image(320, 200, format);
      const result = await validateBrandingUpload('LOGO', file(buffer, mime));
      expect(result).toMatchObject({
        mimeType: mime,
        bytes: buffer.length,
        width: 320,
        height: 200,
      });
      expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('refuses SVG, however it is labelled', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect(
      await codeOf(validateBrandingUpload('LOGO', file(svg, 'image/svg+xml'))),
    ).toBe('INVALID_IMAGE_TYPE');
    expect(
      await codeOf(validateBrandingUpload('LOGO', file(svg, 'image/png'))),
    ).toBe('INVALID_IMAGE_TYPE');
    expect(
      await codeOf(validateBrandingUpload('COVER', file(svg, 'image/png'))),
    ).toBe('INVALID_IMAGE_TYPE');
  });

  it('refuses a missing file, a wrong signature, a mismatched MIME and an oversized file', async () => {
    expect(await codeOf(validateBrandingUpload('LOGO', undefined))).toBe(
      'IMAGE_REQUIRED',
    );
    const png = await image(100, 100, 'png');
    expect(
      await codeOf(validateBrandingUpload('LOGO', file(png, 'image/jpeg'))),
    ).toBe('INVALID_IMAGE_TYPE');
    expect(
      await codeOf(
        validateBrandingUpload(
          'LOGO',
          file(Buffer.from('GIF89a......'), 'image/gif'),
        ),
      ),
    ).toBe('INVALID_IMAGE_TYPE');
    const big = Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]);
    expect(
      await codeOf(validateBrandingUpload('LOGO', file(big, 'image/png'))),
    ).toBe('IMAGE_TOO_LARGE');
  });

  it('refuses an image that does not really decode (truncated body behind a valid header)', async () => {
    const png = await image(900, 400, 'png');
    const truncated = png.subarray(0, 64);
    expect(
      await codeOf(
        validateBrandingUpload('COVER', file(truncated, 'image/png')),
      ),
    ).toBe('IMAGE_UNREADABLE');
  });

  it('applies the banner rules to a cover and a pixel cap to every image', async () => {
    expect(
      await codeOf(
        validateBrandingUpload(
          'COVER',
          file(await image(1600, 900), 'image/png'),
        ),
      ),
    ).toBe('ACCEPTED');
    expect(
      await codeOf(
        validateBrandingUpload(
          'COVER',
          file(await image(400, 200), 'image/png'),
        ),
      ),
    ).toBe('COVER_IMAGE_TOO_SMALL');
    expect(
      await codeOf(
        validateBrandingUpload(
          'COVER',
          file(await image(1000, 1000), 'image/png'),
        ),
      ),
    ).toBe('COVER_IMAGE_INVALID_ASPECT_RATIO');
    expect(
      await codeOf(
        validateBrandingUpload(
          'LOGO',
          file(await image(6001, 20), 'image/png'),
        ),
      ),
    ).toBe('IMAGE_DIMENSIONS_TOO_LARGE');
    // A logo is not held to the banner ratio.
    expect(
      await codeOf(
        validateBrandingUpload(
          'LOGO',
          file(await image(1000, 1000), 'image/png'),
        ),
      ),
    ).toBe('ACCEPTED');
  });
});

describe('branding view', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const hour = 3_600_000;
  const row = (over: Partial<BrandingRow> = {}): BrandingRow => ({
    id: ID,
    kind: 'LOGO',
    status: 'STAGED',
    contentType: 'image/png',
    sizeBytes: 1234,
    width: 300,
    height: 200,
    stagedAt: new Date(now.getTime() - hour),
    expiresAt: new Date(now.getTime() + hour),
    discardReason: null,
    discardedAt: null,
    ...over,
  });
  const open = { status: 'DRAFT' as const, provisioned: false };

  it('shows an active asset without any identity, path or key', () => {
    const view = buildBrandingView([row()], open, now);
    expect(view.logo).toEqual({
      present: true,
      contentType: 'image/png',
      bytes: 1234,
      width: 300,
      height: 200,
      stagedAt: '2026-12-03T11:00:00.000Z',
      expiresAt: '2026-12-03T13:00:00.000Z',
      attached: false,
      expired: false,
    });
    expect(view.cover.present).toBe(false);
    expect(JSON.stringify(view)).not.toMatch(/media|path|\.png|3f1c2a54/);
  });

  it('reports an attached asset', () => {
    const view = buildBrandingView(
      [row({ kind: 'COVER', status: 'ATTACHED' })],
      { status: 'MENU_SETUP', provisioned: true },
      now,
    );
    expect(view.cover).toMatchObject({ present: true, attached: true });
  });

  it('treats a staged asset past its expiry as expired before the sweep runs, but only until the restaurant exists', () => {
    const stale = row({ expiresAt: new Date(now.getTime() - 1) });
    expect(isStagedExpired(stale, open, now)).toBe(true);
    const view = buildBrandingView([stale], open, now);
    expect(view.logo).toMatchObject({ present: false, expired: true });
    expect(brandingProblems(view, open)).toEqual([
      'ONBOARDING_BRANDING_LOGO_EXPIRED',
    ]);
    const provisioned = { status: 'MENU_SETUP' as const, provisioned: true };
    expect(isStagedExpired(stale, provisioned, now)).toBe(false);
    expect(
      brandingProblems(
        buildBrandingView([stale], provisioned, now),
        provisioned,
      ),
    ).toEqual([]);
  });

  it('keeps an EXPIRED marker visible, ignores other discards, and is silent on closed cases', () => {
    const marker = row({
      kind: 'COVER',
      status: 'DISCARDED',
      discardReason: 'EXPIRED',
      discardedAt: now,
    });
    const view = buildBrandingView(
      [
        marker,
        row({
          status: 'DISCARDED',
          discardReason: 'REMOVED',
          discardedAt: now,
        }),
      ],
      open,
      now,
    );
    expect(view.cover.expired).toBe(true);
    expect(view.logo).toMatchObject({ present: false, expired: false });
    expect(brandingProblems(view, open)).toEqual([
      'ONBOARDING_BRANDING_COVER_EXPIRED',
    ]);
    expect(
      brandingProblems(view, { status: 'CANCELLED', provisioned: false }),
    ).toEqual([]);
    // A newer active asset wins over an old marker.
    expect(
      buildBrandingView([marker, row({ kind: 'COVER' })], open, now).cover,
    ).toMatchObject({
      present: true,
      expired: false,
    });
  });
});
