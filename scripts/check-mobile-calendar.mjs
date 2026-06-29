// scripts/check-mobile-calendar.mjs — Playwright mobile calendar layout checks
import { chromium } from 'playwright';

const URL = process.env.CHECK_URL || 'https://3dprint.mmh-virtual.jp/';
const WIDTH = 390;
const HEIGHT = 844;

/** Runs layout assertions against the public calendar page. */
async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('#calendar-grid .calendar-day', { timeout: 15000 });

  const result = await page.evaluate(() => {
    const grid = document.getElementById('calendar-grid');
    const weekdayRow = document.getElementById('calendar-weekdays-row');
    const wrap = document.querySelector('.calendar-grid-wrap');
    const issues = [];

    const weekdaysInGrid = grid?.querySelectorAll('.calendar-weekday').length ?? 0;
    if (weekdaysInGrid > 0) {
      issues.push(`曜日が日付グリッド内に ${weekdaysInGrid} 件残っています`);
    }

    const weekdayCount = weekdayRow?.querySelectorAll('.calendar-weekday').length ?? 0;
    if (weekdayCount !== 7) {
      issues.push(`曜日行の数が ${weekdayCount}（期待: 7）`);
    }

    if (wrap && wrap.scrollWidth > wrap.clientWidth + 1) {
      issues.push(`横はみ出し: scrollWidth=${wrap.scrollWidth} clientWidth=${wrap.clientWidth}`);
    }

    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      issues.push(
        `ページ横はみ出し: scrollWidth=${document.documentElement.scrollWidth} innerWidth=${window.innerWidth}`
      );
    }

    const weekdayBottom = weekdayRow?.getBoundingClientRect().bottom ?? 0;
    const firstDay = grid?.querySelector('.calendar-day');
    const firstDayTop = firstDay?.getBoundingClientRect().top ?? 0;
    const rowGap = firstDayTop - weekdayBottom;

    if (Math.abs(rowGap) > 2) {
      issues.push(`曜日行と第1週の隙間異常: gap=${rowGap.toFixed(1)}px`);
    }

    const toolbar = document.querySelector('.calendar-toolbar');
    const toolbarBottom = toolbar?.getBoundingClientRect().bottom ?? 0;
    const weekdayTop = weekdayRow?.getBoundingClientRect().top ?? 0;
    if (weekdayTop < toolbarBottom - 2) {
      issues.push(
        `曜日行がツールバーと重なり: weekdayTop=${weekdayTop.toFixed(1)} toolbarBottom=${toolbarBottom.toFixed(1)}`
      );
    }

    const dayCells = [...grid.querySelectorAll('.calendar-day')];
    const rowWidth = grid?.getBoundingClientRect().width ?? 0;
    if (rowWidth > 0 && dayCells.length >= 7) {
      const firstRow = dayCells.slice(0, 7);
      const rightEdge = Math.max(...firstRow.map((el) => el.getBoundingClientRect().right));
      const leftEdge = Math.min(...firstRow.map((el) => el.getBoundingClientRect().left));
      if (rightEdge - leftEdge > rowWidth + 2) {
        issues.push(`第1週の幅がグリッドを超過: ${(rightEdge - leftEdge).toFixed(1)} > ${rowWidth.toFixed(1)}`);
      }
    }

    const firstWeekNumbers = dayCells
      .slice(0, 7)
      .map((el) => el.querySelector('.calendar-day-number')?.textContent?.trim())
      .filter(Boolean);
    if (firstWeekNumbers.length === 0) {
      issues.push('第1週の日付数字が見つかりません');
    }

    const slots = grid?.querySelectorAll('.calendar-slot-staff') ?? [];
    if (slots.length > 0) {
      issues.push(`モバイルで担当者表示が ${slots.length} 件残っています`);
    }

    return {
      ok: issues.length === 0,
      issues,
      weekdayCount,
      firstWeekNumbers,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      gridWidth: rowWidth,
    };
  });

  await page.screenshot({ path: 'scripts/mobile-calendar-check.png', fullPage: false });
  await browser.close();

  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
