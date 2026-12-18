// 밥 주기 한 번에 줄지 — 고를 것이 하나뿐이고(1:1:1 · 냉장 준비 · 가루 선택 전) 배고플 때만.
// 아직 이를 때는 비율 창이 「지금 줄까요」 확인 단계를 겸한다(실수로 누른 이른 밥을 막는다).
import { FLOUR_STAGE, FRIDGE_STAGE, RATIOS } from '../sim/constants';
import type { FeedRatio, Phase } from '../sim';

export function feedOneTap(stage: number, phase: Phase): boolean {
  const ratios = (Object.keys(RATIOS) as FeedRatio[]).filter((r) => stage >= RATIOS[r].stage).length;
  const choices = ratios + (stage >= FRIDGE_STAGE ? 1 : 0);
  return choices === 1 && stage < FLOUR_STAGE && (phase === 'hungry' || phase === 'sour');
}
