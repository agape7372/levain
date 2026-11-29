// 놀이 흔적 — 어떤 행동을 했는지 이름 하나만 정적 주소로 보낸다(본문 · 저장 · 기기 번호 없음).
// 서버 로직 없음: Vercel 요청 지표가 경로별 수를 센다(`vercel metrics vercel.request.count -p levain-ota --group-by request_path`).
// 처리방침 「놀이 횟수」 절(docs/PRIVACY.md) 시행일 전에는 아무것도 보내지 않는다.
// 실패는 조용히 삼킨다 — 오프라인에서도 앱은 그대로다.
import { isNative } from './native';

const BASE = 'https://levain-ota.vercel.app/e/';
/** 처리방침 개정 시행 2026-12-07 0시(한국) */
export const BEACON_FROM = Date.parse('2026-12-07T00:00:00+09:00');

export function beacon(name: string, now = Date.now()): void {
  if (!isNative() || now < BEACON_FROM) return;
  fetch(BASE + encodeURIComponent(name), { mode: 'no-cors', cache: 'no-store', keepalive: true }).catch(() => {});
}
