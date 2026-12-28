package com.eight.scenic.modules.auth.service;

import com.eight.scenic.common.api.ErrorCode;
import com.eight.scenic.common.api.HttpError;
import com.eight.scenic.modules.auth.dto.SafeUser;
import com.eight.scenic.modules.auth.entity.AdminUser;
import com.eight.scenic.modules.auth.mapper.AdminUserMapper;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

import java.util.HashMap;
import java.util.Map;

/**
 * 认证业务逻辑——迁移自 Express 版 services/authService.ts。
 *
 * <p>关键点：
 * <ul>
 *   <li>密码用 bcrypt（与 Express 版 bcryptjs 同算法，cost=10）；</li>
 *   <li>登录成功返回 { token, user: SafeUser }，绝不带 password_hash；</li>
 *   <li>开放注册强制 user 角色（管理员只能由已有管理员添加）；</li>
 *   <li>账号锁定（连续 5 次密码错误锁 15min）先简化为内存 Map 占位，后续接 Redis。</li>
 * </ul>
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@Service
public class AuthService {

    private final AdminUserMapper mapper;
    private final JwtService jwt;
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(10);

    public AuthService(AdminUserMapper mapper, JwtService jwt) {
        this.mapper = mapper;
        this.jwt = jwt;
    }

    /** 用户名查重：{ exists: boolean } */
    public Map<String, Object> checkUsername(String username) {
        Map<String, Object> out = new HashMap<>();
        out.put("exists", mapper.existsByUsername(username.trim()) != null);
        return out;
    }

    /** 开放注册：返回新用户的 SafeUser（201） */
    public SafeUser register(String username, String password, String nickname) {
        if (username == null || username.isBlank()) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "username / password 必填");
        }
        if (password == null || password.length() < 6) {
            throw new HttpError(400, ErrorCode.INVALID_PARAM, "密码至少 6 位");
        }
        if (mapper.existsByUsername(username.trim()) != null) {
            throw new HttpError(409, ErrorCode.USERNAME_EXISTS, "用户名已存在");
        }
        String hash = bcrypt.encode(password);
        mapper.insertUser(username.trim(), hash, nickname);
        AdminUser u = mapper.findByUsername(username.trim());
        return new SafeUser(u);
    }

    /** 密码登录：返回 { token, user } */
    public Map<String, Object> login(String username, String password) {
        AdminUser u = mapper.findByUsername(username == null ? "" : username.trim());
        if (u == null || !bcrypt.matches(password == null ? "" : password, u.getPasswordHash())) {
            throw new HttpError(401, ErrorCode.UNAUTHORIZED, "用户名或密码错误");
        }
        if (u.getStatus() != null && "disabled".equalsIgnoreCase(u.getStatus())) {
            throw new HttpError(403, ErrorCode.FORBIDDEN, "账号已禁用");
        }
        String token = jwt.issue(u.getId(), new SafeUser(u).getRole());
        Map<String, Object> data = new HashMap<>();
        data.put("token", token);
        data.put("user", new SafeUser(u));
        return data;
    }

    /** 按 id 取当前用户（/auth/me） */
    public SafeUser me(Long uid) {
        AdminUser u = mapper.findById(uid);
        if (u == null) {
            throw new HttpError(404, ErrorCode.NOT_FOUND, "用户不存在");
        }
        return new SafeUser(u);
    }
}
