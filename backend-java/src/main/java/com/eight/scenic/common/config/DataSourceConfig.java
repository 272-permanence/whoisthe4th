package com.eight.scenic.common.config;

import com.zaxxer.hikari.HikariDataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.datasource.LazyConnectionDataSourceProxy;
import org.springframework.jdbc.datasource.lookup.AbstractRoutingDataSource;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.util.HashMap;
import java.util.Map;

/**
 * 数据源配置：主从读写分离（主 3306 写 / 从 3308 读，无从库时单库降级）。
 *
 * <p>迁移自 Express 版 config.ts 的 db.master / db.slave（默认都是 127.0.0.1:3306 单实例）。
 * 《开工手册》第二部分第 2 条硬约束：
 * <ul>
 *   <li>无物理外键（应用层逻辑外键，sql/11_drop_physical_fk.sql）；</li>
 *   <li>主从读写分离：写走 master、读走 slave，slave 与 master 同地址时自动退化为单库。</li>
 * </ul>
 *
 * <p>实现说明：{@link AbstractRoutingDataSource} 按线程 key 路由；
 * 外层套 {@link LazyConnectionDataSourceProxy}，避免事务方法在只读判定前就抢到连接。
 *
 * @author 第八组（成员D · 公共骨架）
 */
@Configuration
public class DataSourceConfig {

    @Value("${DB_MASTER_HOST:127.0.0.1}")
    private String masterHost;

    @Value("${DB_MASTER_PORT:3306}")
    private int masterPort;

    @Value("${DB_SLAVE_HOST:127.0.0.1}")
    private String slaveHost;

    @Value("${DB_SLAVE_PORT:3306}")
    private int slavePort;

    @Value("${DB_NAME:scenic_ai}")
    private String database;

    @Value("${DB_USER:root}")
    private String user;

    @Value("${DB_PASSWORD:}")
    private String password;

    /** 主库（写） */
    @Bean
    public DataSource masterDataSource() {
        return buildHikari("master", masterHost, masterPort);
    }

    /** 从库（读）；默认与主库同地址同端口 → 自动降级为单库 */
    @Bean
    public DataSource slaveDataSource() {
        return buildHikari("slave", slaveHost, slavePort);
    }

    /**
     * 路由数据源：按当前事务的「只读」标记选 master/slave。
     * 由 @Transactional / readOnly 决定（对齐 Express 版写主读从）。
     */
    @Bean
    @Primary
    public DataSource routingDataSource(DataSource masterDataSource, DataSource slaveDataSource) {
        Map<Object, Object> targets = new HashMap<>();
        targets.put("master", masterDataSource);
        targets.put("slave", slaveDataSource);

        AbstractRoutingDataSource routing = new AbstractRoutingDataSource() {
            @Override
            protected Object determineCurrentLookupKey() {
                boolean readOnly = TransactionSynchronizationManager.isCurrentTransactionReadOnly();
                return readOnly ? "slave" : "master";
            }
        };
        routing.setDefaultTargetDataSource(masterDataSource);
        routing.setTargetDataSources(targets);
        // 必须显式初始化，否则路由表处于未就绪状态，运行时抛「DataSource router not initialized」
        routing.afterPropertiesSet();
        return new LazyConnectionDataSourceProxy(routing);
    }

    private HikariDataSource buildHikari(String poolName, String host, int port) {
        HikariDataSource ds = new HikariDataSource();
        ds.setPoolName("scenic-" + poolName);
        ds.setJdbcUrl(String.format(
                "jdbc:mysql://%s:%d/%s?useUnicode=true&characterEncoding=utf8&useSSL=false&serverTimezone=Asia/Shanghai",
                host, port, database));
        ds.setUsername(user);
        ds.setPassword(password);
        ds.setDriverClassName("com.mysql.cj.jdbc.Driver");
        ds.setMaximumPoolSize(20);
        ds.setMinimumIdle(5);
        return ds;
    }
}
