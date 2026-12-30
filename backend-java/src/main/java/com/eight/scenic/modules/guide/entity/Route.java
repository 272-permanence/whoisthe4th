package com.eight.scenic.modules.guide.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * 游览路线实体——对齐 backend/sql/01_schema.sql 第 232 行 route 表。
 *
 * @author 第八组（成员D · Guide 模块）
 */
@Data
@TableName("route")
public class Route {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 路线名称，如 "历史文化精华线" */
    private String name;

    /** 主题：history / nature / family / food / general */
    private String theme;

    /** 路线简介 */
    private String description;

    /** 预计游览时长（分钟） */
    private Integer estimatedMinutes;

    /** 1 启用 / 0 停用（软删除） */
    private Integer status;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;
}
