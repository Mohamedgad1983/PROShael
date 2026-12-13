# قائمة متابعة تنفيذ خطة iOS للدفع والإشعارات وSMS/OTP والإقرارات

**الخطة المرجعية:** [ios-apple-pay-notifications-plan.md](./ios-apple-pay-notifications-plan.md)

**النطاق:** تطبيق iOS والخادم/قاعدة البيانات اللازمة له فقط؛ لا Flutter ولا PWA ولا Android ولا واجهة عميل ويب.

**منفذ التغييرات:** Claude Opus 4.8 للدفعات السابقة، ثم Codex Sol مباشرة بعد بلوغ جلسة Opus حد الاستخدام وبناءً على طلب المستخدم بالاستمرار.

**المراجع والمسؤول عن الاعتماد:** Codex.

**آخر تحديث:** 2026-09-02

**الحالة الحالية:** التنفيذ البرمجي لتطبيق iOS الأصلي والخادم مكتمل لمسارات SMS OTP، تفضيلات الإشعارات، المستندات القانونية، Universal Links، وربط Apple Pay بالمبادرات مع الحفاظ على الاشتراكات والتمويل. نجحت بوابة جودة الخادم الكاملة (unit وintegration وsecurity وE2E)؛ سجل unit الأخير بعد إضافة Mobile.sa ‏198 suite و5,334 اختبارًا ناجحًا، ثم نجحت integration وsecurity وE2E على PostgreSQL محلي disposable، إضافة إلى 12/12 اختبارات PostgreSQL اختيارية فعلية سابقة. نجح بناء وتشغيل iOS Simulator على iPhone 17 وiPad (A16)، ونجح الفحص المرئي لشاشة الدخول على المقاسين. نُشر production foundation ثم أصبح الإصدار الفعلي `release-20260902-mobile-sms-491670ff` على slot 5002، مع 8 migrations و0 pending. اكتمل إعداد Moyasar Live وApple Pay certificate وMerchant ID وWebhook الإنتاج؛ فُعّلت بوابة اشتراكات iOS والمصالحة فقط بعد canaries بلا خصم حقيقي، وحُذف Webhook القديم. بقي دفع المبادرات والتمويل مغلقين بمفاتيحهما المستقلة. أُنشئ تطبيق Firebase الصحيح للحزمة `com.alshuailfund.app` ورُفع مفتاح APNs لبيئتي Development وProduction. نجح تسجيل الدخول الفعلي عبر SMS OTP على iPhone 11، ثم أُصلح إعادة تسجيل APNs/FCM للجهاز المصرح له مسبقًا، وبُني التحديث ووقّع وثُبت وشُغّل على الجهاز؛ ظهر iOS token نشط ومربوط بالعضو الصحيح في قاعدة الإنتاج. نجح Push من Firebase في foreground وbackground وبعد إنهاء عملية التطبيق بالكامل، وأكد المنتج استلام الحالات الثلاث. تبقى حالات denied/token refresh/login كعضو آخر ونسخة production-signed. كما اختير Mobile.sa / MadarSMS و`SHEELBOX` و`SA,KW`، وأُنشئ token محدود بلا bulk، ونجح balance/readiness من الإنتاج، وفُعّل `SMS_ENABLED=true` و`OTP_SMS_ENABLED=true` مع password fallback. أُرسل OTP فعلي إلى عضو نشط سعودي وآخر كويتي، وأعاد المزود `sent` وأكد المنتج استلام الرسالتين؛ اكتمل SMS delivery pilot وتسجيل الدخول على iPhone، وتبقى أتمتة delivery-status monitoring. يظل إطلاق دفع المبادرات محجوبًا على `GOV-02/03` وتجربة جهاز حقيقي، وتظل النصوص القانونية ومتطلبات الإثبات (`GOV-09–12`) مفتوحة؛ أما `GOV-04/05/07/08` فمغلقة.

## طريقة استخدام القائمة

- `[ ]` غير مكتمل، و`[x]` مكتمل بعد التنفيذ والاختبار ومراجعة Codex.
- لا يُغلق أي بند لأن الكود كُتب فقط؛ يجب إرفاق دليل الاختبار أو قرار الاعتماد.
- حالة كل مرحلة تكون واحدة من: `غير مبدوءة`، `قيد تنفيذ Opus`، `قيد مراجعة Codex`، `محجوبة`، `مكتملة ومتحقق منها`.
- أي تغيير في النص القانوني أو مزود SMS أو تصنيف Apple Pay يسجل أولاً في «سجل القرارات» أسفل الملف.
- لا تُنشر أسرار أو أرقام هوية أو IBAN أو رموز OTP أو بيانات صاحب ملف الإقرار في هذه القائمة أو في logs.

## لوحة التقدم

| المرحلة | الحالة | التقدم | دليل الإغلاق |
|---|---|---:|---|
| 0. الحواجز والاعتمادات | جارٍ استكمال الاعتمادات | 42% | `GOV-01` و`GOV-04` و`GOV-05` و`GOV-07` و`GOV-08` محسومة |
| 1. حصر الحالة الحالية وreadiness | مكتملة ومتحقق منها | 100% | تقرير baseline؛ بوابة backend الكاملة وiOS build ناجحان |
| 2. قاعدة بيانات دفع المبادرات | مكتملة ومتحقق منها | 100% | D02-A: ‏11/11 PostgreSQL؛ D02-B: ‏53/53 regression و2/2 PostgreSQL readiness؛ ESLint و`node --check` ناجحان |
| 3. دورة دفع المبادرات في الخادم | مكتملة ومتحقق منها | 100% | D03-A/B/C + D04 outbox hook: prepare/reuse + atomic arm + exact capture + inbox/outbox + immutable reversal + abandoned capture/refund/reconciliation؛ PostgreSQL lifecycle ‏3/3 ناجح |
| 4. الإشعارات وSMS/OTP في الخادم | Mobile.sa وOTP مفعّلان؛ pilot مستلم وstatus monitoring مفتوح | 96% | OTP canonical + Mobile.sa adapter + `SHEELBOX` + `SA,KW` + token محدود + 5,334 unit؛ أكد المنتج استلام رسالتي OTP |
| 5. الإقرار الإلكتروني في الخادم | مكتملة برمجيًا؛ النص القانوني محجوب | 94% | schema/version/hash/participants/OTP/PDF وربط التمويل والزواج؛ legacy PDF stamp أصبح fail-closed على render حقيقي؛ لا يوجد نص قانوني seeded قبل `GOV-09/10` |
| 6. OTP والإشعارات في iOS | SMS login وPush foreground/background/terminated ناجحة على iPhone حقيقي | 97% | نجح SMS OTP login وإعادة تسجيل APNs/FCM وظهر iOS token نشط؛ أكد المنتج استلام Push في الحالات الثلاث؛ تبقى denied/token refresh/عضو آخر وproduction-signed |
| 7. الإقرار والتوقيع في iOS | مكتملة برمجيًا؛ اعتماد النص والجهاز الحقيقي محجوبان | 93% | viewer + explicit review + OTP receipt + PDF/history + Universal Links + تمويل قبل إنشاء الطلب + زواج بأدوار مرتبة؛ build ناجح |
| 8. Apple Pay للمبادرات في iOS | مكتملة برمجيًا؛ اعتماد التصنيف وتجربة الجهاز محجوبان | 90% | session v2 + arm-before-provider + authoritative verify + reconciliation-safe cancel + bank transfer fallback + علامات Apple Pay الرسمية؛ Moyasar Live وMerchant ID والشهادة جاهزة، لكن `INITIATIVE_GATEWAY_ENABLED=false` |
| 9. الاختبار والتجربة والإطلاق | اشتراكات iOS مفعلة؛ التجارب الفعلية لبقية المجالات محجوبة | 55% | backend quality gate + 12/12 PostgreSQL + iOS build + 8 production migrations/0 pending + Moyasar API/Webhook/schema canaries؛ لا خصم حقيقي منفذ ضمن التفعيل |

## 0. الحواجز والاعتمادات

**الحالة:** جارٍ استكمال الاعتمادات الخارجية

**لا يسمح بالانتقال إلى الإنتاج قبل إغلاق جميع البنود التالية.**

- [x] `GOV-01` تأكيد مكتوب أن نطاق العميل iOS فقط، مع السماح بتغييرات الخادم وقاعدة البيانات اللازمة له.
- [ ] `GOV-02` اعتماد تصنيف دفعات المبادرات: donation أو contribution أو تصنيف آخر.
- [ ] `GOV-03` اعتماد نوع زر Apple Pay الصحيح ومتطلبات Apple/Moyasar/App Review.
- [x] `GOV-04` تأكيد Merchant ID `merchant.com.alshuailfund.app` وشهادة Apple Pay النشطة وMoyasar Live وWebhook الإنتاج، مع حفظ الأسرار خارج المستودع بصلاحيات مقيدة والتحقق منها من الخادم.
- [x] `GOV-05` اعتماد Firebase iOS وAPNs وملف `GoogleService-Info.plist` داخل target الصحيح؛ رُفع مفتاح APNs لبيئتي Development وProduction.
- [ ] `GOV-06` اختير Mobile.sa / MadarSMS واسم المرسل الخدمي `SHEELBOX`؛ ما زال اعتماد آلية متابعة delivery report/polling ومالكها التشغيلي مفتوحًا لأن التوثيق الرسمي المتاح يعرض status/report APIs ولا يعرض callback موقّعًا.
- [x] `GOV-07` قُصر SMS على السعودية والكويت (`SA,KW`) بما يطابق مساري الهاتف في الخادم؛ تحققت واجهة Mobile.sa من إتاحة +966 و+965.
- [x] `GOV-08` توضيح المنتج أن المصدر مثال بصري فقط؛ لا يلزم تفريغه ولا يُستخدم نصه أو نوعه أو شهوده كقالب فعلي.
- [ ] `GOV-09` اعتماد نصوص التمويل والزواج وكل clause pack وأدوار وترتيب التوقيع.
- [ ] `GOV-10` اعتماد مدى كفاية SMS OTP كوسيلة إثبات لكل نوع مستند، وتحديد الحالات التي تتطلب شاهدًا/توقيعًا إضافيًا/ناجز.
- [ ] `GOV-11` اعتماد سياسة الاحتفاظ بالمستندات والهوية وIBAN وسجل التوقيع.
- [ ] `GOV-12` تعيين مالك تشغيلي وSLA لكل من reconciliation وrefund وSMS/OTP وdead letters والمستندات القانونية.

**دليل المرحلة:** _يُضاف هنا رابط/مرجع قرارات الاعتماد._

## 1. حصر الحالة الحالية وreadiness

**الحالة:** مكتملة ومتحقق منها

- [x] `BASE-01` حفظ baseline واضح لحالة العمل الحالية المتسخة قبل تفويض Opus، من دون حذف أو إرجاع تغييرات المستخدم.
- [x] `BASE-02` حصر migrations وtriggers وconstraints الحالية للدفع والمبادرات والإشعارات وOTP والزواج والتمويل.
- [x] `BASE-03` توثيق endpoints الفعلية الحالية ومسارات mount في `server.js`.
- [x] `BASE-04` توثيق عقد Apple Pay الحالي للاشتراكات والتمويل واختبارات عدم التراجع.
- [x] `BASE-05` توثيق مساري OTP الحاليين: `/api/otp/*` و`/api/auth/password/*` وخطة توافق النسخ القديمة.
- [x] `BASE-06` توثيق مخازن الإشعارات والتفضيلات الحالية واختيار المخزن canonical.
- [x] `BASE-07` توثيق نصوص التمويل hardcoded وإقرارات أدوار الزواج ونسخها التاريخية.
- [x] `BASE-08` إضافة readiness مستقلة للدفع بالمبادرات وSMS/OTP والمستندات القانونية، وجميعها مغلقة افتراضيًا.
- [x] `BASE-09` تشغيل اختبارات baseline الخاصة بالخادم وبناء iOS قبل التغيير وتسجيل النتائج/الأعطال السابقة.

**بوابة الإغلاق:** لا يبدأ تغيير schema قبل معرفة الحدود الحالية والأعطال السابقة.

**الدليل:** [تقرير baseline بتاريخ 2026-08-30](../reports/ios-payments-notifications-baseline-2026-08-30.md).

## 2. قاعدة بيانات دفع المبادرات

**الحالة:** مكتملة ومتحقق منها

- [x] `PAYDB-01` إضافة `payments.initiative_id` كـ nullable FK مع `ON DELETE RESTRICT`.
- [x] `PAYDB-02` إضافة `initiative_donations.payment_id` مع unique مناسب للصفوف غير الفارغة.
- [x] `PAYDB-03` إضافة تصنيف واضح للـ gateway-settled منفصل عن التحويل البنكي اليدوي.
- [x] `PAYDB-04` إنشاء `initiative_donation_reversals` كسجل immutable.
- [x] `PAYDB-05` إضافة open-intent uniqueness للمساهم/المبادرة والحالات المفتوحة المناسبة.
- [x] `PAYDB-06` توسيع gateway status وprotocol-v2 identity وcapture-after-abandonment للمبادرات فقط.
- [x] `PAYDB-07` الحفاظ على رفض electronic aliases للـ diya والأنواع غير المصرح بها.
- [x] `PAYDB-08` فرض payment↔donation bijection وتطابق العضو والمبادرة والمبلغ والعملة/provider عند commit.
- [x] `PAYDB-09` فرض دليل منفصل للتحويل البنكي اليدوي مع receipt ومراجعة بشرية.
- [x] `PAYDB-10` فرض immutable review/reversal/deletion boundaries.
- [x] `PAYDB-11` حساب إجمالي المبادرة من المساهمات الناجحة ناقص reversals بطريقة idempotent.
- [x] `PAYDB-12` جعل migration additive وrepeat-safe مع الحفاظ على أسماء readiness triggers القائمة.
- [x] `PAYDB-13` اختبار migration على scratch DB: apply ثم re-apply وفحص drift والقيود.
- [x] `PAYDB-14` إضافة probe مستقل لـ initiative schema/operational readiness وربطه بـ rollout readiness من دون التأثير على الاشتراكات أو التمويل.

**بوابة الإغلاق:** لا payment مبادرة مدفوعة بلا donation مطابقة، ولا donation بوابة بلا payment موثقة.

**الدليل:** [migration](../../alshuail-backend/migrations/20260831_initiative_gateway_foundation.sql)، [static contract tests](../../alshuail-backend/__tests__/unit/migrations/initiativeGatewayFoundationMigration.test.js)، [PostgreSQL rehearsal](../../alshuail-backend/__tests__/unit/migrations/initiativeGatewayFoundation.pg.test.js)، [operational readiness probe](../../alshuail-backend/src/services/initiativeGatewayReadiness.js)، [readiness unit tests](../../alshuail-backend/__tests__/unit/services/initiativeGatewayReadiness.test.js)، [readiness PostgreSQL rehearsal](../../alshuail-backend/__tests__/unit/services/initiativeGatewayReadiness.pg.test.js). Codex: D02-A ‏11/11 PostgreSQL مع apply/re-apply؛ D02-B ‏53/53 regression و2/2 PostgreSQL؛ ESLint و`node --check` ناجحان. قاعدة الاختبار disposable حُذفت بعد اكتمال التحقق.

## 3. دورة دفع المبادرات في الخادم

**الحالة:** مكتملة ومتحقق منها

- [x] `PAYBE-01` إضافة `INITIATIVE_GATEWAY_ENABLED=false` مستقلة عن الاشتراكات والتمويل.
- [x] `PAYBE-02` إنشاء member-only endpoint: `POST /api/initiatives/:initiativeId/gateway-session`.
- [x] `PAYBE-03` اشتقاق payer/member من JWT ورفض أي override من body.
- [x] `PAYBE-04` التحقق عند prepare من active/expiry/min/max والـ readiness.
- [x] `PAYBE-05` إعادة استخدام open intent المطابقة بدل إنشاء provider identity ثانية.
- [x] `PAYBE-06` إعادة التحقق atomic عند `submission-started` قبل أول provider request.
- [x] `PAYBE-07` استخدام authoritative provider fetch؛ webhook مجرد hint.
- [x] `PAYBE-08` التحقق من provider ID و`given_id` والمبلغ والعملة والملكية.
- [x] `PAYBE-09` عند exact capture: lock initiative ثم payment، تحديث payment إلى paid، ثم donation، ثم inbox/outbox داخل transaction واحدة.
- [x] `PAYBE-10` معالجة capture-after-abandonment كـ `pending_refund` بلا donation.
- [x] `PAYBE-11` معالجة full refund/void بإضافة reversal واحدة من دون تعديل/حذف donation الأصلية.
- [x] `PAYBE-12` إرسال partial/contradictory evidence إلى financial exception بلا تغيير الإجمالي.
- [x] `PAYBE-13` إضافة المبادرات إلى reconciliation selection وrefund workflow.
- [x] `PAYBE-14` منع gateway-settled من approve/reject اليدوي ومن missing-receipt warnings.
- [x] `PAYBE-15` اختبار replay والتزامن والملكية وتغير حالة المبادرة والـ flag off وعدم تراجع الاشتراك/التمويل.

**بوابة الإغلاق:** لا duplicate credit، ولا نجاح محلي بلا exact authoritative capture.

**الدليل:** [gateway lifecycle service](../../alshuail-backend/src/services/initiativeGatewayService.js)، [immutable reversal service](../../alshuail-backend/src/services/initiativeGatewayReversalService.js)، [transactional outbox service](../../alshuail-backend/src/services/notificationOutboxService.js)، [session controller](../../alshuail-backend/src/controllers/initiativeGatewayController.js)، [shared authoritative verification/webhook controller](../../alshuail-backend/src/controllers/paymentGatewayController.js)، [reconciliation service](../../alshuail-backend/src/services/gatewayReconciliationService.js)، [route](../../alshuail-backend/src/routes/initiatives.js)، [lifecycle unit tests](../../alshuail-backend/__tests__/unit/services/initiativeGatewayLifecycleService.test.js)، [reversal unit tests](../../alshuail-backend/__tests__/unit/services/initiativeGatewayReversalService.test.js)، [PostgreSQL lifecycle rehearsal](../../alshuail-backend/__tests__/unit/services/initiativeGatewayLifecycle.pg.test.js). D03-A: ‏106/106 اختبارات مملوكة و402/402 regression. D03-B: arm ذري يعيد فحص المبادرة عند آخر حد آمن، ثم settlement لا يعيد فحص حالتها المتغيرة بعد الإرسال. D03-C: exact full refund/void يضيف reversal واحدة immutable، والـcapture بعد abandonment ينتقل إلى `pending_refund` بلا donation، والأدلة الجزئية/المتناقضة تبقى في financial exception. D04-B أغلق الذرية: payment paid + donation confirmed + inbox/outbox في transaction واحدة، وreplay لا يكرر أي صف. تقرير المبادرة يعرض gateway-settled كغير قابل للمراجعة ولا يطلب إيصالًا ويحسب صافي العكس. PostgreSQL lifecycle الأخير ‏3/3 ناجح، والـfeature flags بقيت مغلقة.

## 4. الإشعارات وSMS/OTP في الخادم

**الحالة:** inbox/outbox وOTP foundation مكتملان؛ الإرسال SMS الفعلي محجوب على اعتماد المزود والبلدان

### 4.1 صندوق الوارد وoutbox

- [x] `MSG-01` اختيار `user_notification_preferences` كمخزن canonical بعد فحص schema.
- [x] `MSG-02` إنشاء unique logical inbox event key.
- [x] `MSG-03` إنشاء transactional multi-channel outbox مع retry وlease وdead-letter.
- [x] `MSG-04` تسجيل delivery attempts والنتيجة والprovider message ID من دون أسرار أو بيانات حساسة.
- [x] `MSG-05` تطبيق preference gates فعليًا في الخادم؛ تعطيل push/SMS لا يحذف inbox.
- [x] `MSG-06` إضافة message templates عربية versioned لرسائل الدفع والتوقيع والحالة.
- [x] `MSG-07` منع الإشعار من callback المحلي في iOS؛ المصدر بعد backend commit فقط.

### 4.2 SMS

- [x] `SMS-01` إضافة إعدادات SMS مستقلة عن رقم/إعدادات WhatsApp.
- [x] `SMS-02` إنشاء provider adapter حقيقي لـMobile.sa مع timeout وأخطاء مستقرة وBearer Token سري، مع بقاء القيمة الافتراضية لـ`SMS_ENABLED=false` في القالب؛ فُعّل المفتاح صراحةً في الإنتاج بعد canaries.
- [ ] `SMS-03` دعم sender المعتمد `SHEELBOX`؛ ما زال delivery status polling/callback وعقد التوقيع التشغيلي مفتوحًا.
- [x] `SMS-04` إضافة idempotency/cooldown/frequency caps ومنع الإرسال المزدوج غير المقصود.
- [x] `SMS-05` منع الهوية الوطنية وIBAN والنص القانوني الكامل والأخطاء الحساسة من SMS.
- [ ] `SMS-06` اختبار sent/delivered/failed/delayed/replayed callback مع provider mock.

### 4.3 OTP

- [x] `OTPBE-01` إنشاء مخزن canonical لـ `otp_challenges` مع hash فقط.
- [x] `OTPBE-02` دعم purpose allow-list: login وpassword_reset وdocument_acceptance.
- [x] `OTPBE-03` ربط document challenge بـ instance/version/hash/participant/role.
- [x] `OTPBE-04` تطبيع الهاتف إلى E.164 والتحقق من البلدان المدعومة.
- [x] `OTPBE-05` منع account enumeration برسائل واستجابة زمنية متقاربة للأرقام غير المسجلة.
- [x] `OTPBE-06` تطبيق expiry وmax attempts وresend cooldown وحدود الهاتف/IP/العضو/installation.
- [x] `OTPBE-07` الاستهلاك atomic وsingle-use وإبطال الرمز السابق عند إنشاء رمز جديد لنفس الغرض.
- [x] `OTPBE-08` منع login OTP من توقيع مستند ومنع document OTP من تسجيل الدخول أو توقيع مستند آخر.
- [x] `OTPBE-09` توحيد مساري OTP الحاليين تدريجيًا مع توافق نسخ iOS القديمة.
- [ ] `OTPBE-10` إزالة مسار Map داخل الذاكرة فقط بعد انتهاء التوافق ورفع minimum version.
- [x] `OTPBE-11` اختبار wrong/expired/replay/max-attempt/resend/rate-limit/cross-purpose/cross-member.

**بوابة الإغلاق:** SMS يعمل فعليًا في بيئة الاختبار، وOTP لا يُكشف أو يعاد استخدامه أو يعبر الغرض/المستند.

**الدليل:** D04-A: [OTP migration](../../alshuail-backend/migrations/20260830_otp_challenge_store.sql)، [OTP service](../../alshuail-backend/src/services/otpChallengeService.js)، [OTP service tests](../../alshuail-backend/__tests__/unit/services/otpChallengeService.test.js)، [OTP migration tests](../../alshuail-backend/__tests__/unit/migrations/otpChallengeStoreMigration.test.js). D04-B: [outbox migration](../../alshuail-backend/migrations/20260901_notification_outbox_foundation.sql)، [outbox service](../../alshuail-backend/src/services/notificationOutboxService.js)، [outbox unit tests](../../alshuail-backend/__tests__/unit/services/notificationOutboxService.test.js)، [outbox migration tests](../../alshuail-backend/__tests__/unit/migrations/notificationOutboxFoundationMigration.test.js). D04-C: [SMS OTP rate-limit migration](../../alshuail-backend/migrations/20260902_sms_otp_rate_limits.sql)، [SMS OTP controller](../../alshuail-backend/src/controllers/smsOtpAuthController.js)، [Mobile.sa adapter](../../alshuail-backend/src/services/smsProviderService.js)، [adapter tests](../../alshuail-backend/__tests__/unit/services/smsProviderService.test.js)، [rate-limit service](../../alshuail-backend/src/services/otpRateLimitService.js)، [routes](../../alshuail-backend/src/routes/smsOtp.routes.js). أُنشئ token إنتاج باسم `PROShael Production SMS` بلا صلاحية bulk، وثُبت خارج المستودع؛ نجح get-balance من خادم الإنتاج بقيمة 19,430، ونجحت readiness للمخزن والموصل وOTP، ثم فُعّل `SMS_ENABLED=true` و`OTP_SMS_ENABLED=true` مع password fallback. سجل آخر unit gate ‏198 suite و5,334 اختبارًا ناجحًا. بعد اعتماد رقمين نشطين، أرسل مسار الإنتاج رسالتي OTP وأنشأ provider message ID لكل منهما؛ أعاد status API ‏HTTP 200 و`sent` للرقمين وانخفض الرصيد إلى 19,424. D04-D: [iOS preference migration](../../alshuail-backend/migrations/20260905_ios_notification_preferences.sql)، [member notification contract](../../alshuail-backend/src/controllers/notificationController.js)، [contract tests](../../alshuail-backend/__tests__/unit/controllers/notificationMemberContract.test.js)، [financing preference tests](../../alshuail-backend/__tests__/unit/services/financingReminderService.test.js). الـworker guarded ومغلق مستقلًا ما لم تكن Firebase جاهزة؛ inbox يبقى حتى لو أوقف العضو push. تبقى مصادقة الاستلام/التحقق وأتمتة delivery status مطلوبة لإغلاق `SMS-03/06` و`REL-03`.

## 5. الإقرار الإلكتروني في الخادم

**الحالة:** مكتملة برمجيًا ومتحقق منها؛ إدخال نص قانوني production محجوب على `GOV-09/10`

- [x] `DOCBE-01` إنشاء `legal_document_templates` بنسخ draft/approved/retired و`effective_at` و`content_hash`.
- [x] `DOCBE-02` إنشاء `legal_document_instances` مع snapshot ثابت وsubject وtemplate version/hash.
- [x] `DOCBE-03` إنشاء `legal_document_participants` مع الأدوار وترتيب التوقيع.
- [x] `DOCBE-04` إنشاء `legal_document_acceptances` كسجل append-only مربوط بـ OTP challenge.
- [x] `DOCBE-05` منع تعديل template معتمدة؛ أي تعديل ينشئ version جديدة.
- [x] `DOCBE-06` منع تعديل/حذف instance مكتملة؛ التصحيح عبر superseding instance.
- [x] `DOCBE-07` إنشاء endpoints خاصة بالعضو لجلب المستند وبدء challenge وverify-and-accept وجلب PDF/history وإعادة finalization الآمنة.
- [x] `DOCBE-08` اشتقاق العضو والدور من JWT ورفض signer/member override.
- [x] `DOCBE-09` تنفيذ verify-and-accept atomically والتحقق من instance/version/hash/role/order.
- [ ] `DOCBE-10` إنشاء قالب تمويل معتمد يحل محل Boolean/fallback الحالي للطلبات الجديدة.
- [x] `DOCBE-11` إنشاء محرك مراسلة/إقرار للزواج يعتمد أدوار القالب المعتمد ديناميكيًا؛ الشهود والأدوار الأربعة ليست افتراضًا، مع توافق read-only للمستندات القديمة.
- [x] `DOCBE-12` توليد PDF عربي نهائي immutable بالمبلغ رقماً وكتابةً والنسخة والـ hash والتواريخ.
- [x] `DOCBE-13` استكمال `generatePdfAndStamp` بدل placeholder الحالي؛ المسار legacy يولّد ويتحقق من PDF الحقيقي قبل أي `UPDATE/history/COMMIT` ويستخدم hash/timestamp snapshot واحدة.
- [x] `DOCBE-14` حفظ القبولات والنسخ التاريخية وعدم إجراء replacement رجعي.
- [x] `DOCBE-15` إرسال حدث الطرف التالي إلى inbox/outbox بعد commit.
- [x] `DOCBE-16` تطبيق masking/RBAC/retention وعدم إدخال بيانات أو توقيعات صاحب PDF المرجعي.
- [x] `DOCBE-17` اختبار hash drift وreplay وcross-member وcross-role وترتيب الأدوار والتزامن وimmutability.

**بوابة الإغلاق:** كل قبول يثبت من وقّع، وبأي دور، وعلى أي نسخة وhash، وفي أي وقت؛ والـ PDF النهائي قابل لإعادة التحقق.

**الدليل:** [foundation migration](../../alshuail-backend/migrations/20260903_legal_document_foundation.sql)، [workflow links](../../alshuail-backend/migrations/20260904_link_legal_documents_to_workflows.sql)، [generalized declarations migration](../../alshuail-backend/migrations/20260906_generalize_declaration_example.sql)، [service](../../alshuail-backend/src/services/legalDocumentService.js)، [member API](../../alshuail-backend/src/controllers/legalDocumentController.js)، [PDF generator](../../alshuail-backend/src/services/legalDocumentPdf.js)، [legacy marriage PDF stamp](../../alshuail-backend/src/services/marriageSupportService.js)، [تحليل المصدر المنزوع البيانات](../analysis/legal-declaration-source-analysis-2026-08-30.md). نجحت اختبارات unit وPostgreSQL، بما فيها apply/re-apply، immutable snapshots، exact participant/OTP binding، وأنواع الإقرار والأدوار الديناميكية، وربط طلب التمويل والزواج. في D10 ولّد `generatePdfAndStamp` الـPDF العربي الحقيقي من نفس snapshot التي تُحفظ، وفشل مغلقًا قبل أي mutation؛ أعاد Codex تشغيل 20/20 اختبارًا مستهدفًا مع ESLint بلا أخطاء وsyntax/build gates ناجحة. لم تتم زراعة أي نص قانوني أو بيانات من الملف المرجعي؛ `GOV-08` مغلق بتوضيح المنتج، بينما يظل `DOCBE-10` و`GOV-09/10` مفتوحًا حتى اعتماد النصوص الفعلية ومتطلبات الإثبات.

## 6. OTP والإشعارات في تطبيق iOS

**الحالة:** نجح SMS OTP وPush في foreground/background/terminated end-to-end على iPhone 11 حقيقي؛ تبقى denied/token refresh/عضو آخر واختبارات الوصول ونسخة production-signed

### 6.1 OTP login

- [x] `IOSOTP-01` إضافة endpoints/models وخدمة SMS OTP مستقلة إلى تطبيق iOS الأصلي.
- [x] `IOSOTP-02` إضافة state machine: phone/request/code/verify/resend/error/expired.
- [x] `IOSOTP-03` جعل SMS OTP المسار الأساسي مع password كخيار ثانوي أثناء الانتقال.
- [x] `IOSOTP-04` إدخال 6 أرقام مع `.textContentType(.oneTimeCode)` وAutoFill واللصق اليدوي.
- [x] `IOSOTP-05` إظهار الهاتف masked وعداد إعادة الإرسال والمحاولات والأخطاء بالعربية.
- [x] `IOSOTP-06` عدم حفظ OTP في Keychain أو UserDefaults أو logs.
- [x] `IOSOTP-07` نجاح login يعبر `AppState.login` والعقد نفسه لجلسة المستخدم الحالية.
- [ ] `IOSOTP-08` اختبار RTL وVoiceOver وDynamic Type وiPhone/iPad؛ نجح مسار الطلب/الإدخال/التحقق الفعلي على iPhone 11، وتبقى مصفوفة الوصول والأجهزة.

### 6.2 Push notifications

- [x] `IOSPUSH-01` إضافة FirebaseMessaging عبر SPM إلى target الصحيح.
- [x] `IOSPUSH-02` إضافة Push Notifications وBackground Remote notifications capabilities، مع `aps-environment` للتطوير والإنتاج.
- [x] `IOSPUSH-03` تفعيل `AppDelegate` و`UIApplicationDelegateAdaptor` بدل الملفات المعطلة/المعلقة.
- [x] `IOSPUSH-04` تجهيز bridge شرطي يربط APNs token بـ FCM token فور إضافة Firebase والـplist المعتمدين.
- [x] `IOSPUSH-05` طلب الإذن والتسجيل بعد auth فقط، وعدم تثبيت token محليًا إلا بعد نجاح الخادم، مع de-duplication وin-memory retry عند session restore/token callback المبكر.
- [x] `IOSPUSH-06` unregister best-effort مع auth وownership قبل مسح الجلسة، ثم حذف token المحلي ومسح delivered notifications عند logout.
- [x] `IOSPUSH-07` إضافة typed allow-listed notification router؛ الأنواع المجهولة لا تفتح URL وتعود إلى صندوق الإشعارات.
- [ ] `IOSPUSH-08` اختبار foreground/background/terminated/denied/token refresh/logout-login كعضو آخر؛ نجحت الحالات الثلاث الأولى وتسجيل token بعد logout/login للعضو نفسه، وتبقى denied/token refresh/عضو آخر.

**بوابة الإغلاق:** SMS OTP وPush يعملان end-to-end على iPhone حقيقي، ولا يوجد اعتماد على WhatsApp.

**الدليل:** [SMS OTP service](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/Auth/Services/SMSOTPService.swift)، [OTP view model](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/Auth/ViewModels/SMSOTPViewModel.swift)، [OTP views](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/Auth/Views/SMSOTPViews.swift)، [AppDelegate](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/App/AppDelegate.swift)، [notification preferences](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/PushNotificationManager.swift)، [preference migration](../../alshuail-backend/migrations/20260905_ios_notification_preferences.sql). أُضيف Firebase iOS SDK 12.18.0 و`GoogleService-Info.plist` الصحيحان إلى target للحزمة `com.alshuailfund.app`، وضُبطت capabilities و`remote-notification`، ورُفع APNs auth key إلى Firebase لبيئتي Development وProduction. ثُبتت بيانات Firebase Admin في `/etc/alshuail/backend.env` ونسخة credential مقيدة في `/etc/alshuail/firebase-admin.json` (`0640 root:alshuail`)؛ نجح Google access-token preflight وقراءة الإعداد عبر Node وBash، ثم عاد 5002 إلى `healthy`. على iPhone 11 نجح SMS OTP login فعليًا. كشف الجرد أن الإذن كان مفعّلًا لكن لا يوجد iOS token؛ عُدّل التطبيق ليعيد طلب APNs registration عند كل تشغيل مصرح ويجلب FCM token صراحة بعد APNs كـfallback. نجح build arm64 الموقّع والتثبيت والتشغيل، ثم ظهر token واحد `ios/active` مربوطًا بالعضو الصحيح. أعاد Firebase إرسال pilot أساسي ثم اختبارين مميزين للخلفية وللتطبيق المنتهي بنجاح ومعرّفات رسائل؛ أكد المنتج استلام foreground/background/terminated. لا يُغلق `IOSPUSH-08` قبل اختبار denied/token refresh/login كعضو آخر.

## 7. الإقرار والتوقيع في تطبيق iOS

**الحالة:** مكتملة برمجيًا ومبنية؛ الاعتماد القانوني واختبارات الجهاز الحقيقي ما زالا مفتوحين

- [x] `IOSDOC-01` إضافة models/API لجلب document instance والparticipant والacceptance receipt والـ PDF.
- [x] `IOSDOC-02` إنشاء viewer عربي يعرض رقم الوثيقة والنسخة والدور والمبلغ رقماً وكتابةً.
- [x] `IOSDOC-03` عرض المستند الكامل وإتاحة PDF قبل طلب OTP التوقيع.
- [x] `IOSDOC-04` إضافة مراجعة وقبول صريحين للنص الخاص بالدور، من دون اعتبار scroll وحده دليلاً.
- [x] `IOSDOC-05` تنفيذ OTP signing مربوط بـ instance/hash/role وعدم إظهار نجاح قبل receipt الخادم.
- [x] `IOSDOC-06` عرض تسلسل المشاركين الفعلي من instance الصادر من الخادم والطرف التالي، دون افتراض شهود أو أدوار ثابتة.
- [x] `IOSDOC-07` استبدال `LoanRequestViews` fallback والنقل إلى server canonical template قبل إنشاء الطلب.
- [x] `IOSDOC-08` تجاوز نص `MarriageParticipantRole.signingDeclaration` القديم عند وجود legal instance واستخدام snapshot الخادم.
- [x] `IOSDOC-09` إرسال document instance/acceptance receipt والتحقق منهما قبل إنشاء طلب التمويل الجديد.
- [x] `IOSDOC-10` عرض المستندات والقبولات التاريخية read-only من دون إعادة توقيع رجعي.
- [x] `IOSDOC-11` عند hash/version drift إلغاء challenge وإعادة عرض النسخة الجديدة قبل طلب رمز جديد.
- [x] `IOSDOC-12` دعم Universal Links الآمنة من SMS وPush إلى شاشة المستند بعد auth.
- [x] `IOSDOC-13` دعم تنزيل/عرض PDF النهائي مع تحقق `%PDF` وحد 20MB وحماية ملف مؤقت وAPI عضو مصرح.
- [ ] `IOSDOC-14` اختبار RTL وVoiceOver وDynamic Type وiPhone/iPad والعودة بعد force-quit.

**بوابة الإغلاق:** لا طلب تمويل/زواج جديد يعتمد على نص hardcoded أو Boolean قبول فقط.

**الدليل:** [models](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Models/LegalDocumentModels.swift)، [service](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Services/LegalDocumentService.swift)، [viewer/OTP flow](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/LegalDocumentViews.swift)، [loan integration](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/LoanRequestViews.swift)، [marriage integration](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/MarriageSupportViews.swift)، [AASA route](../../alshuail-backend/src/routes/appleAppSiteAssociation.js)، [production rollout evidence](../reports/ios-production-foundation-rollout-2026-09-02.md). اكتمل retry آمن للـfinal PDF بعد قبول آخر طرف، ولا يُنشأ طلب التمويل قبل أن تصبح الوثيقة `completed`. يخدم الإنتاج AASA للحزمة `com.alshuailfund.app` والمسار المحدود `/legal-documents/*`، ويدعم iOS حفظ الرابط حتى اكتمال auth. بناء simulator ناجح؛ المراجعة القانونية والجهاز الحقيقي ما زالا بوابة إطلاق.

## 8. Apple Pay للمبادرات في تطبيق iOS

**الحالة:** مكتملة برمجيًا ومبنية؛ إعداد merchant/Moyasar مكتمل، وتصنيف المبادرات/App Review وتجربة الجهاز الحقيقي ما زالت بوابات خارجية

- [x] `IOSPAY-01` إضافة endpoint/models لجلسة دفع المبادرة.
- [x] `IOSPAY-02` إضافة اختيار Apple Pay مقابل التحويل البنكي داخل `DonationFlowView` بعد تحديد المبلغ والسياق.
- [x] `IOSPAY-03` استخدام مكونات PassKit الرسمية: زر checkout داخل الدفع وعلامة Apple Pay الرسمية بجانب الاشتراكات والمبادرات والتمويل كما طلب المنتج؛ لا رسم أو شعار مخصص.
- [x] `IOSPAY-04` استخدام amount/currency/provider identity من session الصادرة من الخادم والتحقق من المطابقة قبل العرض.
- [x] `IOSPAY-05` تنفيذ available وWallet setup وunsupported وsimulator states.
- [x] `IOSPAY-06` تنفيذ readiness off و426 upgrade و409 existing intent وpending verification عبر عقد API الموحّد.
- [x] `IOSPAY-07` الاحتفاظ بـ payment/session ID حتى terminal state أو confirmed release.
- [x] `IOSPAY-08` تنفيذ pre-submit cancel وretained-for-reconciliation من دون ادعاء إلغاء غير مؤكد.
- [x] `IOSPAY-09` تجاوز receipt في فرع Apple Pay فقط، مع إبقاء bank transfer workflow كما هو.
- [x] `IOSPAY-10` عدم عرض نجاح أو زيادة المبادرة قبل authoritative backend settlement.
- [ ] `IOSPAY-11` اختبار force-quit/callback loss/airplane mode/provider decline/timeout/webhook replay.
- [x] `IOSPAY-12` بناء مسارات Apple Pay للاشتراكات والتمويل والمبادرات معًا وتشغيل regression الخادم المملوك بلا تراجع مكتشف.
- [ ] `IOSPAY-13` اختبار RTL وVoiceOver وعدم mirror لزر `PKPaymentButton` على iPhone حقيقي.

**بوابة الإغلاق:** مساهمة واحدة فقط بعد exact capture، والفرع اليدوي لم يتغير، والاشتراك/التمويل لم يتراجعا.

**الدليل:** [PassKit components](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/ApplePaySupport.swift)، [initiative flow](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Features/DonationFlowView.swift)، [API endpoint](../../AlShuailFund/AlShuailFund/AlShuailFund/AlShuailFund/Core/Network/APIEndpoint.swift)، [backend lifecycle](../../alshuail-backend/src/services/initiativeGatewayService.js). يسلّح الخادم العملية مباشرة قبل أول اتصال بـMoyasar؛ النجاح لا يظهر إلا بعد verify authoritative؛ وفشل إلغاء session مسلحة يتركها للمصالحة. Moyasar Live وMerchant ID وشهادة Apple Pay وWebhook جاهزة ومتحقق منها، لكن لا توجد transaction فعلية جديدة ضمن هذا التفعيل، وبقي مسار المبادرات نفسه مغلقًا حتى `GOV-02/03` وتجربة الجهاز.

## 9. الاختبار والتجربة والإطلاق

**الحالة:** التحقق الآلي المحلي مكتمل؛ الاختبارات الفعلية والإطلاق محجوبان على الاعتمادات والبنية الخارجية

### 9.1 بوابات آلية

- [x] `QA-01` مراجعة مخرجات التفويض وإجراء rework من Codex؛ لم تُضعف اختبارات ولم تُضف skips للبوابات الجديدة.
- [x] `QA-02` تشغيل syntax/diff checks وبوابة الخادم الكاملة: unit وintegration وsecurity وE2E ناجحة؛ unit الأخير 197 suite و5,324 اختبارًا ناجحًا بلا فشل.
- [x] `QA-03` تشغيل اختبارات PostgreSQL الفعلية على قاعدة disposable مؤكدة غير إنتاجية: 12/12 ناجحة.
- [x] `QA-04` تطبيق وإعادة تطبيق migrations الجديدة وفحص القيود والـreadiness على PostgreSQL disposable؛ migration تفضيلات iOS repeat-safe.
- [x] `QA-05` بناء iOS للـ simulator من command line من دون signing.
- [ ] `QA-06` تشغيل اختبارات iOS المتاحة واختبارات RTL/accessibility؛ نجح build arm64 موقّع وتثبيت وتشغيل فعلي على iPhone 11 وتم تمرير Universal Link payload من دون crash. كما نجح بناء وتشغيل التطبيق والفحص المرئي على محاكيي iPhone 17 وiPad (A16)، ونجح فحص RTL وشجرة الوصول والتنقّل على Simulator عند أكبر Dynamic Type وIncrease Contrast بعد إصلاح تخطيط لوحة التحكم؛ يبقى VoiceOver الصوتي والجولات الخاصة بالتدفقات الحساسة على جهاز حقيقي.
- [x] `QA-07` بحث repository-wide عن OTP Map القديم والنصوص القانونية hardcoded والمسارات القديمة بعد cutover؛ حُصرت المواقع والتبعيات، بينما تبقى الإزالة نفسها في `OTPBE-10` و`REL-12` حتى لا ينكسر fallback تطبيق Flutter قبل ترحيله.
- [x] `QA-08` حصر تنفيذ هذه الخطة في native iOS والخادم/DB/docs؛ تغييرات Flutter/PWA/web الظاهرة في working tree سابقة وخارج النطاق ولم تُلمس ضمن التنفيذ.

### 9.2 تجربة فعلية وإطلاق

- [x] `REL-01` نشر migrations والخادم وجميع feature flags مغلقة.
- [x] `REL-02` إثبات readiness لكل مجال بصورة مستقلة.
- [x] `REL-02A` تثبيت أسرار Moyasar Live وWebhook خارج المستودع، وتفعيل اشتراكات iOS والمصالحة بعد نجاح credential/Webhook/schema/API canaries بلا خصم حقيقي.
- [x] `REL-03` تشغيل SMS OTP pilot داخلي مع password fallback؛ أُرسلت رسالتان فعليتان لعضوين نشطين في السعودية والكويت وأكد المنتج استلامهما.
- [ ] `REL-04` تشغيل legal-document pilot على طلبات جديدة فقط.
- [ ] `REL-05` مراجعة PDF النهائي وعينة audit receipt من القانون والتشغيل.
- [ ] `REL-06` تشغيل Push end-to-end على production-signed iOS build؛ نجح foreground/background/terminated فعليًا على Apple Development-signed iPhone 11 وأكد المنتج الاستلام، وتبقى نسخة production-signed.
- [ ] `REL-07` شحن نسخة iOS مع initiative checkout مغلق remotely.
- [ ] `REL-08` تشغيل Apple Pay pilot محدود بعد الاعتمادات؛ وصل فحص iPhone 11 إلى زر Apple Pay، لكن حساب الكويت مكتمل الرصيد 3,000 ر.س فرفض الخادم المتابعة بأمان قبل Wallet/الجلسة/الخصم، ولم تُنشأ دفعة مفتوحة.
- [ ] `REL-09` مراقبة payment exceptions وpending refunds وreconciliation وOTP abuse وSMS/FCM dead letters وdocument failures؛ كشف الجرد التزام استرداد واحدًا بقيمة 50 ر.س للحساب السعودي المنتهي بـ2321. وافق المنتج على الاسترداد؛ نجح preflight لكن محاولتي Moyasar بقيتا `paid` و`refunded=0`، فسجل الخادم `MOYASAR_REFUND_INCOMPLETE` وأبقى الدفعة `pending_refund` بلا تغيير مالي. توقفت المحاولات وفق تعليمات المزود، ويلزم تصعيدها إلى دعم Moyasar.
- [ ] `REL-10` تنفيذ rollback rehearsal لكل flag من دون فقدان الحالات القائمة.
- [ ] `REL-11` توسيع تدريجي إلى GA بعد استيفاء SLA وعدم وجود حالات غير مفسرة.
- [ ] `REL-12` رفع minimum iOS version قبل إزالة fallbacks ومسارات التوافق القديمة.

**بوابة الإغلاق:** جميع بوابات الخطة الأصلية ناجحة، ولا توجد dead letters أو mismatches أو مستندات غير قابلة للتحقق قبل GA.

**الدليل:** آخر تشغيل محلي: بوابة backend الكاملة ناجحة؛ unit سجل 197 suite و5,324 اختبارًا ناجحًا، مع 14 suites و56 اختبارًا opt-in/متجاوزة. ثم نجحت integration وsecurity وE2E برموز خروج 0 على قاعدة PostgreSQL محلية disposable باسم `alshuail_test`؛ سجل security ‏65/65 وE2E ‏6/6. نجح ESLint بلا أخطاء مع 1,400 تحذير متراكم غير حاجب. كما نجحت 12/12 اختبارات PostgreSQL ذات الصلة سابقًا على قاعدة disposable. نجح `xcodebuild` والتثبيت والتشغيل على محاكيي iPhone 17 وiPad (A16) / iOS 26.4 مع `CODE_SIGNING_ALLOWED=NO`، وأظهر الفحص المرئي شاشة دخول سليمة؛ نموذج iPhone داخل `ScrollView` وقابل للتمرير، وظهر iPad بلا تداخل. المشروع لا يملك iOS test target حاليًا؛ target الوحيد هو التطبيق. كما نجح build arm64 موقّع بشهادة Apple Development وملف provisioning للحزمة `com.alshuailfund.app`، وتُبّت وشُغّل على iPhone 11 مقترن، وبقي التطبيق عاملًا بعد تمرير `/legal-documents/<uuid>` كـpayload. أثبتت entitlements الموقعة `aps-environment=development` و`applinks:api.alshailfund.com` وMerchant ID `merchant.com.alshuailfund.app`، وتطابق Firebase plist الحزمة. على Simulator ضُبط `accessibility-extra-extra-extra-large` وIncrease Contrast؛ كشف الفحص قصًّا وتزاحمًا في header وبطاقتي الرصيد واكتمال الملف، ثم عُدّل التخطيط إلى تكوين adaptive واكتمل build جديد للـSimulator ولـarm64 device. أظهر الفحص البصري بعد الإصلاح عدم التداخل، وأظهرت شجرة الوصول كل الخدمات السريعة، ونجح فتح «الفعاليات» والعودة عبر عناصر الوصول. نُشر [production foundation](../reports/ios-production-foundation-rollout-2026-09-02.md) على 5002: ثماني migrations مطبقة و0 pending، وHTTPS health وAASA وauth boundary ناجحة. لاحقًا ثُبت Firebase Admin credential ونجح access-token preflight، ثم ثُبت مفتاح Moyasar Live الكامل وWebhook secret خارج المستودع. أعاد Moyasar API ‏200، وأعاد Webhook الصحيح 200 والخاطئ 401، ونجح release preflight (22 prerequisite و8 applied و0 pending)، وأعاد schema readiness `ready=true`. فُعّلت مفاتيح بوابة اشتراكات iOS الثلاثة وأصبحت API canary تمر من readiness إلى validation ‏400 المتوقعة بلا إدراج دفعة أو خصم، وعملت جدولة المصالحة بلا provider errors أو review-required rows. حُذف Webhook القديم من لوحة Moyasar وأصبحت تعرض واحدًا فقط؛ بقيت صفحة المحاولات فارغة لعدم تنفيذ خصم جديد. اكتمل SMS delivery وSMS login على iPhone، ثم نجح تسجيل iOS token وPush pilot أساسي وأكد المنتج الاستلام. تبقى مصفوفة Push الموسعة ونسخة production-signed والمستندات القانونية ودفع المبادرات/التمويل.

أُغلق `QA-07` بعد البحث الشامل: مسار OTP التوافقي في `src/routes/otp.routes.js` هو موضع `Map` المتبقي، وFlutter ما زال يعلن `/api/otp/send` كـfallback؛ كما حُصرت النصوص legacy في `marriageSupportPdf.js` و`familyFinancingPolicy.js`. لم تُحذف هذه المسارات لأن الإزالة الآن تكسر التوافق قبل ترحيل Flutter واعتماد القوالب؛ تبقى الإزالة متابعة صريحة في `OTPBE-10` و`REL-12`.

## سجل دفعات التفويض إلى Opus 4.8

| الدفعة | النطاق | الحالة | Session/Artifact | ملفات Opus | مراجعة Codex | الاختبارات | Commit |
|---|---|---|---|---|---|---|---|
| D01 | Baseline + readiness | مكتملة ومتحقق منها | agent run؛ result | 5 ملفات backend | قُبلت بعد rework: runtime evidence لازم وfail-closed | Codex: 6 suites، 35/35؛ ESLint وnode check ناجحان | غير committed: ملفان كانا dirty قبل الدفعة |
| D02 | Initiative DB | مكتملة ومتحقق منها | D02-A + D02-B | 6 ملفات جديدة | مراجعة كاملة للـmigration والـreadiness fail-closed | جميع بوابات D02 ناجحة | غير committed؛ working tree متسخ مسبقًا |
| D02-A | Initiative gateway schema/invariants | مكتملة ومتحقق منها | agent run؛ result | migration + static test + PG rehearsal | مقبولة بعد جولتي rework: SQLSTATE الصحيح، cross-member مستقل، وقيمة NUMERIC غير مرتبطة بالـ scale | Codex: PG 11/11؛ regression 7 suites و54/54؛ ESLint و`node --check` ناجحان | غير committed؛ الملفات جديدة داخل working tree متسخ |
| D02-B | Initiative gateway runtime readiness | مكتملة ومتحقق منها | agent run؛ result | readiness service + unit test + PG rehearsal | مقبولة: probe فعلي للـschema وshared Moyasar readiness، fail-closed، sanitized، TTL/single-flight | Codex: 53/53 regression وPG 2/2؛ ESLint و`node --check` ناجحان | غير committed؛ الملفات الثلاثة جديدة داخل working tree متسخ |
| D03 | Initiative backend | مكتملة ومتحقق منها | D03-A/B/C + reconciliation/refund/outbox | gateway lifecycle + reversal + reconciliation | Codex راجع التسوية الذرية وإعادة التشغيل والأدلة المتناقضة | ضمن 5,316 backend pass و12/12 PostgreSQL الأخيرة | غير committed؛ working tree متسخ مسبقًا |
| D03-A | Initiative session prepare/reuse | مكتملة ومتحقق منها | agent run؛ verification result | service + controller + route + 3 test files | Codex أصلح global webhook/reconciliation/currency gates وrate limiter واسترجاع armed intent بعد إغلاق المبادرة؛ Opus بلغ حد الجلسة أثناء rework | Codex: 402/402 regression؛ PG readiness 2/2؛ lifecycle PG فعلي ناجح؛ ESLint/syntax ناجحان | غير committed؛ تعديل route تداخل مع تغييرات receipt سابقة فحُفظت |
| D03-B | Initiative arm + exact capture settlement | مكتملة ومتحقق منها | تنفيذ Codex Sol المباشر بعد طلب المستخدم الاستمرار | lifecycle service + shared gateway integration + unit/PG tests | قفل initiative→payment؛ exact payer/provider/given_id/amount/SAR؛ payment+donation في commit واحد؛ replay بلا duplicate؛ لا mutable-state recheck بعد arm | Codex: 532/532 regression؛ PostgreSQL 2/2؛ ESLint وsyntax ناجحان | غير committed؛ لا نشر ولا provider call |
| D04 | Outbox + SMS/OTP backend | Mobile.sa وSMS OTP مفعّلان؛ delivery monitoring مفتوح | تفويضات سابقة + إكمال ومراجعة Codex Sol | OTP/outbox/preferences/guarded worker/Mobile.sa adapter | Firebase Admin جاهز؛ worker العام مغلق؛ SMS OTP فعلي بلا plaintext | 5,334 unit؛ رسالتا SA/KW مستلمتان؛ SMS login على iPhone ناجح | غير committed |
| D04-A | Canonical OTP challenge store | مكتملة ومتحقق منها | agent run؛ rework result | migration + service + service tests + migration tests | مقبولة بعد rework: member/purpose/document binding، hash-only، atomic single-use/replacement، وfail-closed readiness | Codex: 8 suites، 74/74؛ ESLint و`node --check` ناجحان | غير committed؛ الملفات الأربعة جديدة داخل working tree متسخ |
| D05 | Legal documents backend | مكتملة برمجيًا؛ النص محجوب | Codex Sol مباشر بعد تحليل المصدر | migrations/service/API/PDF/loan+marriage links | لا legal seed؛ exact hash/version/role/order؛ finalization retry آمن | unit + PostgreSQL rehearsal ناجحان | غير committed |
| D06 | iOS OTP + Push | SMS login وPush foreground/background/terminated ناجحة؛ 3 حالات موسعة مفتوحة | تنفيذ مفوض ثم مراجعة Codex Sol | SMS OTP UI/service + preferences + AppDelegate/APNs/FCM | أصلح Codex إعادة التسجيل للأجهزة المصرح لها مسبقًا والجلب الصريح للـFCM token؛ Firebase Admin جاهز | build/install/launch على iPhone 11؛ iOS token active؛ المنتج أكد حالات Push الثلاث | غير committed |
| D07 | iOS legal documents | مكتملة برمجيًا؛ الاعتماد محجوب | تنفيذ مفوض ثم rework من Codex Sol | models/service/viewer/loan/marriage | صحح Codex ترتيب التمويل: إكمال الوثيقة أولًا ثم إنشاء الطلب، وأضاف final PDF retry | iOS build + backend legal tests ناجحة | غير committed |
| D08 | iOS initiative Apple Pay | مكتملة برمجيًا؛ sandbox محجوب | Codex Sol مباشر | PassKit/Moyasar initiative flow + official marks | arm قبل provider؛ verify authoritative؛ reconciliation-safe cancel | iOS build + gateway unit/PG tests ناجحة | غير committed |
| D09 | Cross-system verification/pilot runbook | التحقق المحلي مكتمل؛ pilot محجوب | Codex Sol | checklist + automated evidence | لا deploy أو secrets أو flags | 5,316 backend pass، 12/12 PostgreSQL، iOS build | غير committed |
| D10 | DOCBE-13 legacy marriage PDF render gate | مكتملة ومتحقق منها | agent run؛ `/tmp/proshael-docbe13-relay/result.json` | marriage service + service tests + controller comment | قبل Codex render/validation fail-closed من snapshot واحدة؛ لا storage/schema/legal-text scope expansion | Codex: 2 suites، 20/20؛ ESLint 0 errors؛ `node --check` وbackend build ناجحان | غير committed؛ الملفات كانت dirty/untracked قبل الدفعة وحُفظت |
| D11 | Universal Links + production flags-off foundation | مكتملة ومتحقق منها | Codex Sol | AASA/iOS routing + release runner + migrations + dependency/PM2 fixes + rollout report | blue/green على 5002؛ 5001 محفوظ للرجوع؛ لا secrets أو provider calls؛ كل flags مغلقة | backend quality gate؛ 19/19 release regressions؛ iOS build؛ production 8 applied/0 pending؛ HTTPS/AASA smoke؛ تدقيق MCP ثبّت `/opt/alshuail/current` وحفظ عمليتي PM2 للإقلاع | غير committed؛ الإصدار `release-20260906-85568d485b4a` |

## سجل القرارات والحواجز

| التاريخ | القرار/الحاجز | المالك | الأثر على التنفيذ | الحالة/المرجع |
|---|---|---|---|---|
| 2026-08-30 | التنفيذ خاص بتطبيق iOS؛ تغييرات الخادم/DB فقط لخدمته | المنتج | يمنع أي تعديل Flutter/PWA/Android/client web | معتمد من المستخدم |
| 2026-08-30 | المصدر مثال لشكل المراسلات والإقرارات؛ الأسماء والشهود ونوع الإقرار وعدد الأطراف كلها أمثلة متغيرة | المنتج | لا تفريغ للنص ولا شاهدان أو «إقرار دين» افتراضيان؛ كل template يحدد نوعه وحقوله وأدواره | معتمد؛ `GOV-08` مغلق |
| 2026-08-30 | فُحص المصدر بصريًا فقط للتعرف على أسلوب العرض، بلا text layer | Codex | [تحليل منقح منزوعة منه بيانات المثال](../analysis/legal-declaration-source-analysis-2026-08-30.md) | التحليل محدث وفق توضيح المنتج |
| 2026-08-30 | SMS OTP مطلوب بدل WhatsApp | المنتج | يلزم provider/sender واعتماد البلدان | بانتظار اختيار المزود |
| 2026-08-30 | زر `.donate` مخصص من Apple للـ approved nonprofits؛ `.contribute` لا يتجاوز قواعد fundraising | المنتج/قانوني/App Review | [تحليل بوابة Apple Pay](../analysis/ios-initiative-apple-pay-review-gate-2026-08-30.md) | `GOV-02` و`GOV-03` مفتوحان |
| 2026-08-30 | Opus 4.8 بدأ التنفيذ وCodex يراجع | المنتج | كل دفعة تحتاج artifacts واختبارات ومراجعة | نُفذت دفعات سابقة وراجَعها Codex |
| 2026-08-30 | طلب المستخدم أن يكمل Codex Sol المهمة بالكامل بعد التفويض | المنتج | انتقلت الملكية النهائية للتنفيذ والمراجعة والاختبارات إلى Codex Sol | جارٍ/مطبق في D05–D09 |
| 2026-08-30 | ظهور علامة Apple Pay الرسمية بجانب الاشتراكات والمبادرات والتمويل مطلوب صراحة | المنتج | استخدمت `PKPaymentButton` الرسمية كعلامة غير تفاعلية، والزر الرسمي داخل checkout؛ لا شعار مخصص | مطبق في native iOS |
| 2026-08-30 | اعتماد Firebase/APNs للحزمة `com.alshuailfund.app` | المنتج/Codex | أضيف التطبيق والـplist وFirebaseMessaging، ورُفع APNs auth key إلى Development وProduction؛ يتبقى اختبار جهاز حقيقي | `GOV-05` و`IOSPUSH-01/02` مغلقة |
| 2026-08-30 | لا تفعيل production بلا أسرار واعتمادات ومزودين فعليين | Codex/التشغيل | لا يُفعّل أي مجال قبل أسراره واعتماداته؛ أصبحت بوابة اشتراكات iOS استثناءً مغلق الحواجز في 2026-09-02، وبقيت المبادرات والتمويل وSMS والمستندات مغلقة fail-closed | `GOV-04` مغلق؛ `GOV-02/03` و`GOV-06–07` و`GOV-09–12` مفتوحة |
| 2026-09-02 | نشر production foundation مع كل البوابات مغلقة | Codex/التشغيل | طُبقت 8 migrations، وشُغّل الإصدار على 5002، وحُوّل Nginx بعد smoke ناجح؛ بقي 5001 للرجوع | [تقرير النشر](../reports/ios-production-foundation-rollout-2026-09-02.md)؛ `REL-01/02` و`IOSDOC-12` مغلقة |
| 2026-09-02 | تفعيل Moyasar Live لاشتراكات iOS فقط | المنتج/Codex/التشغيل | جُدد المفتاح السري الكامل، وأُضيف Webhook جديد، وثُبتت الأسرار خارج المستودع، وفُعّلت البوابة العامة وiOS والمصالحة بعد canaries؛ بقي `INITIATIVE_GATEWAY_ENABLED=false` و`FINANCING_GATEWAY_ENABLED=false` | `GOV-04` و`REL-02A` مغلقان؛ لا خصم حقيقي منفذ ضمن التفعيل |

## قالب تحديث كل بند

استخدم القالب التالي عند إغلاق أي بند أو تسجيل حاجر:

```text
ID:
الحالة:
منفذ Opus/session:
الملفات المتغيرة:
قرار التنفيذ:
اختبارات Opus:
مراجعة Codex:
اختبارات Codex:
الدليل/الرابط:
الملاحظات أو الحواجز:
```

## جولة QA إضافية على iPhone 17 Simulator — 2026-09-02

- [x] `QA-SMOKE-01` بناء وتشغيل Debug على iPhone 17 / iOS 26.4 باستخدام وضع QA تجريبي محصور compile-time في `DEBUG`، بلا اتصال دفع أو كتابة بيانات إنتاج.
- [x] `QA-SMOKE-02` smoke آمن للوحة التحكم والاشتراكات والمبادرات والشجرة والفعاليات والأخبار وكشف الحساب والطلبات والديات وجميع تبويبات التطبيق الأساسية عند أكبر Dynamic Type.
- [x] `QA-SMOKE-03` فحص تدفقات الملف الشخصي للقراءة فقط: البطاقة، تعديل الملف، تغيير كلمة المرور، التواصل، إعدادات الإشعارات، معلومات التطبيق، وحاجز حذف الحساب؛ لم يُنفذ حفظ أو حذف أو تسجيل خروج.
- [x] `QA-SMOKE-04` فحص دعم الزواج والمستندات والإقرار حتى error state؛ تأكد fail-closed وعدم وجود نص قانوني محلي بديل أو تسجيل موافقة بلا وثيقة الخادم.
- [x] `QA-A11Y-01` أُصلح تراكب footer/زر «التالي» في نموذج التمويل؛ أظهر فحص iPhone Simulator عند `accessibility-extra-extra-extra-large` أزرار «التالي/السابق» رأسية وواضحة وقابلة للوصول.
- [x] `QA-A11Y-02` مُنعت line limits الثابتة، وتحولت بيانات البطاقة إلى صف واحد لكل حقل عند أحجام الوصول؛ ظهرت كل البيانات وأزرار الحفظ/المشاركة في شجرة الوصول.
- [x] `QA-A11Y-03` أضيفت أسماء وصول ثابتة لأزرار الإغلاق في تعديل الملف وتدفقات الدفع/المساهمة والطلبات. يظل الاستماع الصوتي بVoiceOver نفسه ضمن `QA-DEVICE-01`.
- [x] `QA-LEGAL-LINKS-01` نُشرت صفحتا RTL فعليتان على `/privacy` و`/terms` في Cloudflare Pages production؛ نجح Playwright على مقاس iPhone مع HTTP 200 والعنوان الصحيح ومن دون صفحة تسجيل الدخول.
- [ ] `QA-DEVICE-01` استكمال VoiceOver الصوتي وdenied notifications وtoken refresh/عضو آخر وairplane mode وcallback loss/timeout/webhook replay على iPhone حقيقي؛ اكتمل force-quit/cold-start بنجاح في `QA-COLD-01`.
- [ ] `QA-AUTO-01` إضافة iOS unit/UI test target وأتمتة المسارات الحرجة؛ المشروع الحالي يحتوي target التطبيق فقط.
- [~] `QA-IPAD-01` خارج النطاق بقرار المنتج في 2026-09-02؛ لا يُعامل كحاجز لهذه الجولة.

### Full UI cycle على iPhone 11 الحقيقي

- [x] `QA-NAV-01` فتح/Back من خدمات لوحة التحكم: اشتراكي، المبادرات/التفاصيل، الشجرة/نموذج الإضافة، الفعاليات، الأخبار/التفاصيل، كشف الحساب، الطلبات، والديات؛ عاد كل Back إلى الأب الصحيح.
- [x] `QA-NAV-02` فتح/Back المتداخل داخل الطلبات: التمويل/تفاصيل طلب/نموذج جديد، ودعم الزواج/نموذج جديد؛ عادت كل طبقة إلى القائمة السابقة الصحيحة بلا submit.
- [x] `QA-NAV-03` فتح/Back من الملف الشخصي: البطاقة، التعديل، كلمة المرور، كشف الحساب، الديات، التواصل، الإشعارات، عن التطبيق، حذف الحساب، وإلغاء logout؛ لا تغيير بيانات ولا حذف ولا خروج.
- [x] `QA-NAV-04` اعتُمد رجوع أول ضغطة إلى جذر التبويب عبر reset مؤجل للتبويب المغادر؛ نجح على iPhone 11 ولم يعد اختيار التبويب ينفصل عن المحتوى.
- [x] `QA-PROFILE-01` وُحّد الحساب في `ProfileCompletionPolicy` من خمسة حقول؛ استقرت لوحة التحكم وشاشة التعديل على 40% لنفس العضو بعد التحميل.
- [x] `QA-TREE-01` أُصلح التقديم إلى item-driven sheet؛ أعاد زر «أضف أبوك» نموذج «إضافة الأب» على الإصدار `2.3 (32)` في iPhone 11، وأُغلق بلا حفظ.
- [x] `QA-NOTIFY-ACTION-01` أضيف routing typed لإشعارات الإجراء داخل iOS، واختُبر بإشعار in-app واحد فتح مركز الطلبات ثم حُذف نهائيًا. أضيفت إشعارات رئيس لجنة الزواج والشهود/المستفيد وفق التسلسل و`super_admin` لمراحل الاعتماد والصرف، مع enqueue أول مشارك في المستند القانوني قبل commit.
- [x] `QA-COLD-01` نجح force-quit ثم cold-start: أُعيد فتح التطبيق من Spotlight، حمل جذر لوحة التحكم بلا crash، وبقيت الجلسة موثقة.
