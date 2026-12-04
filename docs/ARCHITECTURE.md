# 르방이 — 아키텍처 (계약 정본)

> 코드 계약·레이어링·저장·플랫폼 통합의 정본. 게임 규칙·수치는 [GDD.md](GDD.md), 씬·uniform은 [VISUAL.md](VISUAL.md).
> 문서와 코드가 어긋나면 코드가 정본이다. 정적으로 잠글 수 있는 규칙은 `tests/rules.test.ts`가 잠그고, 이 문서는 그 밖의 계약과 이유만 적는다.

## 1. 레이어

층 = `sim` · `store` · `render` · `ui` · `platform` · `audio`. `app.ts`가 층을 배선하고 `main.ts`가 부트스트랩한다.

**실측 의존 방향** → `tests/rules.test.ts`가 이 그래프를 허용 목록으로 잠근다. 새 방향은 테스트를 고쳐야 열린다.

- `sim` → 없음. 순수 코어 (→ `tests/rules.test.ts`: three·DOM·Capacitor import, `Date.now`·`Math.random`·`performance.now` 금지).
- `store` → `sim`, `platform`(타입만: `Clock`·`StorageAdapter`).
- `render` → `sim`. `renderParams.ts` 한 파일만(`Snapshot` 타입·`FILL_PEAK_RISE`). 나머지는 `RenderParams`만 안다.
- `ui` → `sim`(타입 + 레시피·재료·상수 같은 순수 데이터), `platform`(햅틱·GLB 선적재·썸네일 url), `audio`. **`ui`는 `store`를 import하지 않는다** — `ui/gameApi.ts` 인터페이스를 받고 `app.ts`가 store를 꽂는다.
- `platform` → `sim`(타입·상수), `store`(`SaveEnvelope` 타입), `ui`(알림 문구 `copy` 한 곳).
- `audio` → 없음.

웹/네이티브 분기는 `platform`에서 끝낸다. OTA·원격 자산은 `sim`·`store`가 모른다.

## 2. 시뮬레이션 코어 계약

시그니처·`Action`은 `src/sim/index.ts`·`types.ts`가 정본.

- **닫힌 함수**: 파생값은 저장하지 않고 `deriveSnapshot(state, now)`가 now에서 계산한다. `advance`는 시계 역행 재정박과 산미(acidity) 누적만 한다. 산미는 구간별 요율을 닫힌 식으로 더하고 적분 루프는 없다.
- **catch-up 상한을 두지 않는다.** 상한을 두면 부활+냉장 구간에서 `advance` 쪼개기 등가(몇 번 끼워 넣어도 같은 now의 Snapshot)가 깨진다 → `tests/simAudit1119.test.ts`.
- `now`가 유한수가 아니면 상태를 그대로 돌려준다. `advance`와 store의 tick·dispatch가 같은 가드를 둔다.
- **액션 순서 불변식**: `dispatch` = `tick(now)` 선행 → `applyAction`. 거꾸로 가면 낡은 상태에 액션이 얹힌다.
- **sim은 르방 1개의 물리.** 전역(통·도감·재료함·경제)은 sim이 모른다. 그래서 `split` 게이트는 sim(`actions.ts`), 굽기의 통 잔량 게이트는 store(`pantryGate`)가 진다.
- **게임 시간 = wall-clock.** `Clock`은 `gameStore.tick`만 만진다. 포그라운드 tick은 `setInterval`이다(백그라운드에서 멈추는 rAF에 게임 시간을 태우지 않는다). rAF는 렌더 전용이고 홈 화면 + visible일 때만 돈다. 렌더 `uTime`은 `performance.now()` 기반이며 `start()`마다 원점을 다시 잡는다(float32 정밀도).
- **시계 역행 = 전 타임스탬프 재정박.** 새 타임스탬프 필드는 `reanchor`(`src/sim/advance.ts`)에 넣는다 → `tests/rules.test.ts`가 완전성을 검사한다.

## 3. 저장

`SaveEnvelope`(`src/store/persistence.ts`)가 정본. `starters[]`(르방별 물리+정체성) + `shared`(집 소유: 도감·재료함·경제·통 — 르방을 폐기·삭제해도 남는다) + `settings` + `flags`.

- **멀티 르방은 전부 store 층.** 활성만 advance/dispatch하고, 비활성은 닫힌 함수 모델 덕에 방치했다가 전환 때 `advance(now)` 1회로 정산한다.
- **시계 역행**은 store가 전 starter와 `shared.collection.firstAt`에 같은 delta로 재정박한다. 개별 sim에만 맡기면 비활성 르방이 delta만큼 공짜 휴식을 얻는다.
- **집 기준 굽기 주입**: 해금(`economy.stageMax`)과 등급(통 로트 품질)은 store가 `doDispatch`에서 bake/bakeDiscard 액션에 `houseStage`·`dough`로 넣는다. UI가 넣어도 store가 덮는다. `pantryGate`도 같은 `houseStage`를 받아야 한다. 어긋나면 통 검사를 건너뛰어 원가 0 빵이 나온다.
- **무버전 추가 키**: 새 누적값·카운터는 `schemaVersion`을 올리지 않고 `shared`에 키만 더한다. 키 부재 → 기본값 규칙(`validateAndClamp`) 덕에 그 키를 모르는 구버전 코드도 나머지를 읽으므로 **구버전 OTA 롤백이 안전하다.** `schemaVersion`을 올리면 `migrate()`가 `raw.schemaVersion > SCHEMA_VERSION`을 새 게임으로 처리해 그 버전을 모르는 번들로의 롤백이 금지된다. 필드 의미·구조가 바뀌어 구버전이 오독할 때만 올린다. 롤백 표 = RELEASE.md §8.
- **주 = localStorage** `levain:save` — 동기라 부트 대기·깜빡임이 없고 액션 직후 동기 저장으로 유실 창이 없다. **미러 = Capacitor Preferences**(네이티브만, 저장 성공 뒤 fire-and-forget) — Android WebView 스토리지 evict 보험이다(SharedPreferences는 evict 대상이 아님).
- **`savedAt`은 시계가 아니라 줄지 않는 도장**이다(`max(now, 직전+1)`, `gameStore.ts:444`). WebView localStorage는 늦게 flush돼서 밀어 닫은 직후엔 미러가 더 새 판이라, 부팅은 주·미러 중 `savedAt`이 큰 쪽을 읽는다(같으면 주). 시계를 되돌려도 새 저장이 옛 저장에 지면 안 되므로 재정박 목록에 넣지 않는다.
- **복구 사다리**: 주 파싱+범위 가드 → 실패 시 미러 → 실패 시 새 게임 + 안내 토스트. 못 읽은 원문은 `levain:save:broken`에 보존한다(localStorage + Preferences).
- **가드는 NaN·범위 밖을 버리지 말고 clamp로 살린다**(필드 하나 때문에 기록 전체를 잃지 않는다).- **마이그레이션 순서**: `migrate(raw)` → `validateAndClamp(현행)`. 검증은 현행 스키마만 안다. v2 저장본이 생긴 뒤 v1 번들로 OTA 롤백하면 저장본을 못 읽고 새 게임으로 덮는다 — **롤백 대상은 v2를 아는 번들**.
- **백업**: `android:allowBackup="true"`를 유지해 재설치 복원을 살리고, 백업 규칙(`backup_rules.xml`·`data_extraction_rules.xml`)은 OTA 번들 폴더 `versions/`를 뺀다.

## 4. 렌더러 계약

- 이음새 체인: `deriveSnapshot`(sim) → `toRenderParams`(render, 순수) → uniforms(rAF 스무딩). import는 `renderParams.ts` 한 곳(§1). uniform 목록·값 범위는 VISUAL.md §3.
- **전환 정책**: 앱 오픈 catch-up 결과는 즉시 스냅한다(몇 시간 치를 재생하지 않는다). 라이브 중엔 지수 lerp.
- **컨텍스트 유실 = 전체 재구축**: `webglcontextlost` preventDefault→stop, `restored`→dispose→mount→시드·마지막 params·실행 상태·쇼케이스 url 재주입→start. 부분 복구의 버그 표면을 사지 않는다.

## 5. UI 계약

- **모달은 중앙 팝업**(`components/modal.ts` 하나로 강제, 바닥 시트 금지 → `tests/rules.test.ts`). `footer` 옵션은 같은 중앙 팝업에 본문 스크롤 + 바닥 고정 footer를 더한 시트형일 뿐이다.
- **모달 위 모달은 열지 않는다.** 확인이 필요하면 닫은 뒤 `confirmModal`을 연다.
- **모달 포커스**: 열면 첫 단추가 아니라 카드(`tabindex -1`)가 포커스를 받는다. 부트 모달의 첫 단추가 「보내주고 새로 시작하기」처럼 되돌릴 수 없는 동작일 수 있어서다.- **시각 원형은 `components/recipeVisuals.ts`** 하나다. 화면(`screens/recipes.ts`·`breadSheet.ts`·`exchangeModal.ts`)은 데이터·핸들러만 붙이고 클래스 이름을 새로 조립하지 않는다. 빵 아트는 `breadThumb(artId, fallbackId)` 폴백 사다리(변형 PNG → 베이스 PNG+재료 → SVG) 하나만 쓴다.
- **Android backButton**: ① 열린 모달 닫기 ② router depth>0이면 back() ③ 루트면 `App.minimizeApp()`(종료 아님 — 다마고치는 백그라운드 생존이 자연). 연출 중엔 스킵, 획득 연출이 떠 있으면 그것부터 닫는다. 웹은 no-op → `tests/routerBack.test.ts`.
- 문구는 `ui/copy.ts` 한 파일(→ `tests/rules.test.ts`).

## 6. Capacitor 통합

로컬 번들 셸(podoal과 반대 구성): `server.url` 없음, `appId`는 `capacitor.config.ts`에 고정(→ `tests/rules.test.ts`). 절차는 RELEASE.md.

- **OTA**(`platform/ota.ts` · `scripts/ota-release.mjs` · `ota/`): 부팅은 `initOta({ deferReady: true })`로 시작하고 부팅 끝에 `markOtaReady()`를 부른다. **이 짝이 빠지면 새 번들이 30초 뒤 전부 롤백된다**(`app.ts` 맨 위·맨 끝). `capacitor.config.ts`의 `updateUrl`·`statsUrl`·`channelUrl`은 빈 문자열로 둔다 — 기본값이 Capgo 클라우드로 향한다. 실패한 버전은 `levain:ota:bad`에 두고 다시 받지 않는다. 받는 조건(url 접두·checksum·판 목록 서명 `sig`)과 릴리스·롤백 절차 = RELEASE.md §8.
- **원격 빵 자산**(「완전 로컬」의 예외): 묶음 밖 변형의 GLB·썸네일은 `src/platform/remoteAssets.ts`만 알고, 처음 볼 때 같은 정적 호스트에서 받는다. 못 받으면 베이스 빵으로 돌아가고 실패는 조용히 삼킨다. GLB blob URL은 세션 동안 revoke하지 않는다(쇼케이스 캐시·컨텍스트 복구가 다시 읽는다).
- **AdMob**(`platform/ads.ts`): 초기화 순서 = UMP 동의(`requestConsentInfo` → 필요하면 `showConsentForm`) → `initialize`. `Capacitor.isPluginAvailable('AdMob')` 단독으로 판정하지 않는다(웹 스텁을 돌려준다).
- keystore는 신규 `D:\keys\levain`(podoal 키 재사용 금지). StatusBar는 `Style.Light`(`app.ts`, 베이지 위 어두운 아이콘 — 기본 흰 아이콘은 비가시).

## 7. 테스트 전략

vitest(`environment: 'node'` — sim에 DOM 불필요), `FakeClock`으로 시간을 완전 제어한다. 정적 규칙(레이어·시계·문구·appId 등)은 `tests/rules.test.ts`. 렌더·UI는 수동 QA(QA.md, 감사 하네스 `scripts/qa-shots.mjs`).
