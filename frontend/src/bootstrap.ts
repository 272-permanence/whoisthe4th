/**
 * @file 启动预热：提前并行发起首页数据请求
 * @description 由 main.ts 首个 import（ESM 会最先执行本模块的依赖子树），
 *              在 Vue/Router/Layout 等模块仍在加载时就把 /api/v1/home、
 *              /api/v1/home/products 发出去，缩短关键请求链；
 *              HomePage 挂载时通过 takePrefetched* 复用结果，不会重复请求。
 * @author 第八组（成员D）
 * @date 2026-12-01
 */
import { prefetchHomeData } from './api/home';

// 只对首页预热，其他页面（登录/后台等）不产生多余请求
const path = window.location.pathname;
if (path === '/' || path === '/home') {
  prefetchHomeData();
}
