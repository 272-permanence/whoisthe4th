package com.eight.scenic.modules.poi.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * POI（景点 / 兴趣点）实体——对齐 backend/sql/01_schema.sql 第 210 行 poi 表。
 *
 * <p>字段与 Express 版 services/poiService.ts、routes/poi.ts 使用的列一一对应。
 * status=1 启用 / 0 停用（软删除）。
 *
 * @author 第八组（成员D · POI 模块）
 */
@Data
@TableName("poi")
public class Poi {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** POI 名称，如 "断桥残雪" */
    private String name;

    /** 类型：attraction / facility / landmark / food / other */
    private String category;

    /** 简介与讲解要点 */
    private String description;

    /** 文字位置描述，如 "景区东门内 200 米" */
    private String location;

    /** 经度 */
    private BigDecimal longitude;

    /** 纬度 */
    private BigDecimal latitude;

    /** 1 启用 / 0 停用（软删除） */
    private Integer status;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;
}
