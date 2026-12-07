import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
const root=new URL('../../',import.meta.url);
const read=p=>readFileSync(new URL(p,root),'utf8');
const studio=read('app/staff/restaurants/[restaurantId]/settings/design/DesignWorkspace.tsx');
const guest=read('app/q/[publicCode]/PublicMenuView.tsx');
const chips=read('app/q/[publicCode]/CategoryChips.tsx');
const qr=read('app/staff/restaurants/[restaurantId]/settings/guest-qr/RestaurantQrPanel.tsx');
const nav=read('components/ui/Tabs.tsx');
const subscriptions=read('app/staff/restaurants/[restaurantId]/subscription/SubscriptionWorkspace.tsx');
const backend=read('../../api/src/my-subscription/my-subscription.service.ts');

test('selected design owns its inline settings, no bottom-of-catalogue editor',()=>{
 assert.match(studio,/const expanded = isSelected && customizable && customizeOpen/);
 assert.ok(studio.includes("aria-expanded={customizeOpen}"));
 assert.ok(studio.includes("sm:col-span-2"));
 const catalogue=studio.slice(studio.indexOf('TIERS.map'),studio.indexOf('const DESKTOP_WIDTH'));
 for(const name of ['EmberTemplateEditor','BloomTemplateEditor','BrewTemplateEditor','EditorialPriceDisplayEditor']){
  assert.ok(catalogue.includes('<'+name));
 }
 assert.ok(catalogue.includes("t('design.save')"));
});

test('all premium menus share a page-height sticky category bar, with no duplicate in-content tabs',()=>{
 assert.ok(guest.includes('{hasCategories ? ('));
 assert.ok(guest.includes('onSelect={isPremiumSingleCategory ? selectPremiumCategory : navigation.select}'));
 assert.ok(guest.includes('activeId={isPremiumSingleCategory ? premiumCategoryId : navigation.activeId}'));
 assert.ok(guest.includes('setPremiumCategoryId(id)'));
 assert.ok(guest.includes("id={isPremiumSingleCategory ? 'premium-menu-start' : undefined}"));
 assert.ok(guest.includes('scroll-mt-[76px]'));
 assert.ok(!guest.includes("emberCategoryTabs={template === 'ember'"));
 assert.ok(!guest.includes("bloomCategoryTabs={template === 'bloom'"));
 assert.ok(!guest.includes("brewCategoryTabs={template==='brew'"));
 assert.ok(chips.includes('sticky top-0'));
});

test('QR preview and its live customization remain visible together on phones',()=>{
 const preview = qr.indexOf('id="restaurant-qr-preview"');
 const appearance = qr.indexOf('id="restaurant-qr-appearance"');
 assert.ok(preview > 0 && appearance > preview, 'QR must be above its customization');
 assert.ok(qr.includes('id="restaurant-qr-preview" className="flex min-w-0 flex-col gap-3"'));
 assert.ok(qr.includes('id="restaurant-qr-appearance" className="flex min-w-0 flex-col gap-5"'));
 assert.ok(!qr.includes('mobilePanel'), 'no mobile tabs or hidden editor');
 assert.ok(!qr.includes('role="tabpanel"'), 'preview and customization are not mutually exclusive');
 assert.ok(qr.includes('max-w-[300px] rounded-lg object-contain'));
 assert.ok(qr.includes('grid min-w-0 gap-5 lg:grid-cols-'), 'stack on mobile; two columns on desktop');
 assert.ok(qr.includes('xl:grid-cols-2'));
 // The legacy horizontal SettingsTabs bar was retired for the Settings Hub; the shared nav keeps its scrollable mobile mode.
 assert.ok(!existsSync(new URL('app/staff/restaurants/[restaurantId]/settings/SettingsTabs.tsx',root)));
 assert.ok(nav.includes('scrollable'));
 assert.ok(nav.includes('flex-nowrap overflow-x-auto'));
});

test('subscription comparison uses one plan at a time on phones and displays both real prices',()=>{
 assert.ok(subscriptions.includes("lg:hidden"));
 assert.ok(subscriptions.includes("hidden overflow-x-auto lg:block"));
 assert.ok(subscriptions.includes("mobilePlanIndex"));
 assert.ok(subscriptions.includes('<del dir="ltr"'));
 assert.ok(subscriptions.includes('pricing.discountedMonthly'));
 assert.ok(subscriptions.includes('data.currentPricing'));
 assert.ok(backend.includes('currentPricing: restaurant.package ? cataloguePricing('));
 assert.ok(backend.includes('...cataloguePricing(pkg, currency, today)'));
});

test('Guest warning announcements use an explicit readable pair in both renderer colour schemes',()=>{
 const announcement=read('app/q/[publicCode]/AnnouncementBar.tsx');
 const css=read('app/globals.css');
 assert.match(announcement,/WARNING: '[^']*guest-announcement-warning'/);
 assert.ok(!announcement.includes('html[data-theme=light]'));
 const warning=css.match(/\.guest-announcement-warning\s*\{([^}]+)\}/)?.[1] ?? '';
 assert.match(warning,/background-color:\s*#2a2210;/);
 assert.match(warning,/color:\s*#fff4d6;/);
 assert.match(warning,/background-color:\s*light-dark\(#fff4d6, #2a2210\)/);
 assert.match(warning,/color:\s*light-dark\(#493300, #fff4d6\)/);
 const luminance=hex=>{
  const rgb=hex.match(/\w{2}/g).map(v=>parseInt(v,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
  return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
 };
 for(const [bg,fg] of [['fff4d6','493300'],['2a2210','fff4d6']]){
  const values=[luminance(bg),luminance(fg)].sort((a,b)=>b-a);
  assert.ok((values[0]+0.05)/(values[1]+0.05)>=4.5,'warning contrast must meet WCAG AA');
 }
});

test('Makkboz stacks offer cards only on phones, without carousel overflow or arrows',()=>{
 const css=read('app/q/[publicCode]/makkboz/makkboz-approved.css');
 const strip=read('app/q/[publicCode]/OffersStrip.tsx');
 const mobile=css.slice(css.indexOf('@media(max-width:700px){'),css.indexOf('@media(max-width:370px){'));
 assert.match(mobile,/\[data-offers-strip\]>ul\{[^}]*flex-direction:column[^}]*margin-inline:0[^}]*padding-inline:0[^}]*overflow-x:visible[^}]*scroll-snap-type:none/);
 assert.match(mobile,/\[data-offers-strip\] \.m-offer-navigation\{display:none\}/);
 assert.match(mobile,/\[data-offer-card\]\{width:100%;max-width:100%;min-width:0;/);
 assert.match(strip,/snap-x snap-mandatory[^"]*overflow-x-auto/,'the shared desktop rail is unchanged');
 assert.match(css.slice(0,css.indexOf('@media(max-width:700px){')),/\[data-offer-card\]\{[^}]*width:430px;max-width:88vw;/);
});

test('Makkboz photo-free status badges have a real header row instead of covering the title',()=>{
 const css=read('app/q/[publicCode]/makkboz/makkboz-approved.css');
 const cards=css.split('\n').filter(line=>line.startsWith('.makkboz-experience[data-m-view="cards"] .m-card:not(.has-photo)'));
 const header=cards.find(line=>line.includes('.m-card-media:has(> .m-card-tag){')) ?? '';
 assert.match(header,/display:flex;align-items:center;justify-content:space-between;[^}]*height:auto;/);
 assert.ok(cards.some(line=>/\.m-fav\{position:static;order:1;flex:none\}/.test(line)));
 assert.ok(cards.some(line=>/\.m-card-tag\{position:static;/.test(line)));
 assert.ok(cards.some(line=>/\+\.m-card-body\{padding-top:6px\}/.test(line)));
 assert.ok(cards.some(line=>/\.m-card-body :is\(\.m-card-title,\.m-card-category\)\{padding-inline-end:0\}/.test(line)));
 assert.match(css,/\[data-m-view="list"\][^\n]*\.m-card-tag\{display:none\}/,'compact list stays unchanged');
});
