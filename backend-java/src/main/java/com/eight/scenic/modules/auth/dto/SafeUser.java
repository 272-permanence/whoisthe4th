package com.eight.scenic.modules.auth.dto;

import com.eight.scenic.modules.auth.entity.AdminUser;
import lombok.Getter;

/**
 * 对外返回的安全用户信息——手动剔除 password_hash。
 *
 * <p>黑盒测试断言（01-auth-flow 第 123 行）：
 * 序列化结果不能匹配 /password_hash|passwordHash/i，所以绝不直接序列化实体。
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@Getter
public class SafeUser {
    private final Long id;
    private final String username;
    private final String nickname;
    private final String role;
    private final String status;

    public SafeUser(AdminUser u) {
        this.id = u.getId();
        this.username = u.getUsername();
        // 显示名：nickname 优先，老库 display_name 兜底（对齐 row.nickname ?? row.display_name）
        this.nickname = u.getNickname() != null ? u.getNickname() : u.getDisplayName();
        this.role = normalizeRole(u.getRole());
        this.status = u.getStatus();
    }

    /** role 归一化：admin/operator → admin，其余 → user（对齐 normalizeRole） */
    private String normalizeRole(String role) {
        if (role == null) return "user";
        String r = role.toLowerCase();
        return ("admin".equals(r) || "operator".equals(r)) ? "admin" : "user";
    }
}
