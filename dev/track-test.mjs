/* 사용 기록 분석(js/track.js)이 보내기 전에 지우고 자르는가. 브라우저도 바깥 접속도 없이 본다.
 *
 *  1. 손말 배포 주소 셋에서만 PostHog 를 부르고, 복제 사이트(*.vercel.app 다른 이름), localhost,
 *     자동 점검 브라우저에서는 부르지 않는다.
 *  2. before_send: 캠페인·광고 값(utm_*, gclid 들)과 검색어(ph_keyword)는 앞에 무엇이 붙었든
 *     properties·$set·$set_once 어디서든 지운다. 주소의 ? 와 # 뒤는 자른다. product 는 sonmal, IP 위치 찾기는 끈다.
 *
 * 실제 PostHog 라이브러리로 가로채 보는 것은 dev/posthog-probe.mjs (바깥 접속이 있어 verify 에는 넣지 않는다).
 */
const ROOT = new URL('../', import.meta.url);
const bad = [];
let n = 0;

const load = async (hostname, { webdriver = false } = {}) => {
  const appended = [];
  globalThis.location = { hostname };
  Object.defineProperty(globalThis, 'navigator', { value: { webdriver }, configurable: true });
  globalThis.document = { createElement: () => ({}), head: { appendChild: s => appended.push(s) } };
  const m = await import(new URL(`js/track.js?case=${++n}`, ROOT).href);
  return { m, loaded: appended.some(s => String(s.src).includes('posthog')) };
};

/* 1. 어디서 부르는가 */
for (const [host, want, opt] of [
  ['aueoj.github.io', true], ['getsonmal.vercel.app', true], ['sonmal-chi.vercel.app', true],
  ['sonmal-copy.vercel.app', false], ['evil-getsonmal.vercel.app', false], ['localhost', false],
  ['aueoj.github.io', false, { webdriver: true }]
]) {
  const { loaded } = await load(host, opt);
  const label = `${host}${opt?.webdriver ? ' (자동 점검 브라우저)' : ''}`;
  console.log(`  ${loaded === want ? '○' : '✕'} ${label}: ${loaded ? '부른다' : '부르지 않는다'}`);
  if (loaded !== want) bad.push(`${label} 에서 ${want ? '불러야' : '부르지 않아야'} 한다`);
}

/* 2. 보내기 전 정리. 검수 때 실제 라이브러리가 만든 모양을 본떴다 */
const { m } = await load('localhost');
const NAME = '김하윤';
const campaign = { utm_source: 'x', utm_medium: 'x', utm_campaign: NAME, utm_content: NAME, utm_term: NAME,
  gad_source: '1', mc_cid: 'x', gclid: 'abc123', gclsrc: 'x', dclid: 'x', gbraid: 'x', wbraid: 'x', fbclid: 'x',
  msclkid: 'x', twclid: 'x', li_fat_id: 'x', igshid: 'x', ttclid: 'x', rdt_cid: 'x', epik: 'x', qclid: 'x',
  sccid: 'x', oppref: 'x', bfcid: 'x', irclid: 'x', _kx: 'x', ph_keyword: NAME };
const prefixed = p => Object.fromEntries(Object.entries(campaign).map(([k, v]) => [p + k, v]));
const ev = {
  event: '$pageview',
  properties: {
    ...campaign, ...prefixed('$session_entry_'), ...prefixed('$initial_'),
    $current_url: `https://aueoj.github.io/sonmal/index.html?utm_campaign=${NAME}#secret`,
    $session_entry_url: `https://aueoj.github.io/sonmal/index.html?gclid=abc123`,
    $referrer: `https://www.google.com/search?q=${NAME}`,
    $session_entry_referrer: `https://www.google.com/search?q=${NAME}`,
    $pathname: '/sonmal/index.html?x=1', $session_entry_pathname: '/sonmal/index.html#y',
    $referring_domain: 'www.google.com', $search_engine: 'google', title: '손말', $title: '손말',
    $set: { $current_url: `https://aueoj.github.io/?q=${NAME}`, ...prefixed('$initial_') },
    $set_once: { ...prefixed('$initial_'), $initial_person_info: { r: `https://www.google.com/search?q=${NAME}`, u: `https://aueoj.github.io/sonmal/?utm_term=${NAME}` } }
  },
  $set: { ...campaign, $current_url: `https://aueoj.github.io/#${NAME}` },
  $set_once: { ...prefixed('$initial_'), $initial_current_url: `https://aueoj.github.io/?utm_source=${NAME}` }
};
const out = m.OPTIONS.before_send(structuredClone(ev));

const keys = [];
const walk = (o, path = '') => {
  if (!o || typeof o !== 'object') return;
  for (const [k, v] of Object.entries(o)) { keys.push([path + k, k, v]); walk(v, path + k + '.'); }
};
walk(out);
const CAMPAIGN_KEYS = Object.keys(campaign);
const left = keys.filter(([, k]) => CAMPAIGN_KEYS.some(c => k.includes(c)) || /utm_|clid/i.test(k)).map(([p]) => p);
const longUrls = keys.filter(([, , v]) => typeof v === 'string' && /^(https?:|\/)/.test(v) && /[?#]/.test(v)).map(([p, , v]) => `${p}=${v}`);
const hangul = keys.filter(([, k, v]) => typeof v === 'string' && /[가-힣]/.test(v) && k !== 'title' && k !== '$title').map(([p, , v]) => `${p}=${v}`);
console.log(`  ${left.length ? '✕' : '○'} 캠페인·광고·검색어 속성 ${left.length}개 남음${left.length ? ': ' + left.slice(0, 8).join(', ') : ''}`);
console.log(`  ${longUrls.length ? '✕' : '○'} ? 나 # 가 남은 주소 ${longUrls.length}개${longUrls.length ? ': ' + longUrls.slice(0, 4).join(', ') : ''}`);
console.log(`  ${hangul.length ? '✕' : '○'} 페이지 제목 말고 한글이 든 값 ${hangul.length}개`);
if (left.length) bad.push(`캠페인·광고·검색어 속성이 남았다: ${left.join(', ')}`);
if (longUrls.length) bad.push(`주소가 잘리지 않았다: ${longUrls.join(', ')}`);
if (hangul.length) bad.push(`한글이 남았다: ${hangul.join(', ')}`);
if (out.properties.product !== 'sonmal') bad.push(`product 가 sonmal 이 아니다: ${out.properties.product}`);
if (out.properties.$geoip_disable !== true) bad.push('$geoip_disable 이 없다. PostHog 가 IP 로 동네와 위경도를 찾는다');
console.log(`  ${out.properties.product === 'sonmal' && out.properties.$geoip_disable === true ? '○' : '✕'} product: sonmal, IP 위치 찾기 끔($geoip_disable)`);
if (out.properties.$referring_domain !== 'www.google.com') bad.push('들어온 곳의 도메인까지 지웠다(지우는 범위가 너무 넓다)');

if (bad.length) { console.error('\n' + bad.join('\n')); process.exit(1); }
console.log('\n→ 손말 주소에서만 부르고, 캠페인 값과 검색어는 지우고 주소는 잘라 보냅니다');
