/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright helper. */
'use strict';
// Measurements taken inside the page. Findings are plain data so a spec can assert on them and print them.
const { makeOrder, BRANCH_MAIN, BRANCH_OTHER } = require('../orders-p41/stub-api.cjs');

const LONG_RESTAURANT = 'Al-Mamlaka Grand Family Restaurant & Cafe — Downtown Historic Quarter Flagship Location';
const LONG_BRANCH_MAIN = { ...BRANCH_MAIN, name: 'Zamalek Riverside Terrace Branch with an Exceptionally Long Operational Name', translations: [{ locale: 'ar', name: 'فرع الزمالك المطل على النيل ذو الشرفة الواسعة واسم التشغيل الطويل جدًا' }] };
const LONG_BRANCH_OTHER = { ...BRANCH_OTHER, name: 'New Cairo Fifth Settlement Garden Courtyard Branch (Open Late)', translations: [{ locale: 'ar', name: 'فرع التجمع الخامس حديقة الفناء الداخلي (مفتوح حتى وقت متأخر)' }] };
const LONG_CUSTOMER = 'Abdelrahman Mohamed Abdelhamid El-Sayed El-Shorbagy Al-Qalyubi Jr.';
const LONG_CUSTOMER_AR = 'عبد الرحمن محمد عبد الحميد السيد الشربيني القليوبي الصغير';

/** Many orders with very long customer names and very large amounts, in both Branches. */
function stressOrders(count = 1234) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    rows.push(Object.assign(makeOrder({
      id: `stress-pending-${i}`, status: 'PENDING', type: 'PICKUP', minutesAgo: 3 + (i % 50),
      customer: { name: i % 2 ? LONG_CUSTOMER : LONG_CUSTOMER_AR, phone: '+201001234567', notes: null },
      branch: i % 2 ? BRANCH_OTHER : BRANCH_MAIN,
    }), { totalAmount: '98765432.10' }));
  }
  for (let i = 0; i < 345; i++) {
    rows.push(Object.assign(makeOrder({ id: `stress-ready-${i}`, status: 'READY', type: 'DELIVERY', minutesAgo: 20 + (i % 40), customer: { name: LONG_CUSTOMER, phone: '+201112223334', notes: null },
      delivery: { zoneName: 'Zone', address: 'x', building: '1', floor: '1', apartment: '1', landmark: 'x' }, branch: BRANCH_MAIN }), { totalAmount: '1234567.89' }));
  }
  return rows;
}

/** Runs in the browser. `minTarget` is the touch-target size reported (44), `hardTarget` the WCAG 2.2 floor (24). */
function measure({ minTarget, hardTarget }) {
  const main = document.querySelector('main') ?? document.body;
  const vw = document.documentElement.clientWidth;
  const out = { docOverflow: document.documentElement.scrollWidth - vw, overflowOut: [], clipped: [], emptyColumns: [], smallTargets: [], tinyTargets: [], unnamed: [] };
  const describe = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('data-testid') ? '[' + el.getAttribute('data-testid') + ']' : ''}.${[...el.classList].slice(0, 3).join('.')}: ${(el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}`;
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const scrollable = (el) => { for (let n = el; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if ((o === 'auto' || o === 'scroll') && n !== document.documentElement) return n; } return null; };
  for (const el of main.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (!scrollable(el) && (r.right > vw + 1 || r.left < -1)) out.overflowOut.push(describe(el));
    const s = getComputedStyle(el);
    const hides = ['hidden', 'clip'].includes(s.overflowX);
    if (hides && el.scrollWidth > el.clientWidth + 1 && s.textOverflow !== 'ellipsis') out.clipped.push(describe(el));
    // A child wider than its non-scrolling, overflow-visible parent leaks outside its box.
    const parent = el.parentElement;
    if (parent && parent !== main && parent.getBoundingClientRect().width > 0) {
      const ps = getComputedStyle(parent);
      const pr = parent.getBoundingClientRect();
      if (ps.overflowX === 'visible' && ps.display !== 'inline' && (r.right > pr.right + 2 || r.left < pr.left - 2) && !['absolute', 'fixed'].includes(s.position)) out.overflowOut.push(`leak ${describe(el)} [child ${Math.round(r.left)}..${Math.round(r.right)} parent ${Math.round(pr.left)}..${Math.round(pr.right)}]`);
    }
    if (s.display === 'grid' && s.gridTemplateColumns.split(' ').length > 1) {
      const cols = s.gridTemplateColumns.split(' ').length;
      const kids = [...el.children].filter(visible);
      const used = new Set(kids.map((kid) => Math.round(kid.getBoundingClientRect().left)));
      if (kids.length > 0 && used.size < cols && kids.length < cols) out.emptyColumns.push(`${describe(el)} cols=${cols} children=${kids.length}`);
    }
  }
  for (const el of main.querySelectorAll('a[href], button, select, input, [role="switch"], [role="button"]')) {
    if (!visible(el) || el.disabled) continue;
    // The page header's guest-menu button is a shared component used on five pages (documented limitation).
    const header = el.closest('header');
    const shared = header !== null && header.querySelector('h1') !== null;
    const r = el.getBoundingClientRect();
    const name = (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent || el.getAttribute('title') || '').trim();
    if (!name) out.unnamed.push(describe(el));
    if (!shared && (r.height < minTarget || r.width < minTarget)) out.smallTargets.push(`${Math.round(r.width)}x${Math.round(r.height)} ${describe(el)}`);
    if (r.height < hardTarget || r.width < hardTarget) out.tinyTargets.push(`${Math.round(r.width)}x${Math.round(r.height)} ${describe(el)}`);
  }
  return out;
}

const measurePage = (page, minTarget = 44, hardTarget = 24) => page.evaluate(measure, { minTarget, hardTarget });

module.exports = { measurePage, stressOrders, LONG_RESTAURANT, LONG_BRANCH_MAIN, LONG_BRANCH_OTHER, LONG_CUSTOMER, LONG_CUSTOMER_AR };
