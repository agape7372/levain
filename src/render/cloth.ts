// 천 덮개 — 병 입구 린넨 디스크 1메시(고무줄 링은 프래그 반경 착색, draw call +1).
// 실물 관행: 밀폐 금기 — 천+고무줄이 표준. 콜드 스타트·오랜 부재 복귀에만 덮여 있고,
// 위로 플릭(또는 탭)으로 걷는 오프닝 리추얼. 걷힌 뒤 visible=false로 예산 반납.
import * as THREE from 'three';
import { JAR_RADIUS, JAR_HEIGHT } from './jar';
import type { ClothId } from '../sim';

const CLOTH_R = JAR_RADIUS + 0.25;
const OPEN_DUR = 0.6; // cubic-bezier(0.22,1,0.36,1) — 이징 3종의 '등장' 곡선 역재생 감각

const clothVert = /* glsl */ `
  uniform float uPuff;
  varying vec2 vUv;
  varying float vR;
  varying float vPuff;
  void main() {
    vUv = uv;
    vPuff = uPuff; // 프래그먼트엔 varying으로 — 같은 uniform을 두 셰이더가 쓰면 정밀도(highp · mediump)가 갈려 링크가 깨진다
    vR = length(position.xz);
    vec3 p = position;
    // 숨 — 병 입구 안쪽이 반죽 숨결 박자로 둥글게 부풀었다 가라앉는다(살아 있다 · 걷어 보라는 말 없는 손짓)
    float inR = clamp(vR / ${JAR_RADIUS.toFixed(2)}, 0.0, 1.0);
    p.y += uPuff * (1.0 - inR * inR);
    // 립 밖 처짐 — 반경이 병을 넘어서면 아래로 늘어진다
    float over = max(0.0, vR - ${JAR_RADIUS.toFixed(2)});
    p.y -= over * over * 1.6;
    // 잔주름 — 낮은 진폭, 격자 아니게 무리수 주파수
    p.y += 0.012 * sin(p.x * 9.3 + 1.7) * cos(p.z * 8.1 - 0.6);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const clothFrag = /* glsl */ `
  precision mediump float;
  uniform float uFade;
  // 무늬 — 프래그먼트에만 있는 uniform이라 정밀도 충돌이 없다(uPuff는 varying으로 넘긴 이유가 그것)
  uniform float uPattern;
  uniform vec3 uBase;
  uniform vec3 uInk;
  uniform vec3 uBand;
  varying vec2 vUv;
  varying float vR;
  varying float vPuff;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // 칸 가운데 0 · 가장자리 1 — 체크 · 줄무늬의 띠 재료
  float tri(float x) { return abs(fract(x) - 0.5) * 2.0; }
  void main() {
    // 직물 결 — 초고주파 저진폭 노이즈 (텍스처 fetch 0). 모든 무늬 밑에 깐다
    float weave = sin(vUv.x * 210.0) * sin(vUv.y * 214.0);
    vec3 cloth = uBase;
    if (uPattern < 0.5) {
      // 린넨
    } else if (uPattern < 1.5) {
      // 깅엄 체크 — 한 방향 띠는 중간색, 겹친 칸은 짙게
      float k = (smoothstep(0.42, 0.58, tri(vUv.x * 9.0)) + smoothstep(0.42, 0.58, tri(vUv.y * 9.0))) * 0.5;
      cloth = mix(uBase, uInk, k * 0.88);
    } else if (uPattern < 2.5) {
      // 줄무늬(티킹) — 굵은 띠 하나 + 가는 핀 줄 둘
      float t = tri(vUv.x * 7.0);
      float s = max(1.0 - smoothstep(0.14, 0.22, t), 0.7 * (1.0 - smoothstep(0.03, 0.07, abs(t - 0.62))));
      cloth = mix(uBase, uInk, s * 0.92);
    } else if (uPattern < 3.5) {
      // 쪽빛 — 홀치기 염색의 물결 고리(가운데서 퍼지는 옅은 테)
      vec2 q = vUv - 0.5;
      float a = atan(q.y, q.x);
      float m = smoothstep(0.55, 0.95, 0.5 + 0.5 * sin(length(q) * 62.0 + 0.9 * sin(a * 7.0)));
      cloth = mix(uBase, uInk, m * 0.6);
    } else if (uPattern < 4.5) {
      // 삼베 — 굵고 성긴 올. 올 사이 틈은 그늘, 올마다 굵기가 조금씩 다르다
      float wx = sin(vUv.x * 120.0);
      float wy = sin(vUv.y * 118.0);
      float slub = hash(floor(vUv * vec2(60.0, 59.0)));
      cloth = mix(uInk, uBase, 0.55 + 0.45 * wx * wy) * (0.95 + 0.07 * slub);
      cloth *= 1.0 - 0.12 * smoothstep(0.7, 0.95, abs(wx)) * smoothstep(0.7, 0.95, abs(wy));
    } else if (uPattern < 5.5) {
      // 꽃수 — 엇갈린 칸마다 다섯 잎 꽃 한 송이, 수놓은 실 결 + 노란 꽃술
      vec2 q = vUv * 6.0;
      q.x += 0.5 * step(1.0, mod(floor(q.y), 2.0));
      vec2 cell = floor(q);
      vec2 f = fract(q) - 0.5;
      float rnd = hash(cell);
      float r = length(f);
      float a = atan(f.y, f.x) + rnd * 6.283;
      float petal = (1.0 - smoothstep(0.16, 0.19, r - 0.07 * cos(5.0 * a))) * (0.86 + 0.14 * sin(a * 26.0));
      float core = 1.0 - smoothstep(0.035, 0.055, r);
      cloth = mix(uBase, uInk, petal * 0.9);
      cloth = mix(cloth, vec3(0.93, 0.78, 0.4), core);
    } else if (uPattern < 6.5) {
      // 조각보 — 줄마다 어긋난 조각 다섯 빛깔 + 바느질 솔기
      vec2 q = vUv * vec2(4.0, 5.0);
      q.x += hash(vec2(floor(q.y), 3.1)) * 0.9;
      vec2 cell = floor(q);
      vec2 f = fract(q);
      float h = hash(cell);
      vec3 pal = h < 0.2 ? uBase : h < 0.4 ? uInk : h < 0.6 ? vec3(0.91, 0.74, 0.72) : h < 0.8 ? vec3(0.87, 0.76, 0.48) : vec3(0.5, 0.57, 0.72);
      float seam = 1.0 - smoothstep(0.025, 0.06, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
      cloth = mix(pal, pal * 0.78, seam);
    } else if (uPattern < 7.5) {
      // 물방울 — 엇갈린 칸마다 동그란 점 하나
      vec2 q = vUv * 11.0;
      q.x += 0.5 * step(1.0, mod(floor(q.y), 2.0));
      float r = length(fract(q) - 0.5);
      cloth = mix(uBase, uInk, (1.0 - smoothstep(0.17, 0.2, r)) * 0.9);
    } else {
      // 와플 수건 — 도드라진 격자 올(밝게) + 오목한 칸(올 곁은 그늘, 가운데로 갈수록 풀린다)
      vec2 f = fract(vUv * 14.0);
      float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
      float ridge = 1.0 - smoothstep(0.05, 0.12, d);
      cloth = mix(uInk, uBase, ridge + (1.0 - ridge) * 0.55 * smoothstep(0.12, 0.5, d));
    }
    cloth *= 0.97 + 0.03 * weave;
    // 고무줄 — 병 립 반경 부근 밴드 (같은 메시, 프래그 착색). 색은 무늬마다(린넨 = 테라코타 #C4784A)
    float band = smoothstep(0.035, 0.012, abs(vR - ${(JAR_RADIUS + 0.02).toFixed(2)}));
    vec3 col = mix(cloth, uBand, band * 0.9);
    // 가장자리 살짝 어둡게 — 천의 두께 암시
    float edge = smoothstep(${CLOTH_R.toFixed(2)}, ${(CLOTH_R - 0.06).toFixed(2)}, vR);
    col *= 0.9 + 0.1 * edge;
    // 숨 음영 — 천은 조명을 받지 않으니 부풂을 빛으로 말한다: 꼭대기 밝게, 고무줄 안쪽 둘레 살짝 그늘
    float r2 = clamp(vR / ${JAR_RADIUS.toFixed(2)}, 0.0, 1.0);
    r2 *= r2;
    col *= 1.0 + vPuff * (3.2 * (1.0 - r2) - 2.4 * smoothstep(0.55, 0.95, r2) * (1.0 - band));
    gl_FragColor = vec4(col, uFade);
  }
`;

/** 무늬마다 색 셋 — 바탕 · 무늬 · 고무줄. 상점 견본(CSS)도 같은 값을 쓴다 */
export interface ClothLook { pattern: number; base: string; ink: string; band: string }
export const CLOTH_LOOKS: Record<ClothId, ClothLook> = {
  linen: { pattern: 0, base: '#F3EDE2', ink: '#E6DCCB', band: '#C4784A' },
  gingham: { pattern: 1, base: '#F6F0E6', ink: '#C0503E', band: '#8A6A48' },
  stripe: { pattern: 2, base: '#F2EBDD', ink: '#3F5574', band: '#C4784A' },
  indigo: { pattern: 3, base: '#2F4A78', ink: '#A9BBD6', band: '#E9E1D2' },
  hemp: { pattern: 4, base: '#DCCBA6', ink: '#B29E75', band: '#6F5A3C' },
  flower: { pattern: 5, base: '#F4EEE3', ink: '#D9776F', band: '#7A9A6A' },
  bojagi: { pattern: 6, base: '#F1E6CF', ink: '#7FA898', band: '#B5533C' },
  dot: { pattern: 7, base: '#F3ECDF', ink: '#7E9A82', band: '#C4784A' },
  waffle: { pattern: 8, base: '#F3EDE2', ink: '#DCCFB8', band: '#8A6A48' },
};

/**
 * '#RRGGBB' → 0..1 그대로. THREE.Color를 안 쓰는 이유: 색 관리가 sRGB→선형으로 바꿔 놓는데,
 * 이 셰이더는 gl_FragColor에 값을 그대로 써서(옛 린넨 상수와 같은 방식) 어둡게 나온다.
 */
function hexInto(v: THREE.Vector3, hex: string): void {
  const n = parseInt(hex.slice(1), 16);
  v.set(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** 천 가운데 부풂(월드 y) — 반죽 숨결 진폭에 비례(휴면처럼 숨이 작으면 거의 정지), 들숨은 빠르고 날숨은 느리게 */
export function clothPuff(t: number, amp: number, period: number, phase: number): number {
  const s = 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / period + phase);
  return Math.min(0.05, 0.9 * amp) * s * s;
}

export class Cloth {
  readonly mesh: THREE.Mesh;
  /** 덮여 있어 반죽 조작이 막히는가 */
  covering = false;
  private mat: THREE.ShaderMaterial;
  private openT0 = -1;
  private onOpened: (() => void) | null = null;

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: clothVert,
      fragmentShader: clothFrag,
      uniforms: {
        uFade: { value: 1 }, uPuff: { value: 0 },
        uPattern: { value: 0 }, uBase: { value: new THREE.Vector3() }, uInk: { value: new THREE.Vector3() }, uBand: { value: new THREE.Vector3() },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    // 지오메트리를 로컬 XZ 평면으로 베이크 — CircleGeometry는 XY 평면이라 메시 회전으로 눕히면
    // 셰이더의 vR(length(position.xz))·처짐(p.y)이 엉뚱한 축을 본다 (고무줄이 줄무늬가 되는 버그)
    const geo = new THREE.CircleGeometry(CLOTH_R, 48);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.y = JAR_HEIGHT + 0.06;
    this.mesh.renderOrder = 4; // 유리 앞면(3)보다 위
    this.mesh.visible = false;
    this.setLook('linen');
  }

  /** 무늬 바꾸기 — 셰이더 재컴파일 없이 uniform만 */
  setLook(id: ClothId): void {
    const look = CLOTH_LOOKS[id];
    const u = this.mat.uniforms;
    u.uPattern.value = look.pattern;
    hexInto(u.uBase.value as THREE.Vector3, look.base);
    hexInto(u.uInk.value as THREE.Vector3, look.ink);
    hexInto(u.uBand.value as THREE.Vector3, look.band);
  }

  /** 덮기 — 콜드 스타트·오랜 부재 복귀 */
  cover(): void {
    this.covering = true;
    this.openT0 = -1;
    this.mesh.visible = true;
    this.mesh.position.set(0, JAR_HEIGHT + 0.06, 0);
    this.mesh.rotation.set(0, 0, 0);
    this.mesh.scale.setScalar(1);
    this.mat.uniforms.uFade.value = 1;
  }

  /** 걷기 시작 — 완료 시 콜백 (사락 사운드·밀가루 모트는 호출자 배선) */
  open(onOpened?: () => void): void {
    if (!this.covering || this.openT0 >= 0) return;
    this.covering = false; // 조작 차단은 즉시 해제 — 연출이 입력을 막지 않는다 (game-feel)
    this.onOpened = onOpened ?? null;
    this.openT0 = -2; // tick이 첫 프레임에 t0을 채운다
  }

  /** 걷는 중이면 즉시 끝낸다 — 쇼케이스가 천을 숨겨 tick이 멈춘 채 돌아오는 경우 (콜백 유실 방지) */
  finishOpen(): void {
    if (this.openT0 === -1) return;
    this.mesh.visible = false;
    this.openT0 = -1;
    const cb = this.onOpened;
    this.onOpened = null;
    cb?.();
  }

  /** 프레임 구동 — SceneHost loop에서 호출. breath = 반죽 숨결(진폭 · 주기 · 위상), 움직임 줄이기면 진폭 0 */
  tick(t: number, breath?: { amp: number; period: number; phase: number }): void {
    this.mat.uniforms.uPuff.value = this.covering && breath ? clothPuff(t, breath.amp, breath.period, breath.phase) : 0;
    if (this.openT0 === -1) {
      // 자기 치유 — 걷힘 완료 후엔 어떤 경로로도 유령 메시가 남지 않게
      if (!this.covering && this.mesh.visible) this.mesh.visible = false;
      return;
    }
    if (!this.mesh.visible) return;
    if (this.openT0 === -2) this.openT0 = t;
    const u = Math.min(1, (t - this.openT0) / OPEN_DUR);
    // cubic-bezier(0.22,1,0.36,1) 근사 — easeOutQuint 계열
    const e = 1 - Math.pow(1 - u, 4);
    // 위로 들리며 오른쪽으로 걷힌다 + 살짝 말리는 회전
    this.mesh.position.y = JAR_HEIGHT + 0.06 + 1.1 * e;
    this.mesh.position.x = 0.9 * e;
    this.mesh.rotation.z = -0.7 * e;
    this.mesh.scale.setScalar(1 - 0.25 * e);
    this.mat.uniforms.uFade.value = 1 - Math.pow(u, 2);
    if (u >= 1) {
      this.mesh.visible = false;
      this.openT0 = -1;
      const cb = this.onOpened;
      this.onOpened = null;
      cb?.();
    }
  }
}
