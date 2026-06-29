// scripts/check-mobile-admin.mjs — Playwright mobile admin UI checks
import { chromium } from 'playwright';

const BASE_URL = process.env.CHECK_URL || 'https://3dprint.mmh-virtual.jp';
const ADMIN_URL = `${BASE_URL.replace(/\/$/, '')}/admin/`;
const PASSWORD = process.env.ADMIN_PASSWORD;
const WIDTH = 390;
const HEIGHT = 844;

/** Logs in to the admin panel when password is available. */
async function loginAdmin(page) {
  if (!PASSWORD) {
    return { skipped: true, reason: 'ADMIN_PASSWORD 未設定' };
  }

  await page.goto(ADMIN_URL, { waitUntil: 'networkidle' });
  await page.fill('#admin-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#admin-section:not(.hidden)', { timeout: 15000 });
  return { skipped: false };
}

/** Runs layout assertions on the admin dashboard. */
async function evaluateDashboard(page) {
  return page.evaluate(() => {
    const issues = [];

    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      issues.push(`ページ横はみ出し: ${document.documentElement.scrollWidth}px > ${window.innerWidth}px`);
    }

    const sidebar = document.querySelector('.admin-sidebar');
    if (sidebar && getComputedStyle(sidebar).display !== 'none') {
      issues.push('モバイルでサイドバーが表示されています');
    }

    const bottomNav = document.getElementById('admin-mobile-nav');
    if (!bottomNav || getComputedStyle(bottomNav).display === 'none') {
      issues.push('ボトムナビが表示されていません');
    }

    const topbar = document.getElementById('admin-mobile-topbar');
    if (!topbar || getComputedStyle(topbar).position !== 'fixed') {
      issues.push('管理トップバーが固定されていません');
    }

    const grid = document.getElementById('calendar-grid');
    const weekdayRow = document.getElementById('admin-calendar-weekdays-row');
    const weekdaysInGrid = grid?.querySelectorAll('.calendar-weekday').length ?? 0;
    if (weekdaysInGrid > 0) {
      issues.push(`管理カレンダー: 曜日がグリッド内に ${weekdaysInGrid} 件`);
    }
    if ((weekdayRow?.querySelectorAll('.calendar-weekday').length ?? 0) !== 7) {
      issues.push('管理カレンダー: 曜日行が7件ではありません');
    }

    const wrap = document.querySelector('#admin-calendar-section .calendar-grid-wrap');
    if (wrap && wrap.scrollWidth > wrap.clientWidth + 1) {
      issues.push(`管理カレンダー横はみ出し: ${wrap.scrollWidth}px`);
    }

    const todayLabel = document.querySelector('#admin-calendar-section .calendar-today-label');
    if (!todayLabel?.textContent.includes('今日')) {
      issues.push('管理カレンダーに「今日：」ラベルがありません');
    }

    const tasksMount = document.getElementById('today-tasks-mount');
    const taskTables = tasksMount?.querySelectorAll('.admin-table-wrap') ?? [];
    const taskCards = tasksMount?.querySelectorAll('.admin-list-card, .reservation-card') ?? [];
    if (taskTables.length > 0) {
      issues.push('本日タスクがモバイルでテーブル表示です');
    }
    if (tasksMount && taskTables.length === 0 && taskCards.length === 0 && !tasksMount.querySelector('.admin-list-empty, .hint')) {
      issues.push('本日タスクが読み込まれていません');
    }

    window.scrollTo(0, 0);
    const calSection = document.getElementById('admin-calendar-section');
    const calHeader = document.querySelector('#admin-calendar-section .calendar-sticky-header');
    const topbarHeight = topbar?.offsetHeight ?? 0;
    if (calHeader) {
      const stickY = window.scrollY + calHeader.getBoundingClientRect().top - topbarHeight;
      window.scrollTo(0, Math.max(0, stickY + 24));
    }

    const topbarTop = topbar?.getBoundingClientRect().top ?? 999;
    if (Math.abs(topbarTop) > 2) {
      issues.push(`トップバー固定位置異常 (top=${topbarTop.toFixed(1)})`);
    }

    if (calSection && calHeader) {
      const calTop = calHeader.getBoundingClientRect().top;
      if (Math.abs(calTop - topbarHeight) > 4) {
        issues.push(
          `カレンダーヘッダーが固定されていません (top=${calTop.toFixed(1)} 期待≈${topbarHeight})`
        );
      }
    }

    return {
      ok: issues.length === 0,
      issues,
      taskCardCount: taskCards.length,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

/** Runs layout assertions on history panel. */
async function evaluateHistory(page) {
  await page.click('.admin-mobile-nav-item[data-panel="history"]');
  await page.waitForSelector('#panel-history:not(.hidden)');
  await page.waitForTimeout(300);

  return page.evaluate(() => {
    const issues = [];
    const mount = document.getElementById('history-mount');
    const tables = mount?.querySelectorAll('.admin-table-wrap') ?? [];
    const cards = mount?.querySelectorAll('.admin-list-card') ?? [];

    if (tables.length > 0) issues.push('印刷履歴がモバイルでテーブル表示です');
    if (cards.length === 0 && !mount?.querySelector('.admin-list-empty')) {
      issues.push('印刷履歴が表示されていません');
    }

    for (const card of cards) {
      if (card.getBoundingClientRect().width > window.innerWidth) {
        issues.push('履歴カードが画面幅を超えています');
        break;
      }
    }

    return { ok: issues.length === 0, issues, cardCount: cards.length };
  });
}

/** Runs layout assertions on members panel. */
async function evaluateMembers(page) {
  await page.click('.admin-mobile-nav-item[data-panel="members"]');
  await page.waitForSelector('#panel-members:not(.hidden)');
  await page.waitForTimeout(300);

  return page.evaluate(() => {
    const issues = [];
    const mount = document.getElementById('members-mount');
    const tables = mount?.querySelectorAll('.admin-table-wrap') ?? [];
    const cards = mount?.querySelectorAll('.admin-member-card') ?? [];

    if (tables.length > 0) issues.push('メンバー一覧がモバイルでテーブル表示です');
    if (cards.length === 0 && !mount?.querySelector('.admin-list-empty')) {
      issues.push('メンバーカードが表示されていません');
    }

    return { ok: issues.length === 0, issues, cardCount: cards.length };
  });
}

/** Runs layout assertions on shift panel. */
async function evaluateShifts(page) {
  await page.click('.admin-mobile-nav-item[data-panel="shifts"]');
  await page.waitForSelector('#panel-shifts:not(.hidden)');
  await page.waitForTimeout(400);

  return page.evaluate(() => {
    const issues = [];
    const grid = document.getElementById('shift-calendar-grid');
    const weekdayRow = document.getElementById('shift-calendar-weekdays-row');
    const weekdaysInGrid = grid?.querySelectorAll('.calendar-weekday').length ?? 0;

    if (weekdaysInGrid > 0) {
      issues.push(`シフトカレンダー: 曜日がグリッド内に ${weekdaysInGrid} 件`);
    }
    if ((weekdayRow?.querySelectorAll('.calendar-weekday').length ?? 0) !== 7) {
      issues.push('シフトカレンダー: 曜日行が7件ではありません');
    }

    const wrap = document.querySelector('#shift-calendar-section .calendar-grid-wrap');
    if (wrap && wrap.scrollWidth > wrap.clientWidth + 1) {
      issues.push(`シフトカレンダー横はみ出し: ${wrap.scrollWidth}px`);
    }

    return { ok: issues.length === 0, issues };
  });
}

/** Runs all mobile admin UI checks. */
async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });

  const loginResult = await loginAdmin(page);
  if (loginResult.skipped) {
    console.log(JSON.stringify({ ok: false, skipped: true, reason: loginResult.reason }, null, 2));
    await browser.close();
    process.exit(1);
  }

  await page.waitForSelector('#calendar-grid .calendar-day', { timeout: 15000 });
  await page.waitForFunction(
    () => {
      const mount = document.getElementById('today-tasks-mount');
      if (!mount) return false;
      const text = mount.textContent?.trim() ?? '';
      if (text === '読み込み中...') return false;
      return true;
    },
    { timeout: 15000 }
  );

  const dashboard = await evaluateDashboard(page);
  const history = await evaluateHistory(page);
  const members = await evaluateMembers(page);
  const shifts = await evaluateShifts(page);

  const allIssues = [
    ...dashboard.issues,
    ...history.issues.map((i) => `[履歴] ${i}`),
    ...members.issues.map((i) => `[メンバー] ${i}`),
    ...shifts.issues.map((i) => `[シフト] ${i}`),
  ];

  const result = {
    ok: allIssues.length === 0,
    issues: allIssues,
    dashboard,
    history,
    members,
    shifts,
    url: ADMIN_URL,
  };

  await page.screenshot({ path: 'scripts/mobile-admin-check.png', fullPage: true });
  await browser.close();

  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
