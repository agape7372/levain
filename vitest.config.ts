import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    passWithNoTests: true,
    // 5초 기본값은 이 PC 에서 다른 세션이 돌 때 economy·otaStage·remoteAssets 시험을 거짓 실패시켰다
    // (2026-12-05 제거 실험 18판 중 15판). 실제 멈춤은 30초로도 잡힌다.
    testTimeout: 30_000,
  },
});
