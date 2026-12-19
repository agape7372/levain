// 관찰 카드 — 정보 + 그 정보에 대한 응답 **1개**(말려두기)까지 (GDD §5, 개정 2026-08-25).
// 상태 문구 탭으로 진입. ★조작 1개 상한: 여기를 액션 서랍으로 만들지 말 것.
// 말려두기가 여기 있는 이유 = 이 카드가 "잃을 수도 있다"를 말하는 유일한 화면이고,
// 말려두기는 그에 대한 유일한 응답이기 때문이다. 다른 액션은 자기 자리를 따로 찾을 것.
import { copy } from '../copy';
import { afterText, agoText, floatText, inPeakBand, peakRangeText, seasonRow } from '../format';
import { confirmModal, openModal } from './modal';
import { FLAKE_COST_G, FLAKE_STAGE, SEED_G } from '../../sim';
import type { GameApi } from '../gameApi';
import type { Snapshot } from '../../sim';

/** 이 세션에서 카드를 연 횟수 — 저장하지 않는다(다시 켜면 처음 줄부터) */
let opens = 0;

/** 들여다본 한 줄의 갈래 — 표면 진단(곰팡이 · 반점 · 막)이 있으면 없다: 「매끈해요」가 「반점이 생겼어요」 아래 뜨던 모순(F6 실측) */
export function noteKind(
  s: Pick<Snapshot, 'phase' | 'peakAt' | 'peakEndAt' | 'moldStage' | 'kahm'>, now: number,
): 'rising' | 'peak' | 'falling' | 'sleepy' | null {
  if (s.phase === 'moldy' || s.moldStage !== 'none' || s.kahm) return null;
  if (s.phase === 'dormant' || s.phase === 'sour') return 'sleepy';
  if (s.phase === 'hungry') return 'falling';
  if (now < s.peakAt) return 'rising';
  return now < s.peakEndAt ? 'peak' : 'falling';
}

/** 함께한 날 기념 — 태어난 날 = 1일째. 7 · 30 · 50 · 100 · 200 · 300일, 그 뒤 해마다. 연속 기록이 아니라 끊겨도 잃는 게 없다 */
export function milestoneDay(bornAt: number, now: number): number | null {
  const d = Math.floor((now - bornAt) / 86_400_000) + 1;
  return [7, 30, 50, 100, 200, 300].includes(d) || (d >= 365 && d % 365 === 0) ? d : null;
}

/** 이 날이 드문 장면의 날인가 — 날짜 해시로 대략 일곱에 하나(되풀이해 열어도 바뀌지 않는다) */
export function rareDay(day: number): boolean {
  return (Math.imul(day, 2654435761) >>> 0) % 7 === 0;
}

/** n번째(0부터) 열기의 한 줄 — 하루마다 시작 줄이 바뀌고, 다 보면 끝 줄. 활발한 드문 날의 첫 열기는 드문 장면 */
export function noteLine(kind: NonNullable<ReturnType<typeof noteKind>>, n: number, now: number): string {
  const pool = copy.observe.notes[kind];
  const day = Math.floor(now / 86_400_000);
  if (n === 0 && (kind === 'rising' || kind === 'peak') && rareDay(day)) {
    return copy.observe.notesRare[day % copy.observe.notesRare.length];
  }
  // 다 본 다음 한 칸은 계절 — 끝까지 들여다본 사람 몫(12~2월 겨울 · 3~5 봄 · 6~8 여름 · 9~11 가을)
  if (n === pool.length) return copy.observe.notesSeason[Math.floor(((new Date(now).getMonth() + 1) % 12) / 3)];
  if (n > pool.length) return copy.observe.notesEnd;
  return pool[(day + n) % pool.length];
}

export function openObserveCard(api: GameApi): void {
  const snap = api.getSnapshot();
  const now = api.now();

  const wrap = document.createElement('div');
  wrap.className = 'observe-rows';

  const label = copy.observe.rows;
  const rows: Array<[string, string]> = [
    [label.smell, copy.smell[snap.smell]],
    [label.lastFed, copy.observe.lastFed(agoText(api.lastFedAt(), now))],
  ];
  if (snap.phase === 'active') {
    // 피크는 구간 — 단정 대신 범위 (§19-1). 구간 안이면 "한창때"
    if (now < snap.peakAt) {
      rows.push([label.rise, peakRangeText(snap.peakAt, snap.peakEndAt, now)]);
    } else if (inPeakBand(snap, now)) {
      rows.push([label.rise, copy.observe.peakNow]);
    }
    // 띄워보기 (2026-09-05) — 레시피 상태 줄에서 이리로 옮겨왔다. 물에 뜨는지는 **르방의** 상태라
    // 르방을 말하는 카드에서 말한다(빵은 통에서 나간다 — GDD §6-2 개정).
    // ★정보 행이지 버튼이 아니다: 이 카드의 조작은 말려두기 하나뿐이다(GDD §5 "조작 1개 상한").
    // 「떼어 두기 좋아요」는 실제로 뗄 수 있을 때만 — 항아리가 「아직」이라는데 이 줄이 떼라고 하던 모순(감사 T8-03)
    // 빵이 안 열린 집(첫 빵 단계 전)도 떼기를 권하지 않는다 — 홈 머리 줄과 같은 기준(splitAdvised, A3-07)
    // 권하는 때도 홈 둘째 줄과 같은 피크 밴드다(format.splitNow, M2)
    rows.push([copy.observe.floatTest, floatText(snap, now, api.houseStage())]);
    rows.push([label.nextFeed, copy.observe.nextFeed(afterText(snap.nextFeedAt, now))]);
  }

  // 진단 행 — 곰팡이로 오판하기 쉬운 상태들을 구분해 준다 (실사육의 오판 1순위)
  if (snap.phase !== 'moldy') {
    if (snap.moldStage === 'spot') rows.push([label.surface, copy.diagnosis.moldSpot]);
    else if (snap.moldStage === 'spread') rows.push([label.surface, copy.diagnosis.moldSpread]);
    else if (snap.kahm) rows.push([label.surface, copy.diagnosis.kahm]);
    else if (snap.phase === 'dormant' && snap.dormancy >= 1) rows.push([label.surface, copy.diagnosis.greySurface]);
    if (snap.moldStage === 'spot' || snap.moldStage === 'spread') {
      rows.push([label.caution, copy.diagnosis.moldDeadline(afterText(snap.moldDeadAt, now))]);
    }
  }

  const flakeAt = api.flakeMadeAt();
  if (flakeAt !== null) rows.push([label.flake, copy.flake.hasOne(agoText(flakeAt, now))]);
  rows.push([label.mass, copy.observe.massG(snap.mass)]);

  // 첫 주의 두 고비를 그 자리에서 말한다 — 둘째 날 크게 부풀었다 꺼지는 것, 잠잠기에 부피가 주는 것은
  // 설명이 없으면 퇴보로 읽힌다(감사 T8-06). STAGE_FILL_FACTOR가 부피를 줄이는 단계가 1(잠잠기)이다.
  // 두 안심 행 모두 활발 · 배고픔이고 곰팡이 기미가 없을 때만(format.seasonRow, B-H1 · H1)
  if (snap.phase !== 'moldy') {
    const season = seasonRow(snap);
    if (season) rows.push([label.season, copy.stage[season]]);
    // 다음 단계까지 — 며칠 뒤의 목표가 화면 어디에도 없었다
    const next = snap.nextStage;
    if (next) {
      rows.push([label.nextStage, copy.observe.nextStage(copy.stage.names[snap.stage + 1], next.feeds, next.days)]);
    }
  }

  for (const [k, v] of rows) {
    const row = document.createElement('div');
    row.className = 'row';
    const kEl = document.createElement('span');
    kEl.className = 'k';
    kEl.textContent = k;
    const vEl = document.createElement('span');
    vEl.className = 'v';
    vEl.textContent = v;
    row.append(kEl, vEl);
    wrap.appendChild(row);
  }

  const kind = noteKind(snap, now);
  if (kind) {
    const note = document.createElement('p');
    note.className = 'observe-note';
    // 기념일엔 이 세션 첫 들여다보기가 그 한 줄(드문 장면보다 먼저)
    const ms = opens === 0 ? milestoneDay(api.bornAt(), now) : null;
    note.textContent = ms !== null ? copy.observe.milestone(ms, api.labelText()) : noteLine(kind, opens, now);
    opens++;
    wrap.appendChild(note);
  }

  // 말려두기 — 3단계 전엔 행 자체가 없다(초반 카드는 개정 전과 동일).
  // 게이트는 홈에 있던 것과 **같은 쌍**이다: 노출만 옮기고 비활성 조건을 빠뜨리면
  // 휴면·곰팡이에서 늘 눌리는데 조용히 아무 일도 안 하는 버튼이 된다(flakeBlocked를 아무도 안 읽는다).
  let actions: HTMLDivElement | null = null;
  if (snap.stage >= FLAKE_STAGE) {
    actions = document.createElement('div');
    actions.className = 'modal-actions observe-actions';
    const flakeBtn = document.createElement('button');
    flakeBtn.className = 'btn btn-ghost';
    flakeBtn.textContent = copy.flake.action;
    // 2026-09-03: disabled → is-locked (항아리·냉장·교환소와 같은 결함 4번째).
    // :disabled면 클릭이 아예 안 떠서 "왜 안 눌리는지"를 말할 길이 없다 — 잠긴 채로 눌러
    // makeFlake를 그대로 보내면 store의 flakeBlocked 이벤트가 사유 토스트를 띄운다(app.ts).
    const flakeLocked = snap.phase !== 'active' || snap.mass < SEED_G + FLAKE_COST_G;
    flakeBtn.classList.toggle('is-locked', flakeLocked);
    flakeBtn.setAttribute('aria-disabled', String(flakeLocked));
    flakeBtn.addEventListener('click', () => {
      if (flakeLocked) {
        api.dispatch({ type: 'makeFlake' }); // 카드는 열어 둔다 — 토스트가 이유를 말한다
        return;
      }
      handle.close(); // 모달 위 모달 금지 — 닫고 나서 확인 (recipes.ts 굽기 흐름과 같은 순서)
      confirmModal({
        body: copy.flake.confirm,
        confirmLabel: copy.flake.action,
        cancelLabel: copy.common.later,
        onConfirm: () => void api.dispatch({ type: 'makeFlake' }),
      });
    });
    actions.appendChild(flakeBtn);
  }

  const handle = openModal(wrap, { title: copy.actions.observe });
  if (actions) wrap.appendChild(actions);
}
