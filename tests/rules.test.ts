// 규칙 잠금 — CLAUDE.md 에 산문으로 있던 불변 규칙을 기계로 지킨다. 실패 메시지가 곧 규칙 설명이다.
// 규칙을 바꿔야 하면 여기 허용 목록을 고치고 이유를 주석으로 남긴다(산문 문서를 늘리지 않는다).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { advance, applyAction, initialState, reanchor } from '../src/sim';
import type { SimState } from '../src/sim';
import { FakeClock } from '../src/platform/clock';
import { createGameStore } from '../src/store/gameStore';
import { emptyInventory, emptyLots, SCHEMA_VERSION, type SaveEnvelope } from '../src/store/persistence';
import { emptyEconomy } from '../src/store/economy';

const ROOT = resolve(__dirname, '..');
const rel = (p: string): string => relative(ROOT, p).split(sep).join('/');
// 한 번만 읽는다 — 문서 절 검사가 파일마다 문서 수만큼 다시 읽어 부하 때 30초를 넘겼다
const SOURCE = new Map<string, string>();
const read = (p: string): string => {
  let s = SOURCE.get(p);
  if (s === undefined) SOURCE.set(p, (s = readFileSync(join(ROOT, p), 'utf8')));
  return s;
};

function filesUnder(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (exts.some((e) => p.endsWith(e))) out.push(rel(p));
    }
  };
  walk(join(ROOT, dir));
  return out.sort();
}
const SRC_TS = filesUnder('src', ['.ts']);

/** 주석을 뺀 코드 — 규칙 문자열은 주석에 흔히 적혀 있어서 그대로 grep 하면 거짓 양성이 난다 */
function codeOnly(src: string): string {
  const sc = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, src);
  let out = '';
  for (let k = sc.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = sc.scan()) {
    if (k === ts.SyntaxKind.SingleLineCommentTrivia || k === ts.SyntaxKind.MultiLineCommentTrivia) continue;
    out += sc.getTokenText();
  }
  return out;
}

const STRING_KINDS = new Set([
  ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
]);
function stringLiterals(file: string): Array<{ line: number; text: string }> {
  const sf = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const out: Array<{ line: number; text: string }> = [];
  const visit = (n: ts.Node): void => {
    if (STRING_KINDS.has(n.kind)) {
      out.push({ line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, text: (n as ts.LiteralLikeNode).text });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function importSpecs(file: string): string[] {
  return ts.preProcessFile(read(file), true, true).importedFiles.map((f) => f.fileName);
}

/** src 바로 아래 층 이름 — 파일이면 root */
const layerOf = (p: string): string => {
  const parts = p.split('/');
  return parts.length > 2 ? parts[1] : 'root';
};

describe('sim 은 순수 (규칙 1)', () => {
  const sim = SRC_TS.filter((f) => f.startsWith('src/sim/'));
  it('sim 은 sim 안의 파일만 import 한다 — three·DOM·Capacitor·store·render·ui·platform 금지', () => {
    const bad = sim.flatMap((f) => importSpecs(f).filter((s) => !s.startsWith('./')).map((s) => `${f} → ${s}`));
    expect(bad, 'sim 은 순수 — 시간은 now 인자로, 플랫폼은 store/platform 이 주입한다').toEqual([]);
  });
  it('sim·store 는 시계를 스스로 읽지 않는다 — now 인자(sim) · Clock 주입(store)만', () => {
    const clockCall = /\bDate\.now\s*\(|\bperformance\.now\s*\(|\bnew Date\s*\(\s*\)|\brequestAnimationFrame\b/;
    // sim 은 난수도 금지(결정론 — 재정박이 간격을 보존해야 시계 조작이 안 먹는다). store 의 난수(배송 재료 고르기)는 허용
    const bad = SRC_TS.filter((f) => /^src\/(sim|store)\//.test(f)).filter((f) => {
      const code = codeOnly(read(f));
      return clockCall.test(code) || (f.startsWith('src/sim/') && /\bMath\.random\s*\(/.test(code));
    });
    expect(bad, '게임 시간은 벽시계 now 하나 — rAF·프레임 델타·직접 시계 호출 금지 (규칙 1·2)').toEqual([]);
  });
});

describe('층 의존 방향', () => {
  // 지금 실측 그래프를 잠근다. 새 방향이 필요하면 여기에 더하고 이유를 적는다.
  const ALLOWED = [
    'audio → root', 'audio → sim',
    'platform → root',                      // ota 가 version.ts 의 APP_VERSION 을 읽는다
    'platform → sim', 'platform → ui',      // notifications 가 copy.ts 문구를 읽는다
    'platform → store',                     // saveTransfer 가 SaveEnvelope 타입만 읽는다
    'root → styles',                        // main.ts 가 CSS 를 불러온다
    'render → root', 'render → sim',
    'root → audio', 'root → platform', 'root → render', 'root → sim', 'root → store', 'root → ui',
    'store → platform', 'store → sim',
    'ui → audio', 'ui → platform', 'ui → render', 'ui → root', 'ui → sim', 'ui → store',
  ];
  it('src 층 사이 import 가 허용 목록 안이다(sim 은 아무것도, store 는 ui·render 를 모른다)', () => {
    const edges = new Set<string>();
    for (const f of SRC_TS) {
      for (const s of importSpecs(f)) {
        if (!s.startsWith('.')) continue;
        const abs = resolve(join(ROOT, dirname(f)), s);
        const target = existsSync(abs) && statSync(abs).isDirectory() ? `${rel(abs)}/index.ts` : rel(abs);
        if (!target.startsWith('src/')) continue;
        const a = layerOf(f);
        const b = layerOf(target);
        if (a !== b) edges.add(`${a} → ${b}`);
      }
    }
    const extra = [...edges].filter((e) => !ALLOWED.includes(e)).sort();
    expect(extra, '새 층 의존 — 의도라면 ALLOWED 에 더하고 이유를 적는다').toEqual([]);
  });
});

describe('시계 역행 재정박은 모든 타임스탬프를 옮긴다 (규칙 4)', () => {
  const T0 = 1_700_000_000_000;
  const H = 3_600_000;
  const DELTA = 3 * 24 * H;
  const isTsKey = (k: string): boolean => /At$/.test(k) || k === 'at';

  /** 타임스탬프 잎을 경로와 함께 모은다. 배열 원소는 부모 키를 물려받는다 */
  function leaves(v: unknown, path = '', key = ''): Array<{ path: string; ts: boolean; value: unknown }> {
    if (Array.isArray(v)) return v.flatMap((x, i) => leaves(x, `${path}[${i}]`, key));
    if (v !== null && typeof v === 'object') {
      return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k, k));
    }
    return [{ path, ts: isTsKey(key), value: v }];
  }

  /** 실제 액션으로 nullable 타임스탬프까지 채운 상태 — 새 필드가 액션으로 채워지면 자동으로 검사 대상이 된다 */
  function populated(): SimState {
    let s: SimState = { ...initialState(T0 - 60 * 24 * H), lastFedAt: T0, lastSimulatedAt: T0, locAnchorAt: T0, maturity: 500 };
    const act = (a: Parameters<typeof applyAction>[1], t: number): void => { s = applyAction(advance(s, t), a, t).state; };
    act({ type: 'feed', ratio: '1:1:1' }, T0 + 7 * H);
    act({ type: 'makeFlake' }, T0 + 8 * H);
    act({ type: 'bakeDiscard', recipeId: 'pancake', houseStage: 9 }, T0 + 9 * H);
    act({ type: 'setLocation', to: 'window' }, T0 + 10 * H);
    return advance(s, T0 + 11 * H);
  }

  it('fixture 가 모든 타임스탬프 필드를 채운다(null 로 남으면 검사가 빈다 — populated() 에 액션을 더한다)', () => {
    const nullTs = leaves(populated()).filter((l) => l.value === null || l.value === undefined)
      .map((l) => l.path).filter((p) => /At$|\bat$/.test(p) || /flake$/.test(p));
    expect(nullTs).toEqual([]);
  });

  it('sim.reanchor: 타임스탬프 잎은 전부 −delta, 나머지 잎은 그대로', () => {
    const s = populated();
    const before = leaves(s);
    const after = new Map(leaves(reanchor(s, DELTA)).map((l) => [l.path, l.value]));
    expect([...after.keys()].sort()).toEqual(before.map((l) => l.path).sort());
    for (const l of before) {
      const want = l.ts && typeof l.value === 'number' ? l.value - DELTA : l.value;
      expect(after.get(l.path), `${l.path} — 새 타임스탬프 필드는 advance.reanchor 에 더한다`).toBe(want);
    }
  });

  it('store 역행: 전 starter + 전역 도감 + 광고 원장이 같은 delta 로 (savedAt 은 저장 시점 기록이라 제외)', () => {
    const sim = populated();
    const now = sim.lastSimulatedAt;
    const env: SaveEnvelope = {
      schemaVersion: SCHEMA_VERSION,
      savedAt: now,
      starters: [
        { id: 's1', name: null, ordinal: 1, sim },
        { id: 's2', name: null, ordinal: 2, sim: initialState(now - 5 * H) },
      ],
      activeStarterId: 's1',
      nextStarterOrdinal: 3,
      shared: {
        collection: { pancake: { bestGrade: null, count: 1, firstAt: now - 2 * H } },
        inventory: emptyInventory(), economy: emptyEconomy(), pantry: 0,
        ads: [{ slot: 'delivery', at: now - H }], pantryLots: emptyLots(),
      },
      settings: { muted: true, haptics: false, notifyEnabled: false, notifyPeak: false, notifySour: false, notifyStage: false, notifyFirstWeek: false, quietStartH: 22, quietEndH: 8 },
      flags: { onboarded: true, pendingBake: null, retapHints: 0 },
    };
    const clock = new FakeClock(now - DELTA);
    const store = createGameStore({ clock, storage: { loadRaw: () => null, saveRaw: () => true, mirror: () => {}, loadMirror: async () => null } }, env);
    store.tick();
    const after = new Map(leaves(store.getEnvelope()).map((l) => [l.path, l.value]));
    for (const l of leaves(env)) {
      if (!l.ts || typeof l.value !== 'number' || l.path === 'savedAt') continue;
      expect(after.get(l.path), `${l.path} — gameStore.advanceTo 재정박 목록에 더한다`).toBe(l.value - DELTA);
    }
    store.stopTicking();
  });
});

describe('문구는 copy.ts 한 파일 (규칙 6) · 무캐릭터 (규칙 7)', () => {
  // 화면 문구 층만 본다. render 의 GLSL 주석·개발 경고, sim/ingredients.ts 의 재료 이름 데이터는 문구가 아니다.
  const UI_LAYER = SRC_TS.filter((f) => /^src\/(ui|store|platform)\/|^src\/(app|main)\.ts$/.test(f) && f !== 'src/ui/copy.ts');
  it('copy.ts 밖 화면 층에 한글 문자열 리터럴이 없다', () => {
    const bad = UI_LAYER.flatMap((f) => stringLiterals(f).filter((s) => /[가-힣]/.test(s.text)).map((s) => `${f}:${s.line} ${s.text}`));
    expect(bad, '화면 문구는 src/ui/copy.ts 에 키로 둔다').toEqual([]);
  });
  it('문구·스타일에 하트·별·이모지가 없다 — 연출은 다이제틱(밀가루·기포·김)만', () => {
    const pict = /[♥❤★☆⭐]|\p{Extended_Pictographic}/u;
    const inCopy = stringLiterals('src/ui/copy.ts').filter((s) => pict.test(s.text)).map((s) => `copy.ts:${s.line} ${s.text}`);
    const inCss = filesUnder('src', ['.css']).filter((f) => pict.test(read(f).replace(/\/\*[\s\S]*?\*\//g, '')));
    expect([...inCopy, ...inCss]).toEqual([]);
  });
});

describe('그 밖의 고정 규칙', () => {
  it('모달은 중앙 팝업 — 바닥 시트 금지 (규칙 5)', () => {
    const bad = filesUnder('src', ['.ts', '.css']).filter((f) => /bottom[-_ ]?sheet/i.test(codeOnly(read(f))));
    expect(bad).toEqual([]);
  });

  it('밸런스 수치는 src/sim/constants.ts — sim·store 에 N*HOUR·N*DAY 리터럴 금지 (규칙 9)', () => {
    // 허용: 상수가 아니라 정의인 것만. 늘리지 말고 constants.ts 로 옮긴다.
    const ALLOW: Record<string, number> = {
      'src/sim/derive.ts': 1,       // 2 * DAY — 「둘째 날」의 정의(가짜 부풀기 창)
      'src/store/gameStore.ts': 1,  // 40 * DAY — 개발자 치트의 나이 주입
    };
    const re = /\b\d+(?:\.\d+)?\s*\*\s*(?:HOUR|DAY)\b/g;
    const counts: Record<string, number> = {};
    for (const f of SRC_TS.filter((x) => /^src\/(sim|store)\//.test(x) && x !== 'src/sim/constants.ts')) {
      const n = (codeOnly(read(f)).match(re) ?? []).length;
      if (n) counts[f] = n;
    }
    expect(counts).toEqual(ALLOW);
  });

  // 2026-12-05 제거 실험: 18판 중 5판이 import 쉼표 뒤 공백을 빠뜨렸다(조건 무관) — 산문 대신 여기서 잡는다
  it('import · export 목록은 쉼표 뒤에 공백을 둔다', () => {
    const files = [...SRC_TS, ...filesUnder('tests', ['.ts'])];
    const bad = files.flatMap((f) => [...read(f).matchAll(/^(?:import|export)\s+(?:type\s+)?\{([^}]*)\}/gm)]
      .filter((m) => /,(?=\S)/.test(m[1])).map((m) => `${f}: ${m[0].slice(0, 60)}`));
    expect(bad).toEqual([]);
  });

  it('appId 는 Play 등록 후 변경 불가 (규칙 10) — 바꾸려면 사용자 확정부터', () => {
    expect(read('capacitor.config.ts')).toMatch(/appId:\s*'com\.zaballgam\.levain'/);
    expect(read('android/app/build.gradle')).toMatch(/applicationId\s+"com\.zaballgam\.levain"/);
  });

  it('코드가 인용하는 문서 절이 실제로 있다(문서가 있을 때만)', () => {
    const DOCS = ['GDD', 'VISUAL', 'ARCHITECTURE', 'QA', 'RELEASE'] as const;
    const files = [...SRC_TS, ...filesUnder('tests', ['.ts']), ...filesUnder('scripts', ['.mjs', '.ts'])];
    const missing: string[] = [];
    for (const d of DOCS) {
      const path = `docs/${d}.md`;
      if (!existsSync(join(ROOT, path))) continue;
      const sections = new Set([...read(path).matchAll(/^#{1,6}\s+§?(\d+(?:-\d+)*)(?![\d-])/gm)].map((m) => m[1]));
      const re = new RegExp(`${d}(?:\\.md)?[^§\\n]{0,12}§(\\d+(?:-\\d+)*)`, 'g');
      for (const f of files) {
        for (const m of read(f).matchAll(re)) {
          if (!sections.has(m[1])) missing.push(`${f} → ${d} §${m[1]}`);
        }
      }
    }
    expect([...new Set(missing)].sort(), '문서 절을 지웠거나 번호를 바꿨다 — 제목을 되살리거나 인용을 고친다').toEqual([]);
  });
});
