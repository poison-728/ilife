import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 缓存放进项目内：默认会写系统临时目录，在受限环境里可能因权限失败，
  // 导致模块转换缓存写入报错、用例漏收（表现为测试数突然变少）。
  cacheDir: 'node_modules/.vite',
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // node:sqlite 在 Node 22 是实验性模块，抑制其警告以免刷屏
    pool: 'forks',
  },
});
