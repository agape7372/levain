// 토스트 — 짧은 안내 한 줄. 담백한 톤, 쌓임 최대 2개.
let container: HTMLElement | null = null;

// 자리 초과 시 즉시 제거하면 팝 아티팩트 — 퇴장 페이드를 태워서 내보낸다.
function evict(el: Element): void {
  if (el.classList.contains('evicting')) return;
  el.classList.add('evicting');
  el.classList.remove('show');
  setTimeout(() => el.remove(), 300);
}

export function toast(text: string, ms = 2600): void {
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    // 스크린리더 통지 — 컨테이너에 걸어야 자식 추가가 폴라이트하게 읽힌다 (2026-08-30 a11y)
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    document.getElementById('ui-root')?.appendChild(container);
  }
  const active = Array.from(container.children).filter((c) => !c.classList.contains('evicting'));
  // 같은 문구 연타(잠긴 단추를 여러 번) — 새로 쌓지 않고 떠 있는 것을 다시 세운다. 다른 안내가 밀려나지 않게
  const same = active.find((c) => c.textContent === text) as (HTMLElement & { _t?: number }) | undefined;
  if (same) {
    clearTimeout(same._t);
    same._t = window.setTimeout(() => {
      same.classList.remove('show');
      setTimeout(() => same.remove(), 300);
    }, ms);
    return;
  }
  for (let i = 0; i <= active.length - 2; i++) evict(active[i]);

  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  (el as HTMLElement & { _t?: number })._t = window.setTimeout(() => {
    if (el.classList.contains('evicting')) return;
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, ms);
}
