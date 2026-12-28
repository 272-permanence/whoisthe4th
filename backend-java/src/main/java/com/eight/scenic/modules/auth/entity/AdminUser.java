package com.eight.scenic.modules.auth.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * 后台账号实体——逐字段对齐 Express 版 admin_user 表（authDb.ts initSchema）。
 *
 * <p>迁移约束（《开工手册》第二部分第 2 条）：
 * <ul>
 *   <li>禁止新建表，老库已存在，这里只做 ORM 映射；</li>
 *   <li>role 归一化：admin/operator → admin，其余 → user（对齐 normalizeRole）；</li>
 *   <li>登录响应里 <b>绝不回传 password_hash</b>（黑盒测试 01-auth-flow 第 113 行断言）。</li>
 * </ul>
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@Data
@TableName("admin_user")
public class AdminUser {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String username;

    /** 密码哈希（bcrypt），仅服务端用，对外序列化时手动排除 */
    private String passwordHash;

    private String displayName;

    /** 显示名：nickname 优先，老库 display_name 兜底（对齐 row.nickname ?? row.display_name） */
    private String nickname;

    /** 角色：admin / operator / user */
    private String role;

    /** 状态：active / disabled */
    private String status;

    private String email;
    private String phone;
    private String wechatOpenid;
    private String ssoUid;
    private String certFingerprint;

    private LocalDateTime lastLoginAt;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
