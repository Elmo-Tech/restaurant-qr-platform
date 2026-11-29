/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS test fixture. */
'use strict';
const { ticket } = require('../kitchen-k2/stub-api.cjs');

// Spaced, mixed-direction restaurant content exercises wrapping without inventing a maximum field length.
function crowded(locale = 'en') {
  const ar = locale === 'ar';
  return ['ACCEPTED', 'PREPARING', 'READY'].flatMap((status, stage) =>
    Array.from({ length: 9 }, (_, i) => ticket({
      id: `stage-${stage}-${i}`, status, stageMinutes: 45 - i,
      table: { id: `table-${stage}-${i}`, tableNumber: `${stage}${i}` },
      notes: i === 0 ? (ar ? 'حساسية بدون سمسم، يرجى التأكد من الطلب قبل التقديم. '.repeat(4) : 'Allergy: no sesame, please check this order before serving. '.repeat(4)) : null,
      items: Array.from({ length: i === 0 ? 6 : 1 }, (_, n) => ({
        name: ar ? `طبق دجاج Wayta خاص رقم ${n}` : `Wayta special chicken dish number ${n}`,
        variantName: ar ? 'حجم كبير' : 'Large size', quantity: n + 1,
        modifiers: [{ groupName: ar ? 'الإضافات' : 'Extras', optionName: ar ? 'صوص ثوم إضافي' : 'Extra garlic sauce' }],
      })),
    })),
  );
}
module.exports = { crowded };
