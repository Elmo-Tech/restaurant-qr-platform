import type { HelpAccess, HelpFaqEntry, HelpNote } from '../types.ts';
import { L, info, warning } from './helpers.ts';

/** Subscription and access: the plan page, upgrade / renewal requests, and why a feature or page may be missing. */

const FEATURE_LABELS: readonly { flag: (a: HelpAccess) => boolean; en: string; ar: string }[] = [
  { flag: (a) => a.features.whatsappOrdering, en: 'WhatsApp ordering', ar: 'الطلب عبر واتساب' },
  { flag: (a) => a.features.dashboardOrdering || a.features.tableOrdering, en: 'orders in the dashboard', ar: 'الطلبات في لوحة التحكم' },
  { flag: (a) => a.features.tableOrdering, en: 'table ordering', ar: 'الطلب من الطاولة' },
  { flag: (a) => a.features.kitchen, en: 'the Kitchen screen', ar: 'شاشة المطبخ' },
  { flag: (a) => a.features.offers, en: 'Offers', ar: 'العروض المجمّعة' },
  { flag: (a) => a.features.promotions, en: 'advanced promotions', ar: 'العروض الترويجية المتقدمة' },
  { flag: (a) => !a.features.singleDesign, en: 'more than one menu design', ar: 'أكثر من تصميم للمنيو' },
];

function missingFeatures(access: HelpAccess): { en: string; ar: string }[] {
  return FEATURE_LABELS.filter((feature) => !feature.flag(access));
}

export const subscriptionEntries: readonly HelpFaqEntry[] = [
  {
    id: 'subscription.plan',
    category: 'subscription',
    starterFor: ['subscription'],
    question: L('Where do I see my plan and what it includes?', 'أين أرى خطتي وما تشمله؟'),
    answer: [
      L(
        'My subscription shows your plan, what it includes and how to get more out of Wayta. You can also compare plans there: what you have, and what each plan would add.',
        'يعرض اشتراكي خطتك وما تشمله وكيف تستفيد من وايتا أكثر. ويمكنك أيضًا مقارنة الخطط هناك: ما لديك وما تضيفه كل خطة.',
      ),
      L(
        'This page needs permission to manage the restaurant.',
        'هذه الصفحة تحتاج صلاحية إدارة المطعم.',
      ),
    ],
    actions: [{ destination: 'subscription' }],
    followUps: ['subscription.upgrade', 'subscription.access'],
    notes: ({ access }) =>
      access.canViewSubscription
        ? []
        : [
            warning(
              'Your account cannot open My subscription. Ask an owner or a manager to check the plan for you.',
              'لا يستطيع حسابك فتح اشتراكي. اطلب من المالك أو المدير الاطلاع على الخطة نيابةً عنك.',
            ),
          ],
    keywords: {
      en: ['subscription', 'plan', 'package', 'my plan', 'what is included', 'pricing', 'compare plans', 'billing'],
      ar: ['اشتراك', 'الاشتراك', 'خطة', 'باقة', 'خطتي', 'ما يشمله', 'الاسعار', 'مقارنة الخطط'],
    },
  },
  {
    id: 'subscription.upgrade',
    category: 'subscription',
    question: L('How do I upgrade or renew my plan?', 'كيف أرقّي خطتي أو أجدّدها؟'),
    answer: [
      L(
        'On My subscription, choose "Request this plan" for an upgrade, or "Request renewal" to continue. Nothing changes yet: the Wayta team contacts you to agree the details and then activates it.',
        'في اشتراكي اختر «اطلب هذه الخطة» للترقية أو «اطلب التجديد» للاستمرار. لا يتغير شيء الآن: يتواصل معك فريق وايتا للاتفاق على التفاصيل ثم يفعّل الخطة.',
      ),
      L(
        'You can add an optional message, such as a good time to call. An open request is shown on the page.',
        'يمكنك إضافة رسالة اختيارية، مثل وقت مناسب للاتصال. ويظهر الطلب المفتوح في الصفحة.',
      ),
    ],
    actions: [{ destination: 'subscription' }],
    followUps: ['subscription.plan', 'subscription.access'],
    keywords: {
      en: ['upgrade', 'upgrade subscription', 'upgrade plan', 'renew', 'renewal', 'request plan', 'change plan', 'expired', 'subscription expired', 'more features'],
      ar: ['ترقية', 'ترقية الاشتراك', 'ترقية الخطة', 'تجديد الاشتراك', 'تجديد', 'اطلب الخطة', 'تغيير الخطة', 'انتهى الاشتراك', 'مزايا اكثر'],
    },
  },
  {
    id: 'subscription.access',
    category: 'subscription',
    starterFor: ['subscription'],
    question: L('Why is a page or feature missing for me?', 'لماذا تغيب صفحة أو ميزة عندي؟'),
    answer: [
      L(
        'There are four possible reasons. Your package may not include the feature. Your account may lack the permission for it. Your account may be limited to specific branches while the feature affects the whole restaurant. Or the restaurant itself may be inactive or suspended, which closes most pages to staff.',
        'هناك أربعة أسباب محتملة. قد لا تشمل باقتك الميزة. وقد يفتقر حسابك إلى الصلاحية اللازمة. وقد يكون حسابك محدودًا بفروع محددة بينما الميزة تخص المطعم كله. أو قد يكون المطعم نفسه غير مفعّل أو موقوفًا، وهذا يغلق معظم الصفحات أمام الموظفين.',
      ),
      L(
        'The pages you cannot open are left out of the navigation on purpose, instead of being shown disabled.',
        'الصفحات التي لا تستطيع فتحها تُحذف من التنقل عمدًا بدلًا من عرضها معطّلة.',
      ),
    ],
    actions: [{ destination: 'subscription' }, { destination: 'staff' }],
    followUps: ['branches.scope', 'subscription.plan'],
    notes: ({ access }): HelpNote[] => {
      const notes: HelpNote[] = [];
      const missing = missingFeatures(access);
      if (missing.length > 0) {
        notes.push(
          warning(
            `Not included in your package: ${missing.map((item) => item.en).join(', ')}.`,
            `غير مشمول في باقتك: ${missing.map((item) => item.ar).join('، ')}.`,
          ),
        );
      } else {
        notes.push(info('Your package includes all the features this assistant can explain.', 'تشمل باقتك كل الميزات التي يشرحها هذا المساعد.'));
      }
      if (!access.allBranches) {
        notes.push(
          warning(
            'Your account is limited to specific branches, so whole-restaurant settings are read-only for you.',
            'حسابك محدود بفروع محددة، لذلك تكون إعدادات المطعم الكاملة للعرض فقط بالنسبة لك.',
          ),
        );
      }
      return notes;
    },
    keywords: {
      en: ['missing page', 'missing feature', 'not available', 'not included', 'locked', 'no access', 'permission', 'permissions', 'why cant i see'],
      ar: ['صفحة مفقودة', 'ميزة مفقودة', 'غير متاح', 'غير مشمول', 'مقفل', 'لا توجد صلاحية', 'صلاحيات', 'لماذا لا ارى'],
    },
  },
];
