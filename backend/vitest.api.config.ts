/**
 * @file 接口级自动化测试配置（真实 HTTP + 真实 MySQL）
 * @author 第八组
 * @date 2026-12-17
 * @description
 *   与单元测试配置（vitest.config.ts）分开：
 *     - 单元测试：不依赖数据库，快，进 CI
 *     - 接口测试：需要本机 MySQL + 会起真实服务，慢，本地/答辩前跑
 *   运行：npm run test:api
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/api/**/*.test.ts'],
    globalSetup: ['tests/api/setup/global-setup.ts'],
    // 串行跑：后端注册/登录/IP 限流都是进程内计数，并行会互相影响
    fileParallelism: false,
    sequence: { concurrent: false },
    // 复用 worker，省掉每个文件 ~2.5s 的启动开销（用例之间没有模块级共享状态）
    isolate: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    reporters: ['default'],
  },
});
