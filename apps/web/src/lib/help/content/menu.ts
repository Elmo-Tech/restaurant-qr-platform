import type { HelpFaqEntry } from '../types.ts';
import { L } from './helpers.ts';

/** Menu structure, languages, offers, promotions and import. Grounded in the Menus & Products and Electronic Menu pages. */
export const menuEntries: readonly HelpFaqEntry[] = [
  {
    id: 'menu.structure',
    category: 'menu',
    starterFor: ['menu'],
    question: L('How is my menu organized?', 'كيف يتم تنظيم المنيو؟'),
    answer: [
      L(
        'Your menu is built in three levels: a menu, the categories inside it, and the products inside each category. Every product needs a category.',
        'يتكوّن المنيو من ثلاثة مستويات: القائمة، ثم الأقسام داخلها، ثم المنتجات داخل كل قسم. كل منتج يحتاج إلى قسم.',
      ),
      L(
        'The Electronic Menu page groups everything by task: Menus & Products, Menu Design, Guest Experience, and Share Menu & QR.',
        'تجمع صفحة المنيو الإلكتروني كل شيء حسب المهمة: القوائم والمنتجات، وتصميم المنيو، وتجربة الضيف، ومشاركة المنيو وQR.',
      ),
    ],
    actions: [{ destination: 'menuHub' }, { destination: 'menus' }],
    followUps: ['menu.category', 'products.add', 'menu.primary'],
    keywords: {
      en: ['menu structure', 'organize menu', 'menu categories products', 'how menu works', 'electronic menu', 'menu hub'],
      ar: ['هيكل المنيو', 'تنظيم المنيو', 'اقسام ومنتجات', 'المنيو الالكتروني', 'ازاي المنيو شغال'],
    },
  },
  {
    id: 'menu.category',
    category: 'menu',
    question: L('How do I add or reorder categories?', 'كيف أضيف الأقسام أو أعيد ترتيبها؟'),
    answer: [
      L(
        'Open Menus & Products, choose the menu, and add a category. On a new menu the page walks you through it: create a menu, then a category, then your first product.',
        'افتح القوائم والمنتجات، واختر القائمة، ثم أضف قسمًا. في القائمة الجديدة ترشدك الصفحة: أنشئ قائمة، ثم قسمًا، ثم أول منتج لك.',
      ),
      L(
        'To change the order, use Reorder: drag an item, or use the move up / move down buttons. Clear the search and filters first, because the order can only be changed on the full list.',
        'لتغيير الترتيب استخدم «إعادة الترتيب»: اسحب العنصر أو استخدم أزرار التحريك لأعلى ولأسفل. امسح البحث والفلاتر أولًا، فالترتيب يتغير على القائمة الكاملة فقط.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['products.add', 'menu.structure'],
    keywords: {
      en: ['add category', 'new category', 'create category', 'reorder categories', 'sort categories', 'move category', 'reorder'],
      ar: ['اضافة قسم', 'قسم جديد', 'انشاء قسم', 'ترتيب الاقسام', 'اعادة ترتيب', 'تحريك قسم'],
    },
  },
  {
    id: 'menu.primary',
    category: 'menu',
    question: L('Can I have more than one menu?', 'هل يمكنني إنشاء أكثر من قائمة؟'),
    answer: [
      L(
        'Yes. Menus & Products can hold several menus. One of them carries the Primary badge; use "Set as primary" on another menu to change which one is primary.',
        'نعم. يمكن أن تحتوي القوائم والمنتجات على عدة قوائم. إحداها تحمل شارة «الرئيسية»، واستخدم «تعيين كقائمة رئيسية» على قائمة أخرى لتغيير الرئيسية.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['menu.category', 'menu.start-fresh'],
    keywords: {
      en: ['multiple menus', 'second menu', 'another menu', 'new menu', 'primary menu', 'set primary', 'breakfast menu'],
      ar: ['اكثر من قائمة', 'قائمة ثانية', 'قائمة جديدة', 'القائمة الرئيسية', 'تعيين كقائمة رئيسية', 'منيو تاني'],
    },
  },
  {
    id: 'menu.start-fresh',
    category: 'menu',
    question: L('How do I start my menu from scratch?', 'كيف أبدأ المنيو من جديد؟'),
    answer: [
      L(
        'In Menus & Products, open the Manage menu and choose "Start fresh". All active menus are archived and replaced with a new empty menu. You are asked to confirm first.',
        'في القوائم والمنتجات افتح قائمة «إدارة» واختر «ابدأ من جديد». تتم أرشفة كل القوائم الفعّالة واستبدالها بقائمة جديدة فارغة، ويُطلب منك التأكيد أولًا.',
      ),
      L(
        'Old products, photos and order history stay saved, and your QR code does not change. Guests see the empty menu until you add products.',
        'تبقى المنتجات القديمة والصور وسجل الطلبات محفوظة، ولا يتغير رمز QR. يرى الضيوف القائمة الفارغة إلى أن تضيف منتجات.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['menu.import', 'products.add'],
    keywords: {
      en: ['start fresh', 'start over', 'reset menu', 'clear menu', 'delete all products', 'empty menu', 'new menu from scratch'],
      ar: ['ابدا من جديد', 'مسح المنيو', 'تصفير المنيو', 'حذف كل المنتجات', 'قائمة فارغة'],
    },
  },
  {
    id: 'menu.import',
    category: 'menu',
    starterFor: ['menu'],
    question: L('Can I import my menu from a file or photos?', 'هل يمكنني استيراد المنيو من ملف أو صور؟'),
    answer: [
      L(
        'If menu import is turned on for your restaurant, you can upload photos of your menu, one PDF, or one Excel file. It is read into a draft that you review.',
        'إذا كان استيراد المنيو مفعّلًا لمطعمك، يمكنك رفع صور للمنيو أو ملف PDF واحد أو ملف Excel واحد. تتم قراءته إلى مسودة تراجعها.',
      ),
      L(
        'Nothing is added to your menu until you approve the draft. You can also discard it.',
        'لا يُضاف شيء إلى المنيو إلا بعد اعتمادك للمسودة، ويمكنك أيضًا تجاهلها.',
      ),
    ],
    needs: ['menuImportPackage', 'menuWrite'],
    actions: [{ destination: 'menuImport' }],
    followUps: ['products.add', 'menu.start-fresh'],
    keywords: {
      en: ['import menu', 'upload menu', 'menu from pdf', 'menu from excel', 'menu from photo', 'scan menu', 'import products'],
      ar: ['استيراد المنيو', 'رفع المنيو', 'منيو من ملف', 'منيو من اكسل', 'منيو من صور', 'استيراد المنتجات'],
    },
  },
  {
    id: 'menu.languages',
    category: 'menu',
    question: L('How do I add another language to my menu?', 'كيف أضيف لغة أخرى للمنيو؟'),
    answer: [
      L(
        'Open Menu languages in Restaurant Settings and choose which languages your menu content can be written in, and which is the default. Then fill in the names and descriptions per language in each product.',
        'افتح لغات المنيو في إعدادات المطعم واختر اللغات التي يمكن كتابة محتوى المنيو بها واللغة الافتراضية. ثم اكتب الأسماء والأوصاف لكل لغة داخل كل منتج.',
      ),
      L(
        'This does not change the language of this Staff app. Where a name is missing in a language, guests see the default language.',
        'هذا لا يغيّر لغة تطبيق الموظفين. وإذا كان الاسم ناقصًا بإحدى اللغات يرى الضيوف اللغة الافتراضية.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'languages' }],
    followUps: ['products.add'],
    keywords: {
      en: ['menu language', 'add language', 'translate menu', 'arabic menu', 'english menu', 'translations', 'default language'],
      ar: ['لغات المنيو', 'اضافة لغة', 'ترجمة المنيو', 'منيو عربي', 'منيو انجليزي', 'اللغة الافتراضية'],
    },
  },
  {
    id: 'menu.promotions',
    category: 'menu',
    question: L('How do I run a discount or promotion?', 'كيف أنشئ خصمًا أو عرضًا ترويجيًا؟'),
    answer: [
      L(
        'For one product, open it in Menus & Products and use its Discount section: a percentage or a fixed amount, with optional dates. You can switch it off without losing its settings.',
        'لمنتج واحد افتحه في القوائم والمنتجات واستخدم قسم الخصم: نسبة أو مبلغ ثابت مع تواريخ اختيارية. ويمكنك إيقافه دون فقد إعداداته.',
      ),
      L(
        'The Promotions page covers wider discounts, such as the whole cart, a category, a menu, or the delivery fee, when your package includes it. Totals are always calculated by the system, and paid extras are not discounted.',
        'تغطي صفحة العروض الترويجية خصومات أوسع، مثل السلة كاملة أو قسمًا أو قائمة أو رسوم التوصيل، إذا كانت باقتك تشملها. تُحسب الإجماليات دائمًا بواسطة النظام، ولا تُخصم الإضافات المدفوعة.',
      ),
    ],
    needs: ['promotionsPackage', 'promotionsWrite'],
    actions: [{ destination: 'promotions' }, { destination: 'menus' }],
    followUps: ['products.discount', 'menu.offers'],
    keywords: {
      en: ['promotion', 'promotions', 'discount', 'coupon', 'sale', 'percentage off', 'offer discount', 'cart discount'],
      ar: ['عرض ترويجي', 'العروض الترويجية', 'خصم', 'كوبون', 'تخفيض', 'نسبة خصم', 'خصم على السلة'],
    },
  },
  {
    id: 'menu.offers',
    category: 'menu',
    question: L('What are Offers, and how do I create one?', 'ما هي العروض المجمّعة وكيف أنشئ عرضًا؟'),
    answer: [
      L(
        'Offers are fixed-price deals that guests can order in one tap, with choices inside them, such as a sandwich with a free side or a box of three. They appear first on your guest menu.',
        'العروض المجمّعة صفقات بسعر ثابت يطلبها الضيف بنقرة واحدة مع خيارات بداخلها، مثل ساندويتش مع طبق جانبي مجاني أو علبة من ثلاث قطع. وتظهر أولًا في منيو الضيف.',
      ),
      L(
        'Open the Offers page, add an offer, pick what it always includes, and add a group when the guest must choose something. Switch an offer off to hide it without deleting it.',
        'افتح صفحة العروض وأضف عرضًا واختر ما يشمله دائمًا، وأضف مجموعة عندما يجب على الضيف اختيار شيء. أوقف العرض لإخفائه دون حذفه.',
      ),
    ],
    needs: ['offersPackage', 'menuWrite'],
    actions: [{ destination: 'offers' }],
    followUps: ['menu.promotions'],
    keywords: {
      en: ['offer', 'offers', 'bundle', 'combo', 'meal deal', 'create offer', 'fixed price offer'],
      ar: ['عرض', 'العروض', 'باقة', 'كومبو', 'وجبة مجمعة', 'انشاء عرض', 'عرض بسعر ثابت'],
    },
  },
];
