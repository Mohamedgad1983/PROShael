#!/usr/bin/env python3
"""
Generate Updated Scope of Work - Al-Shuail Family Fund
Swift/SwiftUI version (replacing Flutter)
"""

try:
    from docx import Document
    from docx.shared import Inches, Pt, Cm, RGBColor
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.style import WD_STYLE_TYPE
    from docx.oxml.ns import qn, nsdecls
    from docx.oxml import parse_xml
except ImportError:
    print("Installing python-docx...")
    import subprocess
    subprocess.check_call(["pip3", "install", "python-docx"])
    from docx import Document
    from docx.shared import Inches, Pt, Cm, RGBColor
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.style import WD_STYLE_TYPE
    from docx.oxml.ns import qn, nsdecls
    from docx.oxml import parse_xml

import os

doc = Document()

# -- Page setup --
for section in doc.sections:
    section.top_margin = Cm(2)
    section.bottom_margin = Cm(2)
    section.left_margin = Cm(2.5)
    section.right_margin = Cm(2.5)

# -- Styles --
style = doc.styles['Normal']
font = style.font
font.name = 'Arial'
font.size = Pt(12)
font.color.rgb = RGBColor(0x33, 0x33, 0x33)
style.paragraph_format.space_after = Pt(6)
style.paragraph_format.line_spacing = 1.5

# Heading styles
for level, size, color in [(1, 22, (0x66, 0x7e, 0xea)), (2, 16, (0x76, 0x4b, 0xa2)), (3, 13, (0x33, 0x33, 0x33))]:
    h = doc.styles[f'Heading {level}']
    h.font.size = Pt(size)
    h.font.color.rgb = RGBColor(*color)
    h.font.bold = True
    h.paragraph_format.space_before = Pt(18)
    h.paragraph_format.space_after = Pt(8)

def add_purple_line(doc):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(4)
    p.paragraph_format.space_after = Pt(4)
    run = p.add_run('━' * 60)
    run.font.color.rgb = RGBColor(0x66, 0x7e, 0xea)
    run.font.size = Pt(6)

def add_bullet(doc, text, bold_prefix=None):
    p = doc.add_paragraph(style='List Bullet')
    if bold_prefix:
        run = p.add_run(bold_prefix)
        run.bold = True
        p.add_run(text)
    else:
        p.add_run(text)
    return p

def add_sub_bullet(doc, text):
    p = doc.add_paragraph(style='List Bullet 2')
    p.add_run(text)
    return p

def set_cell_shading(cell, color):
    shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{color}"/>')
    cell._tc.get_or_add_tcPr().append(shading)

def add_styled_table(doc, headers, rows):
    table = doc.add_table(rows=1 + len(rows), cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    # Header row
    for i, h in enumerate(headers):
        cell = table.rows[0].cells[i]
        cell.text = h
        for p in cell.paragraphs:
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            for r in p.runs:
                r.font.bold = True
                r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
                r.font.size = Pt(11)
        set_cell_shading(cell, "667eea")
    # Data rows
    for ri, row in enumerate(rows):
        for ci, val in enumerate(row):
            cell = table.rows[ri + 1].cells[ci]
            cell.text = str(val)
            for p in cell.paragraphs:
                for r in p.runs:
                    r.font.size = Pt(11)
            if ri % 2 == 0:
                set_cell_shading(cell, "f0f2ff")
    return table

# ============================================================
# DOCUMENT CONTENT
# ============================================================

# Title page
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p.paragraph_format.space_before = Pt(80)
run = p.add_run('نطاق العمل (Scope of Work)')
run.font.size = Pt(28)
run.font.color.rgb = RGBColor(0x66, 0x7e, 0xea)
run.bold = True

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
run = p.add_run('تطبيق الشُعيل – تطبيق اجتماعي وصندوق عائلة الشعيل')
run.font.size = Pt(16)
run.font.color.rgb = RGBColor(0x76, 0x4b, 0xa2)

add_purple_line(doc)

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p.paragraph_format.space_before = Pt(20)
run = p.add_run('النسخة المحدّثة – مارس 2026')
run.font.size = Pt(13)
run.font.color.rgb = RGBColor(0x99, 0x99, 0x99)

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
run = p.add_run('تطبيق الموبايل: Swift/SwiftUI (iOS Native)')
run.font.size = Pt(13)
run.font.color.rgb = RGBColor(0x22, 0xc5, 0x5e)
run.bold = True

doc.add_page_break()

# ============================================================
# 1. مقدمة المشروع
# ============================================================
doc.add_heading('1. مقدمة المشروع', level=1)
doc.add_paragraph(
    'تطبيق "الشُعيل" هو تطبيق اجتماعي خاص بعائلة الشعيل يهدف إلى الحفاظ على الترابط الاجتماعي '
    'من خلال إدامة السجلات العائلية، دفع الاشتراكات، المشاركة بالمبادرات، إعداد تقارير إحصائية '
    'لأفراد العائلة، ورسم شجرة عائلة تفاعلية مع بطاقات تعريفية لكل عضو.'
)

# ============================================================
# 2. أهداف المشروع
# ============================================================
doc.add_heading('2. أهداف المشروع', level=1)
objectives = [
    'الحفاظ على الترابط الاجتماعي لعائلة الشعيل.',
    'إدارة الاشتراكات المالية ومتابعة تحصيلها.',
    'دعم المشاركة بالمبادرات العائلية.',
    'توثيق وإدارة المناسبات والفعاليات العائلية.',
    'رسم شجرة عائلة تفاعلية من الجد الرابع لأبنائه.',
    'تقديم واجهات سهلة الاستخدام لكل من الإدارة والأعضاء.',
]
for obj in objectives:
    add_bullet(doc, obj)

# ============================================================
# 3. مكونات النظام
# ============================================================
doc.add_heading('3. مكونات النظام', level=1)

# 3.1 Admin Panel
doc.add_heading('3.1 لوحة تحكم المسؤول (Admin Panel)', level=2)
p = doc.add_paragraph()
run = p.add_run('التقنية: ')
run.bold = True
p.add_run('React + TypeScript + Tailwind CSS')

p = doc.add_paragraph()
run = p.add_run('الاستضافة: ')
run.bold = True
p.add_run('Cloudflare Pages (alshailfund.com)')

admin_features = [
    'إدارة الاشتراكات (تعريف الأنواع، السنوات، القيمة المالية، الحد الأدنى للدفعات).',
    'إدارة المبادرات (تعريف المبادرات، الحدود المالية، التواريخ، إغلاق وإعادة تفعيل المبادرات).',
    'إضافة وتعديل بيانات الأعضاء، مع توليد رقم عضوية تلقائي (مثال: SH-0001).',
    'إدارة شجرة العائلة (إضافة، تعديل، حذف، ربط أفراد العائلة).',
    'إدارة المناسبات (الأخبار، الصور، مقاطع الفيديو).',
    'إدارة الموظفين وتعيين صلاحياتهم حسب المهام (إدارة الاشتراكات، المبادرات، الشجرة، المناسبات، المالية).',
    'عرض التقارير المالية والإيرادات والصرفيات.',
    'إمكانية تحميل جميع التقارير بصيغة Excel (.xlsx).',
    'مراقبة سجل التدقيق (Audit Log) لتوثيق كل الحركات.',
]
for f in admin_features:
    add_bullet(doc, f)

# 3.2 Mobile App
doc.add_heading('3.2 تطبيق العضو (Mobile App – Swift/SwiftUI)', level=2)

p = doc.add_paragraph()
run = p.add_run('⚡ تم تحديث تقنية التطبيق من Flutter إلى Swift/SwiftUI (iOS Native)')
run.font.color.rgb = RGBColor(0x22, 0xc5, 0x5e)
run.bold = True

p = doc.add_paragraph()
run = p.add_run('التقنية: ')
run.bold = True
p.add_run('Swift + SwiftUI (MVVM + Clean Architecture)')

p = doc.add_paragraph()
run = p.add_run('المنصة: ')
run.bold = True
p.add_run('iOS (iPhone + iPad)')

p = doc.add_paragraph()
run = p.add_run('التوزيع: ')
run.bold = True
p.add_run('Apple App Store (Unlisted Distribution)')

p = doc.add_paragraph()
run = p.add_run('سبب التغيير: ')
run.bold = True
p.add_run('تم اختيار Swift/SwiftUI بدلاً من Flutter لتجنب مشاكل رفض Apple المتكررة مع تطبيقات Flutter، '
          'وللحصول على أداء أفضل وتكامل أعمق مع نظام iOS.')

mobile_features = [
    'تسجيل الدخول برقم الهاتف ورمز التحقق عبر WhatsApp OTP (Ultramsg).',
    'استكمال الملف الشخصي عند أول دخول (بيانات إلزامية واختيارية مع نسبة اكتمال بيانات).',
    'عرض بطاقة تعريفية لكل عضو تحتوي على:',
]
for f in mobile_features:
    add_bullet(doc, f)

sub_features = [
    'الاسم، المهنة، تاريخ الميلاد، رقم العضوية، الصورة الشخصية.',
    'إمكانية تنزيل البطاقة كـ PDF أو صورة.',
]
for sf in sub_features:
    add_sub_bullet(doc, sf)

more_mobile = [
    'عرض الاشتراكات المستحقة والتفصيلية للسنة وسنوات سابقة، مع دعم الدفع الجزئي (دفعات لا تقل عن حد أدنى محدد من الأدمن).',
    'إمكانية المساهمة بالمبادرات.',
    'عرض الأخبار والمناسبات العائلية.',
    'رسم شجرة العائلة من الجد الرابع للأبناء، مع إمكانية إضافة الأبناء فقط.',
    'إشعارات فورية عبر التطبيق ورسائل WhatsApp مرتين شهرياً (بداية ومنتصف الشهر) لتنبيه الأعضاء بوجود مبالغ مستحقة.',
    'عرض معلومات التواصل لجهات الخدمة المختلفة (رقم هاتف وباركود المسؤولين).',
]
for f in more_mobile:
    add_bullet(doc, f)

# 3.3 PWA
doc.add_heading('3.3 تطبيق الويب التقدمي (PWA)', level=2)
p = doc.add_paragraph()
run = p.add_run('التقنية: ')
run.bold = True
p.add_run('React PWA')

p = doc.add_paragraph()
run = p.add_run('الاستضافة: ')
run.bold = True
p.add_run('Cloudflare Pages (app.alshailfund.com)')

p = doc.add_paragraph(
    'نسخة ويب تقدمية متاحة لجميع المنصات (Android, Windows, إلخ) توفر نفس الوظائف الأساسية '
    'للتطبيق الأصلي مع سهولة الوصول الفوري بدون تثبيت.'
)

# 3.4 External Services
doc.add_heading('3.3 الربط مع الخدمات الخارجية', level=2)
services = [
    'بوابة دفع إلكترونية مربوطة بالحساب البنكي الموحد لجميع العمليات المالية (K-Net - مؤجل).',
    'خدمة إرسال رموز التحقق عبر WhatsApp OTP (Ultramsg) للتسجيل والتواصل.',
]
for s in services:
    add_bullet(doc, s)

# ============================================================
# 4. آلية الاشتراك المالي
# ============================================================
doc.add_heading('4. آلية الاشتراك المالي', level=1)
financial = [
    'تعريف الاشتراك من قبل الأدمن (عدد السنوات، قيمتها لكل سنة، بداية ونهاية الاشتراك).',
    'حساب إجمالي المبلغ المطلوب لكل عضو.',
    'دعم دفع الاشتراك كاملاً دفعة واحدة أو على أقساط بشرط ألا تقل قيمة الدفعة عن حد أدنى معين.',
    'عرض تفصيلي لحالة الدفع لكل سنة (مدفوعة، مستحقة، متأخرة).',
    'إمكانية للموظف المالي تسجيل دفع نيابة عن العضو مع رفع صورة الوصل المالي.',
    'تسجيل كل عمليات الدفع ضمن سجل التدقيق.',
]
for f in financial:
    add_bullet(doc, f)

# ============================================================
# 5. إدارة المبادرات
# ============================================================
doc.add_heading('5. إدارة المبادرات', level=1)
initiatives = [
    'المبادرات اختيارية مع تحديد الحد الأدنى والأعلى للمساهمة، وتواريخ بداية ونهاية (اختياري).',
    'إمكانية إنهاء المبادرة أو إعادة تفعيلها في أي وقت من قبل الأدمن.',
    'أرشفة المبادرات المنتهية ضمن "المبادرات السابقة".',
    'توثيق صرف مبالغ المبادرات بعد جمعها بتسجيل اسم المستلم وتاريخ التسليم ورفع سند مالي.',
]
for i in initiatives:
    add_bullet(doc, i)

# ============================================================
# 6. إدارة المناسبات والفعاليات
# ============================================================
doc.add_heading('6. إدارة المناسبات والفعاليات', level=1)
events = [
    'الموظفون المخولون يمكنهم إضافة، تعديل، وحذف المناسبات والأخبار مع العنوان، الوصف، الصور، ومقاطع الفيديو.',
    'عرض المناسبات مباشرة للأعضاء في التطبيق.',
]
for e in events:
    add_bullet(doc, e)

# ============================================================
# 7. إدارة شجرة العائلة
# ============================================================
doc.add_heading('7. إدارة شجرة العائلة', level=1)
tree = [
    'الإدارة الكاملة من قبل الأدمن والموظف المسؤول في لوحة التحكم.',
    'الأعضاء يمكنهم فقط إضافة الأبناء وربطهم بأنفسهم.',
    'عرض شجرة تفاعلية من الجد الرابع وصولاً للأحفاد.',
    'دعم 10 فخوذ قبلية مع إحصائيات تفصيلية لكل فخذ.',
]
for t in tree:
    add_bullet(doc, t)

# ============================================================
# 8. نظام الأدوار والصلاحيات
# ============================================================
doc.add_heading('8. نظام الأدوار والصلاحيات', level=1)
roles = [
    'وجود أدمن رئيسي (Super Admin) بصلاحيات كاملة.',
    'إمكانية إنشاء موظفين بصلاحيات محددة مثل: إدارة الاشتراكات، إدارة المبادرات، الإدارة المالية، إدارة شجرة العائلة، إدارة المناسبات.',
    'كل موظف يمكنه فقط إدارة المهام المخصصة له.',
]
for r in roles:
    add_bullet(doc, r)

# ============================================================
# 9. التقارير والإحصائيات
# ============================================================
doc.add_heading('9. التقارير والإحصائيات', level=1)
reports = [
    'تقارير شاملة عن الأعضاء، الاشتراكات، المبادرات، والإيرادات والصرفيات.',
    'إمكانية تصدير التقارير بصيغ Excel وPDF.',
]
for r in reports:
    add_bullet(doc, r)

# ============================================================
# 10. سجل التدقيق (Audit Log)
# ============================================================
doc.add_heading('10. سجل التدقيق (Audit Log)', level=1)
add_bullet(doc, 'توثيق الأحداث الهامة داخل النظام:')
add_sub_bullet(doc, 'إضافة/تعديل/حذف بيانات.')
add_sub_bullet(doc, 'عمليات الدفع والتحصيل.')
add_bullet(doc, 'الوصول لـ Audit Log مقصور على Super Admin.')

# ============================================================
# 11. الجدول الزمني
# ============================================================
doc.add_heading('11. الجدول الزمني للتنفيذ (8 أسابيع)', level=1)
headers = ['الأسبوع', 'النشاطات الرئيسية']
rows = [
    ['1+2', 'التحليل والمتطلبات وتحديد تفاصيل النظام'],
    ['3', 'تصميم النظام ولوحة التحكم وواجهة المستخدم'],
    ['4+5', 'تطوير لوحة التحكم (Admin Panel)'],
    ['6', 'تطوير تطبيق الموبايل (Swift/SwiftUI - iOS Native)'],
    ['5', 'الاختبار، التجربة، تصحيح الأخطاء، التسليم'],
    ['8', 'نقل البيانات (اشتراكات وأفراد) من ملف Excel'],
]
add_styled_table(doc, headers, rows)

# ============================================================
# 12. المتطلبات الأساسية والبنية التحتية
# ============================================================
doc.add_heading('12. المتطلبات الأساسية والبنية التحتية', level=1)
infra = [
    'موقع استضافة للنظام (سيرفر ويب وقاعدة بيانات).',
    'الاشتراك في بوابة دفع إلكترونية موثوقة.',
    'خدمة إرسال رموز التحقق عبر WhatsApp (Ultramsg).',
]
for i in infra:
    add_bullet(doc, i)

# ============================================================
# 13. البنية التحتية الفعلية (محدّث)
# ============================================================
doc.add_heading('13. البنية التحتية الفعلية (محدّث)', level=1)

p = doc.add_paragraph()
run = p.add_run('هذا القسم يوضح البنية التحتية المُنفذة فعلياً:')
run.italic = True

infra_details = [
    ('السيرفر: ', 'Contabo VPS (Ubuntu) - 6 vCPU / 12GB RAM - IP: 213.199.62.185'),
    ('قاعدة البيانات: ', 'PostgreSQL (Self-hosted) - تم الترحيل من Supabase'),
    ('الباك إند: ', 'Node.js/Express API - api.alshailfund.com'),
    ('لوحة التحكم: ', 'React/TypeScript + Tailwind CSS - alshailfund.com (Cloudflare Pages)'),
    ('تطبيق iOS: ', 'Swift/SwiftUI (MVVM + Clean Architecture) - Apple App Store Unlisted'),
    ('تطبيق الويب: ', 'React PWA - app.alshailfund.com (Cloudflare Pages)'),
    ('OTP: ', 'WhatsApp OTP via Ultramsg (Instance 153711)'),
    ('DNS & CDN: ', 'Cloudflare'),
    ('Process Manager: ', 'PM2 + Nginx'),
    ('البريد الإلكتروني: ', 'Cloudflare Email Routing (admin@alshailfund.com)'),
]
for prefix, detail in infra_details:
    add_bullet(doc, detail, bold_prefix=prefix)

# ============================================================
# 14. ملاحظات التحديث
# ============================================================
doc.add_heading('14. ملاحظات التحديث المهمة', level=1)

p = doc.add_paragraph()
run = p.add_run('التغييرات الجوهرية عن النسخة الأصلية:')
run.bold = True

changes = [
    ('تطبيق الموبايل: ', 'تم التحويل من Flutter إلى Swift/SwiftUI (iOS Native) لتجنب مشاكل رفض Apple المتكررة مع Flutter وللحصول على أداء أعلى.'),
    ('نظام التحقق: ', 'تم التحويل من SMS إلى WhatsApp OTP عبر Ultramsg لسهولة الاستخدام وتقليل التكلفة.'),
    ('قاعدة البيانات: ', 'تم الترحيل من Supabase إلى PostgreSQL مستضاف ذاتياً على Contabo VPS للتحكم الكامل.'),
    ('التوزيع: ', 'تم تقديم طلب Unlisted Distribution من Apple لتوزيع التطبيق عبر رابط مباشر بدلاً من البحث في App Store.'),
    ('PWA: ', 'تمت إضافة نسخة React PWA لدعم مستخدمي Android والأجهزة الأخرى.'),
]
for prefix, detail in changes:
    add_bullet(doc, detail, bold_prefix=prefix)

add_purple_line(doc)

# Footer
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p.paragraph_format.space_before = Pt(30)
run = p.add_run('صندوق عائلة شعيل العنزي')
run.font.size = Pt(14)
run.font.color.rgb = RGBColor(0x66, 0x7e, 0xea)
run.bold = True

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
run = p.add_run('النسخة المحدّثة - مارس 2026')
run.font.size = Pt(11)
run.font.color.rgb = RGBColor(0x99, 0x99, 0x99)

# Save
output_path = os.path.expanduser('~/Projects/AlShuailFund_Scope_of_Work_Updated.docx')
doc.save(output_path)
print(f"✅ Document saved to: {output_path}")
print("📄 File: AlShuailFund_Scope_of_Work_Updated.docx")
