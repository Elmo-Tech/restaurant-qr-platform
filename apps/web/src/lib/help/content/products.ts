import type { HelpFaqEntry } from '../types.ts';
import { L, info } from './helpers.ts';

/** Products: creating, availability, prices, sizes, add-ons, photos, discounts, suggestions. Grounded in the product editor. */
export const productEntries: readonly HelpFaqEntry[] = [
  {
    id: 'products.add',
    category: 'products',
    starterFor: ['products', 'menu'],
    question: L('How do I add a product?', 'كيف أضيف منتجًا؟'),
    answer: [
      L(
        'Open Menus & Products, pick the category, and choose Add product. Fill in the name, the category and the price, then press "Create & Continue".',
        'افتح القوائم والمنتجات، واختر القسم، ثم اضغط إضافة منتج. اكتب الاسم والقسم والسعر، ثم اضغط «إنشاء ومتابعة».',
      ),
      L(
        'You continue to the product\'s Edit page, where you can add sizes, add-ons and a photo. A category must exist first.',
        'ثم تنتقل إلى صفحة تعديل المنتج حيث يمكنك إضافة الأحجام والإضافات والصورة. يجب أن يكون هناك قسم أولًا.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [
      { destination: 'newProduct', label: L('Add a product', 'إضافة منتج') },
      { destination: 'menus' },
    ],
    followUps: ['products.sizes', 'products.addons', 'products.photo'],
    keywords: {
      en: ['add product', 'new product', 'create product', 'add item', 'add dish', 'add food', 'new dish'],
      ar: ['اضافة منتج', 'منتج جديد', 'انشاء منتج', 'اضافة صنف', 'اضافة وجبة', 'صنف جديد'],
    },
  },
  {
    id: 'products.availability',
    category: 'products',
    starterFor: ['products'],
    question: L('How do I hide a product or mark it sold out?', 'كيف أخفي منتجًا أو أحدد أنه نفد؟'),
    answer: [
      L(
        'These are two separate switches. Turning off Active hides the product from guests without deleting it. Turning off Available marks it as sold out: guests still see it, marked unavailable.',
        'هما مفتاحان منفصلان. إيقاف «فعّال» يُخفي المنتج عن الضيوف دون حذفه. إيقاف «متاح» يعني أنه نفد: يراه الضيوف مع علامة غير متاح.',
      ),
      L(
        'The availability switch is on each product row in Menus & Products, so you can change it quickly during service.',
        'مفتاح التوفر موجود في صف كل منتج في القوائم والمنتجات، فيمكنك تغييره بسرعة أثناء التشغيل.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['products.price', 'products.readonly'],
    keywords: {
      en: ['sold out', 'hide product', 'unavailable', 'out of stock', 'disable product', 'availability', 'deactivate product', 'remove product from menu'],
      ar: ['نفد', 'اخفاء منتج', 'غير متاح', 'خلص', 'ايقاف منتج', 'التوفر', 'اخفاء صنف'],
    },
  },
  {
    id: 'products.price',
    category: 'products',
    question: L('How do I change a price?', 'كيف أغيّر السعر؟'),
    answer: [
      L(
        'Open the product from Menus & Products and change its price, then save. Prices are plain amounts with up to two decimals, for example 10.50.',
        'افتح المنتج من القوائم والمنتجات وغيّر سعره ثم احفظ. الأسعار مبالغ عادية بخانتين عشريتين كحد أقصى، مثل 10.50.',
      ),
      L(
        'If the product has sizes, its price follows the cheapest size, so change the prices in the Sizes section instead.',
        'إذا كان للمنتج أحجام فسعره يتبع أرخص حجم، لذلك غيّر الأسعار في قسم الأحجام.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['products.sizes', 'products.discount'],
    keywords: {
      en: ['change price', 'edit price', 'update price', 'product price', 'price', 'prices', 'raise price'],
      ar: ['تغيير السعر', 'تعديل السعر', 'تحديث السعر', 'سعر المنتج', 'السعر', 'الاسعار', 'سعر'],
    },
  },
  {
    id: 'products.sizes',
    category: 'products',
    question: L('How do I add sizes to a product?', 'كيف أضيف أحجامًا لمنتج؟'),
    answer: [
      L(
        'Use sizes when the same item comes in different sizes at different prices, such as Small, Medium and Large. Enter each size with its full price, as printed on your menu.',
        'استخدم الأحجام عندما يأتي الصنف نفسه بأحجام وأسعار مختلفة، مثل صغير ووسط وكبير. اكتب كل حجم بسعره الكامل كما في المنيو المطبوع.',
      ),
      L(
        'Create the product first, then open its Edit page to add sizes. A size that was already ordered cannot be deleted; hide it from guests instead.',
        'أنشئ المنتج أولًا ثم افتح صفحة تعديله لإضافة الأحجام. الحجم الذي سبق طلبه لا يمكن حذفه، فأخفِه عن الضيوف بدلًا من ذلك.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['products.addons', 'products.price'],
    keywords: {
      en: ['size', 'sizes', 'small medium large', 'variant', 'variants', 'add size', 'different sizes'],
      ar: ['حجم', 'احجام', 'صغير وسط كبير', 'مقاسات', 'اضافة حجم', 'اختيارات الحجم'],
    },
  },
  {
    id: 'products.addons',
    category: 'products',
    question: L('How do I add extras or add-ons?', 'كيف أضيف إضافات للمنتج؟'),
    answer: [
      L(
        'In the product\'s Edit page, add an add-on group: required or optional choices that guests pick before adding the product to the cart, such as extras or sauces. Deactivating a group or an option hides it from guests without affecting past orders.',
        'في صفحة تعديل المنتج أضف مجموعة إضافات: اختيارات إجبارية أو اختيارية يحددها الضيف قبل إضافة المنتج إلى السلة، مثل الإضافات أو الصلصات. إيقاف مجموعة أو خيار يُخفيه عن الضيوف دون التأثير على الطلبات السابقة.',
      ),
      L(
        'To reuse the same group on many products, create it once in the Modifier Library and apply it from each product.',
        'لإعادة استخدام المجموعة نفسها على منتجات كثيرة، أنشئها مرة واحدة في مكتبة الإضافات وطبّقها من كل منتج.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'modifierLibrary' }, { destination: 'menus' }],
    followUps: ['products.sizes', 'products.discount'],
    keywords: {
      en: ['add on', 'add ons', 'addon', 'extras', 'modifier', 'modifiers', 'options', 'toppings', 'sauces', 'modifier library'],
      ar: ['اضافات', 'اضافة اضافات', 'خيارات', 'مكتبة الاضافات', 'صلصات', 'توبينج', 'اضافه'],
    },
  },
  {
    id: 'products.photo',
    category: 'products',
    question: L('How do I add or change a product photo?', 'كيف أضيف صورة منتج أو أغيّرها؟'),
    answer: [
      L(
        'Open the product and upload a photo in its image section. Use JPEG, PNG or WebP, up to 5 MB. When you are creating the product, the photo is uploaded once the product is created.',
        'افتح المنتج وارفع صورة في قسم الصورة. استخدم JPEG أو PNG أو WebP بحجم حتى 5 ميغابايت. عند إنشاء منتج جديد تُرفع الصورة بعد إنشائه.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['products.add', 'design.cover'],
    keywords: {
      en: ['product photo', 'product image', 'add photo', 'upload image', 'change image', 'picture', 'food photo'],
      ar: ['صورة المنتج', 'صورة المنتج', 'اضافة صورة', 'رفع صورة', 'تغيير الصورة', 'صور الاكل'],
    },
  },
  {
    id: 'products.discount',
    category: 'products',
    question: L('How do I put a discount on one product?', 'كيف أضع خصمًا على منتج واحد؟'),
    answer: [
      L(
        'Open the product and use its Discount section: choose a percentage or a fixed amount, and optionally a start and end date. The dates follow each branch\'s local time, and both the start and end days are included.',
        'افتح المنتج واستخدم قسم الخصم: اختر نسبة أو مبلغًا ثابتًا، وحدّد تاريخ بداية ونهاية اختياريًا. تتبع التواريخ التوقيت المحلي لكل فرع، ويُحتسب يوم البداية ويوم النهاية.',
      ),
      L(
        'You can turn the discount off to pause it without losing its settings. Paid extras are not discounted, and totals are always calculated by the system.',
        'يمكنك إيقاف الخصم لتجميده دون فقد إعداداته. لا تُخصم الإضافات المدفوعة، وتُحسب الإجماليات دائمًا بواسطة النظام.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }],
    followUps: ['menu.promotions', 'products.price'],
    keywords: {
      en: ['product discount', 'discount product', 'discount on item', 'percentage discount', 'fixed discount', 'sale price'],
      ar: ['خصم على منتج', 'خصم المنتج', 'خصم على صنف', 'نسبة الخصم', 'خصم ثابت', 'سعر مخفض'],
    },
  },
  {
    id: 'products.suggestions',
    category: 'products',
    question: L('How do I suggest dishes to guests at the cart?', 'كيف أقترح أطباقًا للضيوف عند السلة؟'),
    answer: [
      L(
        'When a guest opens the cart, the menu can suggest dishes that go with their order. In Settings > Suggestions choose Off, Manual, Automatic or Both.',
        'عندما يفتح الضيف السلة يمكن للمنيو اقتراح أطباق تناسب طلبه. من إعدادات الاقتراحات اختر إيقاف أو يدوي أو تلقائي أو كلاهما.',
      ),
      L(
        'Manual picks are chosen inside each product\'s editor. Automatic suggestions are learned from your own served orders and need no setup.',
        'تُحدَّد الاختيارات اليدوية داخل محرر كل منتج. أما الاقتراحات التلقائية فتتعلمها من طلباتك المقدَّمة ولا تحتاج إعدادًا.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'suggestions' }, { destination: 'menus' }],
    followUps: ['products.add'],
    keywords: {
      en: ['suggestions', 'suggest dishes', 'recommend', 'recommendations', 'upsell', 'complete your meal', 'cross sell'],
      ar: ['اقتراحات', 'اقتراح اطباق', 'ترشيحات', 'اكمل وجبتك', 'اقتراحات المنتجات'],
    },
  },
  {
    id: 'products.readonly',
    category: 'products',
    question: L('Why can\'t I edit products?', 'لماذا لا أستطيع تعديل المنتجات؟'),
    answer: [
      L(
        'Changing the menu needs permission to manage the menu and access to all branches, because the menu is shared by every branch. Without that you can still see products and their status.',
        'تعديل المنيو يحتاج صلاحية إدارة المنيو والوصول إلى كل الفروع، لأن المنيو مشترك بين كل الفروع. بدونها يمكنك فقط رؤية المنتجات وحالتها.',
      ),
    ],
    needs: ['menuWrite'],
    actions: [{ destination: 'menus' }, { destination: 'staff' }],
    followUps: ['branches.scope', 'products.add'],
    notes: ({ access }) =>
      access.canManageMenu
        ? [info('Good news: your account can change the menu.', 'خبر جيد: يمكن لحسابك تعديل المنيو.')]
        : [],
    keywords: {
      en: ['cannot edit', 'cant edit', 'view only', 'read only', 'no permission product', 'edit disabled', 'why cant i change'],
      ar: ['لا استطيع التعديل', 'عرض فقط', 'قراءة فقط', 'مفيش صلاحية', 'التعديل غير متاح', 'ليش ما اقدر اعدل'],
    },
  },
];
