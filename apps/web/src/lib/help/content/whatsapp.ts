import type { HelpFaqEntry } from '../types.ts';
import { L, info, warning } from './helpers.ts';

/**
 * WhatsApp: ordering, the restaurant number, Branch numbers (DEC-078) and tracking (DEC-062).
 * Routing is not tracking: a Branch number is routable but not tracked, and nothing here claims an order was received.
 */
export const whatsappEntries: readonly HelpFaqEntry[] = [
  {
    id: 'whatsapp.ordering',
    category: 'whatsapp',
    starterFor: ['whatsapp'],
    question: L('How do guests order through WhatsApp?', 'كيف يطلب الضيوف عبر واتساب؟'),
    answer: [
      L(
        'When WhatsApp ordering is on, pickup and delivery orders go to your WhatsApp instead of the dashboard: the guest fills in the order on the menu, and WhatsApp opens with the whole order written, ready to send to your number.',
        'عند تفعيل الطلب عبر واتساب تذهب طلبات الاستلام والتوصيل إلى واتساب بدلًا من لوحة التحكم: يملأ الضيف الطلب في المنيو، ويفتح واتساب والطلب مكتوب كاملًا جاهزًا للإرسال إلى رقمك.',
      ),
      L(
        'Turn it on under How guests order. It needs a restaurant WhatsApp number, which you set in Restaurant identity & contact.',
        'فعّله من صفحة استقبال الطلبات. يحتاج إلى رقم واتساب للمطعم تحدده من بيانات المطعم والتواصل.',
      ),
    ],
    needs: ['whatsappOrderingPackage', 'settingsWrite'],
    actions: [{ destination: 'ordering' }, { destination: 'profile' }],
    followUps: ['whatsapp.number', 'whatsapp.where', 'whatsapp.tracking'],
    notes: ({ access }) => {
      if (!access.features.whatsappOrdering) return [];
      return [
        access.channels.whatsapp
          ? info('WhatsApp ordering is currently on for your restaurant.', 'الطلب عبر واتساب مفعّل حاليًا في مطعمك.')
          : info('WhatsApp ordering is currently off for your restaurant.', 'الطلب عبر واتساب متوقف حاليًا في مطعمك.'),
        ...(access.hasWhatsappNumber
          ? []
          : [
              warning(
                'Your restaurant has no WhatsApp number yet, and WhatsApp ordering needs one.',
                'ليس لمطعمك رقم واتساب بعد، والطلب عبر واتساب يحتاج إلى رقم.',
              ),
            ]),
      ];
    },
    keywords: {
      en: ['whatsapp', 'whatsapp ordering', 'order on whatsapp', 'whatsapp orders', 'enable whatsapp', 'turn on whatsapp'],
      ar: ['واتساب', 'واتس اب', 'الطلب عبر واتساب', 'طلبات واتساب', 'تفعيل واتساب', 'تشغيل واتساب'],
    },
  },
  {
    id: 'whatsapp.number',
    category: 'whatsapp',
    question: L('How do I add or change my WhatsApp number?', 'كيف أضيف رقم واتساب أو أغيّره؟'),
    answer: [
      L(
        'Open Restaurant identity & contact and enter your WhatsApp number: pick the country and type a local number, or paste a full number starting with +. Saved numbers use the international format.',
        'افتح بيانات المطعم والتواصل واكتب رقم واتساب: اختر الدولة واكتب رقمًا محليًا، أو الصق رقمًا كاملًا يبدأ بـ +. تُحفظ الأرقام بالصيغة الدولية.',
      ),
      L(
        'If you clear the primary number, WhatsApp ordering switches off, because it needs this number.',
        'إذا مسحت الرقم الأساسي يتوقف الطلب عبر واتساب لأنه يحتاج إلى هذا الرقم.',
      ),
    ],
    needs: ['settingsWrite'],
    actions: [{ destination: 'profile' }],
    followUps: ['whatsapp.branch-number', 'whatsapp.ordering'],
    keywords: {
      en: ['whatsapp number', 'change whatsapp number', 'add whatsapp number', 'phone number', 'contact number', 'restaurant number'],
      ar: ['رقم واتساب', 'تغيير رقم واتساب', 'اضافة رقم واتساب', 'رقم التواصل', 'رقم المطعم', 'رقم الهاتف'],
    },
  },
  {
    id: 'whatsapp.branch-number',
    category: 'whatsapp',
    starterFor: ['whatsapp', 'branches'],
    question: L('Can a branch have its own WhatsApp number?', 'هل يمكن أن يكون لكل فرع رقم واتساب خاص؟'),
    answer: [
      L(
        'Yes, it is optional. Set a WhatsApp orders number in the branch form: pickup and delivery WhatsApp orders from that branch go to it. Leave it empty to use the restaurant number.',
        'نعم، وهو اختياري. حدّد رقم طلبات واتساب في نموذج الفرع: تذهب طلبات الاستلام والتوصيل عبر واتساب من هذا الفرع إلى هذا الرقم. اتركه فارغًا لاستخدام رقم المطعم.',
      ),
      L(
        'Changing or clearing a number asks you to confirm it first, because a wrong number sends your customers\' orders to someone else. It applies only while WhatsApp ordering is on.',
        'يُطلب منك تأكيد تغيير الرقم أو مسحه أولًا، لأن رقمًا خاطئًا يرسل طلبات عملائك إلى شخص آخر. ويُطبَّق فقط أثناء تفعيل الطلب عبر واتساب.',
      ),
    ],
    needs: ['whatsappOrderingPackage', 'branchWhatsapp'],
    actions: [{ destination: 'branches' }],
    followUps: ['whatsapp.tracking', 'whatsapp.where'],
    keywords: {
      en: ['branch whatsapp', 'branch whatsapp number', 'whatsapp per branch', 'different number branch', 'branch orders number'],
      ar: ['واتساب الفرع', 'رقم واتساب للفرع', 'رقم لكل فرع', 'رقم فرع مختلف', 'رقم طلبات الفرع'],
    },
  },
  {
    id: 'whatsapp.where',
    category: 'whatsapp',
    question: L('Where do WhatsApp orders go, and why are they not in Orders?', 'أين تذهب طلبات واتساب ولماذا لا تظهر في الطلبات؟'),
    answer: [
      L(
        'A WhatsApp order opens WhatsApp on the guest\'s phone with the order written for your number. The branch\'s own number is used if it has one, otherwise the restaurant number. If neither is usable, the guest gets a clear message and nothing is sent.',
        'يفتح طلب واتساب التطبيق على هاتف الضيف والطلب مكتوب لرقمك. يُستخدم رقم الفرع إن وُجد، وإلا رقم المطعم. وإن لم يوجد رقم صالح يظهر للضيف تنبيه واضح ولا يُرسل شيء.',
      ),
      L(
        'These orders live in WhatsApp, so they are not in the dashboard Orders page. The Dashboard shows only WhatsApp orders that were verified as received.',
        'هذه الطلبات تعيش في واتساب، لذلك لا تظهر في صفحة الطلبات بلوحة التحكم. وتعرض لوحة التحكم فقط طلبات واتساب التي تم التحقق من استلامها.',
      ),
    ],
    actions: [{ destination: 'ordering' }, { destination: 'dashboard' }],
    followUps: ['whatsapp.tracking', 'orders.none'],
    keywords: {
      en: ['whatsapp orders not showing', 'whatsapp orders missing', 'where whatsapp orders go', 'whatsapp not in orders', 'receive whatsapp orders'],
      ar: ['طلبات واتساب لا تظهر', 'اين طلبات واتساب', 'طلبات واتساب مش ظاهرة', 'استقبال طلبات واتساب'],
    },
  },
  {
    id: 'whatsapp.tracking',
    category: 'whatsapp',
    question: L('What does "Not tracked" mean for WhatsApp orders?', 'ماذا تعني «بدون تتبع» لطلبات واتساب؟'),
    answer: [
      L(
        'Only the restaurant WhatsApp number that is linked to Wayta can confirm that an order was received. You link it in the WhatsApp connection section under How guests order, by scanning a QR code or entering a code.',
        'رقم واتساب المطعم المرتبط بوايتا هو وحده القادر على تأكيد استلام الطلب. تربطه من قسم ربط واتساب في صفحة استقبال الطلبات عبر مسح رمز QR أو إدخال رمز.',
      ),
      L(
        'A branch number that is different from the restaurant number still receives orders, but those orders are not tracked, so they are not counted as verified.',
        'رقم الفرع المختلف عن رقم المطعم يستقبل الطلبات فعلًا، لكنها غير متتبَّعة ولذلك لا تُحتسب كطلبات تم التحقق منها.',
      ),
    ],
    needs: ['whatsappOrderingPackage'],
    actions: [{ destination: 'ordering' }, { destination: 'branches' }],
    followUps: ['whatsapp.branch-number', 'whatsapp.where'],
    keywords: {
      en: ['not tracked', 'tracking', 'verified', 'verified orders', 'whatsapp connection', 'link whatsapp', 'connect whatsapp', 'pair whatsapp'],
      ar: ['بدون تتبع', 'تتبع', 'تم التحقق', 'ربط واتساب', 'ربط رقم واتساب', 'اتصال واتساب', 'طلبات مستلمة'],
    },
  },
];
