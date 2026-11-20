/* track.js — 사용 기록 분석(PostHog). 어떤 기능을 얼마나 쓰는지만 센다.
 *
 * 보내는 것은 기능의 종류, 개수, 참거짓뿐이다. 말하거나 입력한 문장, 지문자로 푼 글자,
 * 자유 모드에서 읽은 낱말은 보내지 않는다(이름을 지문자로 칠 수 있다).
 * 영상, 손과 얼굴 좌표, 판정 점수도 보내지 않는다. 화면 녹화는 끈다(카메라 화면이 찍힌다).
 *
 * 손말 배포 주소(aueoj.github.io, getsonmal.vercel.app, sonmal-chi.vercel.app)에서만 부른다.
 * 저장소가 공개라 남이 복제해 띄운 사이트가 같은 프로젝트로 보내지 않게 주소를 정확히 적는다.
 * localhost 와 자동 점검 브라우저(navigator.webdriver)에서는 부르지 않고 콘솔에 남기기만 한다. 유출 점검(dev/egress-audit.mjs)이
 * 이 기록으로 이벤트에 입력한 글자가 들어가지 않는지 본다.
 * 이팔청춘, 모니테리어와 한 프로젝트를 나눠 써서 모든 이벤트에 product: 'sonmal' 을 붙인다.
 */

// 이 날(한국 날짜)부터 보낸다. 개인정보 안내 2026-11-20 판에 PostHog 를 적었다
export const START = '2026-11-20';
const KEY = 'phc_xepxKvseDDW5K4FMpeRGoEH5poKwt9KBk8yjVXQ2HLVg';   // 공개용 프로젝트 키
const HOST = 'https://us.i.posthog.com';
const SCRIPT = 'https://us-assets.i.posthog.com/static/array.js';
const PRODUCT = 'sonmal';

const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const HOSTS = ['aueoj.github.io', 'getsonmal.vercel.app', 'sonmal-chi.vercel.app'];
const deployed = () => HOSTS.includes(location.hostname);
const ON = today() >= START && deployed() && !navigator.webdriver;

// 주소의 ? 와 # 뒤(?mock=1 같은 값)는 보내기 전에 잘라 낸다
export const stripUrl = u => (typeof u === 'string' ? u.replace(/[?#].*$/, '') : u);
const URL_KEYS = ['$current_url', '$referrer', '$initial_referrer', '$initial_current_url', '$pathname'];
/* 위 다섯 말고도 주소를 담는 속성이 있다($session_entry_url 등). 주소처럼 보이는 값과
   pathname 이 들어간 속성은 모두 자른다 */
const urlish = (k, v) => typeof v === 'string' && (URL_KEYS.includes(k) || /^https?:\/\//i.test(v) || /pathname/i.test(k));
/* PostHog 는 주소를 자르기 전에 캠페인·광고 값(utm_campaign, gclid 들)과 검색어(ph_keyword)를 따로 속성으로 뽑는다.
   ?utm_campaign=이름 이나 검색어가 그대로 나가므로 이름에 이것이 들어간 속성은 통째로 지운다
   ($session_entry_, $initial_ 가 앞에 붙은 것 포함) */
const CAMPAIGN = /utm_|clid|msclkid|ph_keyword|gad_source|gclsrc|gbraid|wbraid|li_fat_id|mc_cid|igshid|ttclid|epik|sccid|_kx|irclid|rdt_cid|qclid|oppref|bfcid/i;
// 안에 든 묶음($set_once 의 첫 방문 정보 등)도 따라 들어가 같은 일을 한다
const stripAll = (obj, depth = 0) => {
  if (!obj || typeof obj !== 'object' || depth > 4) return;
  for (const k of Object.keys(obj)) {
    if (CAMPAIGN.test(k)) delete obj[k];
    else if (urlish(k, obj[k])) obj[k] = stripUrl(obj[k]);
    else if (obj[k] && typeof obj[k] === 'object') stripAll(obj[k], depth + 1);
  }
};

/* 모든 이벤트에 붙이는 값. $geoip_disable: 'IP 버리기'를 켜도 PostHog 가 IP 로 구 단위 도시, 우편번호,
   위도·경도까지 찾아 붙여서 위치 찾기를 끈다(이팔청춘과 같다) */
const SUPER = { product: PRODUCT, $geoip_disable: true };

export const OPTIONS = {
  api_host: HOST,
  person_profiles: 'identified_only',   // 로그인이 없으니 익명으로만
  capture_pageview: true,
  autocapture: true,                    // 버튼 클릭은 자동으로 잡힌다
  mask_all_text: true,                  // 누른 것의 글자는 보내지 않는다
  mask_all_element_attributes: true,
  disable_session_recording: true,      // 화면 녹화는 하지 않는다(카메라 화면이 찍힌다)
  capture_heatmaps: false,
  capture_dead_clicks: false,
  capture_performance: false,           // 웹 바이탈 안에 주소가 따로 담긴다
  capture_exceptions: false,
  disable_surveys: true,
  advanced_disable_feature_flags: true,
  persistence: 'localStorage',          // 쿠키를 쓰지 않는다
  save_campaign_params: false,          // 캠페인·광고 값을 기기 저장소에도 남기지 않는다
  before_send: ev => {
    if (!ev) return ev;
    ev.properties = { ...(ev.properties ?? {}), ...SUPER };
    stripAll(ev.properties);              // properties 안의 $set, $set_once 도 들어간다
    for (const k of ['$set', '$set_once']) stripAll(ev[k]);
    return ev;
  }
};

const queue = [];
let ready = false;

if (ON) {
  const s = document.createElement('script');
  s.src = SCRIPT;
  s.async = true;
  s.onload = () => {
    window.posthog?.init(KEY, OPTIONS);
    window.posthog?.register(SUPER);
    ready = true;
    queue.splice(0).forEach(([e, p]) => window.posthog?.capture(e, p));
  };
  document.head.appendChild(s);
}

/* 속성 값은 숫자, 참거짓, 정해 둔 짧은 이름(영문 소문자)만 받는다. 그 밖의 글자는 버린다 */
const safe = props => {
  const out = {};
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && /^[A-Za-z_]{1,40}$/.test(v)) out[k] = v;
  }
  return out;
};

export function track(event, props = {}) {
  const data = safe(props);
  if (!ON) { console.debug('[track]', event, JSON.stringify(data)); return; }
  if (ready) window.posthog?.capture(event, data);
  else queue.push([event, data]);
}
