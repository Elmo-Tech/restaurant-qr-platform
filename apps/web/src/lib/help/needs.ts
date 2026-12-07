import type { HelpAccess, HelpNeed, HelpUnavailableReason, Localized } from './types.ts';
import { L } from './content/helpers.ts';

/**
 * What a user must be ABLE TO DO for an answer to be actionable for them, and the sentence that explains a gap.
 * The checks reuse the facts `buildHelpAccess` flattened from the Membership; this table adds no authorization
 * rule of its own. An unmet need never hides an answer: it adds a note telling the user the true reason.
 */
interface NeedDef {
  /** `null` when the user can do it, otherwise why not. */
  unmet: (access: HelpAccess) => HelpUnavailableReason | null;
  text: Partial<Record<HelpUnavailableReason, Localized>>;
}

const ASK_OWNER_EN = 'Ask an owner or a manager, or ask them to update your access.';
const ASK_OWNER_AR = 'اطلب من المالك أو المدير تنفيذ ذلك، أو تعديل صلاحياتك.';

const ALL_BRANCHES_EN =
  'Your account is limited to specific branches, and this change needs access to all branches because it affects the whole restaurant.';
const ALL_BRANCHES_AR =
  'حسابك مقيّد بفروع محددة، وهذا التغيير يحتاج الوصول إلى كل الفروع لأنه يخص المطعم كله.';

/** `permission` (the right grant is missing) or `branchScope` (the grant exists but only for some branches). */
function writeNeed(
  hasGrant: (a: HelpAccess) => boolean,
  isWriter: (a: HelpAccess) => boolean,
  permissionText: Localized,
): NeedDef {
  return {
    unmet: (a) => (isWriter(a) ? null : hasGrant(a) && !a.allBranches ? 'branchScope' : 'permission'),
    text: {
      permission: permissionText,
      branchScope: L(`${ALL_BRANCHES_EN} ${ASK_OWNER_EN}`, `${ALL_BRANCHES_AR} ${ASK_OWNER_AR}`),
    },
  };
}

const packageNeed = (
  included: (a: HelpAccess) => boolean,
  text: Localized,
): NeedDef => ({ unmet: (a) => (included(a) ? null : 'package'), text: { package: text } });

export const NEEDS: Record<HelpNeed, NeedDef> = {
  menuWrite: writeNeed(
    (a) => a.hasMenuManage,
    (a) => a.canManageMenu,
    L(
      `You can look at the menu but not change it. Changing it needs menu management permission. ${ASK_OWNER_EN}`,
      `يمكنك عرض المنيو دون تعديله. التعديل يحتاج صلاحية إدارة المنيو. ${ASK_OWNER_AR}`,
    ),
  ),
  branchWrite: {
    unmet: (a) => (a.canManageBranches ? null : 'permission'),
    text: {
      permission: L(
        `Changing branches needs branch management permission. ${ASK_OWNER_EN}`,
        `تعديل الفروع يحتاج صلاحية إدارة الفروع. ${ASK_OWNER_AR}`,
      ),
    },
  },
  branchCreate: writeNeed(
    (a) => a.canManageBranches,
    (a) => a.canCreateBranch,
    L(
      `Adding a branch needs branch management permission. ${ASK_OWNER_EN}`,
      `إضافة فرع تحتاج صلاحية إدارة الفروع. ${ASK_OWNER_AR}`,
    ),
  ),
  branchWhatsapp: writeNeed(
    (a) => a.canManageBranches,
    (a) => a.canEditBranchWhatsapp,
    L(
      `Setting a branch WhatsApp number needs branch management permission with access to all branches. ${ASK_OWNER_EN}`,
      `تحديد رقم واتساب للفرع يحتاج صلاحية إدارة الفروع مع الوصول إلى كل الفروع. ${ASK_OWNER_AR}`,
    ),
  ),
  settingsWrite: writeNeed(
    (a) => a.hasRestaurantManage,
    (a) => a.canManageSettings,
    L(
      `Changing restaurant settings needs permission to manage the restaurant. ${ASK_OWNER_EN}`,
      `تعديل إعدادات المطعم يحتاج صلاحية إدارة المطعم. ${ASK_OWNER_AR}`,
    ),
  ),
  genericQrWrite: writeNeed(
    (a) => a.canManageTables,
    (a) => a.canManageGenericQr,
    L(
      `Creating or switching the restaurant QR needs permission to manage tables. ${ASK_OWNER_EN}`,
      `إنشاء رمز QR للمطعم أو تفعيله يحتاج صلاحية إدارة الطاولات. ${ASK_OWNER_AR}`,
    ),
  ),
  tablesWrite: {
    unmet: (a) => (a.canManageTables ? null : 'permission'),
    text: {
      permission: L(
        `Changing tables needs permission to manage tables. ${ASK_OWNER_EN}`,
        `تعديل الطاولات يحتاج صلاحية إدارة الطاولات. ${ASK_OWNER_AR}`,
      ),
    },
  },
  promotionsWrite: writeNeed(
    (a) => a.canOpenPromotions,
    (a) => a.canManagePromotions,
    L(
      `You can view promotions and preview them, but changing them needs promotion management permission with access to all branches. ${ASK_OWNER_EN}`,
      `يمكنك عرض العروض الترويجية ومعاينتها، لكن تعديلها يحتاج صلاحية إدارة العروض مع الوصول إلى كل الفروع. ${ASK_OWNER_AR}`,
    ),
  ),
  ordersAccept: {
    unmet: (a) => (a.canAcceptOrders ? null : 'permission'),
    text: {
      permission: L(
        `Accepting or rejecting orders needs its own permission, which your account does not have. ${ASK_OWNER_EN}`,
        `قبول الطلبات أو رفضها يحتاج صلاحية خاصة غير متوفرة في حسابك. ${ASK_OWNER_AR}`,
      ),
    },
  },
  whatsappOrderingPackage: packageNeed(
    (a) => a.features.whatsappOrdering,
    L(
      'WhatsApp ordering is not included in your package. The subscription page shows what each plan adds.',
      'الطلب عبر واتساب غير مشمول في باقتك. تعرض صفحة الاشتراك ما تضيفه كل خطة.',
    ),
  ),
  menuImportPackage: {
    unmet: (a) => (a.isDemo ? 'demo' : a.features.menuImport ? null : 'package'),
    text: {
      package: L(
        'Importing a menu from a file is not turned on for your restaurant. Ask the Wayta team to turn it on, or add products by hand.',
        'استيراد المنيو من ملف غير مفعّل لمطعمك. اطلب من فريق وايتا تفعيله، أو أضف المنتجات يدويًا.',
      ),
      demo: L(
        'Importing a menu from a file is turned off in demo restaurants on purpose. You can still add products by hand.',
        'استيراد المنيو من ملف متوقف عمدًا في المطاعم التجريبية. يمكنك إضافة المنتجات يدويًا.',
      ),
    },
  },
  offersPackage: packageNeed(
    (a) => a.features.offers,
    L('Offers are not included in your package.', 'العروض المجمّعة غير مشمولة في باقتك.'),
  ),
  promotionsPackage: packageNeed(
    (a) => a.features.promotions,
    L(
      'Advanced promotions are not turned on for your restaurant. A discount on a single product is still available.',
      'العروض الترويجية المتقدمة غير مفعّلة لمطعمك. ما زال بإمكانك وضع خصم على منتج واحد.',
    ),
  ),
  tableOrderingPackage: packageNeed(
    (a) => a.features.tableOrdering,
    L(
      'Table ordering is not included in your package. Your restaurant QR for pickup and delivery still works.',
      'الطلب من الطاولة غير مشمول في باقتك. ما زال رمز QR للمطعم (للاستلام والتوصيل) يعمل.',
    ),
  ),
  designPackage: {
    unmet: (a) => (a.features.singleDesign ? 'package' : null),
    text: {
      package: L(
        'Your package includes one menu design (Classic). The subscription page shows the plans that add more designs.',
        'تشمل باقتك تصميمًا واحدًا للمنيو (Classic). تعرض صفحة الاشتراك الخطط التي تضيف تصاميم أكثر.',
      ),
    },
  },
};
