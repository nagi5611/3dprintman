// scripts/check-mobile-ui.mjs — Playwright mobile calendar + reservation list checks
import { chromium } from 'playwright';

const URL = process.env.CHECK_URL || 'https://3dprint.mmh-virtual.jp/';
const WIDTH = 390;
const HEIGHT = 844;

/** Runs mobile UI layout assertions. */
async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('#calendar-grid .calendar-day', { timeout: 15000 });
  await page.waitForFunction(
    () => {
      const mount = document.getElementById('user-list-mount');
      if (!mount) return false;
      const text = mount.textContent?.trim() ?? '';
      if (text === '読み込み中...') return false;
      return mount.querySelector('.reservation-card, .user-list-table-wrap, .user-list-empty') !== null;
    },
    { timeout: 15000 }
  );

  const result = await page.evaluate(() => {
    const issues = [];
    const grid = document.getElementById('calendar-grid');
    const weekdayRow = document.getElementById('calendar-weekdays-row');
    const wrap = document.querySelector('.calendar-grid-wrap');

    const weekdaysInGrid = grid?.querySelectorAll('.calendar-weekday').length ?? 0;
    if (weekdaysInGrid > 0) {
      issues.push(`曜日が日付グリッド内に ${weekdaysInGrid} 件残っています`);
    }

    const weekdayCount = weekdayRow?.querySelectorAll('.calendar-weekday').length ?? 0;
    if (weekdayCount !== 7) {
      issues.push(`曜日行の数が ${weekdayCount}（期待: 7）`);
    }

    if (wrap && wrap.scrollWidth > wrap.clientWidth + 1) {
      issues.push(`カレンダー横はみ出し: ${wrap.scrollWidth}px > ${wrap.clientWidth}px`);
    }

    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      issues.push(`ページ横はみ出し: ${document.documentElement.scrollWidth}px > ${window.innerWidth}px`);
    }

    const weekdayBottom = weekdayRow?.getBoundingClientRect().bottom ?? 0;
    const firstDayTop = grid?.querySelector('.calendar-day')?.getBoundingClientRect().top ?? 0;
    const rowGap = firstDayTop - weekdayBottom;
    if (Math.abs(rowGap) > 2) {
      issues.push(`曜日行と第1週の隙間異常: ${rowGap.toFixed(1)}px`);
    }

    const todayLabel = document.querySelector('.calendar-today-label');
    if (!todayLabel || !todayLabel.textContent.includes('今日')) {
      issues.push('「今日：」ラベルが見つかりません');
    }

    const contactNotice = document.querySelector('.contact-notice');
    const contactLink = contactNotice?.querySelector('a');
    if (contactNotice && contactLink) {
      const linkTop = contactLink.getBoundingClientRect().top;
      const textNodeBottom = [...contactNotice.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE || n.nodeName === 'BR')
        .reduce((max, n) => {
          if (n.nodeName === 'BR') return max;
          const range = document.createRange();
          range.selectNodeContents(n);
          const rect = range.getBoundingClientRect();
          return Math.max(max, rect.bottom);
        }, 0);
      if (linkTop < textNodeBottom + 2) {
        issues.push('連絡先メールが改行されていません');
      }
    }

    const listMount = document.getElementById('user-list-mount');
    const cards = listMount?.querySelectorAll('.reservation-card') ?? [];
    const tables = listMount?.querySelectorAll('.user-list-table-wrap') ?? [];
    if (cards.length === 0 && tables.length === 0) {
      const empty = listMount?.querySelector('.user-list-empty');
      if (!empty) {
        issues.push('予約一覧が表示されていません');
      }
    }
    if (tables.length > 0) {
      issues.push('モバイルでテーブル表示が残っています');
    }

    for (const card of cards) {
      const cardRect = card.getBoundingClientRect();
      const section = document.getElementById('user-list-section');
      const sectionRect = section?.getBoundingClientRect();
      if (sectionRect && cardRect.right > sectionRect.right + 1) {
        issues.push('予約カードがセクションからはみ出しています');
        break;
      }
      if (cardRect.width > window.innerWidth) {
        issues.push(`予約カード幅異常: ${cardRect.width}px`);
        break;
      }
    }

    const listSection = document.getElementById('user-list-section');
    if (listSection && listSection.scrollWidth > listSection.clientWidth + 1) {
      issues.push(`予約一覧横はみ出し: ${listSection.scrollWidth}px`);
    }

    window.scrollTo(0, 350);
    const siteHeader = document.querySelector('.site-header');
    const siteTop = siteHeader?.getBoundingClientRect().top ?? 999;
    const siteHeight = siteHeader?.offsetHeight ?? 0;

    if (Math.abs(siteTop) > 2) {
      issues.push(`サイトヘッダーが固定されていません (top=${siteTop.toFixed(1)})`);
    }

    const calSection = document.getElementById('calendar-section');
    const calRect = calSection?.getBoundingClientRect();
    const calHeader = document.querySelector('.calendar-sticky-header');
    if (calRect && calHeader && calRect.bottom > siteHeight + 40 && calRect.top < siteHeight) {
      const calTopInCalendar = calHeader.getBoundingClientRect().top;
      if (Math.abs(calTopInCalendar - siteHeight) > 6) {
        issues.push(
          `カレンダーヘッダーが固定されていません (top=${calTopInCalendar.toFixed(1)} 期待≈${siteHeight})`
        );
      }
    }

    return {
      ok: issues.length === 0,
      issues,
      cardCount: cards.length,
      todayLabel: todayLabel?.textContent ?? null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });

  await page.screenshot({ path: 'scripts/mobile-ui-check.png', fullPage: true });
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
