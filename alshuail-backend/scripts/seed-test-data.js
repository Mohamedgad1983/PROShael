/**
 * Seed test data for iOS app testing
 * Run: cd /var/www/PROShael/alshuail-backend && node scripts/seed-test-data.js
 */

import { query } from '../src/services/database.js';

async function seedData() {
  console.log('🌱 Seeding test data...\n');

  // ========================================
  // 1. SEED NEWS
  // ========================================
  try {
    console.log('📰 Seeding news...');

    // Check if news already exist
    const { rows: existingNews } = await query('SELECT COUNT(*) as count FROM news_announcements');
    console.log(`  Existing news: ${existingNews[0].count}`);

    const newsItems = [
      {
        title: 'اجتماع العائلة السنوي',
        title_ar: 'اجتماع العائلة السنوي',
        title_en: 'Annual Family Meeting',
        content: 'ندعوكم لحضور الاجتماع السنوي لعائلة شعيل العنزي يوم السبت القادم في مقر الصندوق',
        content_ar: 'ندعوكم لحضور الاجتماع السنوي لعائلة شعيل العنزي يوم السبت القادم في مقر الصندوق',
        content_en: 'You are invited to the annual meeting of Al-Shuail family',
        category: 'general',
        priority: 'high',
        is_published: true,
        status: 'published'
      },
      {
        title: 'تحديث نظام الاشتراكات',
        title_ar: 'تحديث نظام الاشتراكات',
        title_en: 'Subscription System Update',
        content: 'تم تحديث نظام الاشتراكات بنجاح. يمكنكم الآن متابعة اشتراكاتكم من خلال التطبيق',
        content_ar: 'تم تحديث نظام الاشتراكات بنجاح. يمكنكم الآن متابعة اشتراكاتكم من خلال التطبيق',
        content_en: 'Subscription system has been updated successfully',
        category: 'system',
        priority: 'normal',
        is_published: true,
        status: 'published'
      },
      {
        title: 'مبارك للعضو محمد الشعيل',
        title_ar: 'مبارك للعضو محمد الشعيل',
        title_en: 'Congratulations to Mohamed Al-Shuail',
        content: 'نبارك للعضو محمد الشعيل بمناسبة تخرجه من الجامعة. بارك الله فيه وجعله فخراً للعائلة',
        content_ar: 'نبارك للعضو محمد الشعيل بمناسبة تخرجه من الجامعة. بارك الله فيه وجعله فخراً للعائلة',
        content_en: 'Congratulations to Mohamed Al-Shuail on his graduation',
        category: 'celebrations',
        priority: 'normal',
        is_published: true,
        status: 'published'
      },
      {
        title: 'تذكير بسداد الاشتراكات',
        title_ar: 'تذكير بسداد الاشتراكات',
        title_en: 'Subscription Payment Reminder',
        content: 'نذكر الأعضاء الكرام بضرورة سداد اشتراكاتهم الشهرية في موعدها. شكراً لتعاونكم',
        content_ar: 'نذكر الأعضاء الكرام بضرورة سداد اشتراكاتهم الشهرية في موعدها. شكراً لتعاونكم',
        content_en: 'Reminder to pay monthly subscriptions on time',
        category: 'financial',
        priority: 'high',
        is_published: true,
        status: 'published'
      }
    ];

    for (const n of newsItems) {
      try {
        await query(
          `INSERT INTO news_announcements
           (title, title_ar, title_en, content, content_ar, content_en, category, priority, is_published, status, publish_date, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())`,
          [n.title, n.title_ar, n.title_en, n.content, n.content_ar, n.content_en, n.category, n.priority, n.is_published, n.status]
        );
        console.log(`  ✅ Added: ${n.title_ar}`);
      } catch (e) {
        console.log(`  ⚠️ ${n.title_ar}: ${e.message}`);
      }
    }
  } catch (e) {
    console.log(`❌ News error: ${e.message}`);
  }

  // ========================================
  // 2. SEED INITIATIVES (activities table)
  // ========================================
  try {
    console.log('\n🌟 Seeding initiatives...');

    const { rows: existingActivities } = await query('SELECT COUNT(*) as count FROM activities');
    console.log(`  Existing activities: ${existingActivities[0].count}`);

    const initiatives = [
      {
        title: 'مشروع بناء مقر العائلة',
        description: 'مبادرة لجمع التبرعات لبناء مقر دائم لعائلة شعيل العنزي',
        category: 'construction',
        target_amount: 100000,
        current_amount: 35000,
        status: 'active',
        start_date: '2026-01-01',
        end_date: '2026-12-31'
      },
      {
        title: 'صندوق المنح الدراسية',
        description: 'مبادرة لدعم أبناء العائلة في مسيرتهم التعليمية',
        category: 'education',
        target_amount: 50000,
        current_amount: 22000,
        status: 'active',
        start_date: '2026-03-01',
        end_date: '2026-09-30'
      },
      {
        title: 'مشروع كفالة الأيتام',
        description: 'مبادرة خيرية لكفالة الأطفال الأيتام من أبناء العائلة',
        category: 'charity',
        target_amount: 30000,
        current_amount: 30000,
        status: 'completed',
        start_date: '2025-06-01',
        end_date: '2025-12-31'
      }
    ];

    for (const i of initiatives) {
      try {
        await query(
          `INSERT INTO activities (title, description, category, target_amount, current_amount, status, start_date, end_date, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
          [i.title, i.description, i.category, i.target_amount, i.current_amount, i.status, i.start_date, i.end_date]
        );
        console.log(`  ✅ Added: ${i.title}`);
      } catch (e) {
        console.log(`  ⚠️ ${i.title}: ${e.message}`);
      }
    }
  } catch (e) {
    console.log(`❌ Initiatives error: ${e.message}`);
  }

  // ========================================
  // 3. SEED DIYA CASES (activities table with دية in title)
  // ========================================
  try {
    console.log('\n⚖️ Seeding diya cases...');

    const diyas = [
      {
        title: 'دية حادث مروري - عبدالله الشعيل',
        description: 'جمع مبلغ الدية لحادث مروري تورط فيه أحد أبناء العائلة',
        category: 'diya',
        target_amount: 150000,
        current_amount: 85000,
        status: 'active',
        start_date: '2026-02-15',
        end_date: '2026-06-30'
      },
      {
        title: 'دية صلح قبلي - آل سعود شعيل',
        description: 'مبلغ صلح قبلي بين أبناء العائلة وطرف خارجي',
        category: 'diya',
        target_amount: 200000,
        current_amount: 200000,
        status: 'completed',
        start_date: '2025-10-01',
        end_date: '2026-01-31'
      },
      {
        title: 'دية مطلوبة - قضية خالد الشعيل',
        description: 'جمع مبلغ الدية المطلوبة لقضية أحد أفراد العائلة',
        category: 'diya',
        target_amount: 100000,
        current_amount: 40000,
        status: 'active',
        start_date: '2026-03-01',
        end_date: '2026-08-31'
      }
    ];

    for (const d of diyas) {
      try {
        await query(
          `INSERT INTO activities (title, description, category, target_amount, current_amount, status, start_date, end_date, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
          [d.title, d.description, d.category, d.target_amount, d.current_amount, d.status, d.start_date, d.end_date]
        );
        console.log(`  ✅ Added: ${d.title}`);
      } catch (e) {
        console.log(`  ⚠️ ${d.title}: ${e.message}`);
      }
    }
  } catch (e) {
    console.log(`❌ Diya error: ${e.message}`);
  }

  // ========================================
  // 4. SEED EVENTS/OCCASIONS
  // ========================================
  try {
    console.log('\n📅 Seeding events...');

    const { rows: existingEvents } = await query('SELECT COUNT(*) as count FROM events');
    console.log(`  Existing events: ${existingEvents[0].count}`);

    const events = [
      {
        title: 'اجتماع العائلة الشهري',
        description: 'اجتماع دوري لمناقشة شؤون العائلة والصندوق',
        start_date: '2026-05-15',
        end_date: '2026-05-15',
        location: 'مقر العائلة الرئيسي - الرياض',
        event_type: 'meeting',
        max_attendees: 100,
        status: 'active'
      },
      {
        title: 'حفل زفاف أحمد بن فالح الشعيل',
        description: 'دعوة لحضور حفل زفاف ابن العائلة أحمد بن فالح الشعيل',
        start_date: '2026-06-20',
        end_date: '2026-06-20',
        location: 'قاعة الأفراح الكبرى - الكويت',
        event_type: 'celebration',
        max_attendees: 300,
        status: 'active'
      },
      {
        title: 'رحلة العائلة السنوية',
        description: 'رحلة ترفيهية سنوية لأفراد العائلة',
        start_date: '2026-07-01',
        end_date: '2026-07-03',
        location: 'منتجع الشاطئ - الكويت',
        event_type: 'trip',
        max_attendees: 50,
        status: 'active'
      },
      {
        title: 'احتفال اليوم الوطني',
        description: 'احتفال عائلة شعيل بمناسبة اليوم الوطني',
        start_date: '2026-02-25',
        end_date: '2026-02-25',
        location: 'ديوانية العائلة',
        event_type: 'celebration',
        max_attendees: 200,
        status: 'completed'
      }
    ];

    for (const e of events) {
      try {
        await query(
          `INSERT INTO events (title, description, start_date, end_date, location, event_type, max_attendees, current_attendees, status, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, NOW())`,
          [e.title, e.description, e.start_date, e.end_date, e.location, e.event_type, e.max_attendees, e.status]
        );
        console.log(`  ✅ Added: ${e.title}`);
      } catch (err) {
        console.log(`  ⚠️ ${e.title}: ${err.message}`);
      }
    }
  } catch (e) {
    console.log(`❌ Events error: ${e.message}`);
  }

  // ========================================
  // 5. VERIFY DATA
  // ========================================
  console.log('\n📊 Verification:');
  try {
    const { rows: [nc] } = await query('SELECT COUNT(*) as c FROM news_announcements WHERE is_published = true');
    console.log(`  News (published): ${nc.c}`);
  } catch (e) { console.log(`  News: ${e.message}`); }

  try {
    const { rows: [ac] } = await query("SELECT COUNT(*) as c FROM activities WHERE category != 'diya'");
    console.log(`  Initiatives: ${ac.c}`);
  } catch (e) { console.log(`  Initiatives: ${e.message}`); }

  try {
    const { rows: [dc] } = await query("SELECT COUNT(*) as c FROM activities WHERE title ILIKE '%دية%' OR category = 'diya'");
    console.log(`  Diya cases: ${dc.c}`);
  } catch (e) { console.log(`  Diya: ${e.message}`); }

  try {
    const { rows: [ec] } = await query('SELECT COUNT(*) as c FROM events');
    console.log(`  Events: ${ec.c}`);
  } catch (e) { console.log(`  Events: ${e.message}`); }

  console.log('\n✅ Seed complete!');
  process.exit(0);
}

seedData().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
