// scripts/test-slots.mjs — slot logic verification

function getAvailableScales(existingScales) {
  if (existingScales.some((s) => s === 'medium' || s === 'large')) return [];
  const smallCount = existingScales.filter((s) => s === 'small').length;
  if (smallCount >= 2) return [];
  if (smallCount >= 1) return ['small'];
  return ['small', 'medium', 'large'];
}

function isDayFull(existingScales) {
  return getAvailableScales(existingScales).length === 0;
}

function canBookSlot(existingScales, newScale) {
  return getAvailableScales(existingScales).includes(newScale);
}

const tests = [
  { existing: [], new: 'small', expected: true, available: ['small', 'medium', 'large'] },
  { existing: ['small'], new: 'small', expected: true, available: ['small'] },
  { existing: ['small'], new: 'medium', expected: false, available: ['small'] },
  { existing: ['small', 'small'], new: 'small', expected: false, full: true },
  { existing: ['medium'], new: 'small', expected: false, full: true },
  { existing: ['large'], new: 'large', expected: false, full: true },
  { existing: [], new: 'large', expected: true },
];

let passed = 0;
for (const t of tests) {
  const result = canBookSlot(t.existing, t.new);
  const full = isDayFull(t.existing);
  const available = getAvailableScales(t.existing);
  const ok = result === t.expected && (t.full === undefined || full === t.full) &&
    (t.available === undefined || JSON.stringify(available) === JSON.stringify(t.available));
  console.log(`${ok ? '✓' : '✗'} [${t.existing.join(',')}] + ${t.new} => ${result} (full=${full})`);
  if (ok) passed++;
}

if (passed !== tests.length) process.exit(1);
console.log(`All ${passed} slot tests passed`);
