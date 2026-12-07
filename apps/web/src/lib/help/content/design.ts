import type { HelpFaqEntry } from '../types.ts';
import { L } from './helpers.ts';

/** Menu design: templates, branding, announcements and previewing the guest menu. */
export const designEntries: readonly HelpFaqEntry[] = [
  {
    id: 'design.change',
    category: 'design',
    starterFor: ['design'],
    question: L('How do I change my menu design?', 'كيف أغيّر تصميم المنيو؟'),
    answer: [
      L(
        'Open Menu Design, choose a template and preview it on your real menu, then save. Only the layout changes: the same dishes, prices and ordering.',
        'افتح تصميم المنيو واختر قالبًا وعاينه على منيوك الحقيقي ثم احفظ. يتغير التخطيط فقط: الأطباق والأسعار والطلب كما هي.',
      ),
      L(
        'Which designs you can choose depends on your package. Locked designs are shown as not included.',
        'التصاميم التي يمكنك اختيارها تعتمد على باقتك. وتظهر التصاميم المقفلة على أنها غير مشمولة.',
      ),
    ],
    needs: ['settingsWrite', 'designPackage'],
    actions: [{ destination: 'design' }, { destination: 'subscription' }],
    followUps: ['design.cover', 'design.preview', 'subscription.access'],
    keywords: {
      en: ['menu design', 'design', 'template', 'templates', 'change design', 'menu look', 'theme', 'layout', 'appearance'],
      ar: ['تصميم المنيو', 'تصميم', 'قالب', 'قوالب', 'تغيير التصميم', 'شكل المنيو', 'مظهر'],
    },
  },
  {
    id: 'design.cover',
    category: 'design',
    question: L('How do I change my logo and cover photo?', 'كيف أغيّر الشعار وصورة الغلاف؟'),
    answer: [
      L(
        'Open Restaurant identity & contact: name, logo, cover, phone, WhatsApp and social links live there. The cover is the banner at the top of your guest menu; without one the default branded header is shown.',
        'افتح بيانات المطعم والتواصل: الاسم والشعار والغلاف والهاتف والواتساب وروابط التواصل كلها هناك. الغلاف هو البانر أعلى منيو الضيف، وبدونه يظهر الرأس الافتراضي.',
      ),
      L(
        'Use JPEG, PNG or WebP up to 5 MB. A wide landscape photo works best, about 1600 × 900 and at least 800 px wide, because the sides and bottom may be cropped on phones.',
        'استخدم JPEG أو PNG أو WebP بحجم حتى 5 ميغابايت. الصورة الأفقية العريضة هي الأفضل، نحو 1600 × 900 وبعرض 800 بكسل على الأقل، لأن الأطراف والأسفل قد تُقص على الهواتف.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'profile' }],
    followUps: ['design.change', 'whatsapp.number'],
    keywords: {
      en: ['logo', 'cover', 'cover photo', 'banner', 'restaurant name', 'branding', 'social links', 'change logo'],
      ar: ['شعار', 'الشعار', 'غلاف', 'صورة الغلاف', 'بانر', 'اسم المطعم', 'هوية المطعم', 'تغيير الشعار'],
    },
  },
  {
    id: 'design.announcements',
    category: 'design',
    question: L('How do I show an announcement on my menu?', 'كيف أعرض إعلانًا في المنيو؟'),
    answer: [
      L(
        'Open Manage Announcements to add a short message at the top of your guest menu, for example "Free delivery today over 300 EGP". Up to three can be active at once, and you can schedule and translate them.',
        'افتح إدارة الإعلانات لإضافة رسالة قصيرة أعلى منيو الضيف، مثل «توصيل مجاني اليوم للطلبات فوق 300 جنيه». يمكن تفعيل ثلاثة إعلانات كحد أقصى في الوقت نفسه، ويمكنك جدولتها وترجمتها.',
      ),
      L(
        'Each announcement is up to 200 characters. Leave another language empty to show the default one.',
        'يصل كل إعلان إلى 200 حرف. اترك اللغة الأخرى فارغة ليظهر الإعلان باللغة الافتراضية.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'announcements' }, { destination: 'guestExperience' }],
    followUps: ['products.suggestions', 'design.change'],
    keywords: {
      en: ['announcement', 'announcements', 'banner message', 'notice', 'promo message', 'message on menu'],
      ar: ['اعلان', 'الاعلانات', 'اعلانات المنيو', 'رسالة على المنيو', 'تنبيه للضيوف'],
    },
  },
  {
    id: 'design.preview',
    category: 'design',
    question: L('How do I see my menu as a guest sees it?', 'كيف أرى منيوي كما يراه الضيف؟'),
    answer: [
      L(
        'Use the "Open the menu" button to open the guest menu in a new tab. It is the round button in the corner of most pages, and in the page header on pages where the corner button would get in the way.',
        'استخدم زر «فتح المنيو» لفتح منيو الضيف في تبويب جديد. وهو الزر الدائري في ركن معظم الصفحات، وفي رأس الصفحة حيث قد يعيق زر الركن العمل.',
      ),
      L(
        'Menu Design also previews each template on your real menu, which needs an active restaurant QR.',
        'كما يعرض تصميم المنيو معاينة لكل قالب على منيوك الحقيقي، وهذا يحتاج رمز QR فعّالًا للمطعم.',
      ),
    ],
    actions: [{ destination: 'design' }, { destination: 'shareQr' }],
    followUps: ['design.change', 'qr.inactive'],
    keywords: {
      en: ['preview menu', 'see my menu', 'guest view', 'open menu', 'view guest menu', 'how guests see', 'menu preview'],
      ar: ['معاينة المنيو', 'شاهد المنيو', 'كما يراه الضيف', 'فتح المنيو', 'منيو الضيف'],
    },
  },
];
