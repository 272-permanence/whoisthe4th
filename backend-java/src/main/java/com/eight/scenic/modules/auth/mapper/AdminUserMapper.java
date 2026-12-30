package com.eight.scenic.modules.auth.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.eight.scenic.modules.auth.entity.AdminUser;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Insert;

/**
 * 后台账号 Mapper——对齐 Express 版 authDb.ts 的四个核心查询。
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@Mapper
public interface AdminUserMapper extends BaseMapper<AdminUser> {

    /** username 实时查重（check-username/:username） */
    @Select("SELECT 1 FROM admin_user WHERE username = #{username} LIMIT 1")
    Integer existsByUsername(@Param("username") String username);

    /** 按用户名查完整行（登录用，需取 password_hash 比对） */
    @Select("SELECT id, username, password_hash, display_name, nickname, role, status, " +
            "email, phone, wechat_openid, sso_uid, cert_fingerprint, last_login_at, created_at, updated_at " +
            "FROM admin_user WHERE username = #{username} LIMIT 1")
    AdminUser findByUsername(@Param("username") String username);

    /** 按 id 查完整行（/auth/me 用） */
    @Select("SELECT id, username, password_hash, display_name, nickname, role, status, " +
            "email, phone, wechat_openid, sso_uid, cert_fingerprint, last_login_at, created_at, updated_at " +
            "FROM admin_user WHERE id = #{id} LIMIT 1")
    AdminUser findById(@Param("id") Long id);

    /** 开放注册：强制 user 角色、active 状态（对齐 register() 的 INSERT） */
    @Insert("INSERT INTO admin_user (username, password_hash, role, nickname, status) " +
            "VALUES (#{username}, #{passwordHash}, 'user', #{nickname}, 'active')")
    int insertUser(@Param("username") String username,
                   @Param("passwordHash") String passwordHash,
                   @Param("nickname") String nickname);
}
