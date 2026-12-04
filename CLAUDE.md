# 르방이

르방(사워도우 스타터) 키우기 실시간 다마고치. TS + Vite + three.js + Capacitor 8 Android. 백엔드 없음, 완전 로컬
(예외: 묶음 밖 빵 변형 GLB·썸네일은 OTA 정적 호스트에서 처음 볼 때 받는다 — `src/platform/remoteAssets.ts`).

검증 = `npm run gate` (lint → test → build). 기계로 잠긴 규칙(sim 순수 · 층 방향 · 시계 역행 재정박 · 문구 위치 ·
바닥 시트 금지 · appId)은 `tests/rules.test.ts` 와 `eslint.config.js` 가 지킨다 — 실패 메시지를 따른다.

## 판단 규칙 (검사로 못 잡는 것)

- 닫힌 함수 모델: 상태는 `now` 의 함수로 계산한다. 파생 가능한 값은 저장하지 않고, 적분 루프·고정 스텝을 쓰지 않는다.
- 밸런스 수치는 `src/sim/constants.ts` 에만 둔다.
- 문구 톤: 담백한 한국어. 시스템어·내부 용어·죄책감 유발·빨강 경고 금지.
- 무캐릭터: 눈·표정 금지. 연출은 다이제틱(밀가루·기포·김)만.
- appId·서명 키·출시 설정은 사용자 확정 없이 바꾸지 않는다.

## 정본 문서 (그 영역 일을 할 때 연다)

- 게임 규칙·의도·문구 톤: `docs/GDD.md`
- 코드 계약(액션 순서·저장·Capacitor·OTA): `docs/ARCHITECTURE.md`
- 씬·셰이더·연출·색: `docs/VISUAL.md`
- 빵·재료 GLB 제작: `docs/BREADS.md` · `docs/INGREDIENTS.md`
- 실기기 확인: `docs/QA.md` · 출시·OTA: `docs/RELEASE.md`

구현 중 결정·이탈은 `implementation-notes.md`(커밋 제외)에 적는다.
