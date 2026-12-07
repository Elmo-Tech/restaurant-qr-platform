import type { HelpFaqEntry } from '../types.ts';
import { L, info, warning } from './helpers.ts';

/** QR codes: the restaurant QR (pickup and delivery), table QRs (dine-in), appearance and inactive codes. */
export const qrEntries: readonly HelpFaqEntry[] = [
  {
    id: 'qr.restaurant',
    category: 'qr',
    starterFor: ['qr', 'design'],
    question: L('Where do I find, print or download my restaurant QR?', 'أين أجد رمز QR للمطعم وأطبعه أو أنزّله؟'),
    answer: [
      L(
        'Open Share Menu & QR. The restaurant QR is one code for the whole restaurant, used for pickup and delivery, and it opens your current menu. There you also find the menu link, its visual style, a preview and the downloads.',
        'افتح مشاركة المنيو وQR. رمز QR للمطعم رمز واحد للمطعم كله يُستخدم للاستلام والتوصيل ويفتح منيوك الحالي. وستجد هناك أيضًا رابط المنيو ومظهره والمعاينة وخيارات التحميل.',
      ),
      L(
        'Creating or switching the restaurant QR needs permission to manage tables with access to all branches.',
        'إنشاء رمز QR للمطعم أو تفعيله يحتاج صلاحية إدارة الطاولات مع الوصول إلى كل الفروع.',
      ),
    ],
    needs: ['genericQrWrite'],
    actions: [{ destination: 'shareQr' }],
    followUps: ['qr.table', 'qr.style', 'qr.inactive'],
    keywords: {
      en: ['qr', 'qr code', 'restaurant qr', 'download qr', 'print qr', 'menu link', 'share menu', 'menu qr'],
      ar: ['رمز qr', 'كيو ار', 'باركود', 'رمز المطعم', 'تحميل qr', 'طباعة qr', 'رابط المنيو', 'مشاركة المنيو'],
    },
  },
  {
    id: 'qr.table',
    category: 'qr',
    question: L('How do I get a QR code for each table?', 'كيف أحصل على رمز QR لكل طاولة؟'),
    answer: [
      L(
        'Tables & QR lists your tables. Each table has its own QR code, which you can download or print, and it opens the menu for that table. Table QR codes are for dine-in; the restaurant QR is for pickup and delivery.',
        'تعرض الطاولات ورموز QR طاولاتك. لكل طاولة رمز QR خاص بها يمكنك تنزيله أو طباعته، ويفتح المنيو لهذه الطاولة. رموز الطاولات للطلب داخل المطعم، أما رمز المطعم فللاستلام والتوصيل.',
      ),
    ],
    needs: ['tableOrderingPackage', 'tablesWrite'],
    actions: [{ destination: 'tables' }],
    followUps: ['qr.restaurant', 'orders.tables', 'qr.table-view-only'],
    keywords: {
      en: ['table qr', 'qr for table', 'qr per table', 'add table', 'new table', 'table code', 'print table qr'],
      ar: ['رمز الطاولة', 'qr للطاولة', 'اضافة طاولة', 'طاولة جديدة', 'طباعة رمز الطاولة', 'كود الطاولة'],
    },
  },
  {
    id: 'qr.style',
    category: 'qr',
    question: L('How do I change how my QR code looks?', 'كيف أغيّر شكل رمز QR؟'),
    answer: [
      L(
        'The QR appearance is saved for the whole restaurant and applied to the restaurant QR and every table QR. Keep strong contrast so phones can scan it: the code must be darker than the background.',
        'يُحفظ مظهر QR للمطعم كله ويُطبَّق على رمز المطعم ورموز كل الطاولات. حافظ على تباين قوي ليتمكن الهاتف من مسحه: يجب أن يكون الرمز أغمق من الخلفية.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'shareQr' }],
    followUps: ['qr.restaurant', 'design.change'],
    keywords: {
      en: ['qr color', 'qr style', 'qr logo', 'qr appearance', 'change qr look', 'qr contrast', 'scan problem'],
      ar: ['لون qr', 'شكل qr', 'شعار qr', 'مظهر qr', 'تغيير شكل الرمز', 'مشكلة المسح'],
    },
  },
  {
    id: 'qr.inactive',
    category: 'qr',
    question: L('My QR says it is no longer active. What do I do?', 'يظهر أن رمز QR لم يعد فعّالًا. ماذا أفعل؟'),
    answer: [
      L(
        'If the restaurant QR is inactive, scanning a printed copy shows "QR code is no longer active", and guests cannot place pickup or delivery orders. Reactivate it in Share Menu & QR and the printed copies work again.',
        'إذا كان رمز المطعم غير فعّال فإن مسح نسخة مطبوعة يعرض «رمز QR لم يعد فعّالًا» ولا يستطيع الضيوف طلب الاستلام أو التوصيل. أعد تفعيله من مشاركة المنيو وQR وتعمل النسخ المطبوعة من جديد.',
      ),
      L(
        'Deactivating it deliberately has the same effect on printed copies, so it asks you to confirm.',
        'وإيقافه عمدًا له التأثير نفسه على النسخ المطبوعة، لذلك يُطلب منك التأكيد.',
      ),
    ],
    needs: ['genericQrWrite'],
    actions: [{ destination: 'shareQr' }],
    followUps: ['qr.restaurant'],
    keywords: {
      en: ['qr not working', 'qr inactive', 'no longer active', 'qr stopped', 'reactivate qr', 'qr error', 'printed qr not working'],
      ar: ['qr لا يعمل', 'رمز غير فعال', 'لم يعد فعالا', 'اعادة تفعيل qr', 'رمز مطبوع لا يعمل'],
    },
  },
  {
    id: 'qr.table-view-only',
    category: 'qr',
    question: L('Guests who scan a table QR can only browse. Why?', 'الضيوف الذين يمسحون رمز الطاولة يتصفحون فقط. لماذا؟'),
    answer: [
      L(
        'When table ordering is switched off, a table QR code shows a view-only menu: guests can browse but cannot order, and staff take their orders. You can switch it back on under How guests order.',
        'عندما يكون الطلب من الطاولة متوقفًا يعرض رمز الطاولة منيو للعرض فقط: يتصفح الضيوف ولا يطلبون، ويأخذ الموظفون طلباتهم. يمكنك إعادة تفعيله من استقبال الطلبات.',
      ),
      L(
        'Table ordering is also part of the package. If it is not included, the table board is not available.',
        'والطلب من الطاولة جزء من الباقة أيضًا. وإذا لم يكن مشمولًا فلوحة الطاولات غير متاحة.',
      ),
    ],
    needs: ['tableOrderingPackage', 'settingsWrite'],
    actions: [{ destination: 'ordering' }, { destination: 'tables' }],
    followUps: ['orders.tables', 'orders.types'],
    notes: ({ access }) =>
      access.features.tableOrdering
        ? [
            access.channels.table
              ? info('Table ordering is currently on for your restaurant.', 'الطلب من الطاولة مفعّل حاليًا في مطعمك.')
              : warning('Table ordering is currently off for your restaurant.', 'الطلب من الطاولة متوقف حاليًا في مطعمك.'),
          ]
        : [],
    keywords: {
      en: ['view only', 'cannot order', 'guests cant order', 'table ordering off', 'browse only', 'table qr view only'],
      ar: ['للعرض فقط', 'لا يمكن الطلب', 'الضيوف لا يستطيعون الطلب', 'الطلب من الطاولة متوقف', 'تصفح فقط'],
    },
  },
];
