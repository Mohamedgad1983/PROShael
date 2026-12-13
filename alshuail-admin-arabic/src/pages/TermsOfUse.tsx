import React from 'react';

const sections = [
  {
    title: 'نطاق الخدمة',
    paragraphs: [
      'يوفر التطبيق خدمات صندوق شعيل العنزي للأعضاء المسجلين، بما في ذلك متابعة الاشتراكات والمدفوعات والطلبات والمبادرات والإشعارات وشجرة العائلة.',
      'تخضع كل معاملة أو وثيقة أو برنامج تمويل للشروط الخاصة المعروضة للمستخدم قبل تنفيذ الإجراء، وتكون تلك الشروط الخاصة مكملة لهذه الشروط.',
    ],
  },
  {
    title: 'الحساب وأمن الدخول',
    bullets: [
      'يلتزم العضو بتقديم بيانات صحيحة ومحدثة وعدم انتحال صفة عضو آخر.',
      'رموز التحقق وكلمات المرور ووسائل الدخول الحيوية شخصية ولا يجوز مشاركتها.',
      'يجب إبلاغ إدارة الصندوق فور الاشتباه في استخدام غير مصرح به للحساب.',
    ],
  },
  {
    title: 'المدفوعات والاشتراكات',
    bullets: [
      'تظهر قيمة المعاملة وطريقة الدفع وحالتها داخل التطبيق قبل التأكيد وبعده.',
      'لا تعد المعاملة مكتملة إلا بعد تأكيد مزود الدفع أو اعتماد التحويل البنكي من الجهة المخولة.',
      'تخضع عمليات الإلغاء والاسترداد لسياسة البرنامج أو المبادرة ولحالة المعاملة الفعلية.',
    ],
  },
  {
    title: 'الطلبات والوثائق الإلكترونية',
    paragraphs: [
      'قد تتطلب بعض الطلبات مراجعة اللجنة أو الشهود أو رئيس الصندوق أو أشخاصاً آخرين بحسب مسار العمل. يرسل التطبيق إشعاراً إلى صاحب الإجراء عند حلول دوره.',
      'عند قبول وثيقة إلكترونية برمز تحقق، يسجل النظام هوية المشارك ودوره ووقت القبول ومرجع العملية لحماية سلامة السجل.',
    ],
  },
  {
    title: 'الاستخدام المقبول',
    bullets: [
      'يحظر استخدام التطبيق للإساءة أو الاحتيال أو رفع ملفات ضارة أو محاولة تجاوز الصلاحيات.',
      'يحظر نسخ بيانات الأعضاء أو مشاركتها خارج الغرض العائلي والإداري المصرح به.',
      'يجوز تقييد الحساب مؤقتاً عند وجود خطر أمني أو مخالفة إلى حين مراجعة الإدارة.',
    ],
  },
  {
    title: 'الإشعارات وتوفر الخدمة',
    paragraphs: [
      'الإشعارات وسيلة مساعدة لمتابعة الإجراءات، وعلى العضو مراجعة حالة طلباته ومدفوعاته داخل التطبيق. قد تتأخر الإشعارات لأسباب تتعلق بالجهاز أو الشبكة أو مزود الخدمة.',
      'نسعى إلى استمرار الخدمة، وقد يلزم إيقافها مؤقتاً للصيانة أو الحماية أو تنفيذ تحديثات ضرورية.',
    ],
  },
  {
    title: 'الخصوصية والتحديثات',
    paragraphs: [
      'يخضع التعامل مع البيانات لسياسة الخصوصية المنشورة. قد تحدث هذه الشروط عند إضافة خدمة أو تغيير متطلبات تشغيلية، وسيظهر تاريخ آخر تحديث في هذه الصفحة.',
    ],
  },
];

const TermsOfUse: React.FC = () => (
  <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100" dir="rtl">
    <header className="bg-white shadow-sm">
      <div className="max-w-4xl mx-auto px-4 py-6 text-center">
        <h1 className="text-2xl font-bold text-gray-800">صندوق شعيل العنزي</h1>
        <p className="text-sm text-gray-500 mt-1">Shuail Al-Anzi Family Fund</p>
      </div>
    </header>

    <main className="max-w-4xl mx-auto px-4 py-8">
      <article className="bg-white rounded-2xl shadow-lg p-6 sm:p-8">
        <h1 className="text-3xl font-bold text-center text-gray-800">شروط الاستخدام</h1>
        <p className="text-center text-gray-500 mt-2">Terms of Use</p>
        <p className="text-center text-gray-500 mt-4 mb-8">آخر تحديث: 2 سبتمبر 2026</p>

        <p className="text-gray-700 leading-8 mb-8">
          باستخدام تطبيق صندوق شعيل العنزي أو موقعه، يقر المستخدم بأنه عضو مخول وبأنه قرأ هذه الشروط ووافق عليها.
          إذا لم توافق على الشروط، فتوقف عن استخدام الخدمة وتواصل مع إدارة الصندوق.
        </p>

        {sections.map((section) => (
          <section className="mb-8" key={section.title}>
            <h2 className="text-xl font-semibold text-gray-800 mb-4 border-r-4 border-blue-500 pr-3">
              {section.title}
            </h2>
            {section.paragraphs?.map((paragraph) => (
              <p className="text-gray-600 leading-8 mb-3" key={paragraph}>{paragraph}</p>
            ))}
            {section.bullets && (
              <ul className="list-disc list-inside text-gray-600 space-y-3 mr-4">
                {section.bullets.map((bullet) => <li key={bullet}>{bullet}</li>)}
              </ul>
            )}
          </section>
        ))}

        <section className="border-t border-gray-200 pt-8">
          <h2 className="text-xl font-semibold text-gray-800 mb-4">التواصل</h2>
          <p className="text-gray-600 leading-8">
            للاستفسار عن هذه الشروط، تواصل مع إدارة الصندوق عبر
            {' '}<a className="text-blue-700 underline" href="mailto:admin@alshailfund.com">admin@alshailfund.com</a>.
          </p>
          <a className="inline-block mt-4 text-blue-700 underline" href="/privacy">عرض سياسة الخصوصية</a>
        </section>
      </article>

      <footer className="text-center text-sm text-gray-500 py-8">
        © 2026 صندوق شعيل العنزي. جميع الحقوق محفوظة.
      </footer>
    </main>
  </div>
);

export default TermsOfUse;
