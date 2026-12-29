/**
 * @file 用户状态管理（Pinia）—— 成员D
 * @description 管理登录态、token、用户信息、角色
 *              TODO: 等成员C的登录接口出来后，setToken 改为登录成功后调用
 *                    现在先提供占位的 mockLogin/logout 方便联调
 * @author 第八组（成员D）
 * @date 2026-10-27
 *
 * ============================== 答辩速记（全站登录态口径） ==============================
 * 存储键：TOKEN_KEY='whoisthe4th_token'、USER_KEY='whoisthe4th_user'；
 *   为兼容成员C 的真实登录接口，同时读写旧键 'token' / 'user'。
 * 恢复：初始化时从 localStorage 读 token/userInfo；history mock token（mock-token-*）会被过滤掉，
 *   避免「假登录」导致写接口按匿名落库。
 * 计算属性：isLoggedIn（有非 mock token）、isAdmin（role 为 admin/operator 都算后台权限）。
 * 方法：setToken() 同时写两套键；setUserInfo() 写两份用户信息；logout() 清空所有 token/user 存储
 *   （避免多模块各自维护 key 导致退出后仍被自动重定向回后台）。
 * 使用方：router 路由守卫、LostFoundList.canManage()、LostFoundPublish 登录检查、
 *   request.ts 请求拦截器（取 token 加 Authorization）、apiClient.ts getToken()/forceLogout()。
 */
import { defineStore } from 'pinia';
import { ref, computed } from 'vue';

export type UserRole = 'admin' | 'operator' | 'visitor';

export interface UserInfo {
  id: string;
  username: string;
  displayName?: string;
  role: UserRole;
}

const TOKEN_KEY = 'whoisthe4th_token';
const USER_KEY = 'whoisthe4th_user';

/**
 * 恢复登录用户：兼容模拟登录（whoisthe4th_user）与真实登录（user）
 * 真实登录写入的是 { id, username, nickname, role }，需要转换成 UserInfo
 */
function readStoredUser(): UserInfo | null {
  const raw = localStorage.getItem(USER_KEY) || localStorage.getItem('user');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.id === undefined || parsed.username === undefined) return null;
    const role: UserRole = parsed.role === 'admin' || parsed.role === 'operator' ? parsed.role : 'visitor';
    return {
      id: String(parsed.id),
      username: String(parsed.username),
      displayName: typeof parsed.nickname === 'string' ? parsed.nickname : String(parsed.username),
      role,
    };
  } catch {
    return null;
  }
}

export const useUserStore = defineStore('user', () => {
  // 从 localStorage 恢复登录态；过滤历史遗留的 mock token，避免出现「假登录」导致写接口按匿名落库
  const rawToken = localStorage.getItem(TOKEN_KEY) || localStorage.getItem('token') || '';
  const token = ref<string>(rawToken.startsWith('mock-token-') ? '' : rawToken);
  const userInfo = ref<UserInfo | null>(readStoredUser());

  const isLoggedIn = computed(() => !!token.value && !token.value.startsWith('mock-token-'));
  const isAdmin = computed(() => userInfo.value?.role === 'admin' || userInfo.value?.role === 'operator');

  /** 设置 token（登录成功后调用，同时写入两套存储键保持全站口径一致） */
  function setToken(t: string) {
    token.value = t;
    localStorage.setItem(TOKEN_KEY, t);
    localStorage.setItem('token', t);
  }

  /** 设置用户信息 */
  function setUserInfo(info: UserInfo) {
    userInfo.value = info;
    localStorage.setItem(USER_KEY, JSON.stringify(info));
    localStorage.setItem('user', JSON.stringify({
      id: info.id,
      username: info.username,
      nickname: info.displayName,
      role: info.role,
    }));
  }

  /** 清除登录态（两套存储键全部清理，避免退出后残留旧 token 顶替新登录） */
  function clearToken() {
    token.value = '';
    userInfo.value = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }

  /**
   * 占位 mock 登录 —— 等成员C的 /auth/login 出来后替换为真实调用
   * 用法：mockLogin('admin') 模拟管理员登录
   */
  function mockLogin(role: UserRole = 'visitor') {
    const mockUsers: Record<UserRole, UserInfo> = {
      admin: { id: '1', username: 'admin', displayName: '管理员', role: 'admin' },
      operator: { id: '2', username: 'operator', displayName: '运营', role: 'operator' },
      visitor: { id: '3', username: 'visitor', displayName: '游客', role: 'visitor' },
    };
    setToken(`mock-token-${role}-${Date.now()}`);
    setUserInfo(mockUsers[role]);
  }

  function logout() {
    clearToken();
  }

  return {
    token,
    userInfo,
    isLoggedIn,
    isAdmin,
    setToken,
    setUserInfo,
    clearToken,
    mockLogin,
    logout,
  };
});
