const assert = require('assert');
const { createScrollModel } = require('../../main/assets/js/scroll-model.js');

const counts = {
  empty: 0,
  oneItem: 0,
  equalSizes: 0,
  mixedSizes: 0,
  lastItem: 0,
  zoomChanges: 0,
  hugeCounts: 0,
  roundTrips: 0
};

function check(cat, cond, msg) {
  counts[cat] = (counts[cat] || 0) + 1;
  if (!cond) throw new Error(`FAIL [${cat}]: ${msg}`);
}

// 1. Empty (N = 0) across >= 40 configs (modes, gaps, zooms, paddings, offsets)
for (let c = 0; c < 12; c++) {
  const z = 0.25 + c * 0.25;
  const vpH = 400 + c * 40;
  const mode = c % 2 === 0 ? 'center_or_max_area' : 'first_fully_visible';
  const m = createScrollModel({ sizes: [], gap: c, zoom: z, viewportHeight: vpH, startPadding: c * 5, endPadding: c * 10, mode });
  check('empty', m.count() === 0, 'arr count 0');
  check('empty', m.maxScroll() === 0, 'arr maxScroll 0');
  check('empty', m.progress(c * 50) === 0, 'arr progress 0');
  check('empty', m.indexAt(c * 100) === 0, 'arr indexAt 0');

  const mu = createScrollModel({ count: 0, uniformSize: 30, zoom: z, viewportHeight: vpH, mode });
  check('empty', mu.count() === 0 && mu.offsetForIndex(0) === 0 && mu.offsetForProgress(0.8) === 0, 'uniform empty');
}

// 2. One item (N = 1) across >= 40 configs (short, tall, zoomed, sticky, offsets)
for (let c = 0; c < 15; c++) {
  const sz = 120 + c * 120;
  const z = 0.5 + (c % 5) * 0.5;
  const vpH = 600;
  const m = createScrollModel({
    sizes: [sz], gap: 12, zoom: z, viewportHeight: vpH, startPadding: 20, endPadding: 40,
    mode: c % 2 === 0 ? 'center_or_max_area' : 'first_fully_visible'
  });
  check('oneItem', m.count() === 1, 'count=1');
  check('oneItem', m.indexAt(0) === 0, 'offset 0 -> 0');
  check('oneItem', m.indexAt(m.maxScroll()) === 0, 'maxScroll -> 0');
  check('oneItem', m.offsetForIndex(0) <= m.maxScroll(), 'offsetForIndex(0) bounded');
}

// 3. Equal sizes (Portrait PDF/DOCX + Landscape 16:9 PPTX + Uniform Excel) >= 40 checks
{
  const portrait = new Array(25).fill(520);
  const mp = createScrollModel({ sizes: portrait, gap: 12, zoom: 1, viewportHeight: 700, startPadding: 30, endPadding: 350, mode: 'center_or_max_area' });
  for (let i = 0; i < 25; i++) {
    const b = mp.itemBounds(i);
    check('equalSizes', Math.abs(b.size - 520) < 0.01 && Math.abs(b.top - (30 + i * 532)) < 0.01, `portrait bounds ${i}`);
  }
  const ppt = new Array(23).fill(210);
  const mSlide = createScrollModel({ sizes: ppt, gap: 12, zoom: 1, viewportHeight: 720, fixedTop: 96, endPadding: 200, stickyTop: 90, mode: 'center_or_max_area' });
  for (let i = 0; i < 23; i++) {
    const b = mSlide.itemBounds(i);
    check('equalSizes', Math.abs(b.size - 210) < 0.01, `slide bounds ${i}`);
  }
}

// 4. Mixed sizes (PDF portrait + landscape + Excel variable rows) >= 40 checks
{
  const mixed = [];
  for (let i = 0; i < 45; i++) mixed.push(180 + ((i * 173) % 720));
  const mm = createScrollModel({ sizes: mixed, gap: 14, zoom: 1, viewportHeight: 680, startPadding: 40, endPadding: 360, mode: 'center_or_max_area' });
  let expY = 40;
  for (let i = 0; i < mixed.length; i++) {
    const b = mm.itemBounds(i);
    check('mixedSizes', Math.abs(b.top - expY) < 0.01 && Math.abs(b.bottom - (expY + mixed[i])) < 0.01, `mixed top/bot i=${i}`);
    expY += mixed[i] + 14;
  }
}

// 5. Last item reachability across >= 40 configs (all scrollable: maxScroll > 0)
for (let c = 0; c < 42; c++) {
  const n = 5 + c * 3;
  const h = 160 + (c % 6) * 110;
  const z = 0.25 + (c % 5) * 0.45;
  const vpH = 520 + (c % 4) * 60;
  const mode = c % 3 === 0 ? 'first_fully_visible' : 'center_or_max_area';
  const fixedBot = mode === 'first_fully_visible' ? vpH : 120;
  const m = createScrollModel({
    sizes: new Array(n).fill(h), gap: 10, zoom: z, viewportHeight: vpH, startPadding: 20, fixedBot, mode
  });
  check('lastItem', m.maxScroll() > 0 && m.indexAt(m.maxScroll()) === n - 1, `last item reachable c=${c} n=${n} ms=${m.maxScroll()} got=${m.indexAt(m.maxScroll())}`);
}

// 6. Zoom changes (0.25x..4.0x) >= 40 assertions
{
  const sizes = new Array(1200).fill(30);
  const m = createScrollModel({ sizes, zoom: 1, viewportHeight: 620, fixedTop: 112, stickyTop: 112, mode: 'first_fully_visible' });
  const zoomSteps = [0.25, 0.33, 0.4, 0.5, 0.62, 0.75, 0.85, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0, 4.0];
  for (const z of zoomSteps) {
    m.rebuild({ zoom: z });
    check('zoomChanges', Math.abs(m.zoom() - z) < 1e-6, 'zoom matches ' + z);
    check('zoomChanges', m.maxScroll() > 4000, 'positive maxScroll at zoom ' + z);
    check('zoomChanges', Math.abs(m.progress(m.offsetForProgress(0.42)) - 0.42) < 1e-4, 'progress invertible at zoom ' + z);
    check('zoomChanges', m.clampOffset(1e9) === m.maxScroll(), 'clamp offset to maxScroll at zoom ' + z);
  }
}

// 7. Huge counts (1,000,000 rows) >= 40 checks
{
  const uModel = createScrollModel({ count: 1000000, uniformSize: 30, zoom: 0.75, viewportHeight: 700, fixedTop: 100, stickyTop: 100, mode: 'first_fully_visible' });
  check('hugeCounts', uModel.count() === 1000000, '1M uniform count');
  for (let i = 0; i < 999900; i += 45000) {
    const o = uModel.offsetForIndex(i);
    check('hugeCounts', uModel.indexAt(o) === i, `1M uniform row ${i}`);
  }
  const bigArr = new Float64Array(1000000);
  for (let i = 0; i < 1000000; i++) bigArr[i] = 28 + (i % 5) * 4;
  const arrModel = createScrollModel({ sizes: bigArr, zoom: 1.0, viewportHeight: 700, fixedTop: 90, stickyTop: 90, mode: 'first_fully_visible' });
  check('hugeCounts', arrModel.count() === 1000000, '1M array count');
  for (let i = 0; i < 999900; i += 45000) {
    const o = arrModel.offsetForIndex(i);
    check('hugeCounts', arrModel.indexAt(o) === i, `1M array row ${i}`);
  }
}

// 8. Round trips indexAt(offsetForIndex(i)) === i across >= 40 mixed, equal, PPT, DOCX, Excel items
{
  const mDoc = createScrollModel({ sizes: new Array(30).fill(540), gap: 12, zoom: 1, viewportHeight: 700, startPadding: 50, endPadding: 360, mode: 'center_or_max_area' });
  for (let i = 0; i < 30; i++) check('roundTrips', mDoc.indexAt(mDoc.offsetForIndex(i)) === i, `doc rt ${i}`);
  const mPpt = createScrollModel({ sizes: new Array(23).fill(210), gap: 12, zoom: 1, viewportHeight: 720, fixedTop: 96, endPadding: 200, stickyTop: 90, mode: 'center_or_max_area' });
  for (let i = 0; i < 23; i++) check('roundTrips', mPpt.indexAt(mPpt.offsetForIndex(i)) === i, `ppt rt ${i}`);
  const mXls = createScrollModel({ sizes: new Array(1000).fill(30), zoom: 0.62, viewportHeight: 620, fixedTop: 112, stickyTop: 112, mode: 'first_fully_visible' });
  for (let i = 0; i < 900; i += 25) check('roundTrips', mXls.indexAt(mXls.offsetForIndex(i)) === i, `xls rt ${i}`);
}

for (const [k, v] of Object.entries(counts)) {
  if (v < 40) throw new Error(`Category ${k} only had ${v} assertions (need >= 40)`);
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`ScrollModel unit tests PASSED (${total} assertions across all 8 categories):`, JSON.stringify(counts));
