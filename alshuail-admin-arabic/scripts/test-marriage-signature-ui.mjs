import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const baseUrl = process.env.MARRIAGE_UI_BASE_URL || 'http://127.0.0.1:4179';
const requestId = '44444444-4444-4444-8444-444444444444';
const user = {
  id: 'a4ed4bc2-b61e-49ce-90c4-386b131d054e',
  role: 'super_admin',
  full_name_ar: 'رئيس لجنة الاختبار',
};

const marriageRequest = {
  id: requestId,
  sequence_number: '2026-0002',
  sequence_year: 2026,
  sequence_in_year: 2,
  status: 'awaiting_signatures',
  member_id: '11111111-1111-4111-8111-111111111111',
  applicant_name: 'عضو تجريبي',
  national_id: '1000000000',
  spouse_name_ar: 'اسم الزوجة',
  spouse_national_id: '2000000000',
  marriage_date: '2026-05-01',
  contributions_sum: '10000.00',
  after_discount: '7500.00',
  competitive_balance: '10000.00',
  final_amount: '10000.00',
  witness_1_id: '22222222-2222-4222-8222-222222222222',
  witness_1_name: 'شاهد تجريبي أول',
  witness_2_id: '33333333-3333-4333-8333-333333333333',
  witness_2_name: 'شاهد تجريبي ثان',
  committee_chair_id: user.id,
  created_at: '2026-05-08T10:00:00.000Z',
  updated_at: '2026-08-06T10:00:00.000Z',
  signatures: [
    {
      id: 'sig-beneficiary',
      signer_role: 'beneficiary',
      signer_member_id: '11111111-1111-4111-8111-111111111111',
      signer_name: 'عضو تجريبي',
      signed_at: '2026-08-06T12:30:00.000Z',
    },
  ],
  history: [],
  signature_summary: {
    signed_count: 1,
    total_count: 4,
    next_signer_role: 'witness_1',
    next_signer_name: 'شاهد تجريبي أول',
  },
};

async function installMocks(page, calls) {
  await page.addInitScript((sessionUser) => {
    localStorage.setItem('token', 'e2e-token');
    localStorage.setItem('auth_token', 'e2e-token');
    localStorage.setItem('user', JSON.stringify(sessionUser));
    localStorage.setItem('user_data', JSON.stringify(sessionUser));
    localStorage.setItem('isLoggedIn', 'true');
  }, user);

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    calls.push({ method: request.method(), path, body: request.postDataJSON?.() });

    const json = (body, status = 200) => route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

    if (path.endsWith('/auth/verify')) {
      return json({ success: true, user });
    }
    if (path.endsWith(`/admin/marriage-support/${requestId}/remind-next-signer`)) {
      return json({
        success: true,
        message: 'تم إرسال التذكير للموقّع التالي',
        data: {
          notified: true,
          next_signer_role: 'witness_1',
          next_signer_name: 'شاهد تجريبي أول',
        },
      });
    }
    if (path.endsWith(`/admin/marriage-support/${requestId}`)) {
      return json({ success: true, data: marriageRequest });
    }
    if (path.endsWith('/admin/marriage-support')) {
      return json({ success: true, data: [marriageRequest] });
    }
    return json({ success: true, data: {} });
  });
}

async function openWorkflow(page) {
  await page.goto(`${baseUrl}/admin/marriage-support`, { waitUntil: 'domcontentloaded' });
  try {
    await page.getByRole('heading', { name: 'طلبات دعم المقبلين على الزواج' }).waitFor();
  } catch (error) {
    await page.screenshot({ path: '/tmp/marriage-support-ui-open-failure.png', fullPage: true });
    const bodyText = await page.locator('body').innerText().catch(() => '');
    process.stderr.write(`UI open failure at ${page.url()}\n${bodyText.slice(0, 1200)}\n`);
    throw error;
  }
  await page.getByRole('button', { name: 'عرض التفاصيل' }).click();
  await page.getByRole('heading', { name: /تفاصيل الطلب/ }).waitFor();
}

const localChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({
  headless: true,
  ...(existsSync(localChrome) ? { executablePath: localChrome } : {}),
});
try {
  const desktopContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const desktop = await desktopContext.newPage();
  const desktopCalls = [];
  const pageErrors = [];
  desktop.on('pageerror', (error) => pageErrors.push(error.message));
  await installMocks(desktop, desktopCalls);
  await openWorkflow(desktop);

  await desktop.getByText('1/4', { exact: true }).waitFor();
  await desktop.getByText('شاهد تجريبي أول', { exact: true }).first().waitFor();
  await desktop.getByText('التوقيع شخصي ومتسلسل').waitFor();
  await desktop.getByRole('button', { name: /إرسال تذكير/ }).click();
  await desktop.getByText(/تم إرسال التذكير/).first().waitFor();

  assert.equal(
    desktopCalls.filter((call) =>
      call.method === 'POST' && call.path.endsWith(`/${requestId}/remind-next-signer`)
    ).length,
    1,
    'The reminder action must call the backend exactly once.'
  );
  assert.deepEqual(pageErrors, [], `Desktop page errors: ${pageErrors.join(' | ')}`);
  await desktop.screenshot({ path: '/tmp/marriage-support-signatures-desktop.png', fullPage: true });
  await desktopContext.close();

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mobile = await mobileContext.newPage();
  const mobileCalls = [];
  const mobileErrors = [];
  mobile.on('pageerror', (error) => mobileErrors.push(error.message));
  await installMocks(mobile, mobileCalls);
  await openWorkflow(mobile);

  const dialog = mobile.getByRole('dialog', { name: /تفاصيل الطلب/ });
  await dialog.getByText('1/4', { exact: true }).waitFor();
  const box = await dialog.boundingBox();
  assert.ok(box, 'The mobile detail dialog must be visible.');
  assert.ok(box.width <= 390, `The mobile dialog width (${box.width}) exceeds the viewport.`);
  assert.deepEqual(mobileErrors, [], `Mobile page errors: ${mobileErrors.join(' | ')}`);
  await mobile.screenshot({ path: '/tmp/marriage-support-signatures-mobile.png', fullPage: true });
  await mobileContext.close();

  process.stdout.write('Marriage signature admin UI passed desktop and mobile Playwright checks.\n');
} finally {
  await browser.close();
}
