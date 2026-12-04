# 재료 GLB 제작 정본 — 옛 three.js 경로

빵은 Blender 경로(`docs/BREADS.md`)로 옮겼지만 **재료는 아직 three.js 경로**(`scripts/ingredients/*.ts` + breadlab `?family=ingredient`)다. 이 문서는 빵의 옛 three.js 절(`BREADS.md` 「옛 절차」 · `scripts/breads/types.ts`)과의 차이분만 적는다. 빌더 계약 정본 = `scripts/ingredients/types.ts` 주석(코드 쓰기 전 필독). 예산 정본 = `scripts/lib/families.mjs` · 강제 `npm run check-budget`. 개수는 `public/ingredients/*.glb`와 `assets/prompts/ingredients/*.json`이 정본.

## 왜 3D인가

도감 카드 아트용이다. 그록 원본(`assets/ingredients/src/`)은 배경이 페일 세이지 단색이라 카드 표면(`#F2E6D3`) 위에 못 올린다. GLB에서 구운 투명 배경 썸네일이 유일한 길이고, 쇼케이스 감상은 공짜로 따라온다.

## 빵과 다른 것

- 빌더 `scripts/ingredients/<id>.ts`(`IngredientBuilder`) · 레퍼런스 `assets/ingredients/src/<id>[-2|-3].png`(형태·비율 정본, 색 정본은 `assets/prompts/ingredients/<id>.json`) · 공유 유틸은 `scripts/breads/lib.ts`를 `../breads/lib`로 그대로 쓴다. 파일명이 `breadlab`인 건 개명 비용(명령줄·핸드오프 깨짐) 때문이고 실제 축은 `?family=`다.
- 새 재료 흐름: 그록 3뷰 저장(프롬프트 = `assets/prompts/INGREDIENTS_PASTE*.md`) → 빌더 작성(메시 ≤2, 텍스처는 기본 0장) → `breadlab-shot.mjs "family=ingredient&id=<id>&compare=1|…"`로 검수 → `npm run ingredients:export -- <id>` → `check-budget` → `ingredients:thumbs` → `npm test` · `npm run build`. 명령 정본 = package.json.
- `src/sim/ingredients.ts`에 재료가 있어야 도감에 뜬다(호환성 행 ≥1 — 죽은 재료는 테스트가 막는다).
- 현행 정본은 빌더 `.ts`다. `assets/ingredients/specs/*.json`은 최초 조형 시점의 기록이라 이후 수리의 수치가 역전사되지 않았다. 「스펙 먼저, 코드는 전사」는 새 재료를 만들 때만 적용한다.
- 게이트는 넷이다(상세 `assets/ingredients/work/CRIB.md`): 런타임 파리티(`roundtrip=1`) · 예산 · mesh ≤2 · 64px 판독. img2threejs 스킬 단계는 강제가 아니다.

## 게이트 — 수치가 맞아도 화면이 맞는 건 아니다

- **전 각도를 본다.** `fig`·`beet`·`pumpkin`이 면이 뒤집힌 채 발행됐다. tri·KB·mesh·왕복·64px가 전부 통과했다(뒤집힌 셸은 수치가 정상이고 썸네일 각도에선 멀쩡). 런타임이 `FrontSide` 컬링이라 일부 각도에서 몸통이 사라지고 꼭지만 떠 보였다. 쇼케이스는 턴테이블이니 0/90/180/270을 전부 본다. `check-winding`이 이제 부호부피로 잡지만 뜬 파트·구멍은 사람 눈 몫이다.
- 재료도 빵과 같은 쇼케이스에서 같은 크기로 확대돼 감상된다(`breadShowcase.ts`의 `FIT_SIZE`가 패밀리를 안 가린다). 64px 썸네일만 보고 폴리곤을 아껴 각지게 만들지 마라(옛 조인 예산이 전체 화면에서 조잡했던 이유).

## 함정 — 빵 옛 절이 안 겪은 것만

- **군집이 다수다.** 한 빌더 안에서 rng 지터 트랜스폼으로 배치하고 공유 지면 y=0에 앉힌다. 파트를 따로 만들어 각각 지터하면 공유 링이 찢어진다.
- **얇은 파트에 빵 지터 진폭을 먹이지 마라.** 바늘잎·계피 스틱 벽의 실루엣이 뭉개진다. 파트별 amp 축소 또는 생략하고 `lib.ts`는 고치지 않는다(빵 GLB 바이트가 바뀐다).
- **hue → 머티리얼 버킷 매핑을 스펙 단계에서 확정한다.** 프롬프트 hex는 재료당 3~5개인데 머티리얼은 ≤2라, 구현 중에 발견하면 지오메트리를 다시 갈라야 한다. 큰 색 영역 2개면 순색 2개, 3개 이상이면 한 버킷에 작은 텍스처(≤256²)를 얹어 나머지를 평면 영역으로.
- **64px 판독이 필수다.** 안 읽히면 폴리곤이 아니라 실루엣을 단순화한다(인스턴스를 줄이고 하나를 키운다).
- **`git add -A` 금지.** `assets/ingredients/src/`의 그록 원본이 100MB를 넘는다. 경로 지정 스테이징.

## 앱 소비 계약

- 카드 아트 `recipes.ts`의 `ingredientArtOf(id)`: `/ingredients/thumbs/<id>.png` 우선, 404면 SVG 폴백. **폴백 파일을 지우지 않는다**(GLB 없는 재료가 빈 칸이 된다).
- 쇼케이스 `openShowcase(id, headline, large, { kind: 'ingredient' })`. **재료는 `spawnSteam()`을 타지 않는다** — 김은 갓 구운 빵의 신호라 생재료에 붙으면 거짓말이다.
