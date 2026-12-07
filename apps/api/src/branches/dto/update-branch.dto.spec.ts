import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateBranchDto } from './update-branch.dto';

async function validateBody(body: Record<string, unknown>) {
  const instance = plainToInstance(UpdateBranchDto, body);
  const errors = await validate(instance);
  return { instance, errors };
}

describe('UpdateBranchDto', () => {
  it('accepts an empty body with no errors', async () => {
    const { errors } = await validateBody({});

    expect(errors).toHaveLength(0);
  });

  describe('name', () => {
    it('omitted -> accepted, stays undefined', async () => {
      const { instance, errors } = await validateBody({});

      expect(errors).toHaveLength(0);
      expect(instance.name).toBeUndefined();
    });

    it('trims surrounding whitespace', async () => {
      const { instance } = await validateBody({ name: '  Maadi  ' });

      expect(instance.name).toBe('Maadi');
    });

    it('rejects an empty/whitespace-only string (empty after trim)', async () => {
      const { errors } = await validateBody({ name: '   ' });

      const error = errors.find((e) => e.property === 'name');
      expect(error?.constraints).toHaveProperty('isNotEmpty');
    });

    it('rejects explicit null (null is not "omitted")', async () => {
      const { errors } = await validateBody({ name: null });

      expect(errors.some((e) => e.property === 'name')).toBe(true);
    });

    it('rejects a non-string value', async () => {
      const { errors } = await validateBody({ name: 123 });

      expect(errors.some((e) => e.property === 'name')).toBe(true);
    });
  });

  describe('timezone', () => {
    it('omitted -> accepted, stays undefined', async () => {
      const { instance, errors } = await validateBody({});

      expect(errors).toHaveLength(0);
      expect(instance.timezone).toBeUndefined();
    });

    it('trims surrounding whitespace', async () => {
      const { instance } = await validateBody({
        timezone: '  Africa/Cairo  ',
      });

      expect(instance.timezone).toBe('Africa/Cairo');
    });

    it('accepts a valid IANA timezone', async () => {
      const { errors } = await validateBody({ timezone: 'Africa/Cairo' });

      expect(errors).toHaveLength(0);
    });

    it('rejects an invalid IANA timezone', async () => {
      const { errors } = await validateBody({ timezone: 'Not/AZone' });

      const error = errors.find((e) => e.property === 'timezone');
      expect(error?.constraints).toHaveProperty('isTimeZone');
    });

    it('rejects explicit null (null is not "omitted")', async () => {
      const { errors } = await validateBody({ timezone: null });

      expect(errors.some((e) => e.property === 'timezone')).toBe(true);
    });
  });

  describe('phone', () => {
    it('omitted -> stays undefined (unchanged)', async () => {
      const { instance, errors } = await validateBody({});

      expect(instance.phone).toBeUndefined();
      expect(errors).toHaveLength(0);
    });

    it('trims surrounding whitespace', async () => {
      const { instance } = await validateBody({
        phone: '  +20 100 000 0000  ',
      });

      expect(instance.phone).toBe('+20 100 000 0000');
    });

    it('empty/whitespace-only -> null', async () => {
      const { instance, errors } = await validateBody({ phone: '   ' });

      expect(instance.phone).toBeNull();
      expect(errors).toHaveLength(0);
    });

    it('explicit null is accepted (clears)', async () => {
      const { instance, errors } = await validateBody({ phone: null });

      expect(instance.phone).toBeNull();
      expect(errors).toHaveLength(0);
    });

    it('rejects a non-string, non-null value', async () => {
      const { errors } = await validateBody({ phone: 12345 });

      expect(errors.some((e) => e.property === 'phone')).toBe(true);
    });
  });

  describe('address', () => {
    it('omitted -> stays undefined (unchanged)', async () => {
      const { instance, errors } = await validateBody({});

      expect(instance.address).toBeUndefined();
      expect(errors).toHaveLength(0);
    });

    it('trims surrounding whitespace', async () => {
      const { instance } = await validateBody({
        address: '  1 Nile Street  ',
      });

      expect(instance.address).toBe('1 Nile Street');
    });

    it('empty/whitespace-only -> null', async () => {
      const { instance, errors } = await validateBody({ address: '   ' });

      expect(instance.address).toBeNull();
      expect(errors).toHaveLength(0);
    });

    it('explicit null is accepted (clears)', async () => {
      const { instance, errors } = await validateBody({ address: null });

      expect(instance.address).toBeNull();
      expect(errors).toHaveLength(0);
    });
  });

  // `ValidationPipe({ whitelist: true })` (main.ts) is what actually strips
  // unknown request-body fields such as `status`/`id`/`restaurantId` -- a
  // Nest HTTP-pipeline behavior, not something `plainToInstance` alone
  // reproduces at the unit level, so it is proven end-to-end instead
  // (branches-update-http.e2e-spec.ts, authority section). At the DTO
  // level, `name`/`timezone`/`phone`/`address` are the only declared/
  // validated properties -- `status` is not declared here at all.
  describe('whatsappNumber', () => {
    it('omitted -> undefined (leave unchanged)', async () => {
      const { instance, errors } = await validateBody({});
      expect(errors).toHaveLength(0);
      expect(instance.whatsappNumber).toBeUndefined();
    });

    it('trims; empty or whitespace-only and explicit null both mean clear (null)', async () => {
      expect((await validateBody({ whatsappNumber: '  +201012345678 ' })).instance.whatsappNumber).toBe('+201012345678');
      expect((await validateBody({ whatsappNumber: '   ' })).instance.whatsappNumber).toBeNull();
      expect((await validateBody({ whatsappNumber: null })).instance.whatsappNumber).toBeNull();
    });

    it('rejects a non-string value and an absurdly long value', async () => {
      expect((await validateBody({ whatsappNumber: 123 })).errors.some((e) => e.property === 'whatsappNumber')).toBe(true);
      expect((await validateBody({ whatsappNumber: '+'.padEnd(80, '1') })).errors.some((e) => e.property === 'whatsappNumber')).toBe(true);
    });
  });
  describe('confirmedWhatsappDestination (DEC-078 pair-bound confirmation)', () => {
    const errorsFor = async (body: Record<string, unknown>) =>
      (await validateBody(body)).errors.filter((e) => e.property === 'confirmedWhatsappDestination');

    it('omitted -> undefined', async () => {
      const { instance, errors } = await validateBody({});
      expect(errors).toHaveLength(0);
      expect(instance.confirmedWhatsappDestination).toBeUndefined();
    });

    it('accepts an explicit pair; null (and blank) mean "no destination"', async () => {
      const ok = await validateBody({
        confirmedWhatsappDestination: { currentNumber: ' +201000000000 ', nextNumber: null },
      });
      expect(ok.errors).toHaveLength(0);
      expect(ok.instance.confirmedWhatsappDestination).toMatchObject({
        currentNumber: '+201000000000',
        nextNumber: null,
      });
      const blank = await validateBody({
        confirmedWhatsappDestination: { currentNumber: '  ', nextNumber: '+201000000000' },
      });
      expect(blank.errors).toHaveLength(0);
      expect(blank.instance.confirmedWhatsappDestination?.currentNumber).toBeNull();
    });

    it('requires BOTH keys, so a confirmation can never be implied', async () => {
      expect(await errorsFor({ confirmedWhatsappDestination: {} })).not.toHaveLength(0);
      expect(await errorsFor({ confirmedWhatsappDestination: { currentNumber: null } })).not.toHaveLength(0);
      expect(await errorsFor({ confirmedWhatsappDestination: { nextNumber: '+201000000000' } })).not.toHaveLength(0);
    });

    it('rejects a boolean (the removed flag), wrong types and absurd lengths', async () => {
      expect(await errorsFor({ confirmedWhatsappDestination: true })).not.toHaveLength(0);
      expect(
        await errorsFor({ confirmedWhatsappDestination: { currentNumber: 1, nextNumber: null } }),
      ).not.toHaveLength(0);
      expect(
        await errorsFor({
          confirmedWhatsappDestination: { currentNumber: '+'.padEnd(80, '1'), nextNumber: null },
        }),
      ).not.toHaveLength(0);
    });
  });
});
