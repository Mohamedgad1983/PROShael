import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
const base = process.env.REPORT_UI_URL || 'http://127.0.0.1:4181';
const output = process.env.REPORT_OUTPUT || new URL('../../tmp/pdfs/report-qa', import.meta.url).pathname;
await mkdir(output, { recursive: true });
const id = '55555555-5555-4555-8555-555555555555';
const user = { id: 'report-qa-admin', role: 'super_admin', full_name_ar: 'اختبار التقارير' };
const names = Array.from({ length: 10 }, (_, i) => `عضو تجريبي ${i + 1}`);
const amounts = [100, 500, 500, 300, 50, 50, 50, 50, 50, 50];
const numbers = Array.from({ length: 10 }, (_, i) => String(90001 + i));
let count = 10;
const plan = { id: 'plan-qa', program_type: 'family_financing', request_id: id, member_id: 'member-qa', principal_amount: 10000, fee_amount: 0, total_amount: 10000, outstanding_amount: 8000, installment_count: 10, first_due_date: '2026-06-01', status: 'active', installments: Array.from({ length: 10 }, (_, i) => ({ id: `installment-${i}`, installment_number: i + 1, due_date: '2026-09-01', amount: 1000, paid_amount: i < 2 ? 1000 : 0, paid_at: i < 2 ? '2026-09-05T12:00:00Z' : null, status: i < 2 ? 'paid' : 'scheduled' })) };
const loan = { id, sequence_number: '2026-001', status: 'completed', applicant_name: 'عضو تجريبي', loan_amount: 10000, total_repayment_amount: 10000, requested_item_amount: 10000, admin_fee_amount: 0, disbursed_amount: 10000, created_at: '2026-06-01', documents: [], history: [], repayment_plan: plan };
const marriage = { ...loan, spouse_name_ar: 'بيانات تجريبية', marriage_date: '2026-06-01', contributions_sum: 15000, after_discount: 11250, competitive_balance: 11250, final_amount: 11250, signatures: [], repayment_plan: { ...plan, program_type: 'marriage_support' } };
const browser = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
 const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
 page.setDefaultTimeout(20000);
 page.on('console', m => { if (m.type() === 'error') console.log('Browser:', m.text()); });
 const errors = []; page.on('pageerror', e => errors.push(e.message));
 await page.addInitScript(user => { for (const k of ['token','auth_token']) localStorage.setItem(k,'qa-token'); for (const k of ['user','user_data']) localStorage.setItem(k,JSON.stringify(user)); localStorage.setItem('isLoggedIn','true'); }, user);
 await page.route('**/api/**', route => {
  const path = new URL(route.request().url()).pathname;
  const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  if (path.endsWith('/auth/verify')) return json({ success: true, user });
  if (path.includes('initiatives-enhanced') && path.endsWith('/details')) return json({ initiative: { id, title_ar: 'معاينة تجريبية لتقرير المبادرة', target_amount: '100000.00', current_amount: '1700.00', status: 'active' }, stats: { uniqueDonors: 8, totalDonations: count, approvedAmount: 1700 }, donations: Array.from({ length: count }, (_, i) => ({ id: `donation-${i}`, amount: String(amounts[i%10]), payment_method: 'moyasar', payment_date: null, original_payment_date: i === 0 ? '2026-09-05T12:00:00Z' : null, status: 'confirmed', review_state: 'approved', approved_by: null, approval_date: null, donor: { id: `member-${i}`, full_name: names[i%10], membership_number: numbers[i%10] } })) });
  if (path.endsWith('/non-contributors')) return json({ nonContributors: Array.from({ length: 75 }, (_,i) => ({ id:i, full_name:`عضو تجريبي طويل الاسم ${i+1}`, membership_number:String(11000+i), email:`member-${i}@example.test` })), stats:{} });
  if (path.endsWith(`/marriage-support/${id}`)) return json({success:true,data:marriage});
  if (path.endsWith('/marriage-support')) return json({success:true,data:[marriage]});
  if (path.endsWith(`/loans/${id}`)) return json({success:true,data:loan});
  if (path.endsWith('/loans')) return json({success:true,data:[loan]});
  return json({success:true,data:{}});
 });
 const download = async name => {
  console.log('Export:', name);
  const event = page.waitForEvent('download',{timeout:90000});
  await page.getByRole('button',{name:'تحميل تقرير PDF'}).last().click();
  await (await Promise.race([event, page.locator('.financial-report-error').waitFor({state:'visible',timeout:90000}).then(async () => { throw new Error(await page.locator('.financial-report-error').innerText()); })])).saveAs(`${output}/${name}.pdf`);
  assert.equal(await page.locator('iframe[aria-hidden=true]').count(),0);
 };
 await page.goto(`${base}/admin/initiatives/${id}/report`, {waitUntil:'domcontentloaded'});
 await page.getByRole('heading',{name:'معاينة تجريبية لتقرير المبادرة'}).waitFor();
 await page.evaluate(() => document.fonts.load('16px \"Fund Report Arabic\"'));
 console.log('Page loaded');
 assert.ok((await page.getByRole('group',{name:'المبلغ المحصل',exact:true}).innerText()).includes('1,700'));
 assert.ok(!(await page.locator('tbody').innerText()).includes('١٩٧٠'));
 assert.ok((await page.locator('tbody').innerText()).includes('١٤٤٨'));
 await page.screenshot({path:`${output}/initiative-desktop.png`,fullPage:true});
 await download('initiative-preview');
 await page.getByPlaceholder('بحث...').fill('10190');
 assert.equal(await page.locator('tbody tr').count(),1); await download('initiative-filtered');
 await page.getByPlaceholder('بحث...').fill('لايوجد'); await download('initiative-empty');
 await page.getByPlaceholder('بحث...').fill('');
 await page.getByRole('button',{name:/غير المساهمين/}).click(); await download('noncontributors-multipage');
 count=75; await page.reload(); await page.getByRole('heading',{name:'معاينة تجريبية لتقرير المبادرة'}).waitFor(); await download('contributors-multipage');
 await page.setViewportSize({width:390,height:844}); await page.screenshot({path:`${output}/initiative-mobile.png`,fullPage:true});
 const width=await page.evaluate(()=>({body:document.body.scrollWidth,viewport:innerWidth})); assert.ok(width.body<=width.viewport,JSON.stringify(width));
 await page.setViewportSize({width:1440,height:1050});
 for (const [route,name] of [['loan-requests','loan'],['marriage-support','marriage']]) {
  await page.goto(`${base}/admin/${route}`, {waitUntil:'domcontentloaded'}); await page.getByRole('button',{name:'عرض التفاصيل'}).first().waitFor(); await download(`${name}-list`);
  await page.getByRole('button',{name:'عرض التفاصيل'}).first().click(); await page.getByRole('heading',{name:'خطة السداد'}).waitFor(); await download(`${name}-detail`); await page.screenshot({path:`${output}/${name}-detail.png`,fullPage:true});
 }
 assert.deepEqual(errors,[]); console.log(`Financial report browser QA passed: ${output}`);
} finally { await browser.close(); }
