/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS evidence fixture. */
'use strict';
/**
 * 6A-10 design review: a representative, deliberately complex catalogue for the REAL Staff UI.
 *
 * It reuses the Menu M0 stub API (`apps/web/e2e/menu-m0/stub-api.cjs`) unchanged and only supplies data:
 * products with sizes, translations, percentage and fixed discounts, add-on groups (required / optional /
 * single / multi / size-scoped), long names, sold-out and hidden products. The stub answers the modifier-group
 * routes with an empty list, so the add-on data is served by the browser-side interception in `capture.spec.cjs`.
 * Evidence about the UI only: nothing here says anything about the Backend.
 */
const path = require('node:path');
const root = path.resolve(__dirname, '../../../../../../apps/web/e2e/menu-m0');
const { makeProduct, pid, RESTAURANT_ID } = require(path.join(root, 'stub-api.cjs'));

const MENU = 'aaaaaaaa-0000-4000-8000-0000000000a1';
const CAT = {
  burgers: 'bbbbbbbb-0000-4000-8000-0000000000b1',
  pizza: 'bbbbbbbb-0000-4000-8000-0000000000b2',
  grills: 'bbbbbbbb-0000-4000-8000-0000000000b3',
  drinks: 'bbbbbbbb-0000-4000-8000-0000000000b4',
  desserts: 'bbbbbbbb-0000-4000-8000-0000000000b5',
};

/** Product ids the capture script navigates to. */
const P = {
  combo: pid(1), // sizes + 4 add-on groups + AR + 15% discount + featured + image
  pizza: pid(2), // 4 sizes + size-scoped add-ons + AR + fixed-amount scheduled discount
  platter: pid(3), // very long EN + AR names, 3 sizes, sold out
  lemonade: pid(4), // simple, single price, no discount
  hidden: pid(5), // INACTIVE, no translation, no image
};

const img = (n) => `/media/review-${n}.svg`;

function build() {
  const menus = [
    { id: MENU, nameInternal: 'main', status: 'ACTIVE', displayOrder: 0, isPrimary: true, translation: { locale: 'en', name: 'Main Menu', description: null } },
  ];
  const category = (id, name, order) => ({ id, menuId: MENU, status: 'ACTIVE', displayOrder: order, imageAssetPath: null, translation: { locale: 'en', name, description: null } });
  const categories = [
    category(CAT.burgers, 'Burgers', 0), category(CAT.pizza, 'Pizza', 1), category(CAT.grills, 'Grills & Platters', 2),
    category(CAT.drinks, 'Drinks', 3), category(CAT.desserts, 'Desserts', 4),
  ];

  const products = [
    makeProduct({
      n: 1, categoryId: CAT.burgers, name: 'Smokehouse Double Burger', price: '165.00', order: 0, featured: true,
      description: 'Two smashed beef patties, aged cheddar, smoked beef bacon, caramelised onions and house smoke sauce on a toasted brioche bun.',
      discount: { enabled: true, type: 'PERCENTAGE', value: '15.00', startsOn: null, endsOn: null },
      ar: { name: 'برجر سموكهاوس دبل', description: 'قطعتان من اللحم البقري المفروم، جبنة شيدر معتقة، لحم بقري مدخن، بصل مكرمل وصوص السموك الخاص على خبز بريوش محمص.' },
    }),
    makeProduct({
      n: 2, categoryId: CAT.pizza, name: 'Margherita Napoletana', price: '110.00', order: 0,
      description: 'San Marzano tomato, fior di latte mozzarella, fresh basil and extra virgin olive oil.',
      discount: { enabled: true, type: 'FIXED_AMOUNT', value: '20.00', startsOn: '2026-12-10', endsOn: '2026-12-31' },
      ar: { name: 'مارجريتا نابوليتانا', description: 'طماطم سان مرزانو، موزاريلا فيور دي لاتيه، ريحان طازج وزيت زيتون بكر ممتاز.' },
    }),
    makeProduct({
      n: 3, categoryId: CAT.grills, name: 'Charcoal-Grilled Chicken Shawarma Family Platter with Garlic Toum, Pickles, Fries and Warm Pita',
      price: '295.00', order: 0, availability: 'SOLD_OUT', description: 'Serves four. Marinated overnight and grilled over charcoal.',
      ar: { name: 'طبق شاورما الدجاج المشوي على الفحم العائلي مع التوم والمخلل والبطاطس والخبز البلدي الساخن', description: 'يكفي أربعة أشخاص. متبل طوال الليل ومشوي على الفحم.' },
    }),
    makeProduct({ n: 4, categoryId: CAT.drinks, name: 'Fresh Mint Lemonade', price: '48.00', order: 0, description: 'Squeezed to order.', ar: { name: 'ليمون بالنعناع', description: 'عصير طازج حسب الطلب.' } }),
    makeProduct({ n: 5, categoryId: CAT.desserts, name: 'Basbousa with Ice Cream', price: '75.00', status: 'INACTIVE', order: 0 }),
    // Filler so the lists look like a real working menu.
    ...[
      ['Classic Cheeseburger', '120.00', CAT.burgers], ['Crispy Chicken Burger', '115.00', CAT.burgers], ['Mushroom Swiss Burger', '135.00', CAT.burgers],
      ['Veggie Falafel Burger', '95.00', CAT.burgers], ['Pepperoni', '140.00', CAT.pizza], ['Four Cheese', '150.00', CAT.pizza],
      ['Mixed Grill for Two', '380.00', CAT.grills], ['Kofta Skewers', '170.00', CAT.grills], ['Iced Coffee', '55.00', CAT.drinks],
      ['Mango Smoothie', '62.00', CAT.drinks], ['Cola', '30.00', CAT.drinks], ['Umm Ali', '70.00', CAT.desserts],
    ].map(([name, price, categoryId], index) => makeProduct({ n: 10 + index, categoryId, name, price, order: 1 + (index % 6), status: index === 4 ? 'INACTIVE' : 'ACTIVE', availability: index === 9 ? 'SOLD_OUT' : 'AVAILABLE' })),
  ];
  products.forEach((p) => { if (!p.primaryImageAssetPath && ['1', '2', '3', '4'].includes(String(Number(p.id.slice(-12))))) p.primaryImageAssetPath = img(Number(p.id.slice(-12))); });

  const size = (productN, index, name, price, isDefault, ar) => ({
    id: `dddddddd-0000-4000-8000-${String(productN * 10 + index).padStart(12, '0')}`, status: 'ACTIVE', name, price, displayOrder: index, isDefault, discountApplies: true, canDelete: true, ar,
  });
  const variants = {
    [P.combo]: [size(1, 1, 'Single', '165.00', true, 'سنجل'), size(1, 2, 'Double', '215.00', false, 'دبل'), size(1, 3, 'Triple', '265.00', false, 'تريبل')],
    [P.pizza]: [size(2, 1, 'Small 22 cm', '110.00', false, 'صغير ٢٢ سم'), size(2, 2, 'Medium 30 cm', '150.00', true, 'وسط ٣٠ سم'), size(2, 3, 'Large 36 cm', '190.00', false, 'كبير ٣٦ سم'), size(2, 4, 'Family 45 cm', '260.00', false, 'عائلي ٤٥ سم')],
    [P.platter]: [size(3, 1, 'For 2', '295.00', true, 'لشخصين'), size(3, 2, 'For 4', '520.00', false, 'لأربعة'), size(3, 3, 'For 6', '745.00', false, 'لستة')],
  };
  return { menus, categories, products, variants };
}

/** Add-on groups per product, in the shape of `GET /products/:id/modifier-groups` plus Arabic names for the translation reads. */
function modifierData() {
  let n = 0;
  const id = (p) => `eeeeeeee-0000-4000-8000-${String(p * 1000 + ++n).padStart(12, '0')}`;
  const opt = (p, name, price, ar, order) => ({ id: id(p), status: 'ACTIVE', name, priceAdjustment: price, displayOrder: order, sourcePresetOptionId: null, priceIsOverridden: false, canDelete: true, ar });
  const group = (p, name, ar, min, max, options, extra = {}) => ({ id: id(p), status: 'ACTIVE', name, helperText: extra.helper ?? null, minimumSelections: min, maximumSelections: max, displayOrder: extra.order ?? 0, options, sourcePresetId: extra.preset ?? null, variantId: extra.variantId ?? null, canDelete: true, ar, arHelper: extra.arHelper ?? null });
  const sizeId = (p, i) => `dddddddd-0000-4000-8000-${String(p * 10 + i).padStart(12, '0')}`;
  return {
    [P.combo]: [
      group(1, 'Cheese', 'الجبنة', 1, 1, [opt(1, 'Cheddar', '0.00', 'شيدر', 0), opt(1, 'Swiss', '8.00', 'سويسري', 1), opt(1, 'Pepper Jack', '8.00', 'بيبر جاك', 2), opt(1, 'No cheese', '0.00', 'بدون جبنة', 3)], { helper: 'Pick one', arHelper: 'اختر واحدة', order: 0 }),
      group(1, 'Extras', 'إضافات', 0, 4, [opt(1, 'Smoked bacon', '25.00', 'لحم مقدد مدخن', 0), opt(1, 'Fried egg', '12.00', 'بيضة مقلية', 1), opt(1, 'Grilled mushrooms', '15.00', 'مشروم مشوي', 2), opt(1, 'Jalapeños', '8.00', 'هالبينو', 3), opt(1, 'Extra patty', '55.00', 'قطعة لحم إضافية', 4), opt(1, 'Caramelised onions', '10.00', 'بصل مكرمل', 5)], { helper: 'Up to 4', arHelper: 'حتى ٤', order: 1, preset: 'ffffffff-0000-4000-8000-000000000001' }),
      group(1, 'Sauce', 'الصوص', 0, 2, [opt(1, 'Smoke sauce', '0.00', 'صوص سموك', 0), opt(1, 'Garlic mayo', '0.00', 'مايونيز بالثوم', 1), opt(1, 'Hot chili', '0.00', 'شطة حارة', 2)], { order: 2 }),
      group(1, 'Make it a meal', 'اجعلها وجبة', 0, 1, [opt(1, 'Fries + soft drink', '45.00', 'بطاطس + مشروب غازي', 0), opt(1, 'Onion rings + soft drink', '55.00', 'حلقات بصل + مشروب غازي', 1)], { order: 3, variantId: sizeId(1, 2), helper: 'Double only', arHelper: 'للدبل فقط' }),
    ],
    [P.pizza]: [
      group(2, 'Crust', 'العجينة', 1, 1, [opt(2, 'Classic', '0.00', 'كلاسيك', 0), opt(2, 'Thin', '0.00', 'رقيقة', 1), opt(2, 'Stuffed cheese crust', '30.00', 'حواف بالجبنة', 2)], { order: 0 }),
      group(2, 'Toppings', 'إضافات', 0, 5, [opt(2, 'Buffalo mozzarella', '35.00', 'موزاريلا جاموسي', 0), opt(2, 'Black olives', '10.00', 'زيتون أسود', 1), opt(2, 'Mushrooms', '12.00', 'مشروم', 2), opt(2, 'Basil', '5.00', 'ريحان', 3)], { order: 1 }),
      group(2, 'Dip', 'الدبس', 0, 1, [opt(2, 'Garlic dip', '8.00', 'صوص ثوم', 0), opt(2, 'Ranch', '8.00', 'رانش', 1)], { order: 2, variantId: sizeId(2, 4) }),
    ],
    [P.platter]: [
      group(3, 'Sides', 'أطباق جانبية', 0, 3, [opt(3, 'Tabbouleh', '25.00', 'تبولة', 0), opt(3, 'Hummus', '25.00', 'حمص', 1), opt(3, 'Baba ghanoush', '28.00', 'بابا غنوج', 2)], { order: 0 }),
    ],
  };
}

module.exports = { build, modifierData, P, CAT, MENU, RESTAURANT_ID, img };
