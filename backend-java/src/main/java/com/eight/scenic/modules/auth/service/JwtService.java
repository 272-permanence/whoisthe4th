package com.eight.scenic.modules.auth.service;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;

/**
 * JWT 签发/校验——迁移自 Express 版 services/authService.ts。
 *
 * <p>黑盒测试关键点（01-auth-flow 第 140 行）：
 * 篡改 payload 后签名不匹配必须返 401（不能靠改 payload 提权），
 * 所以签名密钥必须真的参与校验，不能裸解 base64。
 *
 * @author 第八组（成员D · P1 auth 模块）
 */
@Service
public class JwtService {

    private final SecretKey key;
    private final long expiresInMillis;

    public JwtService(@Value("${jwt.secret}") String secret,
                      @Value("${jwt.expires-in:7d}") String expiresIn) {
        this.key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
        this.expiresInMillis = parseExpiresIn(expiresIn);
    }

    /** 支持 7d / 12h / 30m 这类简写，默认 7 天 */
    private long parseExpiresIn(String s) {
        try {
            if (s.endsWith("d")) return Long.parseLong(s.substring(0, s.length() - 1)) * 24 * 3600_000L;
            if (s.endsWith("h")) return Long.parseLong(s.substring(0, s.length() - 1)) * 3600_000L;
            if (s.endsWith("m")) return Long.parseLong(s.substring(0, s.length() - 1)) * 60_000L;
            return Long.parseLong(s);
        } catch (Exception e) {
            return 7L * 24 * 3600_000L;
        }
    }

    /** 签发 token，subject = uid */
    public String issue(Long uid, String role) {
        long now = System.currentTimeMillis();
        return Jwts.builder()
                .subject(String.valueOf(uid))
                .claim("role", role)
                .issuedAt(new Date(now))
                .expiration(new Date(now + expiresInMillis))
                .signWith(key)
                .compact();
    }

    /**
     * 校验并解析 token。
     * @return uid，校验失败（篡改/过期/格式错）返回 null
     */
    public Long parseUid(String token) {
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(key)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            return Long.valueOf(claims.getSubject());
        } catch (Exception e) {
            return null;
        }
    }
}
