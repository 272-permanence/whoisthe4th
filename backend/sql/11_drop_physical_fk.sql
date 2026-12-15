-- =============================================================================
-- 11_drop_physical_fk.sql —— 删除全部物理外键，改由应用层维护「逻辑外键」
--
-- 为什么要改：
--   1）评分标准要求「设置逻辑外键，并展示逻辑外键控制实现代码」；
--   2）《阿里巴巴 Java 开发手册》明确「不得使用外键与级联，一切外键概念必须在应用层解决」，
--      物理外键会带来跨表锁、级联删除不可控、分库分表/读写分离难以扩展等问题。
--
-- 本脚本做什么：
--   遍历当前库中所有 FOREIGN KEY 约束并逐个删除，只删约束，不动表、字段、索引与数据。
--   脚本幂等：重复执行不会再删任何东西（没有外键时游标为空）。
--
-- 执行后各模块需要自查（删除父子行必须显式写 SQL，不能再依赖 ON DELETE CASCADE）：
--   - rbacService.deleteRole()   已显式删除 t_user_role / t_role_priv，无需改动；
--   - guide.ts 删除路线          已显式删除 route_poi，无需改动；
--   - conversation / knowledge_doc / audio_log 目前没有删除入口，后续新增删除功能时
--     需在同一条事务里先删子表（rag_source、chunk_index、asr_result）。
--
-- 用法：
--   mysql -u root -p scenic_ai < backend/sql/11_drop_physical_fk.sql
--   或在 Navicat / MySQL Workbench 中整段执行（含 DELIMITER 行）。
-- 验证：
--   SELECT TABLE_NAME, CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
--    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'FOREIGN KEY';  -- 应返回空
-- =============================================================================

DROP PROCEDURE IF EXISTS drop_all_foreign_keys;

DELIMITER $$

CREATE PROCEDURE drop_all_foreign_keys()
BEGIN
  DECLARE done INT DEFAULT 0;
  DECLARE v_table VARCHAR(64);
  DECLARE v_constraint VARCHAR(64);

  -- 只取当前库的外键约束
  DECLARE fk_cursor CURSOR FOR
    SELECT TABLE_NAME, CONSTRAINT_NAME
      FROM information_schema.TABLE_CONSTRAINTS
     WHERE CONSTRAINT_SCHEMA = DATABASE()
       AND CONSTRAINT_TYPE = 'FOREIGN KEY';

  DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = 1;

  OPEN fk_cursor;

  drop_loop: LOOP
    FETCH fk_cursor INTO v_table, v_constraint;
    IF done = 1 THEN
      LEAVE drop_loop;
    END IF;

    -- 每次 FETCH 后重新拼 SQL：MySQL 5.5 ~ 8.x 均支持 PREPARE/EXECUTE
    SET @ddl = CONCAT('ALTER TABLE `', v_table, '` DROP FOREIGN KEY `', v_constraint, '`');
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;

    SELECT CONCAT('已删除外键：', v_table, '.', v_constraint) AS progress;
  END LOOP;

  CLOSE fk_cursor;
END$$

DELIMITER ;

CALL drop_all_foreign_keys();

DROP PROCEDURE drop_all_foreign_keys;

-- 执行结果确认：以下查询应返回 0 行
SELECT COUNT(*) AS remaining_foreign_keys
  FROM information_schema.TABLE_CONSTRAINTS
 WHERE CONSTRAINT_SCHEMA = DATABASE()
   AND CONSTRAINT_TYPE = 'FOREIGN KEY';
