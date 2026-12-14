/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS test fixture. */
'use strict';
/**
 * Guest Menu hotfix browser fixture: an in-memory stand-in for the ONE Backend route the Guest Menu page needs
 * to render (`GET /api/v1/public/qr/:code/menu`). It exists only so the real Next.js Guest UI can be driven in a
 * browser across restaurant themes without a database. It is NOT evidence about the Backend: pricing, ordering
 * and quotes are never exercised here (the stub answers every other route with 404).
 *
 * The scenario is chosen by the QR code in the URL (`/q/<scenario>`):
 *   classic | list | gallery | menu | floating | centered | compact | editorial   stock templates
 *   ember-EMBER|NOIR|COPPER   bloom-ROSE|LILAC|PEACH   brew-FOREST|MOCHA|SAGE      stock templates with a palette
 *   verde | sherbiny | makkboz | meatlovers                                         exclusive designs
 * Append `+nocontact` to leave every contact field empty, `+phoneonly` for a call number only.
 * Append `+video` to add the "Product sheet / Makkboz card" hotfix category (the customer's video case: a EGP 260
 * product with ten add-ons and `maximumSelections = 4`, a sized product with size-specific add-ons, a sold-out
 * product, a plain product and a long-description product), `+photos` to give those products a photo, and
 * `+promo` to give the video product a Product-scope promotion preview (the quote then discounts the base price only).
 * `+offers` adds one fixed-price Offer whose SINGLE slot has twelve radio choices and whose MULTI slot has eight stepper
 * choices (deep controls far below the fold), `+branches` gives Pickup four Branches (a checkout radio list) and
 * `+delivery` turns Delivery on with one Branch and nine delivery zones (a deep checkout radio list).
 * `+browse` switches ordering off (a browse-only menu: no card can be opened or added).
 * `POST /public/qr/:code/quote` answers for these products by re-resolving every price from the fixture's own
 * catalogue and ignoring any price the request might carry -- a fixture for the browser, NOT Backend evidence.
 * The Restaurant's own theme settings come from the app's real normalisers, so a palette gets its real defaults.
 */
const http = require('node:http');
const path = require('node:path');

const lib = path.resolve(__dirname, '../../src/lib/public-menu');
const settings = {
  ember: require(path.join(lib, 'ember-settings.ts')),
  bloom: require(path.join(lib, 'bloom-settings.ts')),
  brew: require(path.join(lib, 'brew-settings.ts')),
  verde: require(path.join(lib, 'verde-settings.ts')),
  sherbiny: require(path.join(lib, 'sherbiny-settings.ts')),
  makkboz: require(path.join(lib, 'makkboz-settings.ts')),
  meatlovers: require(path.join(lib, 'meat-lovers-settings.ts')),
};

const STOCK = ['classic', 'list', 'gallery', 'menu', 'floating', 'centered', 'compact', 'editorial', 'ember', 'bloom', 'brew'];
const EXCLUSIVE = {
  verde: 'VERDE_NAPOLI_V1',
  sherbiny: 'SHERBINY_FIRE_DOUGH_V1',
  makkboz: 'MAKKBOZ_HERITAGE_V1',
  meatlovers: 'MEAT_LOVERS_BUTCHER_V1',
};

const FULL_CONTACT = {
  phone: '+201001234567',
  whatsapp: '+201001234567',
  hotline: '16512',
  facebookUrl: 'https://www.facebook.com/wayta.test',
  instagramUrl: 'https://www.instagram.com/wayta.test',
  tiktokUrl: 'https://www.tiktok.com/@wayta.test',
  telegramUrl: 'https://t.me/wayta_test',
  youtubeUrl: 'https://www.youtube.com/@wayta.test',
  xUrl: 'https://x.com/wayta_test',
  snapchatUrl: 'https://www.snapchat.com/add/wayta.test',
  mapsUrl: 'https://maps.google.com/?q=wayta',
  websiteUrl: 'https://wayta.test',
};
const EMPTY_CONTACT = Object.fromEntries(Object.keys(FULL_CONTACT).map((key) => [key, null]));

const T = {
  en: {
    restaurant: 'Wayta Test Grill',
    menu: 'Main menu',
    cats: ['Starters', 'Mains', 'Desserts'],
    products: [
      ['Margherita', 'Tomato, mozzarella and basil.'],
      ['Garden salad', 'Crisp greens with lemon dressing.'],
      ['Chicken burger', 'Grilled chicken, pickles and sauce.'],
      ['Family pizza', 'One pizza, three sizes.'],
      ['Beef kofta', 'Charcoal-grilled kofta.'],
      ['Chocolate cake', 'Warm cake with a soft centre.'],
    ],
    modifierGroup: 'Extras',
    modifiers: ['Extra cheese', 'Bacon'],
    sizes: ['Small', 'Medium', 'Large'],
    branch: 'Main Branch',
  },
  ar: {
    restaurant: 'مطعم وايتا التجريبي',
    menu: 'القائمة الرئيسية',
    cats: ['المقبلات', 'الأطباق الرئيسية', 'الحلويات'],
    products: [
      ['مارجريتا', 'طماطم وموزاريلا وريحان.'],
      ['سلطة الحديقة', 'خضار طازجة مع صلصة الليمون.'],
      ['برجر الدجاج', 'دجاج مشوي ومخلل وصلصة.'],
      ['بيتزا عائلية', 'بيتزا واحدة بثلاثة أحجام.'],
      ['كفتة لحم', 'كفتة مشوية على الفحم.'],
      ['كيك الشوكولاتة', 'كيك دافئ بقلب سائل.'],
    ],
    modifierGroup: 'إضافات',
    modifiers: ['جبنة إضافية', 'لحم مقدد'],
    sizes: ['صغير', 'وسط', 'كبير'],
    branch: 'الفرع الرئيسي',
  },
};

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;


const VIDEO = {
  en: {
    category: 'Hotfix specials',
    group: 'Extras',
    cordon: ['Chicken Cordon Bleu', 'Crumbed chicken with cheese and a creamy sauce.'],
    extras: [['Mozzarella', 50], ['Kiri cheese', 25], ['Oriental sausage', 60], ['Sausage', 60], ['Minced beef', 80],
      ['Baladi sausage', 80], ['Pastrami', 80], ['Salami', 80], ['Crispy chicken', 80], ['Chicken', 80]],
    sized: ['Cheese pizza', 'Three sizes, size-specific extras.'],
    sizedGroup: 'Toppings',
    sizedExtras: ['Extra cheese', 'Mushrooms', 'Olives'],
    soldOut: ['Sold-out grill', 'Not available right now.'],
    plain: ['Plain rice', 'Quick add, no choices.'],
    long: ['Mixed grill platter for the whole table with every cut we have', 'A long description that wraps over several lines so the card keeps a tall blank area between the title and the price. '.repeat(2)],
  },
  ar: {
    category: 'أصناف الهوت فيكس',
    group: 'اضافات',
    cordon: ['فراخ كوردن بلو', 'صدور فراخ بانيه محشية بالجبن وصوص كريمي.'],
    extras: [['جبن موزاريلا', 50], ['جبن كبري', 25], ['سجق شرقي', 60], ['سوسيس', 60], ['لحمة مفرومة', 80],
      ['سجق بلدي', 80], ['بسطرمة', 80], ['سلامي', 80], ['كرسبي', 80], ['فراخ', 80]],
    sized: ['بيتزا جبنة', 'ثلاثة أحجام مع إضافات بأسعار حسب الحجم.'],
    sizedGroup: 'إضافات الحجم',
    sizedExtras: ['جبنة إضافية', 'مشروم', 'زيتون'],
    soldOut: ['مشويات نفدت', 'غير متاح حاليًا.'],
    plain: ['أرز سادة', 'إضافة سريعة بدون اختيارات.'],
    long: ['مشاوي مشكلة للعيلة كلها بكل القطعيات اللي عندنا', 'وصف طويل يلف على أكثر من سطر علشان الكارت يفضل فيه مساحة فاضية كبيرة بين العنوان والسعر. '.repeat(2)],
  },
};

/** Fixture ids the browser specs rely on. */
const VIDEO_IDS = { cordon: 20, sized: 21, soldOut: 22, plain: 23, long: 24, cordonGroup: 950, cordonOption: 960, sizedGroup: 951, sizedOption: 970, size: 850 };
const PHOTO_PATH = '/media/hotfix-dish.png';
// A 4x4 warm-coloured PNG so card photos have real pixels without a binary fixture on disk.
const PHOTO_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAEAQMAAACTPww9AAAAA1BMVEXbpl3GzPm7AAAAC0lEQVR4AWMYBQAACAAB1dLCbwAAAABJRU5ErkJggg==', 'base64');

function videoCategory(lang, flags) {
  const v = VIDEO[lang] ?? VIDEO.en;
  const photo = flags.includes('photos') ? PHOTO_PATH : null;
  const promo = flags.includes('promo');
  const base = (n, [name, description], price, extra = {}) => ({
    id: id(n), name, description, basePrice: price, discount: null, itemPromotion: null,
    primaryImageAssetPath: photo, availability: 'AVAILABLE', featured: false, modifierGroups: [], ...extra,
  });
  const cordonGroup = {
    id: id(VIDEO_IDS.cordonGroup), name: v.group, helperText: null, minimumSelections: 0, maximumSelections: 4,
    options: v.extras.map(([name, amount], index) => ({ id: id(VIDEO_IDS.cordonOption + index), name, priceAdjustment: amount + '.00' })),
  };
  const sizes = [200, 260, 320].map((price, index) => ({
    id: id(VIDEO_IDS.size + index), name: lang === 'ar' ? ['صغير', 'وسط', 'كبير'][index] : ['Small', 'Medium', 'Large'][index],
    price: price + '.00', discountedPrice: null, itemPromotion: null, isDefault: index === 1,
  }));
  const [small, , large] = sizes;
  const sizedGroup = {
    id: id(VIDEO_IDS.sizedGroup), name: v.sizedGroup, helperText: null, minimumSelections: 0, maximumSelections: 2,
    options: [
      // Extra cheese: +20 base, +10 on Small, +40 on Large.
      { id: id(VIDEO_IDS.sizedOption), name: v.sizedExtras[0], priceAdjustment: '20.00',
        sizeOverrides: [{ variantId: small.id, enabled: true, priceAdjustment: '10.00' }, { variantId: large.id, enabled: true, priceAdjustment: '40.00' }] },
      // Mushrooms: +30, not offered on Small.
      { id: id(VIDEO_IDS.sizedOption + 1), name: v.sizedExtras[1], priceAdjustment: '30.00',
        sizeOverrides: [{ variantId: small.id, enabled: false, priceAdjustment: null }] },
      { id: id(VIDEO_IDS.sizedOption + 2), name: v.sizedExtras[2], priceAdjustment: '15.00' },
    ],
  };
  const cordon = base(VIDEO_IDS.cordon, v.cordon, '260.00', {
    modifierGroups: [cordonGroup],
    ...(promo ? { itemPromotion: { scope: 'PRODUCT', type: 'PERCENTAGE', value: '10.00', amountOff: '26.00', previewPrice: '234.00' } } : {}),
  });
  return {
    id: id(104), name: v.category, description: null, imageAssetPath: null,
    products: [
      cordon,
      base(VIDEO_IDS.sized, v.sized, '260.00', { variants: sizes, modifierGroups: [sizedGroup] }),
      base(VIDEO_IDS.soldOut, v.soldOut, '300.00', { availability: 'SOLD_OUT' }),
      base(VIDEO_IDS.plain, v.plain, '40.00'),
      base(VIDEO_IDS.long, v.long, '390.00'),
    ],
  };
}


/** Offer / checkout fixtures (hotfix regressions for the hidden-input pattern outside the product sheet). */
const OFFER_IDS = { offer: 30, fixed: 1000, single: 1010, singleOption: 1020, multi: 1011, multiOption: 1040 };
const OFFER_COPY = {
  en: {
    name: 'Family feast', description: 'A fixed-price bundle with a main of your choice and three sides.',
    fixedTitle: 'Included', fixedItem: 'House salad',
    singleTitle: 'Choose your main',
    mains: ['Grilled chicken', 'Beef kofta', 'Lamb chops', 'Mixed grill', 'Shish tawook', 'Beef burger', 'Fried fish', 'Shrimp tray', 'Stuffed pigeon', 'Duck breast', 'Veal escalope', 'Chef special'],
    multiTitle: 'Choose three sides',
    sides: ['Rice', 'Fries', 'Baked potato', 'Coleslaw', 'Hummus', 'Baba ghanoush', 'Pickles', 'Garlic bread'],
  },
  ar: {
    name: 'وجبة العائلة', description: 'عرض بسعر ثابت: طبق رئيسي من اختيارك وثلاث إضافات.',
    fixedTitle: 'مشمول', fixedItem: 'سلطة البيت',
    singleTitle: 'اختر الطبق الرئيسي',
    mains: ['فراخ مشوية', 'كفتة لحم', 'ريش ضأن', 'مشاوي مشكلة', 'شيش طاووق', 'برجر لحم', 'سمك مقلي', 'صينية جمبري', 'حمام محشي', 'صدر بط', 'اسكالوب عجل', 'طبق الشيف'],
    multiTitle: 'اختر ثلاث إضافات',
    sides: ['أرز', 'بطاطس مقلية', 'بطاطس بالفرن', 'كول سلو', 'حمص', 'بابا غنوج', 'مخلل', 'عيش بالثوم'],
  },
};
// Mains: every third one costs +15 (so the offer price is live too).
const mainAdjustment = (index) => (index % 3 === 2 ? '15.00' : '0.00');

function offersFor(lang) {
  const o = OFFER_COPY[lang] ?? OFFER_COPY.en;
  return [{
    id: id(OFFER_IDS.offer), name: o.name, description: o.description, price: '300.00', badge: 'OFFER', imageAssetPath: null,
    daysOfWeek: [], startsOn: null, endsOn: null, availableToday: true,
    slots: [
      { id: id(OFFER_IDS.fixed), kind: 'FIXED', requiredCount: 0, title: o.fixedTitle,
        options: [{ id: id(OFFER_IDS.fixed + 500), name: o.fixedItem, priceAdjustment: '0.00', quantity: 1 }] },
      { id: id(OFFER_IDS.single), kind: 'SINGLE', requiredCount: 1, title: o.singleTitle,
        options: o.mains.map((name, index) => ({ id: id(OFFER_IDS.singleOption + index), name, priceAdjustment: mainAdjustment(index), quantity: 1 })) },
      { id: id(OFFER_IDS.multi), kind: 'MULTI', requiredCount: 3, title: o.multiTitle,
        options: o.sides.map((name, index) => ({ id: id(OFFER_IDS.multiOption + index), name, priceAdjustment: '0.00', quantity: 1 })) },
    ],
  }];
}

const ZONE_FEES = ['10.00', '15.00', '20.00', '25.00', '30.00', '35.00', '40.00', '45.00', '50.00'];
const ZONE_NAMES = {
  en: ['Nasr City', 'Maadi', 'Heliopolis', 'New Cairo', 'Zamalek', 'Dokki', 'Mohandessin', 'Shorouk', '6th of October'],
  ar: ['مدينة نصر', 'المعادي', 'مصر الجديدة', 'القاهرة الجديدة', 'الزمالك', 'الدقي', 'المهندسين', 'الشروق', 'السادس من أكتوبر'],
};
const ZONE_BASE = 700;
const BRANCH_NAMES = {
  en: ['Main Branch', 'Maadi Branch', 'Nasr City Branch', 'Zamalek Branch'],
  ar: ['الفرع الرئيسي', 'فرع المعادي', 'فرع مدينة نصر', 'فرع الزمالك'],
};
const deliveryZones = (lang) => ZONE_NAMES[lang].map((name, index) => ({ id: id(ZONE_BASE + index), name, deliveryFee: ZONE_FEES[index], minimumOrder: '0.00' }));

/** Prices one cart line from the fixture catalogue only (the request carries identities, never prices). */
function quoteLine(menu, line) {
  const product = menu.menu.categories.flatMap((category) => category.products).find((candidate) => candidate.id === line.productId);
  if (!product) throw Object.assign(new Error('unknown product'), { status: 422, code: 'ITEMS_UNAVAILABLE' });
  const size = (product.variants ?? []).find((candidate) => candidate.id === line.variantId) ?? null;
  const toMinor = (value) => BigInt(value.replace('.', ''));
  const fromMinor = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
  let modifiers = 0n;
  const views = [];
  for (const optionId of line.modifierOptionIds ?? []) {
    let found = null;
    for (const group of product.modifierGroups) {
      const option = group.options.find((candidate) => candidate.id === optionId);
      if (option) found = { group, option };
    }
    if (!found) throw Object.assign(new Error('unknown option'), { status: 422, code: 'ITEMS_UNAVAILABLE' });
    const override = size ? (found.option.sizeOverrides ?? []).find((rule) => rule.variantId === size.id) : null;
    if (override && override.enabled === false) throw Object.assign(new Error('option off for size'), { status: 422, code: 'ITEMS_UNAVAILABLE' });
    const amount = override?.priceAdjustment ?? found.option.priceAdjustment;
    modifiers += toMinor(amount);
    views.push({ groupName: found.group.name, optionName: found.option.name, priceAdjustment: amount });
  }
  const unit = toMinor(size ? size.price : product.basePrice);
  const promotion = product.itemPromotion?.scope === 'PRODUCT' ? toMinor(product.itemPromotion.amountOff) : 0n;
  const quantity = BigInt(line.quantity);
  const gross = (unit + modifiers) * quantity;
  const discount = promotion * quantity;
  return {
    discount,
    gross,
    view: {
      productId: product.id, offerId: null, name: product.name, variantName: size?.name ?? null, quantity: line.quantity,
      unitPrice: fromMinor(unit), discountAmount: fromMinor(discount), lineTotal: fromMinor(gross - discount), modifiers: views,
    },
    fromMinor,
  };
}

const fromMinorUnits = (value) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
const toMinorUnits = (value) => BigInt(value.replace('.', ''));

/** Prices one Offer line: the fixed offer price plus the paid adjustments of the chosen options, times the quantity. */
function quoteOfferLine(menu, line) {
  const offer = (menu.context.offers ?? []).find((candidate) => candidate.id === line.offerId);
  if (!offer) throw Object.assign(new Error('unknown offer'), { status: 422, code: 'ITEMS_UNAVAILABLE' });
  let unit = toMinorUnits(offer.price);
  const views = [];
  for (const choice of line.offerChoices ?? []) {
    const slot = offer.slots.find((candidate) => candidate.id === choice.slotId);
    const option = slot?.options.find((candidate) => candidate.id === choice.optionId);
    if (!slot || !option) throw Object.assign(new Error('unknown choice'), { status: 422, code: 'ITEMS_UNAVAILABLE' });
    unit += toMinorUnits(option.priceAdjustment) * BigInt(choice.quantity);
    views.push({ groupName: slot.title, optionName: option.name, priceAdjustment: option.priceAdjustment });
  }
  const gross = unit * BigInt(line.quantity);
  return {
    discount: 0n,
    gross,
    view: {
      productId: null, offerId: offer.id, name: offer.name, variantName: null, quantity: line.quantity,
      unitPrice: fromMinorUnits(unit), discountAmount: '0.00', lineTotal: fromMinorUnits(gross), modifiers: views,
    },
  };
}

function buildQuote(menu, body) {
  const priced = (body.items ?? []).map((line) => (line.offerId ? quoteOfferLine(menu, line) : quoteLine(menu, line)));
  const gross = priced.reduce((sum, row) => sum + row.gross, 0n);
  const discount = priced.reduce((sum, row) => sum + row.discount, 0n);
  const net = gross - discount;
  const delivery = body.fulfillment === 'DELIVERY';
  const zone = delivery ? (menu.context.deliveryBranches ?? []).flatMap((branch) => branch.zones).find((candidate) => candidate.id === body.deliveryZoneId) : null;
  const fee = zone ? toMinorUnits(zone.deliveryFee) : 0n;
  return {
    type: delivery ? 'DELIVERY' : 'PICKUP', currencyCode: 'EGP', subtotal: fromMinorUnits(net), discountTotal: fromMinorUnits(discount), deliveryFee: fromMinorUnits(fee),
    deliveryFeeOriginal: null, deliveryDiscount: '0.00', total: fromMinorUnits(net + fee),
    promotions: [], items: priced.map((row) => row.view),
  };
}

function parseScenario(raw) {
  const [name, ...flags] = decodeURIComponent(raw).split('+');
  const [base, variant] = name.split('-');
  return { base, variant, flags };
}

function buildMenu(code, lang) {
  const { base, variant, flags } = parseScenario(code);
  const t = T[lang] ?? T.en;
  const exclusiveKey = EXCLUSIVE[base] ?? null;
  const template = exclusiveKey ? 'classic' : STOCK.includes(base) ? base : 'classic';
  const contact = flags.includes('nocontact')
    ? EMPTY_CONTACT
    : flags.includes('phoneonly')
      ? { ...EMPTY_CONTACT, phone: FULL_CONTACT.phone }
      : FULL_CONTACT;

  const [simple, salad, burger, pizza, kofta, cake] = t.products;
  const product = (n, [name, description], price, extra = {}) => ({
    id: id(n), name, description, basePrice: price, discount: null, itemPromotion: null,
    primaryImageAssetPath: null, availability: 'AVAILABLE', featured: false, modifierGroups: [], ...extra,
  });
  const burgerGroup = {
    id: id(900), name: t.modifierGroup, helperText: null, minimumSelections: 0, maximumSelections: 2,
    options: t.modifiers.map((name, index) => ({ id: id(910 + index), name, priceAdjustment: '10.00' })),
  };
  const sizes = t.sizes.map((name, index) => ({
    id: id(800 + index), name, price: String(150 + index * 40) + '.00', discountedPrice: null, itemPromotion: null, isDefault: index === 0,
  }));
  const categories = [
    { id: id(100), name: t.cats[0], description: null, imageAssetPath: null,
      products: [product(1, simple, '120.00', { featured: flags.includes('badges') }), product(2, salad, '65.00', flags.includes('badges') ? { availability: 'SOLD_OUT' } : {})] },
    { id: id(101), name: t.cats[1], description: null, imageAssetPath: null,
      products: [product(3, burger, '140.00', { modifierGroups: [burgerGroup] }),
        product(4, pizza, '150.00', { variants: sizes }), product(5, kofta, '210.00')] },
    { id: id(102), name: t.cats[2], description: null, imageAssetPath: null, products: [product(6, cake, '85.00')] },
  ];

  if (flags.includes('video')) categories.unshift(videoCategory(lang, flags));

  const restaurant = {
    name: t.restaurant, currencyCode: 'EGP', countryCode: 'EG', logoAssetPath: null, coverAssetPath: null,
    menuTemplate: template.toUpperCase(), contact, shareCode: process.env.GH_PWA_TEST === '1' ? (code === 'pwa-table' ? 'makkboz' : base) : null, hours: null,
  };
  if (exclusiveKey) {
    restaurant.exclusiveRendererKey = exclusiveKey;
    restaurant.exclusiveInUse = true;
    const key = { verde: 'verdeSettings', sherbiny: 'sherbinySettings', makkboz: 'makkbozSettings', meatlovers: 'meatLoversSettings' }[base];
    const normalize = { verde: 'normalizeVerdeSettings', sherbiny: 'normalizeSherbinySettings', makkboz: 'normalizeMakkbozSettings', meatlovers: 'normalizeMeatLoversSettings' }[base];
    restaurant[key] = settings[base][normalize]({});
  }
  if (base === 'ember') restaurant.emberSettings = settings.ember.normalizeEmberTemplateSettings({ palette: variant ?? 'EMBER' });
  if (base === 'bloom') restaurant.bloomSettings = settings.bloom.normalizeBloomTemplateSettings({ palette: variant ?? 'ROSE' });
  if (base === 'brew') restaurant.brewSettings = settings.brew.normalizeBrewTemplateSettings({ palette: variant ?? 'FOREST' });

  return {
    context: {
      entry: { publicCode: code, redirectToSlug: null },
      platform: { poweredByUrl: 'https://wayta.test' },
      qrType: process.env.GH_PWA_TEST === '1' && code === 'pwa-table' ? 'TABLE' : 'GENERIC',
      tableOrdering: process.env.GH_PWA_TEST === '1' && code === 'pwa-table' ? 'AVAILABLE' : null,
      restaurant,
      branch: { name: t.branch },
      table: process.env.GH_PWA_TEST === '1' && code === 'pwa-table' ? { number: '12' } : null,
      announcements: [],
      offers: flags.includes('offers') ? offersFor(lang) : [],
      suggestions: false,
      tracking: false,
      templatesAllowed: true,
      allowedTemplates: STOCK.map((name) => name.toUpperCase()),
      ordering: flags.includes('browse')
        ? { pickup: false, delivery: false, whatsapp: false }
        : { pickup: true, delivery: flags.includes('delivery'), whatsapp: false },
      locations: [],
      pickupBranches: flags.includes('browse')
        ? []
        : flags.includes('branches')
          ? BRANCH_NAMES[lang].map((name, index) => ({ id: id(50 + index), name, hours: null }))
          : [{ id: id(50), name: t.branch, hours: null }],
      deliveryBranches: flags.includes('delivery') && !flags.includes('browse')
        ? [{ id: id(50), name: t.branch, hours: null, zones: deliveryZones(lang) }]
        : [],
    },
    locale: { requested: lang, resolved: lang, default: lang, available: ['ar', 'en'] },
    menu: { id: id(1), name: t.menu, description: null, categories },
  };
}

function start(port) {
  const unknown = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://stub');
    const headers = {
      'content-type': 'application/json',
      'access-control-allow-origin': req.headers.origin || '*',
      'access-control-allow-credentials': 'true',
      // A wildcard is not honoured for credentialed requests: echo what the preflight asks for.
      'access-control-allow-headers': req.headers['access-control-request-headers'] || 'content-type',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return; }
    const match = url.pathname.match(/^\/api\/v1\/public\/qr\/([^/]+)\/menu$/);
    if (req.method === 'GET' && match) {
      const lang = url.searchParams.get('lang') === 'ar' ? 'ar' : 'en';
      res.writeHead(200, headers);
      res.end(JSON.stringify({ data: buildMenu(decodeURIComponent(match[1]), lang) }));
      return;
    }
    if (req.method === 'GET' && url.pathname === PHOTO_PATH) {
      res.writeHead(200, { ...headers, 'content-type': 'image/png', 'cache-control': 'no-store' });
      res.end(PHOTO_PNG);
      return;
    }
    const quoteMatch = url.pathname.match(/^\/api\/v1\/public\/qr\/([^/]+)\/quote$/);
    if (req.method === 'POST' && quoteMatch) {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        try {
          const body = JSON.parse(raw || '{}');
          const menu = buildMenu(decodeURIComponent(quoteMatch[1]), body.locale === 'ar' ? 'ar' : 'en');
          res.writeHead(200, headers);
          res.end(JSON.stringify({ data: buildQuote(menu, body) }));
        } catch (error) {
          res.writeHead(error.status ?? 422, headers);
          res.end(JSON.stringify({ error: { code: error.code ?? 'ITEMS_UNAVAILABLE', message: 'stub' } }));
        }
      });
      return;
    }
    unknown.push(`${req.method} ${url.pathname}`);
    res.writeHead(404, headers);
    res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'stub' } }));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, unknown })));
}

module.exports = { start, buildMenu, buildQuote, VIDEO_IDS, OFFER_IDS };

if (require.main === module) {
  start(Number(process.env.STUB_API_PORT || 4415)).then(({ unknown }) => {
    process.on('SIGTERM', () => { if (unknown.length) console.log('Unanswered routes:', [...new Set(unknown)].join(', ')); process.exit(0); });
    console.log('Guest Menu stub API ready');
  });
}
