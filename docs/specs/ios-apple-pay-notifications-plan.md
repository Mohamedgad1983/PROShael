# خطة تطبيق iOS لتمكين Apple Pay والإشعارات وSMS/OTP والإقرارات الإلكترونية

**الحالة:** نُفذت المكونات البرمجية محليًا وتحققت آليًا؛ التفعيل الفعلي والإطلاق محجوبان على الاعتمادات الخارجية
**التاريخ:** 2026-08-30
**النطاق:** تطبيق iOS فقط (`iOS only`): دفع آمن عبر Apple Pay للاشتراكات (`الاشتراكات`) والمبادرات (`المبادرات`) وسداد التمويل (`التمويل`)، وتفعيل الإشعارات الفورية والرسائل النصية SMS وتسجيل الدخول بـ OTP، واعتماد نموذج إقرار إلكتروني موحّد للتمويل ودعم الزواج والتعهدات الأخرى.
**ملكية هذا الأثر:** الخطة المرجعية؛ حالة كل بند وأدلة التنفيذ والبوابات المفتوحة في قائمة المتابعة المرتبطة أدناه.
**متابعة التنفيذ:** [ios-apple-pay-notifications-execution-checklist.md](./ios-apple-pay-notifications-execution-checklist.md)

## الملخص التنفيذي

المسار المقترح يبني على بروتوكول Moyasar `protocol-v2` الموجود في الخادم، ولا ينشئ مسار دفع موازياً. الاشتراكات تعمل حالياً في iOS، والتمويل يعمل من خلال منشئ جلسة مخصص ويشارك مسار التحقق والتسوية؛ المطلوب هو إضافة منشئ جلسة عضو للمبادرات، ثم إنشاء مساهمة المبادرة فقط بعد إثبات الالتقاط النهائي من Moyasar وبداخل المعاملة نفسها التي تجعل `payments` مدفوعة.

تُضاف إلى الخطة قناتان مستقلتان لا يجوز خلطهما: OTP لتسجيل الدخول، وOTP لإثبات قبول مستند بعينه. التطبيق الحالي يعرض تسجيل الدخول بكلمة المرور فقط، والخادم يرسل OTP عبر WhatsApp بينما تنفيذ SMS معطّل؛ لذلك يلزم provider SMS حقيقي، مخزن challenge موحّد ومشفّر، وواجهات iOS أصلية لإرسال الرمز والتحقق وإعادة الإرسال. تظل كلمة المرور خياراً ثانوياً أثناء الانتقال ولا تُحذف بمجرد تفعيل OTP.

أما المستند المرفق فهو مثال بصري لشكل المراسلات والإقرارات داخل التطبيق. الصفحات والأسماء والشهود ونوع «إقرار الدين» والأطراف الظاهرة فيه كلها أمثلة وليست متطلبات ثابتة. يُستخدم منه مبدأ العرض المنظم والنسخة والرقم والأطراف وسجل القبول فقط؛ كل template فعلي يحدد نوعه وحقوله وعدد المشاركين وأدوارهم وترتيبهم بصورة مستقلة، وقد لا يحتوي شهودًا إطلاقًا.

تظل التحويلات البنكية اليدوية وإيصالاتها ومراجعتها البشرية كما هي. مساهمات البوابة لها تصنيف immutable منفصل، ولا تدخل قائمة الموافقة/الرفض. ستُسجّل عكسات الاسترداد أو الإلغاء الكامل في `initiative_donation_reversals` بدلاً من تعديل أو حذف المساهمة الأصلية. وستُحفظ إشعارات صندوق الوارد مرة واحدة لكل حدث عبر مفتاح فريد، بينما يتم دفع الإشعار عبر transactional outbox مع إعادة المحاولة وlease وdead-letter؛ لذلك لا يُدّعى exactly-once لتسليم FCM على الجهاز.

هذه الخطة خاصة بتطبيق iOS فقط ولا تتناول أي تطبيق عميل آخر. بناءً على طلب المنتج الصريح، تظهر علامة Apple Pay الرسمية من PassKit بجانب الاشتراكات والمبادرات والتمويل، بينما يبقى زر الدفع الرسمي القابل للتفاعل داخل شاشة الدفع المؤهلة بعد اختيار المبلغ والسياق؛ لا يُستخدم شعار مرسوم أو asset مخصص. تفعيل المبادرات فعليًا مشروط بقرار خارجي/قانوني يحدد هل الدفعة donation أم contribution أو تصنيف آخر، وما يلزم من موافقة Apple/Moyasar/App Review.

## 1. سجل القرار والمناظرة

- **Claude:** اقترح توسيع مسار Moyasar الحالي للمبادرات، إضافة جلسة Apple Pay في `DonationFlowView`، تفعيل Firebase/FCM في iOS، وإضافة إشعارات بعد التسوية.
- **Codex:** تحدى الخطة وصححها في جولة واحدة: رفض إنشاء donation قبل إثبات الالتقاط، أضاف دفتر العكسات و`pending_refund` للحالات الملتقطة غير المنسوبة، ألزم بفحص المبادرة مرة ثانية عند arm، وسّع قائمة حدود قاعدة البيانات، واشترط outbox دائم وتوحيد تفضيلات الإشعارات ودورة حياة token.
- **قرار المنتج اللاحق:** طلب المستخدم صراحة ظهور علامة Apple Pay بجانب الاشتراكات والمبادرات والتمويل في تطبيق iOS؛ نُفذ ذلك بمكوّن PassKit رسمي غير تفاعلي، مع إبقاء زر checkout الرسمي داخل الدفع.
- **النتيجة:** اعتُمدت ضوابط Codex المالية والأمنية، وعُدّل قرار موضع العلامة وفق طلب المنتج اللاحق. لا يوجد نزاع معماري غير محسوم.
- **الحواجز الخارجية:** تصنيف دفعة المبادرة لدى الجهة القانونية وApple/Moyasar/App Review، اعتماد النصوص وطريقة الإثبات الإلكتروني، واعتماد مزود/مرسل SMS في البلدان المستهدفة. لا يجوز استنتاج أهلية الإنتاج من وجود كود أو Merchant ID أو حساب مراسلة فقط.

### القرارات الملزمة

1. إعادة استخدام transport المشترك: `prepare/session`، وعلامة `submission-started`، و`authoritative verify`، وcancellation، وwebhook hint ثم fetch موثوق، وreconciliation، وrefund/exception queues.
2. إضافة `POST /api/initiatives/:initiativeId/gateway-session` للعضو فقط. لا يوجد override لـ payer/member/beneficiary؛ الـ payer مشتق من JWT.
3. إضافة `payments.initiative_id` nullable FK إلى `initiatives` مع `ON DELETE RESTRICT`. لا `payable_type/payable_id` ولا جدول gateway ثانٍ.
4. بعد `authoritative exact capture` فقط: lock بالترتيب `initiative` ثم `payment`، تحديث payment إلى `paid` أولاً، ثم إدراج donation واحدة `confirmed` مرتبطة بـ `payment_id` الفريد، ثم commit. تستخدم bijection وidentity constraints مؤجلة إلى commit.
5. تظل القواعد اليدوية للـ bank transfer والإيصال والمراجع البشريين دون تغيير. gateway-settled تصنيف immutable منفصل، لا إيصال ولا approver ولا approve/reject controls.
6. إنشاء `initiative_donation_reversals` immutable. الاسترداد/الإلغاء الكامل الدقيق يغيّر payment ويضيف reversal واحدة؛ الإجمالي = successful contributions - reversals. الدليل الجزئي أو المتناقض يذهب إلى financial-exception queue.
7. الاحتفاظ بـ `pending_refund` للحالة captured-but-uncredited، بما فيها capture بعد local abandonment؛ لا تُنشأ donation في هذه الحالة.
8. هدف المبادرة soft في v1. التحقق من active/expiry/min/max عند prepare وعند arm؛ وبعد arm تبقى exact capture قابلة للقيد حتى لو تغيرت الحالة القابلة للتعديل. سقف target الصارم يحتاج مشروع reservation/refund مستقل.
9. إضافة `INITIATIVE_GATEWAY_ENABLED=false`. يغلق إنشاء جلسة المبادرة وarm للمبادرة فقط؛ verify/webhook/reconcile/refund/reversal تظل فعالة. لا يعطل readiness الخاص بالمبادرات checkout الاشتراكات أو التمويل.
10. توسيع كل حدود قاعدة البيانات ذات الصلة مع إبقاء أسماء triggers التي يفحصها readiness كما هي.
11. عدم إجراء refactor واسع لمساري subscription/financing العاملين. orchestration المبادرة محلي داخل `DonationFlowView` مع إعادة استخدام `ApplePayPaymentHandler` وأنواع أزرار النظام.
12. تستخدم الواجهات مكونات PassKit الرسمية فقط: علامة `PKPaymentButton` غير تفاعلية بجانب الاشتراكات والمبادرات والتمويل وفق طلب المنتج، وزر رسمي actionable داخل سطح التفاصيل/طريقة الدفع بعد المبلغ والسياق. لا logo asset أو رسم Apple Pay مخصص.
13. inbox canonical row واحدة منطقياً لكل event بمفتاح فريد؛ push عبر transactional outbox، وFCM at-least-once وقد يتكرر على الجهاز. لا تصدر إشعارات الدفع من callback في iOS.
14. اختيار `user_notification_preferences` كمخزن canonical فقط بعد migration/contract verification. في البداية: master push وpayment confirmations وpayment reminders فقط. لا تُعرض toggles للمبادرات/الأخبار/الفعاليات/الديه/quiet-hours قبل أن يحترمها كل sender/scheduler فعلياً.
15. دورة token: التسجيل بعد auth وبعد نجاح backend فقط، retry عند login/session restoration/token refresh؛ إلغاء التسجيل مع auth صالح والتحقق من الملكية على الخادم، حذف FCM token محلياً، ومسح delivered notifications عند logout؛ deep links typed وallow-listed.
16. خارج المرحلة الحالية صراحة: diya، general pay-on-behalf، providers جديدة، saved cards، partial refunds، hard-target reservations، ومجالات admin المالية غير المرتبطة.
17. نطاق العميل هو تطبيق iOS وحده. تغييرات الخادم وقاعدة البيانات مطلوبة لخدمة iOS بأمان، لكن لا توجد أعمال Flutter أو PWA أو عميل ويب ضمن هذه الخطة.
18. SMS يصبح قناة فعلية مستقلة؛ لا يُعامل رقم Twilio الخاص بـ WhatsApp على أنه SMS sender تلقائياً. يعتمد sender/provider وبلد الإرسال والاسم المسجل والـ delivery callbacks في Phase 0.
19. توحيد مساري OTP الحاليين في خدمة challenge واحدة مخزنة في قاعدة البيانات أو Redis مع hash فقط و`purpose` و`subject` وexpiry وattempts وsingle-use؛ لا يتم توسيع `otpStore` الموجود في الذاكرة.
20. OTP الدخول وOTP توقيع الإقرار challenge منفصلان تماماً. نجاح رمز الدخول لا يوقع مستنداً، ورمز توقيع مستند لا ينشئ جلسة دخول ولا يقبل مستنداً آخر.
21. المستند القانوني canonical يأتي من الخادم كنسخة immutable لها `template_version` و`content_hash`. لا يبقى أي fallback قانوني hardcoded في iOS عند الإطلاق العام.
22. لا تُعتبر الرسالة أو الإشعار بحد ذاته قبولاً أو توقيعاً. الرسالة تطلب المراجعة وتعرض رقم المستند ورابطاً عميقاً آمناً؛ القبول يحدث فقط داخل شاشة المستند بعد عرض النسخة كاملةً والتحقق بـ OTP.
23. تُحفظ المستندات القديمة وقبولاتها كما كانت؛ لا retroactive replacement ولا إجبار على إعادة القبول إلا بقرار قانوني صريح. الطلبات الجديدة بعد `effective_at` تستخدم النسخة المعتمدة الجديدة.

## 2. الحالة الحالية والأدلة

| المجال | الوضع الملاحظ | الدليل/الأثر |
|---|---|---|
| الاشتراكات | Apple Pay يعمل في iOS، مع prepare/arm/verify/cancel وwebhook/reconciliation وpaid non-regression | `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/PaymentFlowView.swift` و`AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/ApplePaySupport.swift`؛ `alshuail-backend/src/controllers/paymentGatewayController.js` و`alshuail-backend/src/routes/payments.js` |
| المبادرات | مساهمة يدوية فقط: `bank_transfer` مع receipt ومراجعة بشرية؛ electronic methods مرفوضة | `alshuail-backend/src/controllers/initiativesController.js`، `src/routes/initiatives.js`، `src/routes/initiativesEnhanced.js`، و`DonationFlowView.swift` |
| التمويل | Apple Pay يعمل عبر dedicated financing session creator ويشارك verify/webhook/reconcile settlement؛ يوجد مسار reversal | `alshuail-backend/src/controllers/financingRepaymentController.js`، `alshuail-backend/src/services/financingRepaymentService.js`، `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/FinancingRepaymentCard.swift` |
| الإشعارات | backend لديه device-token/inbox/FCM/preferences/reminder أجزاءً؛ delivery durability والعقود تحتاج consolidation | `notificationService.js`، `firebaseService.js`، `push-notifications.controller.js`، `financingReminderService.js` |
| iOS push | غير تشغيلي: `FirebaseMessaging` معلق، `AppDelegate.swift.disabled` غير مستهدف، adaptor معلق، toggles decorative، deep-link غير مكتمل | `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/PushNotificationManager.swift`، `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/App/AppDelegate.swift.disabled`، `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFundApp.swift`، `AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/App/AppState.swift` |
| iOS OTP | غير موجود في واجهة iOS: `AuthService` و`AuthViewModel` و`AuthViews` تنفذ phone + password فقط، ولا توجد endpoints OTP في `APIEndpoint.swift` | `Features/Auth/Services/AuthService.swift`، `Features/Auth/ViewModels/AuthViewModel.swift`، `Features/Auth/Views/AuthViews.swift`، `Core/Network/APIEndpoint.swift` |
| Backend OTP | يوجد مساران متداخلان: `/api/otp/*` يستخدم Map داخل الذاكرة ويرسل UltraMsg WhatsApp، و`/api/auth/password/request-otp` يحفظ hash في `password_reset_tokens` لكنه يرسل WhatsApp كذلك | `alshuail-backend/src/routes/otp.routes.js`، `src/controllers/passwordAuth.controller.js`، `src/services/whatsappOtpService.js`، `src/utils/secureOtp.js` |
| SMS | القناة معرفة في notification service لكن `sendSMSNotification` معطلة دائماً، والتفضيلات تضبط `sms: false`؛ إعداد Twilio الحالي موصوف ومستخدم لـ WhatsApp | `alshuail-backend/src/services/notificationService.js`، `src/services/twilioService.js`، `src/config/env.js` |
| إقرار التمويل الحالي | نص ثابت/fallback داخل iOS، ونسخة server policy؛ القبول الحالي Boolean مع `terms_version` من دون OTP مخصص للمستند | `Features/LoanRequestViews.swift`، `Models/LoanModels.swift`، `alshuail-backend/src/services/familyFinancingPolicy.js`، `src/services/loanService.js` |
| مسار دعم الزواج القديم قبل التعميم | كان يستخدم نصوصًا مختصرة حسب الدور وأربعة أدوار توقيع وPDF placeholder/hash؛ لا تُعامل هذه التفاصيل كمتطلبات للقالب الجديد | `Models/MarriageSupportModels.swift`، `Features/MarriageSupportViews.swift`، `alshuail-backend/src/services/marriageSupportService.js` |
| المستند المرجعي الجديد | مثال من 3 صفحات؛ النوع والأسماء والشهود والأطراف كلها قيم مثال متغيرة | نموذج مرجعي محفوظ خارج المستودع؛ مرجع مرئي للبنية فقط، ولا يفرض نوعًا أو أدوارًا على أي قالب |
| وثيقة الاكتشاف | `docs/PAYMENT_GATEWAY_DISCOVERY.md` تاريخية ومتقادمة بالنسبة للمصدر uncommitted الحالي | لا تُستخدم كمرجع للحالة التنفيذية؛ حقائق هذا المستند ومراجعة المصدر أحدث |

### حدود البروتوكول التي يجب الحفاظ عليها

يجب الحفاظ دون تخفيف على provider ID و`given_id`، exact amount/currency، ownership من JWT، idempotency، paid non-regression، وcapture-after-abandonment، إضافة إلى audit invariants. يقوم webhook بدور hint فقط ثم يحدث authoritative fetch؛ لا يُعامل body المرسل كدليل نهائي.

## 3. المعمارية المستهدفة

```mermaid
flowchart LR
  A[prepare/session<br/>member JWT] --> B[submission-started arm]
  B --> C[Apple Pay / Moyasar]
  C --> D[authoritative verify<br/>webhook hint + fetch<br/>reconciliation]
  D --> E{exact capture?}
  E -- نعم --> F[transaction:<br/>lock initiative ثم payment<br/>payment paid أولاً<br/>donation واحدة<br/>inbox + outbox]
  E -- لا / تناقض --> G[exception أو pending_refund]
  F --> H[FCM dispatcher<br/>retry/lease/dead-letter]
```

### لماذا هذه الاختيارات؟

- **إعادة استخدام protocol-v2:** transport الحالي يحوي submission-started arm marker، verify موثوقاً، cancellation، webhook/reconcile، refunds وexception queues. مسار ثانٍ سيكرر invariants ويزيد احتمال أن يحل webhook أو reconciler payment دون أن يمر بالضوابط نفسها.
- **`payments.initiative_id`:** FK مباشر يفرض referential integrity ويطابق نمط `subscription_id` و`financing_plan_id`. polymorphic reference يسمح orphan/mismatch، وجدول gateway ثانٍ يقسم reconciliation/refund/audit إلى lifecycle آخر.
- **التسوية بعد capture فقط:** donation ليست دليلاً مستقلاً عن provider. تحديث payment إلى `paid` قبل الإدراج يطابق trigger evidence الذي يحتاج payment مدفوعة، وتؤمّن deferred constraints لحظة commit ضد وجود payment بلا donation أو donation بلا payment.
- **reversal ledger:** لا يمكن تمثيل استرداد/void بتعديل التاريخ المالي الأصلي دون فقدان audit. ledger غير قابل للتغيير يجعل net totals قابلة لإعادة البناء.
- **transactional outbox:** commit المالي يضمن أن حدث inbox وطلب الدفع لا يضيعان عند crash بعد commit؛ retry/lease/dead-letter يجعل الفشل مرئياً. FCM يظل at-least-once وقد يكرر الرسالة.

### نموذج البيانات المقترح

- `payments.initiative_id UUID NULL REFERENCES initiatives(id) ON DELETE RESTRICT`.
- `initiative_donations.payment_id UUID NULL REFERENCES payments(id)` مع unique غير null.
- تصنيف صريح gateway-settled في donation/reporting بدلاً من خلطه مع `approved` اليدوي.
- `initiative_donation_reversals` immutable، مرتبطة بالـ payment والدonation والـ provider evidence، مع unique يمنع reversal الكامل المكرر.
- transactional notification outbox (الاسم النهائي يحدد بعد فحص migrations القائمة)، ومفتاح event فريد على inbox.

## 4. التدفقات والحالات المالية

### دورة initiative gateway

1. العضو يطلب session من `POST /api/initiatives/:initiativeId/gateway-session`; الخادم يشتق payer من JWT ويمنع member/beneficiary override.
2. ينفذ الخادم readiness العام ثم initiative-specific schema/readiness، ويقفل المبادرة أثناء التحقق من active/expiry/min/max، ويعيد open intent المطابق بدلاً من إنشاء provider identity ثانية.
3. `submission-started` يعيد التحقق atomicاً من flag ومن القواعد mutable قبل أول provider request. بعد نجاح arm لا تُلغى قابلية القيد بسبب إغلاق لاحق للمبادرة.
4. Apple Pay يستخدم amount/currency وdescription من session server، لا من إعادة حساب العميل. فشل provider أو cancel لا يُفسر كنجاح.
5. verify/webhook/reconcile يجلب provider state authoritative ويتحقق من ID و`given_id` إن وجد، amount، currency، ownership وstate transition.
6. عند exact capture: lock order = initiative ثم payment؛ update payment إلى `paid` أولاً، insert exactly one `confirmed` gateway donation بـ `payment_id`، ثم inbox/outbox، ثم commit.
7. عند capture بعد abandonment أو تعذر القيد الآمن: `pending_refund` مع no donation، ويستمر audited refund/reconciliation workflow.
8. عند exact full refund/void بعد القيد: تحديث payment وإدراج reversal واحدة؛ لا delete ولا mutation للـ donation الأصلية. partial/contradictory evidence = financial exception.

### invariants المالية

- لا initiative gateway payment بلا `initiative_id` مطابق للمبادرة، ولا donation gateway بلا payment مدفوعة وverified.
- payment↔donation bijection وmember/initiative/amount/provider/currency identity تُفحص عند commit عبر deferred constraints أو آلية مكافئة موثوقة.
- لا يتكرر credit مع verify وwebhook وreconcile المتزامنة؛ unique `payment_id` وidempotent settlement شرطان مستقلان.
- لا تتراجع `paid` إلى failed/pending بسبب provider progress قديم؛ لا يعبر الحد إلا exact full refund/void authoritative.
- `initiative.current_amount` يساوي successful contributions ناقص reversals، ويُعاد حسابه idempotently بدلاً من increment غير آمن.
- manual bank-transfer rows تظل بحاجة receipt فعال مملوك للمساهم وhuman approval؛ gateway rows لا تمر بهذه القاعدة ولا تدخل review controls.
- إلغاء session قبل arm يمكن أن يحرر prepared row؛ بعد arm قد يعيد `202 retained_for_reconciliation` ولا يجوز وصفه للمستخدم بأنه cancelled.

## 5. مصفوفة UX وحالات Apple Pay في iOS

لا تُضاف علامة Apple Pay أو زر disabled إلى `ActivityCard` أو أي list row. الإجراء الرسمي يظهر بجوار اختيار طريقة الدفع بعد تحديد المبلغ وسياق الدفع: subscription داخل payment-method step في `PaymentFlowView`، initiative داخل `DonationFlowView`، وfinancing يحتفظ بزر `FinancingRepaymentCard` الحالي. تستخدم الواجهة أنواع النظام الموجودة في `ApplePaySupport.swift` ولا تعكس `PKPaymentButton` بتحويل RTL.

| الحالة | شرط/إشارة | سلوك iOS المطلوب |
|---|---|---|
| Available | `ApplePayPaymentHandler.availability == .available` | إظهار `ApplePayCheckoutButton` الرسمي مفعلاً؛ amount وcurrency من session |
| Wallet setup | `.needsWalletCard` | إظهار `ApplePaySetupButton` في setup state مناسب فقط؛ فتح Wallet لإضافة بطاقة مدعومة |
| Unsupported | `.unsupportedDevice` | إخفاء Apple Pay؛ تبقى الطريقة اليدوية المتاحة وفق السياسة |
| Simulator | `.simulator` | إخفاء Apple Pay وعدم تقديم sheet؛ الاختبار المالي على physical device فقط |
| Readiness off | `503` مثل `PAYMENT_GATEWAY_DISABLED` أو `INITIATIVE_GATEWAY_DISABLED` أو reconciliation readiness failure | رسالة محايدة «السداد الإلكتروني غير متاح حالياً»؛ لا زر disabled ولا وعد بالتجربة |
| Protocol update | `426 PAYMENT_PROTOCOL_UPGRADE_REQUIRED` | إيقاف الزر وعرض طلب تحديث؛ لا إنشاء intent قديم |
| Existing intent | `409 PAYMENT_INTENT_IN_PROGRESS` | عرض session الموجودة وزر «إعادة التحقق من الدفعة»؛ لا session ثانية |
| Pending verification | verify يعيد `pending_verification` | حالة مستمرة «قيد التأكيد» مع retry؛ ممنوع عرض success أو credit محلي |
| Pre-submit cancel | cancel قبل arm، والرد يثبت release | إغلاق الحالة برسالة «تم إلغاء العملية دون خصم» ثم cleanup آمن |
| Retained-for-reconciliation cancel | cancel بعد arm، `202 retained_for_reconciliation` | «جارٍ التأكد من حالة العملية مع البوابة»؛ الاحتفاظ بالـ payment ID وعدم القول إنها أُلغيت |
| Provider failure | `onFailed` أو provider terminal failure | رسالة عربية sanitized؛ لا raw provider text ولا transaction ID مصنوع |
| Paid | authoritative verify = `paid` | success ثم refresh؛ الإشعار مصدره backend settlement، لا callback |

للمبادرة: تتوقف خطوة receipt في فرع Apple Pay، بينما تبقى خطوة receipt والمراجعة كما هي في bank transfer. لا يعاد حساب المبلغ في iOS؛ `session.amount_minor / 100` هو المصدر للعرض و`PKPaymentSummaryItem`. الإعداد وbranding يخضعان للتصنيف القانوني: إذا كانت donation فقد يلزم `Donate with Apple Pay` وموافقة Apple nonprofit، ولا يُعلن عن الأهلية قبل التحقق الخارجي.

## 6. مصفوفة الإشعارات

المصدر الوحيد لإشعارات الدفع هو authoritative backend settlement/reversal/review. لا notification من `didAuthorizePayment` أو من callback المحلي أو لمجرد response من verify. لكل event صف منطقي واحد في inbox عبر unique event key؛ outbox قد يعيد إرسال push، لذلك يجب أن يتحمل الجهاز duplicate.

| الحدث | مصدر الحقيقة | inbox key المقترح | preference gate | deep link typed/allow-listed |
|---|---|---|---|---|
| Subscription settled/captured | `persistVerifiedSubscriptionCapture` بعد settlement | `subscription:settled:{paymentId}` | `master_push && payment_confirmations` | `/subscriptions` |
| Subscription captured-but-uncredited | payment صار `pending_refund` أو review evidence | `subscription:captured-uncredited:{paymentId}` | master push فقط؛ لا يعرض تفاصيل حساسة في push | `/payments/{paymentId}` إن كانت الشاشة منفذة، وإلا `/notifications` |
| Initiative settled | atomic initiative settlement | `initiative:settled:{paymentId}` | `master_push && payment_confirmations` | `/initiatives/{initiativeId}` |
| Initiative reversed | exact full refund/void + reversal ledger | `initiative:reversed:{paymentId}:{reversalId}` | `master_push && payment_confirmations` | `/initiatives/{initiativeId}` |
| Initiative manual review | bank-transfer approval/rejection فقط | `initiative:manual-review:{donationId}:{decision}` | master push فقط حتى يُنفذ preference خاص بالمبادرات end-to-end | `/initiatives/{initiativeId}` |
| Financing payment | `settleFinancingPayment` أو authoritative financing reversal | `financing:payment:{paymentId}:{state}` | `master_push && payment_confirmations` | `/requests` |
| Financing reminder | `financingReminderService.js` scheduler | مفتاح reminder الحالي بعد contract verification | `master_push && payment_reminders` | `/requests` |
| Unknown/unsupported | backend لا ينشئ navigation arbitrary | `unknown:{eventId}` إن استمر حفظه | لا push تلقائي | `/notifications` فقط |

الإشعار لا يُحذف عند تعطيل preference؛ preference تمنع push server-side فقط، ويبقى canonical inbox قابلاً للقراءة. payload يحوي `event_id` و`type` وroute allow-listed؛ iOS يحولها إلى enum typed ويؤجل intent في `AppState` حتى auth، ولا يفتح `actionUrl` عشوائياً.

## 7. الرسائل النصية SMS وOTP

### 7.1 نطاق الرسائل النصية

تُفعّل SMS كقناة حقيقية للرسائل التشغيلية التي يحتاجها العضو خارج التطبيق، لا كنسخة عمياء من كل push. الأولوية: رمز الدخول، رمز توقيع المستند، دعوة توقيع شاهد/مستفيد، تغير حالة التمويل أو دعم الزواج، وتأكيد الدفع أو طلب مراجعة حالة مالية. الأخبار العامة والتسويق لا يُرسلان عبر SMS إلا بموافقة وتفضيل مستقلين.

| نوع الرسالة | هل SMS مطلوبة؟ | المحتوى المسموح | ضابط الإرسال |
|---|---|---|---|
| OTP تسجيل الدخول | نعم | الرمز، مدة الصلاحية، اسم الخدمة، وتنبيه عدم مشاركة الرمز | transactional؛ لا opt-out؛ rate limit صارم ولا PII |
| OTP توقيع مستند | نعم | الرمز، رقم مرجعي مختصر للمستند، والغرض مثل «توقيع إقرار تمويل» | challenge مربوط بالمستند والنسخة والدور؛ لا يحتوي النص القانوني الكامل |
| طلب توقيع/شهادة | نعم عند عدم إتمام الإجراء داخل SLA | رقم الطلب، صفة المستلم، ورابط Universal Link إلى شاشة المستند | idempotency + cooldown؛ لا يُعد الإرسال توقيعاً |
| تغير حالة طلب أو دفع | اختياري وفق التفضيل، مع إبقاء inbox | وصف مختصر ورقم مرجعي من دون تفاصيل حساسة | يُرسل من الحدث canonical بعد commit فقط |
| تذكير سداد | اختياري وفق التفضيل | المبلغ المستحق وتاريخ الاستحقاق بعد اعتماد القالب | quiet hours وfrequency cap وعدم التكرار |
| إعلان عام/تسويق | لا في الإصدار الأول | — | خارج النطاق حتى وجود consent/opt-out واضحين |

### 7.2 عقد OTP الآمن

- إنشاء خدمة `OtpChallengeService` واحدة، مع endpoint لإنشاء challenge وآخر للتحقق، وحقول: `id`، `member_id` إن عُرف، `phone_e164`، `purpose`، `subject_type`، `subject_id`، `role`، `template_version`، `document_hash` عند التوقيع، `otp_hash`، `expires_at`، `attempts`، `consumed_at`، و`provider_message_id`.
- الأغراض allow-listed: `login`، `password_reset`، `document_acceptance`. لا يقبل العميل purpose حرّاً، ولا يستطيع توقيع subject لا يملكه أو لا يملك دوره فيه.
- تطبيع الهاتف في الخادم إلى E.164 قبل البحث والإرسال، مع رسالة نجاح عامة تمنع account enumeration. تخزن الأكواد كـ hash فقط، ولا تظهر في response أو logs حتى في production failure.
- مدة صلاحية قصيرة، حد للمحاولات، resend cooldown، وحدود مركبة حسب الهاتف وIP والعضو وinstallation. إنشاء رمز جديد يبطل السابق لنفس purpose/subject، والاستهلاك atomic وsingle-use.
- تعتمد SMS adapter منفصلة بإعدادات `SMS_PROVIDER` وsender/callback secrets مستقلة عن WhatsApp. delivery callbacks موقعة وتُحدّث status فقط؛ لا تجعل OTP verified ولا تجعل المستند signed.
- يحتفظ WhatsApp كـ fallback اختياري خلف سياسة معلنة فقط إذا طلبه المنتج لاحقاً؛ تفعيل SMS لا يعني إرسال الرمز على قناتين في الوقت نفسه.
- يُرحّل المساران الحاليان إلى العقد الموحد تدريجياً، ثم يزال مسار Map من الذاكرة بعد انتهاء توافق نسخة iOS القديمة. لا يقطع rollout جلسات أو challenges قائمة.

### 7.3 تجربة OTP في تطبيق iOS

- يصبح «الدخول برمز تحقق SMS» المسار الأساسي، مع «الدخول بكلمة المرور» كخيار ثانوي أثناء الانتقال.
- حالات واجهة واضحة: إدخال الهاتف، جاري الإرسال، إدخال 6 أرقام، عداد إعادة الإرسال، verifying، expired، attempts exhausted، وprovider temporarily unavailable.
- استخدام `.textContentType(.oneTimeCode)` و`.keyboardType(.numberPad)` ودعم AutoFill من iOS، مع VoiceOver وRTL وإظهار الهاتف masked. اللصق مسموح، ولا تقرأ الحافظة تلقائياً.
- لا تحفظ OTP في Keychain أو UserDefaults. تحفظ فقط `challenge_id` ووقت انتهاء غير حساس في الذاكرة لاستعادة الشاشة، وتُزال الحالة عند النجاح أو الإلغاء.
- بعد تحقق login OTP يعيد الخادم token/member وفق عقد موحد مع login الحالي، ثم يستخدم `AppState.login`. بعد تحقق document OTP لا يعاد login token؛ يعاد receipt قبول للمستند فقط.

## 8. الإقرار الإلكتروني الموحد واستبدال النصوص الحالية

### 8.1 ما الذي يؤخذ من المستند المرفق؟

تعتمد الخطة أسلوب العرض العام فقط، ولا تعتمد نوع الحزمة أو بيانات المثال. العناصر التالية وصف لما ظهر في الملف، وليست حقولًا أو مراحل إلزامية:

1. **طلب المساعدة:** بيانات مقدم الطلب، وسيلة الاتصال، تاريخ الطلب والزواج، المدينة، حساب المستفيد عند الحاجة، والتحقق من انتظام الاشتراك.
2. **قرار اللجنة/الصرف:** ملخص المبالغ والحساب، آراء أعضاء اللجنة، اعتماد أو رفض رئيس الصندوق، وسبب الرفض عند وجوده.
3. **وثيقة الإقرار:** تعريف المدين والدائن/الشخصية الاعتبارية وممثلها النظامي، مبلغ الدين رقماً وكتابةً، نوع ومكان وتاريخ الإقرار، شروط السداد، الشهود، وتوقيعات الأطراف.

لا تُستخرج الصورة أو البصمة أو التوقيع أو الهوية أو IBAN أو الهاتف الخاص بالمثال ولا تُعاد طباعتها. لا يلزم تفريغ نص المثال لأنه ليس النص المراد تشغيله؛ ينشئ المنتج القوالب الفعلية لكل نوع مراسلة أو إقرار، ويحدد محتواها وأطرافها وأدوارها بصورة مستقلة.

### 8.2 قاعدة التوحيد

«استخدام المثال في كل المراسلات والتعهدات» يعني توحيد الهوية المرئية، رقم الوثيقة، النسخة، الحقول الديناميكية، الأطراف عند وجودهم، سجل الحالة، وطريقة العرض/القبول. لا يعني فرض عبارة الدين أو الشهود أو أدوار الزواج على بقية المراسلات.

| المجال | القالب/الملحق المطلوب | الأطراف والتوقيعات |
|---|---|---|
| تمويل السلع/القرض | template التمويل الفعلي وحقوله ومبلغه وآلية السداد حسب متطلبات المنتج | أدوار يحددها template؛ الشهود اختياريون |
| دعم الزواج | template المراسلة/الإقرار الفعلي حسب سير العمل | أدوار يحددها template؛ لا شاهدان افتراضيان |
| تعهد آخر | الغلاف المشترك + محتوى خاص بنوع التعهد | طرف واحد أو عدة أطراف وفق template |
| مراسلة/إشعار | عنوان مختصر، رقم الوثيقة، الحالة، ومطلوب الإجراء | لا توقيع داخل الرسالة؛ deep link إلى المستند canonical داخل iOS |

### 8.3 النموذج والـ API المقترحان

- `legal_document_templates`: النوع، النسخة، اللغة/الولاية، schema للحقول والأدوار، المحتوى المعتمد، `content_hash`، الحالة draft/approved/retired، `effective_at`، ومن اعتمدها وتاريخ الاعتماد.
- `legal_document_instances`: `template_id/version`، `subject_type/id` ديناميكيان ومضبوطان، snapshot ثابت للبيانات الاختيارية، `rendered_pdf_url`، `content_hash`، الحالة، وتواريخ الإنشاء/الإكمال/الإلغاء.
- `legal_document_participants`: قائمة ديناميكية يحددها template؛ قد تكون طرفًا واحدًا أو عدة أطراف، مع الدور والعضو/الهوية snapshot وترتيب القبول. الهوية الحساسة masked في العرض ومحكومة بالصلاحيات.
- `legal_document_acceptances`: participant، method=`otp` أو طريقة معتمدة أخرى، `otp_challenge_id`، server timestamp، IP، app version، installation identifier محدود، نسخة/Hash المستند، وسجل audit append-only.
- endpoints iOS: جلب المستند الحالي، بدء challenge لدور المستخدم، verify-and-accept atomic، جلب receipt/PDF النهائي، وتاريخ المستندات الخاصة بالعضو. كل endpoint يشتق العضو والدور من JWT ولا يقبل signer override.
- عند آخر توقيع، يولّد الخادم PDF نهائياً immutable بختم النسخة والـ hash والتواريخ والأطراف؛ أي تصحيح ينشئ نسخة/instance جديدة ولا يعدل الموقّع السابق.

### 8.4 الاستبدال داخل iOS والخادم

- إزالة `fallbackTermsText` و`fallbackTermsVersion` من `LoanRequestViews.swift` بعد وجود minimum supported version وserver readiness؛ مرحلة الانتقال تعرض server template فقط وتمنع تقديم طلب جديد إذا تعذر جلب النسخة القانونية.
- استبدال `MarriageParticipantRole.signingDeclaration` والنص fallback في `MarriageSupportViews.swift` بنص الدور الصادر مع instance، مع إبقاء enum الدور كهوية UX لا كمصدر قانوني.
- استبدال `terms_accepted=true` وحده في التمويل بـ `document_instance_id` وacceptance receipt موثوق؛ لا يستطيع request creation الإشارة إلى acceptance لمستند/عضو/نسخة أخرى.
- إكمال `generatePdfAndStamp` في `marriageSupportService.js` ليولد المستند الحقيقي بدلاً من placeholder، ويحفظ template version/hash ويقفل snapshot قبل بدء سلسلة التوقيع.
- تُستخدم notifications الحالية لتذكير الطرف التالي، ثم تضيف SMS fallback حسب SLA. جميع الرسائل تسحب نصوصها من message templates versioned وتحتوي reference/deep link فقط.
- يحتفظ النظام بـ legacy terms version والقبولات التاريخية للطلبات القائمة. يمنع خلط template جديد بطلب بدأ التوقيع على template قديم.

### 8.5 رحلة التوقيع في iOS

1. يفتح المستخدم الإشعار/الطلب ويشاهد بيانات الوثيقة ورقمها ونسختها والمبلغ رقماً وكتابةً وصفته في المستند.
2. يعرض iOS المستند الكامل من الخادم داخل viewer واضح، مع تنزيل PDF للمراجعة. لا يعتمد زر التوقيع على scroll telemetry وحدها كدليل قانوني.
3. يؤكد المستخدم مربع قبول صريح للنص الخاص بدوره، ثم يطلب OTP توقيع مربوطاً بـ instance/hash/role.
4. يدخل الرمز؛ ينفذ الخادم `verify-and-accept` atomically، ويعيد acceptance receipt. لا يغير iOS الحالة محلياً قبل response canonical.
5. ينتقل الطلب للطرف التالي، وتصدر inbox/push/SMS من backend بعد commit. عند اكتمال الأدوار يظهر PDF النهائي وreceipt التدقيق.
6. إذا تغيرت النسخة أو hash قبل القبول، يُلغى challenge ويعاد عرض المستند؛ لا يقبل الرمز على محتوى لم يراجعه المستخدم.

## 9. مراحل التنفيذ والاعتماديات

### Phase 0 — الحواجز الخارجية والتشغيلية

**اعتماديات:** قرار تصنيف المبادرة، Apple/Moyasar، Firebase/APNs، App Review، مزود SMS، اعتماد النصوص القانونية، وملكية التشغيل.
**الملفات/الوحدات للمراجعة:** `ApplePaySupport.swift`، `alshuail-backend/src/config/env.js`، readiness في `moyasarService.js`، المستند المرجعي المرفق، و`docs/PAYMENT_GATEWAY_DISCOVERY.md` كمرجع تاريخي فقط.
**المخرجات:** قرار قانوني مكتوب لتصنيف المبادرة؛ مراجعة واعتماد قوالب التمويل والزواج والتعهدات وأدوار التوقيع ومدى كفاية OTP كوسيلة إثبات؛ اختيار SMS provider/sender مسجل يدعم السعودية والكويت وdelivery callbacks؛ تأكيد عرض Apple Pay المسموح؛ تفعيل Moyasar production/webhook؛ Merchant ID وPayment Processing certificate؛ Firebase iOS app/APNs؛ وتوزيع SLA لـ reconciliation/refund/exception/dead-letter وSMS/OTP. لا تُقرأ أو تُسجّل قيم الأسرار.
**بوابة الخروج:** لا بدء implementation للمبادرة قبل حسم التصنيف، ولا إطلاق توقيع إلكتروني قبل اعتماد النص والوسيلة قانونياً، ولا تشغيل SMS قبل sender/provider production approval. يجب أن يكون قرار اشتراكات/تمويل Apple Pay وApp Review/Moyasar موثقاً كذلك.

### Phase 1 — additive DB foundation وreadiness

**اعتماديات:** Phase 0 ونسخة current schema.
**الملفات/الوحدات:** migration جديدة تحت `alshuail-backend/migrations/`، وreadiness في `moyasarService.js`/`paymentGatewayController.js`.
**المخرجات:** الأعمدة/FKs/indexes، `initiative_donation_reversals`، deferred invariants، توسيع triggers مع حفظ الأسماء، initiative-specific readiness مستقل عن global readiness، وnet-total calculation. migration repeat-safe، additive، ويمكن نشرها flag-off.
**بوابة الخروج:** scratch DB تثبت الحدود الجديدة، readiness للمبادرة مستقل، وreadiness الاشتراك/التمويل لم يتراجع.

### Phase 2 — backend initiative lifecycle/reversal/reconciliation

**اعتماديات:** Phase 1.
**الملفات/الوحدات المحتملة:** `src/services/initiativeGatewayService.js` جديد، `src/controllers/initiativeGatewayController.js` جديد، `src/routes/initiatives.js`، `src/controllers/paymentGatewayController.js`، `src/services/gatewayReconciliationService.js`، `src/config/env.js`، و`src/services/gatewayRefundController.js` أو controller القائم للاسترداد.
**المخرجات:** member-only session creator، open-intent reuse، prepare/arm lifecycle، branch initiative في authoritative settlement، exact full reversal، exception handling، وreconciliation selection للمبادرات. `initiativesController.js` يبقى manual-only ويشير إلى route gateway عند الحاجة.
**بوابة الخروج:** concurrency/replay/ownership/amount/currency/closure drift وflag-off tests ناجحة؛ لا donation قبل exact capture ولا duplicate بعد webhook replay.

### Phase 3 — reporting/backend operations

**اعتماديات:** Phase 2 وحقول التصنيف/reversal.
**الملفات/الوحدات:** `alshuail-backend/src/routes/initiativesEnhanced.js`، `initiativesController.js`، `initiativeReceiptCompatibilityController.js`، وتقارير payment/reconciliation في الخادم.
**المخرجات:** تمييز `pending_manual_review` و`manual_approved` و`manual_rejected` و`gateway_settled` و`gateway_reversed` و`inconsistent` في العقود والتقارير الخلفية؛ net totals بعد reversal؛ ولا تعديل لأي واجهة عميل غير iOS.
**بوابة الخروج:** العقود والتقارير الخلفية القديمة لا تنكسر، وعمليات المراجعة اليدوية لا تستطيع تعديل gateway-settled.

### Phase 4 — durable notifications + SMS/OTP backend

**اعتماديات:** settlement/reversal events من Phase 2، contract verification للمخازن الحالية، وSMS provider معتمد من Phase 0.
**الملفات/الوحدات:** `notificationService.js`، `firebaseService.js`، `twilioService.js` أو adapter SMS جديد، `passwordAuth.controller.js`، `otp.routes.js`، `secureOtp.js`، `push-notifications.controller.js`، `push-notifications.routes.js`، `financingReminderService.js`، settlement emitters، وmigrations notification/OTP.
**المخرجات:** canonical `user_notification_preferences` بعد verification؛ inbox unique event key؛ transactional multi-channel outbox مع retry/lease/dead-letter؛ SMS adapter فعلي وdelivery callbacks؛ message templates عربية versioned؛ `otp_challenges` canonical وhashed؛ endpoints موحدة لـ login/password reset/document acceptance؛ تعطيل تدريجي لمسار OTP in-memory؛ ownership validation؛ وحدود rate/attempt/resend.
**بوابة الخروج:** SMS sandbox ثم production test موثق؛ OTP لا يُكشف ولا يعاد استخدامه ولا يعبر purpose/subject؛ crash/retry لا يكرر inbox أو الرسالة المنطقية؛ preference suppression server-side؛ وdead letters مرئية ومملوكة تشغيلياً.

### Phase 5 — legal document backend and migration

**اعتماديات:** اعتماد النصوص/الأدوار من Phase 0 وOTP challenge من Phase 4.
**الملفات/الوحدات:** migrations جديدة، service/controller/routes للمستندات القانونية، `familyFinancingPolicy.js`، `loanService.js`، `marriageSupportService.js`، مولد PDF العربي، document storage، audit/outbox.
**المخرجات:** template/instance/participant/acceptance schemas؛ نسخ معتمدة للتمويل والزواج؛ snapshot/hash؛ role-order signing؛ verify-and-accept atomic مربوط بـ OTP؛ PDF نهائي immutable؛ APIs خاصة بالعضو؛ legacy preservation وeffective-date rollout.
**بوابة الخروج:** لا cross-member أو cross-role acceptance؛ تغيير byte واحد يلغي challenge؛ إعادة الطلب idempotent؛ PDF النهائي يعيد إنتاج hash المسجل؛ والطلبات القديمة تعرض نسختها التاريخية دون تغيير.

### Phase 6 — iOS OTP and push activation

**اعتماديات:** Phase 0 وPhase 4، physical-device configuration.
**الملفات/الوحدات:** `Features/Auth/Services/AuthService.swift`، `Features/Auth/ViewModels/AuthViewModel.swift`، `Features/Auth/Views/AuthViews.swift`، `Features/PushNotificationManager.swift`، `App/AppDelegate.swift.disabled` ليصبح target فعلياً عند التنفيذ، `AlShuailFundApp.swift`، `App/AppState.swift`، `Navigation/MainTabView.swift`، `Core/Network/APIEndpoint.swift`، وXcode target capabilities/SPM.
**المخرجات:** مسار SMS OTP الأساسي مع AutoFill/resend/error states وخيار password ثانوي؛ FirebaseMessaging عبر SPM؛ `GoogleService-Info.plist` في target؛ Push Notifications وBackground Remote notifications؛ active `AppDelegate` و`UIApplicationDelegateAdaptor`؛ APNs→FCM؛ token lifecycle/logout cleanup؛ وtyped deep links للمستندات والمدفوعات.
**بوابة الخروج:** login OTP وpassword fallback، expired/wrong/resend/rate-limit، foreground/background/terminated/denied/token refresh/logout-login كعضو آخر تعمل على iPhone حقيقي، وكل route محمي ويعود إلى inbox عند unknown.

### Phase 7 — iOS legal document replacement

**اعتماديات:** Phase 5 وPhase 6.
**الملفات/الوحدات:** `Features/LoanRequestViews.swift`، `Models/LoanModels.swift`، `Models/MarriageSupportModels.swift`، `Features/MarriageSupportViews.swift`، `Core/Network/APIEndpoint.swift`، وviewer/models جديدة عند الحاجة.
**المخرجات:** عرض المستند canonical والنسخة/hash؛ amount رقماً وكتابةً؛ الدور ومسار الشهود/اللجنة؛ OTP signing؛ receipt/PDF النهائي؛ إزالة fallbacks القانونية hardcoded بعد readiness؛ deep links ورسائل الحالة؛ وعرض legacy documents read-only.
**بوابة الخروج:** لا تقديم طلب من دون النسخة الصحيحة؛ لا نجاح محلي قبل receipt الخادم؛ template/hash drift يعيد المراجعة؛ تسلسل أدوار الزواج صحيح؛ financing لا يقبل Boolean مجرداً؛ RTL/VoiceOver/PDF download على iPhone حقيقي.

### Phase 8 — iOS initiative Apple Pay UX

**اعتماديات:** Phase 0 legal approval، Phase 2 endpoint، وPhase 6 app foundation.
**الملفات/الوحدات:** `Features/DonationFlowView.swift`، `Features/ApplePaySupport.swift`، `Core/Network/APIEndpoint.swift`، وmodels/network الحالية.
**المخرجات:** اختيار Apple Pay مقابل bank transfer بعد amount/context، زر النظام الرسمي في سطح الدفع، الحالة الكاملة في القسم 5، server-derived amount، session ID retained حتى terminal/confirmed release، retry verify، receipt bypass للبوابة فقط، وعدم تغيير subscription/financing الواسع.
**بوابة الخروج:** physical-device sandbox، RTL، accessibility، وregression كامل لمساري subscription وfinancing.

### Phase 9 — pilot ثم observation ثم GA

**اعتماديات:** كل بوابات الخروج السابقة وowner/SLA.
**المخرجات:** deploy flags off، إثبات readiness المستقل، إثبات SMS/OTP/push، legal template pilot، Apple Pay pilot cohort محدد، dashboards للـ exceptions/reconciliation/outbox/SMS/OTP، ثم توسيع تدريجي.
**بوابة الخروج:** لا duplicate donations، لا unexplained identity/amount mismatch، لا stuck submitted sessions فوق SLA، لا cross-document acceptance، لا OTP abuse خارج الحدود، ولا notification/SMS dead letters غير مفسرة قبل GA.

## 10. قائمة migration/invariant للمراجعة

قبل التنفيذ يجب البحث والاختبار في كل boundary، لا في الحراس الظاهرة فقط:

- `enforce_gateway_managed_payment_status`: allow-list لـ `subscription` و`initiative` فقط، مع إلزام `initiative_id` للمبادرة واستمرار رفض `diya` وغيرها.
- `enforce_gateway_capture_after_abandonment`: إضافة initiative إلى allow-list مع بقاء شروط provider identity وfresh evidence وamount/currency.
- `enforce_electronic_payment_alias_boundary`: عدم فتح electronic aliases العامة أو manual flows بالخطأ.
- protocol-v2 immutable identity: إضافة `initiative_id` إلى identity التي لا يجوز تغييرها بعد prepare/arm، وحفظ payer/beneficiary ownership.
- gateway-managed status وpaid non-regression: states `prepared_v2`، `submission_started`، `pending_verification`، `paid`، `pending_refund` وterminal states.
- `require_initiative_contribution_evidence`: فرع gateway موثق بـ paid/verified payment مطابق، مع إبقاء receipt/member ownership للـ bank transfer.
- `chk_initiative_donation_approval_audit`: gateway-settled confirmed بلا human approver فقط عند `payment_id` صحيح؛ اليدوي لا يتساهل.
- `protect_initiative_donation_review_audit`: منع re-review أو mutation أو delete للدonation gateway/reversal identity.
- deletion protection: `ON DELETE RESTRICT` ورفض حذف initiative/payment/donation التي لها identity مالية.
- payment↔donation bijection وmember/initiative/amount/provider/currency identity: deferred إلى commit، مع unique `payment_id` وexact provider/given ID.
- reversal invariant: exact full provider refund/void = reversal واحدة؛ partial/contradictory = exception.
- initiative total trigger/query: successful contributions ناقص reversals، لا increment غير idempotent.
- reconciliation selection: `gatewayReconciliationService.js` يشمل `category = 'initiative'`، مع abandoned و`pending_refund` والحالات المقبولة الحالية.
- `REQUIRED_RECONCILIATION_TRIGGERS`: لا تغيير أسماء readiness-probed triggers؛ أضف initiative readiness منفصلاً.
- `gateway_financial_exceptions` وreview queues: mismatches لا تُقيد ولا تُحوّل إلى human initiative approval تلقائياً.
- open intent index: uniqueness على `(payer_id, initiative_id)` للحالات المفتوحة المناسبة، مع reuse exact intent.
- notification inbox uniqueness وoutbox event key: replay لا ينشئ logical row ثانية.
- OTP challenge uniqueness: challenge صالح واحد فقط لكل `(phone_e164, purpose, subject_type, subject_id, role)`؛ الاستهلاك والتعطيل atomic، والكود hash فقط، مع indexes للتنظيف والانتهاء ومراجعة المحاولات.
- purpose/subject boundary: login challenge لا يحمل document subject، وdocument challenge يلزم instance/version/hash/participant مطابقين؛ DB constraint وservice authorization كلاهما مطلوبان.
- SMS outbox identity: logical message key فريد لكل event/recipient/template/channel؛ provider retry لا ينشئ حدث عمل ثانياً، وcallback لا يغير business state.
- legal template immutability: النسخة المعتمدة لا تعدل؛ التعديل ينشئ version جديدة. لا instance بلا template approved/effective، ولا acceptance بلا participant مخول وhash مطابق.
- legal instance finality: اكتمال التوقيعات يقفل snapshot والمشاركين والمبلغ والـ hash؛ delete/update مرفوضان، والتصحيح عبر superseding instance مع رابط إلى السابق.
- acceptance uniqueness/order: توقيع واحد لكل participant/instance، مع enforcing لترتيب الأدوار عندما يشترطه القالب، ومنع إعادة استخدام `otp_challenge_id`.
- legacy boundary: الطلبات القائمة تظل مرتبطة بنسخها القديمة، ولا تعاد كتابتها إلى القالب الجديد أثناء migration أو backfill.

## 11. الأمن والخصوصية والتشغيل

- **الهوية والصلاحية:** كل initiative session member-only؛ payer من JWT؛ ownership يُفحص في prepare/arm/verify/cancel. لا يقبل الخادم beneficiary/member override.
- **دليل الدفع:** iOS لا يحدد paid؛ Moyasar authoritative fetch هو المرجع. provider text يُsanitize للمستخدم ويُحفظ audit-only عند الحاجة.
- **المبالغ:** integers minor units، SAR الحالي، exact match مع provider amount/currency و`given_id`/ID؛ أي mismatch يوقف credit ويُسجل exception.
- **idempotency:** reuse للـ open intent، unique payment/donation/reversal/event keys، compare-and-swap أو lock في التسوية، وpaid non-regression.
- **privacy:** لا تُرسل أرقام بطاقات أو raw provider errors أو بيانات مالية حساسة في push؛ deep link لا يتجاوز auth ولا يفتح route غير allow-listed. logout يحذف local FCM token وdelivered notifications.
- **OTP:** لا يظهر الرمز أو hash أو الهاتف الكامل في logs؛ لا reuse بين login والتوقيع؛ enumeration-resistant responses؛ rate limits متعددة الأبعاد؛ وalerts على spike/fraud/provider abuse.
- **الإقرار:** iOS لا ينشئ النص القانوني ولا يحدد من وقّع؛ الخادم هو مصدر template/role/hash/server-time. إثبات OTP لا يُوصف بأنه توقيع قانوني نهائي قبل اعتماد المستشار القانوني لطريقة الإثبات.
- **بيانات المستند:** تخزين أقل قدر لازم من الهوية وIBAN، تشفير at rest حيث يلزم، masking في iOS/SMS/push، RBAC لكل participant، retention policy، ومنع نسخ بيانات أو توقيعات نموذج PDF المرجعي.
- **SMS:** لا نص قانوني كامل ولا هوية وطنية ولا IBAN في الرسالة؛ delivery status ليس دليلاً على قراءة أو قبول؛ sender/callback secrets في secret manager؛ opt-out للرسائل غير التشغيلية.
- **التسجيل والمراقبة:** سجّل payment ID الداخلي/provider ID masked، state transition، evidence source، exception code، outbox event ID، attempts، lease، dead-letter، وlatency؛ لا تسجل secrets أو token كاملاً في logs.
- **الملكية وSLA:** financial operations يملك pending refunds/exceptions/reversals؛ reconciliation owner يملك submitted states؛ notification owner يملك outbox/dead-letter وFCM/SMS failures؛ security owner يملك OTP abuse؛ legal/document owner يملك القوالب والإصدارات؛ SLA وقنوات التصعيد تُحسم في Phase 0.
- **feature flags:** `INITIATIVE_GATEWAY_ENABLED=false` مستقل؛ global subscription/financing flags مستقلة؛ `SMS_ENABLED=false` و`OTP_SMS_ENABLED=false` و`LEGAL_DOCUMENTS_ENABLED=false` مستقلة؛ يمكن إيقاف dispatch مع بقاء inbox/outbox والمستندات محفوظة.
- **الجاهزية:** initiative schema/readiness failure يمنع create/arm للمبادرة فقط. readiness failure لا يُخفى ولا يعطل subscription/financing.

## 12. معايير القبول الآلية واليدوية

### آلية

- migration repeat-safe على scratch DB، مع بقاء trigger names الخمسة الحالية وreadiness العام ناجحاً.
- readiness initiative false قبل schema وtrue بعده، دون تغيير readiness الاشتراك/التمويل.
- prepare يرفض inactive/expired/min/max invalid، وarm يرفض تغيرها قبل arm؛ تغيرها بعد arm لا يمنع exact capture.
- member آخر لا يستطيع prepare/open/arm/verify/cancel intent؛ ورفض beneficiary/member override.
- flag off يمنع create وinitiative arm فقط؛ verify/webhook/reconcile/refund/reversal تظل تحل الحالات القائمة.
- successful capture ينشئ payment واحدة paid وdonation واحدة confirmed و`payment_id` واحداً بلا receipt/approver؛ replay webhook ثلاث مرات لا يغير total.
- commit-time check يرفض paid initiative payment بلا donation أو gateway donation بلا matching paid verified payment.
- verify وwebhook وreconcile المتزامنة تنتج donation/inbox/reversal واحدة فقط.
- provider ID/given-id/amount/currency/ownership mismatch ينتج exception ولا يغير `current_amount`.
- capture بعد local abandonment ينتج `pending_refund` بلا donation، ويظهر في reconciliation/refund workflow.
- exact full refund/void ينشئ reversal واحدة ويطرحها مرة واحدة؛ partial أو contradictory evidence لا يغير total ويذهب إلى exception.
- bank-transfer contribution ما زال يحتاج receipt فعالاً مملوكاً للمساهم وhuman approval، ولا يدخل gateway classification.
- gateway rows تظهر gateway-settled/gateway-reversed وتُستبعد من approve/reject controls والتقارير لا تعرض missing receipt لها.
- inbox unique event key ثابت، وoutbox crash/retry لا يكرر inbox؛ preference suppression تمنع push ولا تحذف inbox.
- token يصل قبل login: لا يُعلّم registered، ويعاد عند login/session restoration/token refresh؛ unregister لا يستطيع تعطيل token لعضو آخر.
- OTP الصحيح يُستهلك مرة واحدة؛ wrong/expired/max-attempt/resend-cooldown تعمل، وإنشاء challenge جديد يبطل القديم لنفس الغرض. login OTP لا يقبل document، وdocument OTP لا يسجل الدخول ولا يوقع نسخة أو دوراً مختلفاً.
- phone/IP/member/install rate limits تعمل حتى للأرقام غير المسجلة؛ responses لا تكشف وجود العضو؛ logs لا تحتوي code أو phone كامل؛ provider callback المكرر لا يغير business state.
- document instance لا يُنشأ من template draft/retired، وhash mismatch يمنع القبول. القبول المتزامن/replay ينتج acceptance واحدة، ويحترم قائمة الأدوار وترتيب المشاركين الديناميكيين في template.
- إنشاء طلب تمويل جديد يرفض `terms_accepted=true` المجرد بعد cutover، ويطلب acceptance receipt مطابقاً للعضو وinstance/version/hash؛ ولا يكسر قراءة الطلبات التاريخية.
- اكتمال مراسلة/إقرار الزواج يولد PDF واحداً immutable بالحقول والأدوار الموجودة فعلًا في template؛ أي تعديل لاحق ينشئ superseding instance ولا يعدل الأصل.
- existing subscription/financing protocol-v2 tests وpaid non-regression وcapture-after-abandonment لا تتراجع.

### يدوية على staging/physical device

- Apple Pay: available، Wallet setup، unsupported، simulator، readiness off، 426، 409 reuse، pending verification retry، cancel قبل arm، retained cancel بعد arm، provider decline/timeout، airplane mode، force-quit بعد authorization، callback loss، webhook replay، success.
- تحقق من عدم وجود mark/button في list row، ووجود الزر الرسمي داخل تطبيق iOS فقط بعد اختيار amount/context.
- push: permission denied، foreground/background/terminated، token refresh، login ثم register، logout ثم login بعضو آخر، local notification cleanup، preference suppression، duplicate FCM event، unknown type.
- SMS OTP على iPhone حقيقي: AutoFill، لصق يدوي، resend timer، رمز خاطئ/منتهي، تغيير الهاتف، ضعف الشبكة، provider delay/failure، force-quit/restore، وعدم حفظ الرمز محلياً.
- توقيع مستند: فتح من push وUniversal Link في SMS، مراجعة PDF، إظهار النسخة والمبلغ والدور، OTP، انتقال الطرف التالي، رفض hash drift، اكتمال PDF النهائي، وتنزيل نسخة تاريخية read-only.
- tapping كل deep link يذهب إلى شاشة authenticated منفذة؛ unknown أو unsupported يذهب إلى `/notifications`؛ لا arbitrary URL.
- RTL: Arabic alignment، amount/currency direction، النظام الرسمي `PKPaymentButton` بلا mirrored transform، وVoiceOver/accessibility states.
- regression يدوي لمسار subscription ومسار financing الحاليين، بما في ذلك retry والتحقق والإلغاء والتسوية.

## 13. تسلسل الإصدار والتراجع

1. اعتماد نصوص الإقرار وأدوار التوقيع ومزود SMS/sender، ثم تطبيق migrations additive وكل flags مغلقة.
2. فحص readiness للدفع وSMS/OTP والمستندات كلٌ على حدة؛ تأكيد عدم تعطيل subscription/financing/password login والطلبات التاريخية.
3. نشر backend lifecycle/reversal/reporting/outbox وOTP/document APIs مع flags off.
4. إثبات SMS OTP وpush end-to-end على iPhone حقيقي وproduction-signed configuration؛ إبقاء password login متاحاً.
5. تفعيل legal-document pilot لمجموعة داخلية على طلبات جديدة فقط، ثم إثبات PDF/hash/role order/audit والرجوع إلى النسخة القديمة عند إغلاق flag.
6. شحن نسخة iOS مع initiative checkout مغلق remotely، ثم تفعيل Apple Pay pilot بعد اكتمال legal/App Review/Moyasar/ops gates.
7. مراقبة exceptions، reconciliation، pending refunds، OTP abuse، SMS delivery/dead letters، document acceptance failures، duplicate events، والـ SLA.
8. توسيع تدريجي إلى GA بعد تحقق بوابات Phase 9، ثم رفع minimum iOS version قبل إزالة fallbacks والمسارات القديمة.

**Rollback:** ضبط `INITIATIVE_GATEWAY_ENABLED=false` يوقف create وarm الجديدين ولا يوقف verify/webhook/reconcile/refund/reversal للحالات القائمة. `OTP_SMS_ENABLED=false` يعيد واجهة iOS إلى password login ولا يبطل جلسة قائمة؛ `LEGAL_DOCUMENTS_ENABLED=false` يمنع إنشاء instance جديدة لكنه لا يلغي أو يعدل مستنداً بدأ توقيعه، وتستمر endpoints القراءة/الإكمال الآمن وفق runbook. يمكن إيقاف dispatch مع إبقاء inbox/outbox. لا تُرجع migrations بعد إنشاء identities مالية أو قانونية؛ migrations additive وforward-only.

## 14. المخاطر والمتطلبات والافتراضات وعدم الأهداف

### المخاطر

- تصنيف المبادرة قد يغير الزر القانوني وشروط Apple؛ لا يكفي نجاح sandbox.
- توسيع triggers قد يفتح electronic category غير مقصودة؛ اختبارات رفض `diya` والأنواع الأخرى مطلوبة.
- تسجيل reversal بطريقة غير ذرية يضخم totals؛ لذلك payment/reversal/total/outbox داخل workflow مضبوط.
- تشتت preferences بين `user_notification_preferences` وحقول/جداول أخرى؛ لا يعتمد التنفيذ canonical store قبل migration/contract verification.
- FCM قد يكرر أو يتأخر؛ inbox idempotent ولا يُوصف device delivery بأنه exactly-once.
- SMS قد تتأخر أو تُحجب حسب المشغل/الدولة أو sender registration؛ لا بد من fallback تشغيلي ومراقبة delivery، لكن لا إرسال الرمز على قناتين بلا سياسة.
- اعتماد OTP كتوقيع دون ربطه بنسخة/hash/دور يضعف الإثبات؛ لذلك لا يعاد استخدام login OTP ولا Boolean القبول الحالي.
- نص PDF ممسوح ضوئياً وقد يخطئ OCR في الأسماء أو العبارات؛ لا يصبح النص المستخرج آلياً قالباً قانونياً قبل transcription ومراجعة بشرية معتمدة.
- تعميم بند الدين على مبادرة أو مراسلة غير دَين قد يغير المعنى القانوني؛ التوحيد shell/workflow مع clause packs منفصلة.
- workspace dirty وiOS nested repo يزيدان خطر merge؛ slices صغيرة وreviewable فقط.

### متطلبات خارجية

Apple Merchant ID وPayment Processing certificate وcapabilities وApp Review؛ تفعيل Moyasar/Apple Pay وwebhook/reconciliation؛ Firebase iOS app وAPNs configuration وbackend service account؛ SMS provider account وsender registration/callbacks للبلدان المستهدفة؛ نصوص قانونية مكتوبة ومعتمدة وأدوار توقيع وسياسة احتفاظ؛ physical-device provisioning؛ مالكو التشغيل وSLA. لا تُخترع credentials أو تُكشف قيمها.

### افتراضات تحتاج تأكيد المنتج/العمل

- هل مبادرة العائلة donation أم contribution أم تصنيف قانوني آخر؟
- هل target soft مقبول دائماً في v1، أم يلزم hard ceiling/reservation قبل الإطلاق؟
- ما النصوص والإيصالات القانونية المطلوبة لكل من الاشتراك والمبادرة والتمويل؟
- هل «كل المراسلات» تشمل الرسائل التشغيلية فقط أم رسائل عامة أيضاً؟ الافتراض في الخطة: الإقرار داخل المعاملة فقط، والرسالة مجرد تنبيه/رابط.
- هل OTP المعتمد للتوقيع SMS فقط، أم يلزم توقيع مرسوم/شاهد/ناجز لبعض أنواع المستندات؟ القرار للمستشار القانوني وليس للتطبيق.
- ما البلدان والأرقام المستهدفة فعلياً لـ SMS: السعودية والكويت كما تسمح شاشة الهاتف الحالية، أم جميع دول الخليج؟
- ما شاشات iOS الفعلية لـ `/payments/{id}` و`/requests` و`/initiatives/{id}`، ومن يملك SLA لكل queue؟
- هل `user_notification_preferences` هو العقد canonical بعد فحص migrations، وما أسماء الحقول التي سيُسمح بتغييرها في البداية؟

### خارج النطاق (`خارج النطاق`)

Apple Pay للـ diya، general pay-on-behalf، مزود دفع جديد، saved cards، partial refunds، hard-target reservation، broad payment refactor، وأي عميل غير iOS. إطار الإقرار يقبل clause packs مستقبلية، لكن لا يصدر نصاً قانونياً جديداً للـ diya أو غيرها بلا اعتماد.

## 15. backlog التنفيذ القابل للمراجعة

كل slice مستقل قدر الإمكان ولا يحمل تاريخاً أو credential:

1. **Schema inventory/readiness contract:** حصر columns/triggers/constraints الحالية واختبار readiness العام والمبادرة؛ لا تغيير سلوكي.
2. **Additive initiative identity:** `payments.initiative_id` و`initiative_donations.payment_id` وFK/indexes وopen-intent uniqueness.
3. **Boundary widening:** gateway status، protocol-v2 immutable identity، electronic alias، abandonment allow-list، deletion protection، evidence/review، مع حفظ trigger names.
4. **Reversal ledger:** إنشاء `initiative_donation_reversals` وdeferred reversal/identity invariants وnet total calculation.
5. **Initiative session creator:** service/controller/route member-only مع payer JWT، readiness مستقل، validation prepare، reuse/idempotency.
6. **Arm and settlement integration:** arm-time validation، lock order initiative→payment، payment paid أولاً ثم donation، authoritative evidence، exception/pending_refund.
7. **Reconciliation/refund integration:** initiative selection، exact full refund/void reversal، captured-after-abandonment، وعدم regression للمجالات القائمة.
8. **Backend reporting classification:** settlement/reversal/manual review states، totals، receipt compatibility، وفرض منع approve/reject للبوابة في عقود الخادم.
9. **Notification contract:** canonical preferences بعد verification، event types/keys، inbox uniqueness، وتحويل settlement/reversal/review إلى persistence transaction.
10. **Transactional multi-channel outbox:** schema/service، retry/lease/dead-letter، delivery logs، FCM/SMS dispatch، logical message keys، وpreference gates honest فقط.
11. **Canonical OTP challenges:** schema/service/endpoints، E.164، hash/single-use/purpose-subject boundaries، rate limits، provider adapter/callbacks، ثم compatibility migration وإزالة in-memory path لاحقاً.
12. **iOS login OTP:** API models/endpoints، `AuthViewModel` state machine، six-digit AutoFill، resend/errors، password fallback، RTL/VoiceOver، وphysical-device SMS QA.
13. **Legal template foundation:** certified transcription واعتماد النص، template/instance/participant/acceptance schemas، hash/snapshot/order/immutability، legacy boundaries، وfeature flags.
14. **Legal document service/PDF:** member-only APIs، atomic OTP acceptance، Arabic PDF النهائي، audit receipt، storage/access/retention، outbox events، واختبارات cross-member/hash drift/replay.
15. **iOS legal document UX:** استبدال financing fallback وmarriage role strings، viewer/version/amount/role، OTP signing، final PDF/history، deep links، وقطع Boolean-only acceptance بعد readiness.
16. **iOS push foundation:** SPM/capabilities/active `AppDelegate`/adaptor/token lifecycle/logout cleanup، ثم typed deep links.
17. **iOS initiative flow:** API model/session state في `DonationFlowView`، official button، state matrix، receipt branch، وRTL/accessibility.
18. **Conformance tests and pilot runbook:** concurrency/replay/reversal/closure drift، OTP abuse/delivery، document immutability/role order، physical-device test matrix، dashboards/SLA، وflag-off release rehearsal.
