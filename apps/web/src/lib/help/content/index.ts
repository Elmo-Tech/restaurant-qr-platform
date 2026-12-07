import type { HelpCategoryDef, HelpFaqEntry } from '../types.ts';
import { L } from './helpers.ts';
import { menuEntries } from './menu.ts';
import { productEntries } from './products.ts';
import { branchEntries } from './branches.ts';
import { whatsappEntries } from './whatsapp.ts';
import { orderEntries } from './orders.ts';
import { qrEntries } from './qr.ts';
import { designEntries } from './design.ts';
import { subscriptionEntries } from './subscription.ts';

/**
 * The curated FAQ. To add a question: append an entry to the file of its category (or add a new file here).
 * `content.test.mjs` checks the invariants -- unique ids, both languages, valid follow-ups and destinations --
 * so a mistake fails the unit tests instead of reaching a user.
 */
export const HELP_CATEGORIES: readonly HelpCategoryDef[] = [
  { id: 'menu', label: L('Menu', 'المنيو'), description: L('Menus, categories, offers, import', 'القوائم والأقسام والعروض والاستيراد') },
  { id: 'products', label: L('Products', 'المنتجات'), description: L('Prices, sizes, add-ons, photos', 'الأسعار والأحجام والإضافات والصور') },
  { id: 'branches', label: L('Branches', 'الفروع'), description: L('Hours, delivery zones, branch access', 'المواعيد ومناطق التوصيل وصلاحيات الفروع') },
  { id: 'whatsapp', label: L('WhatsApp', 'واتساب'), description: L('WhatsApp ordering and numbers', 'الطلب عبر واتساب والأرقام') },
  { id: 'orders', label: L('Orders', 'الطلبات'), description: L('Order steps, tables, kitchen', 'مراحل الطلب والطاولات والمطبخ') },
  { id: 'qr', label: L('QR codes', 'رموز QR'), description: L('Restaurant and table QR codes', 'رمز المطعم ورموز الطاولات') },
  { id: 'design', label: L('Design', 'التصميم'), description: L('Template, logo, announcements', 'القالب والشعار والإعلانات') },
  { id: 'subscription', label: L('Subscription', 'الاشتراك'), description: L('Plan, upgrades, missing features', 'الخطة والترقية والميزات الغائبة') },
];

export const HELP_ENTRIES: readonly HelpFaqEntry[] = [
  ...menuEntries,
  ...productEntries,
  ...branchEntries,
  ...whatsappEntries,
  ...orderEntries,
  ...qrEntries,
  ...designEntries,
  ...subscriptionEntries,
];

const BY_ID = new Map(HELP_ENTRIES.map((entry) => [entry.id, entry]));

export function helpEntryById(id: string): HelpFaqEntry | undefined {
  return BY_ID.get(id);
}
