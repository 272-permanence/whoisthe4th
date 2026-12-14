/**
 * @file 后端单元测试配置
 * @author 第八组
 * @date 2026-12-12
 * @description 仅收集 src 下的测试，避免把 dist 里编译后的同名测试重复跑一遍
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['dist/**', 'node_modules/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      reportsDirectory: './coverage',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/__tests__/**', 'src/jobs/**', 'src/search/cli.ts']
    }
  }
});
