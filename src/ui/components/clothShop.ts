// 천 덮개 상점 (경제 싱크 · 2026-12-19) — 재료 탭 맨 아래 일곱 칸.
// 가진 천 = 탭 한 번에 바꿔 덮기 / 안 가진 천 = 견본을 크게 보는 모달 + 가져오기.
// 산 천은 바로 병에 덮인다(app.ts 구독) — 홈에 돌아가 걷는 순간이 첫 공개다.
import { CLOTH_IDS, CLOTH_PRICE } from '../../sim/constants';
import type { ClothId } from '../../sim';
import { CLOTH_LOOKS } from '../../render/cloth';
import { copy } from '../copy';
import type { GameApi } from '../gameApi';
import { openModal } from './modal';
import { toast } from './toast';
import { chipGrid, footerActions, footerText, gridDivider } from './recipeVisuals';

const span = (className: string, text?: string): HTMLSpanElement => {
  const s = document.createElement('span');
  s.className = className;
  if (text !== undefined) s.textContent = text;
  return s;
};

/** 위에서 본 병 입구 — 무늬는 CSS(main.css .cloth-swatch--*), 색은 셰이더와 같은 값 */
export function clothSwatch(id: ClothId, big = false): HTMLElement {
  const s = span(`cloth-swatch cloth-swatch--${id}${big ? ' is-big' : ''}`);
  const look = CLOTH_LOOKS[id];
  s.style.setProperty('--cb', look.base);
  s.style.setProperty('--ci', look.ink);
  s.style.setProperty('--cr', look.band);
  return s;
}

export function clothShopGrid(api: GameApi, onChange: () => void): HTMLElement {
  const grid = chipGrid();
  grid.classList.add('cloth-grid');
  const { owned, on } = api.cloth();
  // 모은 수 — 린넨은 처음부터 있다. 「더 모을 게 있다」를 머리 한 줄로(시각적 위니)
  const have = CLOTH_IDS.filter((id) => id === 'linen' || owned.includes(id)).length;
  grid.appendChild(gridDivider(copy.cloth.titleCount(have, CLOTH_IDS.length)));
  const flour = api.economy().flour;
  for (const id of CLOTH_IDS) {
    const has = id === 'linen' || owned.includes(id);
    const price = CLOTH_PRICE[id];
    const name = copy.cloth.names[id];
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip cloth-chip' + (on === id ? ' selected' : '') + (!has && flour < price ? ' chip--missing' : '');
    chip.setAttribute('aria-pressed', String(on === id));
    chip.dataset.cloth = id;
    const art = span('art');
    art.appendChild(clothSwatch(id));
    chip.append(art, span('chip-name', name), span('cloth-sub', on === id ? copy.cloth.wearing : has ? copy.cloth.owned : copy.cloth.price(price)));
    chip.addEventListener('click', () => {
      if (!has) {
        openClothBuy(api, id, onChange);
        return;
      }
      if (on !== id && api.wearCloth(id)) {
        toast(copy.cloth.worn(name));
        onChange();
      }
    });
    grid.appendChild(chip);
  }
  return grid;
}

function openClothBuy(api: GameApi, id: ClothId, onChange: () => void): void {
  const name = copy.cloth.names[id];
  const price = CLOTH_PRICE[id];
  const body = document.createElement('div');
  body.className = 'cloth-buy';
  body.append(clothSwatch(id, true), span('cloth-buy-note', copy.cloth.notes[id]), span('cloth-buy-hint', copy.cloth.hint));

  const footer = document.createElement('div');
  footer.className = 'modal-footer--stack';
  const flour = api.economy().flour;
  const btn = document.createElement('button');
  btn.type = 'button';
  // disabled 금지(교환소와 같은 원칙) — 눌러야 모자란 만큼을 말해 준다
  btn.className = 'btn btn-primary btn-slim' + (flour < price ? ' is-locked' : '');
  btn.textContent = copy.cloth.buy(price);
  footer.append(footerText(copy.economy.flourLabel(flour)), footerActions(btn));

  const handle = openModal(body, { title: name, footer });
  btn.addEventListener('click', () => {
    const more = price - api.economy().flour;
    if (more > 0) {
      toast(copy.cloth.notEnough(more));
      return;
    }
    if (!api.buyCloth(id)) return;
    handle.close();
    toast(copy.cloth.bought(name));
    onChange();
  });
}
