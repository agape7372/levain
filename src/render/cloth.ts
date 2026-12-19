// 천 덮개 — 병 입구 린넨 디스크 1메시(고무줄 링은 프래그 반경 착색, draw call +1).
// 실물 관행: 밀폐 금기 — 천+고무줄이 표준. 콜드 스타트·오랜 부재 복귀에만 덮여 있고,
// 위로 플릭(또는 탭)으로 걷는 오프닝 리추얼. 걷힌 뒤 visible=false로 예산 반납.
import * as THREE from 'three';
import { JAR_RADIUS, JAR_HEIGHT } from './jar';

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
  varying vec2 vUv;
  varying float vR;
  varying float vPuff;
  void main() {
    // 린넨 결 — 초고주파 저진폭 직물 노이즈 (텍스처 fetch 0)
    float weave = sin(vUv.x * 210.0) * sin(vUv.y * 214.0);
    vec3 linen = vec3(0.955, 0.93, 0.885) * (0.97 + 0.03 * weave);
    // 고무줄 — 병 립 반경 부근 테라코타 밴드 (같은 메시, 프래그 착색)
    float band = smoothstep(0.035, 0.012, abs(vR - ${(JAR_RADIUS + 0.02).toFixed(2)}));
    vec3 col = mix(linen, vec3(0.769, 0.471, 0.29), band * 0.9); // #C4784A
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
      uniforms: { uFade: { value: 1 }, uPuff: { value: 0 } },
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
