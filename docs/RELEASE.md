# 르방이 — 빌드·릴리스 절차

> **로컬 번들 셸**이라 `server.url` 라이브 리로드·FCM·Firebase·딥링크는 해당 없음. 출시 전 감사 정본 = [audit/AUDIT-2026-11-12.md](audit/AUDIT-2026-11-12.md).

## 1. 로컬 검증 (CI 없음 — 전부 로컬)

```bash
npm run gate                    # lint → test → build
node scripts/gen-licenses.mjs   # 의존성을 바꿨으면 public/licenses.txt를 다시 만들어 같이 커밋
npm run dev                     # 웹 확인 (Chrome 모바일 뷰포트)
```

## 1-1. ★APK/AAB를 새로 구우면 OTA도 같이 발행한다

웹 자산(`dist/`에 들어가는 전부 — JS·CSS·GLB·폰트·문구·상수)을 고쳐 APK/AAB를 재빌드했으면 **같은 코드로 OTA를 한 번 더 발행**한다. APK에 넣은 코드를 OTA 사용자에게도 같이 보내는 일이다. (내장 번들 비교 기준은 `APP_VERSION`이라 옛 OTA가 새 APK를 덮는 다운그레이드는 막혀 있다.)

```bash
npm run ota:release -- <현재 매니페스트보다 높은 버전>
```

배포·확인은 §8. 예비 키 자리가 비어 있으면 `ota-release`(`--dry-run` 포함)가 멈추므로, AAB를 굽기 전에 `--dry-run` 통과부터 본다(§8 「키 둘」).

## 2. Android 빌드

```bash
npm run build && npx cap sync android
cd android
JAVA_HOME="D:/android-toolchain/jdk21" ./gradlew assembleDebug   # → app/build/outputs/apk/debug/app-debug.apk
```

- `android/local.properties`(sdk.dir)는 기기별 — 커밋 금지. 새 PC에선 `sdk.dir=D:\\android-toolchain\\sdk` 직접 생성.
- `versionName`은 `build.gradle`이 package.json에서 읽는다(손으로 쓰지 않는다). `versionCode`는 `-PversionCode=N`(시험 AAB 5~9, 실광고 출시 AAB 10 이상 — §6-2).
- `npm run build`는 `dist/`를 비우지 않는다. 깨끗한 dist 확인 = `ota:release -- <version> --dry-run`.

## 3. 에뮬레이터 (D:\android-toolchain — podoal에서 검증된 조합)

```bash
cd /d/android-toolchain/sdk/emulator
ANDROID_SDK_ROOT=D:/android-toolchain/sdk ANDROID_AVD_HOME=D:/android-toolchain/avd \
  ./emulator.exe -avd podoal-spike -no-window -no-audio -no-boot-anim \
  -gpu swiftshader_indirect -feature -Vulkan
```

**함정 6가지**:
1. `ANDROID_AVD_HOME` 안 주면 AVD를 못 찾음(`Cannot find AVD system path`).
2. 창 모드 + Vulkan 조합에서 부팅 정지 — `-no-window` + `-feature -Vulkan`.
3. Git Bash에서 `adb shell am start … --es` 인자는 경로 치환으로 깨짐 — `MSYS2_ARG_CONV_EXCL='*' MSYS_NO_PATHCONV=1`.
4. 그 환경변수를 켠 채 `adb install`하면 APK 경로가 안 변환됨 — install은 윈도우 경로(`D:\…`)로.
5. 에뮬 네트워크가 통째로 죽으면(`Network is unreachable`) `-wipe-data` 콜드 부팅으로만 복구.
6. 에뮬 로그를 파이프로 받으면 버퍼에 갇힘 — `> emulator.log 2>&1`.

## 4. 아이콘·스플래시

```bash
npx @capacitor/assets generate --android --iconBackgroundColor "#E8D9C4" --splashBackgroundColor "#E8D9C4"
```

생성기가 만드는 밀도별 스플래시 비트맵(~19MB)은 **전부 삭제**하고 `res/drawable/splash.xml`(단색 #E8D9C4) + `styles.xml` `windowSplashScreen*`으로 대체한다(`drawable-{land,port}*`·`drawable-night`만 제거, 아이콘 mipmap 유지). 아이콘 원본 = `assets/icon/`.

## 5. 서명·키스토어

- keystore `D:\keys\levain\levain.keystore`(alias `levain`), 자격증명 `D:\keys\levain\credentials.txt`. gradle 서명은 `android/key.properties`(gitignore) — 분실 시 credentials.txt 값으로 재작성.
- 릴리스: `cd android && JAVA_HOME="D:/android-toolchain/jdk21" ./gradlew bundleRelease` → `app/build/outputs/bundle/release/app-release.aab`(굽기 전 `--dry-run` 통과).
- Play App Signing 사용(업로드 키 분리). 업로드 키를 잃으면 Play 콘솔에서 재설정을 요청한다. App Signing 없이 앱 서명 키를 잃으면 업데이트 불가.

## 6. appId

`com.zaballgam.levain` — **Play 등록 후 변경 불가.**

## 6-1. 빌드 함정 (실측)

- **한글 경로**: AGP가 거부 → `android/gradle.properties`의 `android.overridePathCheck=true`. aapt/adb도 한글 경로를 못 읽으니 APK를 ASCII 경로로 복사해 조작한다.
- **Capacitor 플러그인은 정적 import 필수** — `import('@capacitor/x')` 동적 bare-import는 WebView가 해석 못 해 조용히 null(알림·햅틱 전부 무음 실패). `src/platform/native.ts` 주석 참조.
- `key.properties`의 storePassword/keyPassword 둘 다 채울 것 — 하나라도 비면 「Given final block not properly padded」.

## 6-2. AdMob

`@capacitor-community/admob`. **네이티브 SDK라 OTA로 못 나간다** — 새 AAB + 심사가 전제. 슬롯 배치·상한 수치는 웹 레이어라 OTA 가능.

- **`AndroidManifest.xml`에 `com.google.android.gms.ads.APPLICATION_ID`가 없으면 앱이 시작 즉시 크래시.** 값은 `build.gradle` `manifestPlaceholders`가 채우고 기본 = 공식 테스트 App ID.
- **실 ID**: 앱 ID `ca-app-pub-6546297621990185~1704555098`(출시 굽기 명령에만), 보상형 단위 ID `ca-app-pub-6546297621990185/4139146747`(`ads.ts` `LIVE_AD_ID`, **`versionCode ≥ LIVE_MIN_BUILD`인 앱에서만** 사용 — 런타임에 `App.getInfo().build`로 가르고 못 읽으면 시험 유닛). 시험 앱의 실광고 클릭(무효 트래픽)을 막는다. `build.gradle` 가드가 ID·vc 불일치 릴리스를 멈추고, 시험 AAB는 `-P` 없이 굽는다.
- **출시 굽기**(`cd android`): `JAVA_HOME="D:/android-toolchain/jdk21" ./gradlew bundleRelease -PadmobAppId=ca-app-pub-6546297621990185~1704555098 -PversionCode=10`. 같은 코드로 OTA도 같이(§1-1).
- **`Capacitor.isPluginAvailable('AdMob')` 단독 판정 금지** — 웹 스텁이 true를 돌려준다. `isNative() &&`를 앞에 둔다.
- 광고 켠 AAB를 올리기 전에 **Data Safety·앱 콘텐츠 폼 먼저 갱신**. 답안 정본 = [audit/AUDIT-2026-11-12.md](audit/AUDIT-2026-11-12.md) ⑥(`STORE_LISTING.md` 옛 개정판보다 우선).
- SSV 미사용(백엔드 0) — 콘솔에서 SSV를 켜지 말 것.
- **초기화 순서**: UMP 동의 확인 → `initialize({ maxAdContentRating: General })`(`ads.ts`). EEA·UK 배포 여부는 사용자 결정.

## 7. Play Console 제출물 체크리스트

- [ ] 서명 AAB(`bundleRelease` + keystore)
- [ ] 개인정보처리방침 URL `ota/privacy.html`(개정판은 코드 OTA와 같이 또는 뒤에 게시)
- [ ] Data Safety 폼 — 답안 = AUDIT ⑥. AdMob SDK가 대략적 위치·앱 상호작용·진단·기기 ID를 수집·공유(필수). 「수집 없음」은 틀린 답
- [ ] 콘텐츠 등급(전체이용가) · 스토어 등록정보 · 아이콘 512×512 · 피처 그래픽 1024×500 · 스크린샷(`node scripts/store-shots.mjs <outDir>`) · 테스터 이메일
- [ ] targetSdk 정본 = `android/variables.gradle`

## 8. OTA(웹 번들 갱신)

`@capgo/capacitor-updater` — 정적 호스팅(`https://levain-ota.vercel.app`, 서버 로직 없음). 호스트는 Vercel Pro 유지. 주소는 JS(`ota.ts` `OTA_BASE` · `remoteAssets.ts` `ASSET_BASE`)에만 박혀 있다. 앱이 부팅 시 매니페스트를 읽어 새 버전이면 받아 두고, **앱을 백그라운드로 보냈다 다시 열 때** 적용한다. 완전 종료 후 재시작만으로는 적용되지 않는다. 계약 = [ARCHITECTURE.md §6](ARCHITECTURE.md).

| 되는 것 (웹 자산, `dist/`에 들어가는 전부) | 안 되는 것 (APK/AAB 재배포 필요) |
|---|---|
| JS/CSS 번들 · 이미지·폰트·GLB·셰이더 | 네이티브 플러그인 추가·변경 · Android 권한 |
| UI 문구(`ui/copy.ts`) · 밸런스 상수(`sim/constants.ts`) | appId · 아이콘·스플래시 · versionCode/Name · AndroidManifest |

**릴리스 절차** (버전은 package.json이 유일 출처 — 명령이 올린다)

```bash
npm run ota:release -- <version>                    # build → zip → sha256 → 서명 → ota/ 산출물·manifest·history
npm run ota:release -- <version> --min-native=<x.y> # 새 네이티브 플러그인을 전제로 한 번들
npm run ota:release -- <version> --dry-run          # 파일 쓰기 없이 확인
cd ota && npx vercel --prod --scope jirings-projects
node scripts/check-remote-assets.mjs                # 원격 빵 자산이 다 떴는지(200이 아니면 exit 1)
```

`ota-release`가 manifest·history를 갱신하고 `ota/bundles/`·`ota/assets/`를 최근 4개 판만 남긴다(메커니즘 = `split-remote.mjs`·`ota-release.mjs` 머리 주석).

- **순서**: ① `ota:release` ② 워크트리에서 릴리스했으면 `ota/assets/`와 새 zip을 배포 폴더(본 레포 `ota/`)로 옮긴다 ③ `vercel --prod`(본 레포엔 node_modules가 없어 릴리스는 워크트리, 배포는 `--cwd <본 레포>/ota`) ④ `check-remote-assets.mjs` — **건너뛰면 원격 404가 앱에서 조용히 베이스 빵으로 가려진다** ⑤ `node <Game-studio>/tools/verify-live/verify-live.mjs <levain.json> --expect <version>`(판 · 서명 · zip 해시 · 자산, 종료 0이어야 게시 완료). `ota-release`는 배포 전에 끝나므로 ⑤는 손으로 돌린다. 키가 배열이라 설정의 키 정규식이 옛 `spki:'…'` 꼴이면 서명 단계가 종료 2 — P-256 SPKI 꼴(`ota-sign.mjs` `SPKI_P256`)로 바꾼다.
- 정리로 빠진 파일은 배포 폴더에서 지우지 말고 `D:\levain-ota-archive\<날짜>\`로 옮긴다. 폴더 합이 100MB 근처라 zip을 4개보다 늘리지 않는다.
- **발행 전 필수**: 처리방침 세 곳(`docs/PRIVACY.md` · `ota/privacy.html` · GitHub Pages용 `site/privacy.html`)에 「빵 그림 파일을 같은 곳에서 받는다」 문장이 있어야 한다. 시험은 `ota/` ↔ `site/` 동일만 본다 — PRIVACY.md와 문장 포함은 사람이 본다.
- **처리방침 GitHub Pages**(준비만): `git subtree push --prefix site origin gh-pages` → Pages 켜기 → `https://agape7372.github.io/levain/privacy.html` 200 확인 뒤 `STORE_LISTING.md` 주소를 바꾼다. 옛 주소는 그 판이 다 퍼질 때까지 지우지 않는다.

**판 목록 서명** — Vercel 계정을 쥔 사람이 manifest와 zip을 같이 바꿔 모든 폰에 JS를 보내는 길을 막는다.
- `ota-release`가 평시 개인 키 `D:\keys\levain\ota-sign.pem`(ECDSA P-256, 다른 자리는 환경 변수 `LEVAIN_OTA_KEY`)으로 manifest에 `sig`를 넣는다(`scripts/ota-sign.mjs`). 앱(`ota.ts` `otaKeys` · `signedOk`)은 박힌 공개 키로 통과한 manifest만 받는다. 확인 코드는 JS 묶음에 있어 AAB 없이 OTA로 걸린다.
- **짝 확인은 빌드 산출물 기준**: 폰이 갖는 건 소스가 아니라 묶음이라, `ota-release`가 빌드 뒤 `dist/`의 JS에서 꺼낸 키로 서명을 되검증한다(`--dry-run` 동일). **짝 확인에서 멈출 때만** 올려 둔 package.json 판을 되돌린다 — 다른 단계에서 멈추면 버전이 올라간 채일 수 있으니 `git diff package.json`으로 확인한다.
- **키 둘**: 키 하나가 단일 장애점이라 `otaKeys = [평시, 예비]`를 박는다. 평시 키를 잃어도 예비 키로 OTA가 이어지고, 둘 다 잃어야 새 키 + 새 AAB로만 고친다. AAB는 내장 번들에 같은 목록을 실을 뿐이다.
  - **keygen**: `node scripts/ota-keygen.mjs <레포 밖 경로>` — 개인 키는 그 경로에만 쓰고 공개 키만 찍는다. 그것을 `ota.ts` `otaKeys` 둘째 자리(`OTA_RESERVE_TODO`)에 넣고 커밋한다.
  - **보관**: 예비 개인 키는 `D:\keys`와 **다른 물리 디스크**에(같은 디스크 · 같은 백업이면 같이 잃는다). 경로는 문서에 적지 않고 키 내용은 커밋하지 않는다. 평시 키 백업 = `D:\keys\backup-keys.ps1`.
  - **예비 키로 서명**(평시 키를 잃었을 때만): `LEVAIN_OTA_RESERVE_KEY=<예비 PEM 경로> npm run ota:release -- <version>`. 넘어갔으면 새 예비 키를 keygen해 목록을 [옛 예비, 새 예비]로 바꿔 OTA로 낸다(그 판이 새 바닥 판).
- **서명 바닥 판** = 지금 1.6.19(예비 키가 실린 첫 OTA 판). 예비 키를 갈아 끼운 판을 내면 이 줄을 고친다. 그보다 옛 코드로 되돌리지 않는다(서명 확인이 없거나 예비 키를 몰라 평시 키를 잃는 날 OTA가 멈춘다). `ota/bundles`의 옛 zip을 손으로 manifest에 가리키지 않는다.

**롤백** — manifest에 옛 항목을 덮어쓰는 방법은 **안 먹는다**(기기는 지금 버전 이하 매니페스트를 무시, `ota-release`도 최신 이하 발행을 거부). 되돌릴 커밋(서명 바닥 판 이후)을 체크아웃해 `npm run ota:release -- <현행보다 높은 버전>`으로 재발행하고 배포한다.
- 부팅 실패로 되돌린 버전은 `levain:ota:bad`에 남아 다시 받지 않는다 — 고친 코드는 새 버전 번호로. `bundles/*.zip`은 1년 immutable이라 같은 파일명을 새로 쓰지 않는다.
- **⚠️ 저장 스키마**: 저장 v2(멀티 르방) 이후 번들이 한 번이라도 기기에 저장을 쓰면 **v2를 모르는 옛 번들로 롤백 금지** — 옛 코드가 schemaVersion 2를 못 읽고 조용히 새 게임으로 덮어쓴다(미러까지). 롤백 후보는 v2 인지 번들 중에서만 고른다.
- **롤백 비대칭 일반화**: 「무버전 추가 키라 안전」은 키 추가에만 성립한다. 카탈로그가 커지는 변경(예: 재료 12→30종)은 스키마 버전이 그대로여도 롤백 때 옛 코드가 모르는 값을 조용히 버리고 다음 저장에서 영구 소실시킨다. 롤백을 결정할 땐 키가 아니라 **값 집합**을 따져라.

**zip은 커밋하지 않는다**(`.gitignore`의 `ota/bundles/`·`ota/assets/`). 과거 번들의 실체는 ① 배포 중인 Vercel 프로젝트 ② 릴리스를 돌린 PC의 `ota/bundles/` 두 곳뿐이다. 다른 PC에서 `vercel --prod`를 돌리면 로컬에 없는 zip이 배포본에서 사라져 롤백 URL이 404가 된다 — 새 PC에서 배포하기 전에 `ota/bundles/`·`ota/assets/`를 함께 옮긴다.

**안전장치**: `app.ts`가 `initOta({ deferReady: true })`로 시작하고 부팅 끝에 `markOtaReady()`를 불러야 `notifyAppReady()`가 나간다. 부팅이 안 끝나면 플러그인이 새 번들을 30초 뒤 「깨진 번들」로 보고 되돌린다. **짝 하나가 빠지면 모든 새 번들이 30초 뒤 롤백된다** — 부팅 코드를 고칠 때 이 짝을 지킨다(`tests/otaStage.test.ts`).

**기록 복구**: 저장을 못 읽어 새로 시작한 기기는 원문을 `levain:save:broken`에 남긴다. 백업 규칙(`res/xml/*.xml`)은 `versions/`와 GLB 캐시 `Service Worker/`(25MB 상한 초과 시 백업이 통째로 빠짐)를 뺀다. 네이티브 리소스라 AAB로만 간다.

**Play 정책**: 웹 자산 무선 갱신은 허용, 네이티브 코드·권한 교체는 금지. 위 표의 「안 되는 것」이 필요하면 통상 절차(§2~§6)로 AAB 재배포.

## 9. 릴리스 게이트

[QA.md](QA.md) 전항 통과 + `npm run gate` 통과(경고 0).
