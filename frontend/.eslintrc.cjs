/**
 * @file 前端 ESLint 配置
 * @author 第八组
 * @date 2026-10-15
 * @description Vue 3 + TypeScript 代码规范检查
 */

module.exports = {
  root: true,
  env: {
    browser: true,
    es2022: true,
    node: true
  },
  extends: [
    'eslint:recommended',
    'plugin:vue/vue3-recommended',
    'plugin:@typescript-eslint/recommended'
  ],
  parser: 'vue-eslint-parser',
  parserOptions: {
    parser: '@typescript-eslint/parser',
    ecmaVersion: 2022,
    sourceType: 'module'
  },
  plugins: ['@typescript-eslint'],
  rules: {
    // 禁止使用 any 类型
    '@typescript-eslint/no-explicit-any': 'error',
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
    // Vue 禁止使用 v-html（XSS 风险）
    'vue/no-v-html': 'error',
    // Vue 组件命名
    'vue/component-name-in-template-casing': ['error', 'PascalCase'],
    // Vue 单文件组件结构顺序：仅提示，不阻断
    'vue/component-tags-order': 'warn',
    // 组件名多词规范：仅提示，不阻断
    'vue/multi-word-component-names': 'warn',

    // —— 以下为纯排版规则，交由编辑器/Prettier 处理，不在 lint 阶段报错 ——
    semi: 'off',
    indent: 'off',
    quotes: 'off',
    'no-irregular-whitespace': 'off',
    'vue/max-attributes-per-line': 'off',
    'vue/singleline-html-element-content-newline': 'off',
    'vue/multiline-html-element-content-newline': 'off',
    'vue/html-indent': 'off',
    'vue/html-self-closing': 'off',
    'vue/attributes-order': 'off',
    'vue/html-quotes': 'off'
  },
  ignorePatterns: ['node_modules/', 'dist/']
};
