import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // 有些測試要載入全台景點，GitHub 的機器偶爾會超過預設的 5 秒
    testTimeout: 20_000,
    include: [
      'schema/**/*.test.ts',
      'engine/**/*.test.ts',
      'services/**/*.test.ts',
      'src/**/*.test.{ts,tsx}',
    ],
  },
});
