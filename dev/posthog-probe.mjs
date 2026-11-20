/* 실제 PostHog 라이브러리로 손말이 보내려던 것을 가로채 본다. PostHog 로는 아무것도 보내지 않는다.
 *
 *   node dev/posthog-probe.mjs                 array.js 를 us-assets.i.posthog.com 에서 한 번 내려받아 쓴다
 *   node dev/posthog-probe.mjs 경로/array.js    가진 파일을 쓴다
 *
 * 배포 주소(aueoj.github.io/sonmal)처럼 보이게 로컬 파일을 띄우고, 이름이 든 캠페인 값(?utm_campaign=김하윤&gclid=…)과
 * 검색어가 든 들어온 주소(google.com/search?q=김하윤)로 연다. 원격 설정은 녹화·히트맵·예외·웹 바이탈을 켜 둔 것으로 꾸민다.
 * 이름을 입력하고 버튼을 누른 뒤 보내려던 이벤트를 모아 본다:
 *   캠페인·광고·검색어 속성이 없는가, ? 와 # 가 남은 주소가 없는가, 페이지 제목 말고 한글이 없는가, product 가 sonmal 이고
 *   IP 위치 찾기를 껐는가($geoip_disable),
 *   녹화(/s/)를 보내지 않는가.
 * 바깥 접속이 있어 verify 에는 넣지 않았다. track.js 의 정리 규칙은 dev/track-test.mjs 가 verify 에서 본다.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from './browser.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const ARRAY_URL = 'https://us-assets.i.posthog.com/static/array.js';
const array = process.argv[2] ? fs.readFileSync(process.argv[2]) : Buffer.from(await (await fetch(ARRAY_URL)).arrayBuffer());
const NAME = '김하윤';
const mime = f => ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webp': 'image/webp' })[path.extname(f)] || 'application/octet-stream';

const b = await chromium.launch({ args: ['--no-sandbox', '--mute-audio'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36' });
// PostHog 는 자동 점검 브라우저와 HeadlessChrome 을 봇으로 보고 보내지 않는다. 사람 브라우저처럼 보이게 한다
await ctx.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined });
  speechSynthesis.speak = () => {};
});
const sent = [];
await ctx.route('**/*', async route => {
  const req = route.request(); const u = new URL(req.url());
  if (u.hostname === 'aueoj.github.io') {
    const f = path.join(ROOT, u.pathname.replace(/^\/sonmal\/?/, '') || 'index.html');
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({ status: 200, body: fs.readFileSync(f), contentType: mime(f) });
    return route.fulfill({ status: 404, body: '' });
  }
  if (u.hostname.endsWith('posthog.com')) {
    if (u.pathname.endsWith('/static/array.js')) return route.fulfill({ status: 200, body: array, contentType: 'text/javascript' });
    if (u.pathname.includes('/array/') && u.pathname.includes('config')) {
      const cfg = { sessionRecording: { endpoint: '/s/' }, heatmaps: true, autocaptureExceptions: true, capturePerformance: { web_vitals: true, network_timing: true }, captureDeadClicks: true, surveys: true, supportedCompression: [] };
      const key = u.pathname.split('/')[2];
      return u.pathname.endsWith('.js')
        ? route.fulfill({ status: 200, contentType: 'text/javascript', body: `window._POSTHOG_REMOTE_CONFIG=window._POSTHOG_REMOTE_CONFIG||{};window._POSTHOG_REMOTE_CONFIG['${key}']={config:${JSON.stringify(cfg)},siteApps:[]}` })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cfg) });
    }
    if (req.method() === 'POST') sent.push({ path: u.pathname, raw: req.postDataBuffer() });
    return route.fulfill({ status: 200, body: '{}', contentType: 'application/json' });
  }
  return route.abort();   // 글꼴, 손 인식 코드 들은 이 점검에 필요 없다
});

const p = await ctx.newPage();
await p.goto(`https://aueoj.github.io/sonmal/index.html?mock=1&utm_campaign=${encodeURIComponent(NAME)}&gclid=abc123&msclkid=m1#secret`,
  { referer: `https://www.google.com/search?q=${encodeURIComponent(NAME)}` });
await p.waitForTimeout(4000);
await p.fill('#typed', `${NAME} 안녕하세요`); await p.press('#typed', 'Enter');
await p.waitForTimeout(1200);
for (const sel of ['#mode-free', '#mode-practice', '#hand-left', '#hand-right', '#ref-toggle']) {
  await p.locator(sel).first().click({ timeout: 2000 }).catch(() => {});
  await p.waitForTimeout(300);
}
const stored = await p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('ph_')).map(([, v]) => v).join(' '));
await p.evaluate(() => window.posthog?.capture('$pageleave'));
await p.waitForTimeout(3500);
await p.close();
await b.close();

const decode = raw => {
  if (!raw) return null;
  const s = raw.toString('utf8');
  try { return JSON.parse(s); } catch {}
  try { const m = s.match(/data=([^&]*)/); if (m) return JSON.parse(Buffer.from(decodeURIComponent(m[1]), 'base64').toString('utf8')); } catch {}
  try { return JSON.parse(zlib.gunzipSync(raw).toString('utf8')); } catch {}
  return null;
};
const events = sent.flatMap(s => { const d = decode(s.raw); return Array.isArray(d) ? d : d?.batch ?? (d ? [d] : []); });
const CAMPAIGN = /utm_|clid|ph_keyword|gad_source|gclsrc|gbraid|wbraid|li_fat_id|mc_cid|igshid|ttclid|epik|sccid|_kx|irclid|rdt_cid|qclid|oppref|bfcid/i;
const found = { campaign: new Set(), url: new Set(), hangul: new Set() };
const walk = (o, at = '') => {
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) {
    if (CAMPAIGN.test(k)) found.campaign.add(at + k);
    if (typeof v === 'string' && /^(https?:|\/)/.test(v) && /[?#]/.test(v)) found.url.add(`${at + k}=${v}`);
    if (typeof v === 'string' && /[가-힣]/.test(v) && k !== 'title' && k !== '$title') found.hangul.add(`${at + k}=${v}`);
    walk(v, at + k + '.');
  }
};
for (const ev of events) walk(ev);
const bad = [];
console.log(`보내려던 요청 ${sent.length}개, 이벤트 ${events.length}개: ${[...new Set(events.map(e => e.event))].join(', ')}`);
const show = (label, set) => { console.log(`  ${set.size ? '✕' : '○'} ${label} ${set.size}개${set.size ? ': ' + [...set].slice(0, 8).join(', ') : ''}`); if (set.size) bad.push(label); };
show('캠페인·광고·검색어 속성', found.campaign);
show('? 나 # 가 남은 주소', found.url);
show('페이지 제목 말고 한글이 든 값', found.hangul);
const noProduct = events.filter(e => e.properties?.product !== 'sonmal' || e.properties?.$geoip_disable !== true).length;
console.log(`  ${noProduct ? '✕' : '○'} product: sonmal 이나 $geoip_disable 이 빠진 이벤트 ${noProduct}개`); if (noProduct) bad.push('product·geoip');
const rec = sent.filter(s => s.path.startsWith('/s')).length;
console.log(`  ${rec ? '✕' : '○'} 화면 녹화 요청 ${rec}개`); if (rec) bad.push('녹화');
const storedLeak = stored.includes(NAME) || stored.includes(encodeURIComponent(NAME));
console.log(`  ${storedLeak ? '△' : '○'} 기기 저장소(ph_…)에 이름이 ${storedLeak ? '남음(보내지는 않음)' : '없음'}`);
if (!events.length) bad.push('이벤트가 하나도 없다. 가로채기가 잘못됐다');
if (bad.length) { console.error('\n실패: ' + bad.join(', ')); process.exit(1); }
console.log('\n→ 실제 라이브러리로도 캠페인 값, 검색어, 입력한 이름이 나가지 않습니다');
