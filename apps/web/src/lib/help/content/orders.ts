import type { HelpFaqEntry } from '../types.ts';
import { L, info, warning } from './helpers.ts';

/** Orders: the lifecycle, why orders may be missing, order types, table sessions and the Kitchen screen. */
export const orderEntries: readonly HelpFaqEntry[] = [
  {
    id: 'orders.flow',
    category: 'orders',
    starterFor: ['orders'],
    question: L('How does an order move from new to served?', 'كيف يتحرك الطلب من جديد إلى مُقدَّم؟'),
    answer: [
      L(
        'A new order starts as Pending and waits for you: Accept it or Reject it. After that it moves step by step: Start preparing, Mark ready, then Mark served. A delivery order adds an Out for delivery step.',
        'يبدأ الطلب الجديد «قيد الانتظار» وينتظر قرارك: اقبله أو ارفضه. بعدها يتقدم خطوة خطوة: بدء التحضير، ثم جاهز، ثم تم التقديم. ويضيف طلب التوصيل خطوة «في الطريق».',
      ),
      L(
        'Each step needs its own permission, so you may only see some of the buttons. An accepted order can still be cancelled until it is ready.',
        'كل خطوة تحتاج صلاحيتها الخاصة، لذلك قد ترى بعض الأزرار فقط. ويمكن إلغاء الطلب المقبول إلى أن يصبح جاهزًا.',
      ),
    ],
    needs: ['ordersAccept'],
    actions: [{ destination: 'orders' }, { destination: 'kitchen' }],
    followUps: ['orders.kitchen', 'orders.none'],
    keywords: {
      en: ['accept order', 'reject order', 'order status', 'order flow', 'pending order', 'mark ready', 'mark served', 'cancel order', 'process order'],
      ar: ['قبول الطلب', 'رفض الطلب', 'حالة الطلب', 'مراحل الطلب', 'طلب جديد', 'جاهز', 'تم التقديم', 'الغاء الطلب'],
    },
  },
  {
    id: 'orders.none',
    category: 'orders',
    starterFor: ['orders'],
    question: L('Why don\'t I see the Orders page or my orders?', 'لماذا لا أرى صفحة الطلبات أو طلباتي؟'),
    answer: [
      L(
        'Orders appear in the dashboard only when your package includes dashboard ordering or table ordering, and your account has permission to view orders. If guests order only through WhatsApp, those orders stay in WhatsApp.',
        'تظهر الطلبات في لوحة التحكم فقط عندما تشمل باقتك الطلب عبر لوحة التحكم أو الطلب من الطاولة ويكون لحسابك صلاحية عرض الطلبات. وإذا كان الضيوف يطلبون عبر واتساب فقط فتبقى الطلبات في واتساب.',
      ),
      L(
        'Orders also follow your branch access: you see the branches your account is linked to.',
        'وتتبع الطلبات صلاحيات الفروع: ترى الفروع المرتبطة بحسابك.',
      ),
    ],
    actions: [{ destination: 'orders' }, { destination: 'subscription' }],
    followUps: ['whatsapp.where', 'branches.scope'],
    notes: ({ access }) => {
      const notes = [];
      if (!access.features.dashboardOrdering && !access.features.tableOrdering) {
        notes.push(
          warning(
            'Your package does not send orders to the dashboard, so the Orders page is not available.',
            'باقتك لا ترسل الطلبات إلى لوحة التحكم، لذلك صفحة الطلبات غير متاحة.',
          ),
        );
      } else if (!access.canViewOrders) {
        notes.push(
          warning(
            'Your account does not have permission to view orders. Ask an owner or a manager.',
            'ليس لحسابك صلاحية عرض الطلبات. اطلب من المالك أو المدير.',
          ),
        );
      } else {
        notes.push(info('Your package and account can open the Orders page.', 'باقتك وحسابك يسمحان بفتح صفحة الطلبات.'));
      }
      return notes;
    },
    keywords: {
      en: ['no orders', 'orders missing', 'orders page missing', 'cant see orders', 'orders not showing', 'where are my orders'],
      ar: ['لا توجد طلبات', 'الطلبات مفقودة', 'صفحة الطلبات غير موجودة', 'لا ارى الطلبات', 'الطلبات لا تظهر'],
    },
  },
  {
    id: 'orders.types',
    category: 'orders',
    question: L('How do I switch pickup, delivery or table ordering on or off?', 'كيف أشغّل أو أوقف الاستلام أو التوصيل أو الطلب من الطاولة؟'),
    answer: [
      L(
        'Open How guests order in Restaurant Settings and choose where guests can place orders. A channel that is switched off shows a view-only menu: guests can browse but cannot order.',
        'افتح استقبال الطلبات في إعدادات المطعم واختر أين يمكن للضيوف الطلب. القناة المتوقفة تعرض منيو للعرض فقط: يتصفح الضيوف ولا يطلبون.',
      ),
      L(
        'Delivery also needs at least one active delivery zone before it appears on the menu.',
        'ويحتاج التوصيل أيضًا إلى منطقة توصيل فعّالة واحدة على الأقل قبل أن يظهر في المنيو.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'ordering' }, { destination: 'delivery' }],
    followUps: ['branches.delivery', 'qr.table-view-only'],
    notes: ({ access }) => {
      const on = (flag: boolean) => (flag ? 'on' : 'off');
      const onAr = (flag: boolean) => (flag ? 'مفعّل' : 'متوقف');
      return [
        info(
          `Right now: pickup ${on(access.channels.pickup)}, delivery ${on(access.channels.delivery)}, table ordering ${on(access.channels.table)}.`,
          `حاليًا: الاستلام ${onAr(access.channels.pickup)}، التوصيل ${onAr(access.channels.delivery)}، الطلب من الطاولة ${onAr(access.channels.table)}.`,
        ),
      ];
    },
    keywords: {
      en: ['pickup', 'delivery', 'order types', 'turn off ordering', 'stop orders', 'enable delivery', 'enable pickup', 'view only menu'],
      ar: ['استلام', 'توصيل', 'انواع الطلبات', 'ايقاف الطلبات', 'تفعيل التوصيل', 'تفعيل الاستلام', 'منيو للعرض فقط'],
    },
  },
  {
    id: 'orders.tables',
    category: 'orders',
    question: L('How do table orders and table sessions work?', 'كيف تعمل طلبات الطاولات وجلسات الطاولة؟'),
    answer: [
      L(
        'Tables & QR shows each table with its current session. Guests order by scanning the table\'s QR code. Closing a session stops further ordering from that table until a new session opens; orders already placed keep moving through the kitchen as usual.',
        'تعرض الطاولات ورموز QR كل طاولة مع جلستها الحالية. يطلب الضيوف بمسح رمز QR الخاص بالطاولة. إغلاق الجلسة يوقف الطلب من هذه الطاولة حتى تُفتح جلسة جديدة؛ أما الطلبات المقدَّمة فتكمل طريقها في المطبخ كالمعتاد.',
      ),
    ],
    needs: ['tableOrderingPackage'],
    actions: [{ destination: 'tables' }],
    followUps: ['qr.table', 'qr.table-view-only'],
    keywords: {
      en: ['table session', 'close session', 'open session', 'table orders', 'dine in', 'tables', 'close table'],
      ar: ['جلسة الطاولة', 'اغلاق الجلسة', 'فتح جلسة', 'طلبات الطاولات', 'الطاولات', 'اغلاق الطاولة'],
    },
  },
  {
    id: 'orders.kitchen',
    category: 'orders',
    question: L('What is the Kitchen screen?', 'ما هي شاشة المطبخ؟'),
    answer: [
      L(
        'The Kitchen screen shows tickets for orders that were accepted, so the kitchen can prepare them and mark them ready. A pending order is not a kitchen ticket until someone accepts it.',
        'تعرض شاشة المطبخ تذاكر الطلبات المقبولة ليحضّرها المطبخ ويحدّدها جاهزة. الطلب قيد الانتظار ليس تذكرة مطبخ حتى يقبله أحد.',
      ),
      L(
        'It is part of some packages, and it needs the kitchen permission.',
        'وهي جزء من بعض الباقات وتحتاج صلاحية المطبخ.',
      ),
    ],
    actions: [{ destination: 'kitchen' }, { destination: 'orders' }],
    followUps: ['orders.flow'],
    keywords: {
      en: ['kitchen', 'kitchen screen', 'kitchen ticket', 'kds', 'kitchen display', 'preparing'],
      ar: ['المطبخ', 'شاشة المطبخ', 'تذكرة المطبخ', 'تحضير', 'قيد التحضير'],
    },
  },
];
