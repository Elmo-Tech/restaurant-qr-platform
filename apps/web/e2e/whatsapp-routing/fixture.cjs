/* eslint-disable @typescript-eslint/no-require-imports -- The isolated runner loads compiled Nest/Prisma from a verified build directory. */
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { PrismaPg } = require('@prisma/adapter-pg');

const token = process.env.WR_DB_TOKEN;
const dbPort = Number(process.env.WR_PG_PORT);
const dbUrl = process.env.WR_DB_URL;
if (!/^[0-9a-f]{36}$/.test(token ?? '') || !Number.isInteger(dbPort) || dbPort < 1024 || dbPort > 65535 ||
    dbUrl !== `postgresql://wr_runner:${token}@127.0.0.1:${dbPort}/whatsapp_routing` || !process.env.WR_API_BUILD) {
  throw new Error('Refusing fixture access without the isolated WhatsApp-routing runner identity.');
}
const { PrismaClient } = require(path.join(process.env.WR_API_BUILD, 'generated/prisma/client.js'));
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl }) });

const RESTAURANT_NUMBER = '+201012345678';

async function assertDisposableDatabase() {
  const [identity] = await prisma.$queryRaw`
    SELECT current_database() AS db, current_user AS owner,
           current_setting('server_version_num')::integer AS version,
           shobj_description(oid, 'pg_database') AS marker
    FROM pg_database WHERE datname = current_database()`;
  if (identity.db !== 'whatsapp_routing' || identity.owner !== 'wr_runner' || identity.marker !== `wr:${token}` ||
      identity.version < 180000 || identity.version >= 190000) {
    throw new Error('Fixture access refused: database identity does not match this WhatsApp-routing PostgreSQL 18 run.');
  }
}

const translated = (field, en, ar) => [{ locale: 'en', [field]: en }, { locale: 'ar', [field]: ar }];

/**
 * Two Branches (Nile, Giza). Delivery zones exist only for the Branches listed in `zones`, so a Delivery
 * order has a single, auto-selected Branch and the Branch under test is unambiguous.
 */
async function seedWorld({ whatsapp = true, zones = ['nile', 'giza'], restaurantNumber = RESTAURANT_NUMBER } = {}) {
  const unique = randomUUID();
  const { id: restaurantId } = await prisma.restaurant.create({
    data: {
      publicId: `it-wr-${unique}`, name: 'WR Kitchen', status: 'ACTIVE',
      defaultLocale: 'en', currencyCode: 'EGP', countryCode: 'EG',
      whatsappOrderingEnabled: whatsapp, whatsappNumber: restaurantNumber,
      locales: { create: ['en', 'ar'].map(locale => ({ locale, isActive: true })) },
      features: { create: [{ feature: 'WHATSAPP_ORDERING', enabled: true }] },
    },
  });
  const branches = {};
  for (const [key, en, ar] of [['nile', 'Nile Branch', 'فرع النيل'], ['giza', 'Giza Branch', 'فرع الجيزة']]) {
    const { id } = await prisma.branch.create({
      data: {
        restaurantId, publicId: `it-wr-branch-${key}-${unique}`, name: en, status: 'ACTIVE', timezone: 'Africa/Cairo',
        translations: { create: translated('name', en, ar) },
      },
    });
    let zoneId = null;
    if (zones.includes(key)) {
      ({ id: zoneId } = await prisma.deliveryZone.create({
        data: { restaurantId, branchId: id, name: `${en} Zone`, status: 'ACTIVE', displayOrder: 0, deliveryFee: '30.00', minimumOrder: '0.00' },
      }));
    }
    branches[key] = { id, name: en, nameAr: ar, zoneId };
  }
  const genericQr = `it-wr-generic-${unique}`;
  await prisma.qrCode.create({ data: { restaurantId, publicCode: genericQr, type: 'GENERIC', status: 'ACTIVE' } });
  const { id: menuId } = await prisma.menu.create({
    data: {
      restaurantId, nameInternal: 'WR Menu', status: 'ACTIVE', displayOrder: 0, isPrimary: true,
      translations: { create: translated('name', 'WR Menu', 'قائمة WR') },
    },
  });
  const { id: categoryId } = await prisma.category.create({
    data: { restaurantId, menuId, status: 'ACTIVE', displayOrder: 0, translations: { create: translated('name', 'Grill', 'مشويات') } },
  });
  const { id: productId } = await prisma.product.create({
    data: {
      publicId: `it-wr-product-${unique}`, restaurantId, categoryId, status: 'ACTIVE', availability: 'AVAILABLE',
      basePrice: '100.00', displayOrder: 0, allowCustomerNotes: false, featured: false,
      translations: { create: translated('name', 'WR Kofta', 'كفتة WR') },
    },
  });
  return { restaurantId, branches, genericQr, productId, product: { name: 'WR Kofta', nameAr: 'كفتة WR' }, unique };
}

async function addStaff(w, kind, { branchIds = null } = {}) {
  const { PasswordHasherService } = require(path.join(process.env.WR_API_BUILD, 'auth/password/password-hasher.service.js'));
  const { starterRoleData, } = require(path.join(process.env.WR_API_BUILD, 'auth/permission/starter-roles.js'));
  const email = `it-wr-${kind.toLowerCase()}-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { id: userId } = await prisma.user.create({ data: {
    email, emailNormalized: email, status: 'ACTIVE', passwordHash: await new PasswordHasherService().hashPassword(password),
  } });
  let role = await prisma.restaurantRole.findFirst({ where: { restaurantId: w.restaurantId, kind } });
  role ??= await prisma.restaurantRole.create({ data: { restaurantId: w.restaurantId, ...starterRoleData(kind) } });
  const { id: membershipId } = await prisma.restaurantMembership.create({ data: {
    restaurantId: w.restaurantId, userId, roleId: role.id, role: kind, status: 'ACTIVE', allBranches: branchIds === null,
  } });
  for (const branchId of branchIds ?? []) {
    await prisma.restaurantMembershipBranch.create({ data: { restaurantMembershipId: membershipId, branchId } });
  }
  return { email, password };
}

const counts = async w => ({
  orders: await prisma.order.count({ where: { restaurantId: w.restaurantId } }),
  receipts: await prisma.whatsappOrderReceipt.count({ where: { restaurantId: w.restaurantId } }),
  connections: await prisma.whatsappConnection.count({ where: { restaurantId: w.restaurantId } }),
});
const storedBranchNumber = async branch => (await prisma.branch.findUniqueOrThrow({ where: { id: branch.id } })).whatsappNumber;

module.exports = { prisma, assertDisposableDatabase, seedWorld, addStaff, counts, storedBranchNumber, RESTAURANT_NUMBER };
