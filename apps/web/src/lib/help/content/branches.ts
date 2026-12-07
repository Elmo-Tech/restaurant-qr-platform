import type { HelpFaqEntry } from '../types.ts';
import { L, info, warning } from './helpers.ts';

/** Branches: adding, opening hours, delivery zones and Branch scope. Grounded in Restaurant Settings > Branches. */
export const branchEntries: readonly HelpFaqEntry[] = [
  {
    id: 'branches.add',
    category: 'branches',
    starterFor: ['branches'],
    question: L('How do I add a branch?', 'كيف أضيف فرعًا؟'),
    answer: [
      L(
        'Open Branches & operations in Restaurant Settings and add a branch. From the same area you manage each branch\'s opening hours and delivery zones.',
        'افتح الفروع والتشغيل في إعدادات المطعم وأضف فرعًا. ومن المنطقة نفسها تدير مواعيد العمل ومناطق التوصيل لكل فرع.',
      ),
      L(
        'Adding a branch needs branch management permission and access to all branches.',
        'إضافة فرع تحتاج صلاحية إدارة الفروع مع الوصول إلى كل الفروع.',
      ),
    ],
    needs: ['branchCreate'],
    actions: [{ destination: 'branches' }],
    followUps: ['branches.hours', 'branches.delivery', 'whatsapp.branch-number'],
    keywords: {
      en: ['add branch', 'new branch', 'create branch', 'second branch', 'another location', 'branches'],
      ar: ['اضافة فرع', 'فرع جديد', 'انشاء فرع', 'فرع ثاني', 'الفروع', 'فروع'],
    },
  },
  {
    id: 'branches.hours',
    category: 'branches',
    question: L('How do opening hours work?', 'كيف تعمل مواعيد العمل؟'),
    answer: [
      L(
        'Set each branch\'s opening hours under Opening hours. Guests see "Open now" or "Closed" on the menu.',
        'حدّد مواعيد عمل كل فرع من صفحة مواعيد العمل. يرى الضيوف «مفتوح الآن» أو «مغلق» في المنيو.',
      ),
      L(
        'While a branch is closed, the menu stays browsable but pickup and delivery orders are not accepted. Table orders are not affected. Hours cannot overlap.',
        'عندما يكون الفرع مغلقًا يبقى المنيو متاحًا للتصفح لكن لا تُقبل طلبات الاستلام والتوصيل. طلبات الطاولات لا تتأثر. ولا يمكن أن تتداخل الفترات.',
      ),
    ],
    needs: ['branchWrite'],
    actions: [{ destination: 'hours' }],
    followUps: ['branches.delivery', 'orders.types'],
    keywords: {
      en: ['opening hours', 'working hours', 'open now', 'closed', 'business hours', 'schedule', 'hours'],
      ar: ['مواعيد العمل', 'ساعات العمل', 'مفتوح الان', 'مغلق', 'اوقات الدوام', 'المواعيد'],
    },
  },
  {
    id: 'branches.delivery',
    category: 'branches',
    question: L('How do I set up delivery zones and fees?', 'كيف أضبط مناطق التوصيل والرسوم؟'),
    answer: [
      L(
        'Add delivery zones under Delivery zones, each with its fee (a fee of 0 is fine). Guests can order delivery from a branch only while the branch is active and has at least one active delivery zone.',
        'أضف مناطق التوصيل من صفحة مناطق التوصيل مع رسوم كل منطقة (الرسوم صفر مقبولة). يمكن للضيوف طلب التوصيل من فرع فقط عندما يكون الفرع فعّالًا وله منطقة توصيل فعّالة واحدة على الأقل.',
      ),
      L(
        'Delivery itself also has to be switched on under How guests order.',
        'ويجب أيضًا تفعيل التوصيل نفسه من صفحة استقبال الطلبات.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'delivery' }, { destination: 'ordering' }],
    followUps: ['orders.types', 'branches.hours'],
    notes: ({ access }) =>
      access.channels.delivery
        ? []
        : [warning('Delivery is currently switched off for your restaurant.', 'التوصيل متوقف حاليًا في مطعمك.')],
    keywords: {
      en: ['delivery zone', 'delivery zones', 'delivery fee', 'delivery area', 'delivery charge', 'minimum order delivery'],
      ar: ['مناطق التوصيل', 'منطقة توصيل', 'رسوم التوصيل', 'مصاريف التوصيل', 'نطاق التوصيل'],
    },
  },
  {
    id: 'branches.scope',
    category: 'branches',
    question: L('Why do I only see some branches?', 'لماذا أرى بعض الفروع فقط؟'),
    answer: [
      L(
        'A staff account is either linked to every branch or only to specific ones. When it is limited to specific branches, you see and work with those branches only.',
        'حساب الموظف إما مرتبط بكل الفروع أو بفروع محددة فقط. عندما يكون محدودًا بفروع معيّنة فإنك ترى هذه الفروع وتعمل عليها فقط.',
      ),
      L(
        'Settings that affect the whole restaurant, such as the menu, order types and the restaurant QR, need access to all branches.',
        'الإعدادات التي تخص المطعم كله، مثل المنيو وأنواع الطلبات ورمز QR للمطعم، تحتاج الوصول إلى كل الفروع.',
      ),
    ],
    actions: [{ destination: 'staff' }],
    followUps: ['products.readonly', 'subscription.access'],
    notes: ({ access }) =>
      access.allBranches
        ? [info('Your account covers all branches.', 'حسابك يشمل كل الفروع.')]
        : [
            warning(
              'Your account is limited to specific branches. To change that, ask an owner or a manager.',
              'حسابك محدود بفروع معيّنة. لتغيير ذلك اطلب من المالك أو المدير.',
            ),
          ],
    keywords: {
      en: ['branch access', 'branch scope', 'only one branch', 'missing branch', 'cant see branch', 'assigned branches', 'all branches'],
      ar: ['صلاحية الفرع', 'فروع محددة', 'فرع واحد فقط', 'فرع مفقود', 'لا ارى الفرع', 'كل الفروع'],
    },
  },
];
