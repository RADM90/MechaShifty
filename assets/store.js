/* 브라우저 저장소 - 모든 탭이 이 모듈로 읽고 쓴다. 저장에 실패한 값은 이 탭의 메모리에 두고 실패 사실을 알린다. */

const held = new Map();        // 저장하지 못한 값: 이름 → { text, disk }. disk 는 실패했을 때 저장소에 있던 값
const watchers = new Set();
let cause = null;              // 'full' 용량 부족 | 'blocked' 저장소 사용 불가

/* 저장소에 실제로 있는 값. 읽을 수 없으면 null */
export function diskText(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
/* 이 탭이 마지막으로 쓴 값 - 저장에 실패했어도 그 값을 돌려준다 */
export const readText = key => (held.has(key) ? held.get(key).text : diskText(key));

const put = (key, text) => { if (text == null) localStorage.removeItem(key); else localStorage.setItem(key, text); };
const tell = () => { for (const fn of watchers) fn(held.size ? cause : null); };

/* 저장에 성공하면 true. text 가 null 이면 지운다 */
export function writeText(key, text) {
  try {
    put(key, text);
    held.delete(key);
    retry();
    tell();
    return true;
  } catch (err) {
    cause = err?.name === 'QuotaExceededError' || err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ? 'full' : 'blocked';
    held.set(key, { text, disk: diskText(key) });
    tell();
    return false;
  }
}
export const dropText = key => writeText(key, null);

/* 자리가 생겼을 수 있을 때 남은 값을 다시 쓴다. 그사이 다른 탭이 바꾼 값은 덮어쓰지 않는다 */
function retry() {
  for (const [key, v] of [...held]) {
    if (diskText(key) !== v.disk) continue;
    try { put(key, v.text); held.delete(key); } catch { /* 다음 저장 때 다시 */ }
  }
}

/* 저장하지 못한 값이 생기거나 없어질 때 부른다: fn('full' | 'blocked' | null) */
export function onUnsaved(fn) { watchers.add(fn); fn(held.size ? cause : null); }

/* 다른 탭이 key 를 바꿨을 수 있을 때 부른다. 멈춰 있던 탭은 storage 이벤트를 놓칠 수 있어 다시 보일 때도 부른다 */
export function onExternal(key, fn) {
  addEventListener('storage', e => { if (e.key === key || e.key === null) fn(); });
  addEventListener('pageshow', () => fn());
  addEventListener('focus', () => fn());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) fn(); });
}
