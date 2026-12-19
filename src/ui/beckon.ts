// 보이지 않는 튜토리얼 — 처음 하는 사람의 눈길만 끄는 두 표시의 판정(순수). 글·화살표·덮개 없음.
//
// 「한 번도 안 떼어 둠」은 새 저장 필드 없이 기존 값에서 읽는다. 빵 굽기는 통(g)을 쓰고 통은 떼어내기로만
// 차므로, 통이 비어 있고 도감에 빵이 없으면 떼어 둔 적이 없다(굽기 없이 통이 줄 길이 없다).
// discard 레시피(팬케이크 등)는 통을 안 쓰므로 도감에 있어도 판정에 넣지 않는다.
import { RECIPES } from '../sim';
import type { CollectionEntry, Snapshot } from '../sim';

const BREADS = RECIPES.filter((r) => r.kind === 'bread');

/** 도감에 빵(변형 키 `base--ing-form` 포함)이 하나라도 있나 */
export const hasBakedBread = (collection: Record<string, CollectionEntry>): boolean => {
  const keys = Object.keys(collection);
  return BREADS.some((r) => keys.some((k) => k === r.id || k.startsWith(`${r.id}--`)));
};

/** 홈 항아리 손짓 — 지금 떼어 둘 수 있고, 통이 비었고, 빵을 구운 적도 없다 */
export const beckonJar = (
  snap: Pick<Snapshot, 'canSplit' | 'phase'>,
  pantryG: number,
  collection: Record<string, CollectionEntry>,
): boolean =>
  snap.canSplit && snap.phase !== 'dormant' && snap.phase !== 'moldy'
  && pantryG <= 0 && !hasBakedBread(collection);

/** 레시피 탭 점 — 통이 지금 열린 빵 중 가장 싼 것 이상이고, 아직 빵을 구운 적 없다 */
export const recipesDot = (
  houseStage: number,
  pantryG: number,
  collection: Record<string, CollectionEntry>,
): boolean => {
  const open = BREADS.filter((r) => r.stage <= houseStage);
  if (open.length === 0 || hasBakedBread(collection)) return false;
  return pantryG >= Math.min(...open.map((r) => r.cost));
};
