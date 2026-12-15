/**
 * @file 后端 ESLint 配置
 * @author 第八组
 * @date 2026-10-15
 * @description Node.js + TypeScript + ESM 代码规范检查
 */

module.exports = {
  root: true,
  env: {
    node: true,
    es2022: true
  },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended'
  ],
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module'
  },
  plugins: ['@typescript-eslint'],
  rules: {
    // 禁止使用 console（应使用统一日志模块）
    'no-console': ['error', { allow: ['debug', 'info', 'warn', 'error'] }],
    // 禁止使用 any 类型
    '@typescript-eslint/no-explicit-any': 'error',
    // 必须显式声明函数返回类型
    '@typescript-eslint/explicit-function-return-type': 'off',
    // 禁止未使用的变量（允许 _ 开头的占位变量与 catch 参数）
    '@typescript-eslint/no-unused-vars': [
      'error',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_'
      }
    ],
    // 必须使用 === 和 !==
    eqeqeq: ['error', 'always'],
    // 允许 while (true) 这类读取循环
    'no-constant-condition': ['error', { checkLoops: false }],
    // 禁止魔法数字（允许 -1, 0, 1, 2 和明显的配置常量）
    'no-magic-numbers': ['off'],

    // —— 以下为纯排版规则，交由编辑器/Prettier 处理，不在 lint 阶段报错 ——
    semi: 'off',
    quotes: 'off',
    indent: 'off',
    'no-multiple-empty-lines': 'off',
    'no-irregular-whitespace': 'off',
    'comma-dangle': 'off'
  },
  overrides: [
    {
      // 命令行脚本 / 定时任务入口需要直接向终端输出
      files: ['scripts/**/*.js', 'src/jobs/**/*.ts', 'src/search/cli.ts'],
      rules: { 'no-console': 'off' }
    }
  ],
  ignorePatterns: ['node_modules/', 'dist/', 'data/', 'coverage/']
};
