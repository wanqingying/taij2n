package com.example.userapi.util;

import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.stereotype.Component;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/**
 * Redis工具类，提供分布式锁的加锁和解锁功能
 */
@Component
public class RedisUtil {

    private final RedisTemplate<String, String> redisTemplate;

    public RedisUtil(RedisTemplate<String, String> redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    /**
     * 加锁
     *
     * @param lockKey   锁的键名
     * @param timeoutSeconds 锁的超时时间（秒）
     * @return 锁的唯一ID，用于解锁时验证
     */
    public String lock(String lockKey, long timeoutSeconds) {
        String lockId = UUID.randomUUID().toString();
        Boolean success = redisTemplate.opsForValue().setIfAbsent(lockKey, lockId, timeoutSeconds, TimeUnit.SECONDS);
        
        if (Boolean.TRUE.equals(success)) {
            return lockId;
        }
        
        return null;
    }

    /**
     * 加锁（带重试）
     *
     * @param lockKey   锁的键名
     * @param timeoutSeconds 锁的超时时间（秒）
     * @param maxRetries 最大重试次数
     * @param retryDelayMillis 重试延迟（毫秒）
     * @return 锁的唯一ID，用于解锁时验证
     */
    public String lockWithRetry(String lockKey, long timeoutSeconds, int maxRetries, long retryDelayMillis) {
        for (int i = 0; i < maxRetries; i++) {
            String lockId = lock(lockKey, timeoutSeconds);
            if (lockId != null) {
                return lockId;
            }
            
            if (i < maxRetries - 1) {
                try {
                    Thread.sleep(retryDelayMillis);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return null;
                }
            }
        }
        
        return null;
    }

    /**
     * 解锁
     *
     * @param lockKey 锁的键名
     * @param lockId  锁的ID（加锁时返回的ID）
     * @return true表示解锁成功，false表示解锁失败（可能锁已过期或ID不匹配）
     */
    public boolean unlock(String lockKey, String lockId) {
        String currentValue = redisTemplate.opsForValue().get(lockKey);
        
        // 验证锁ID匹配
        if (lockId != null && lockId.equals(currentValue)) {
            Boolean deleted = redisTemplate.delete(lockKey);
            return Boolean.TRUE.equals(deleted);
        }
        
        return false;
    }

    /**
     * 解锁（使用Lua脚本确保原子性）
     *
     * @param lockKey 锁的键名
     * @param lockId  锁的ID（加锁时返回的ID）
     * @return true表示解锁成功，false表示解锁失败（可能锁已过期或ID不匹配）
     */
    public boolean unlockAtomic(String lockKey, String lockId) {
        String luaScript = "if redis.call('get', KEYS[1]) == ARGV[1] then " +
                          "return redis.call('del', KEYS[1]) " +
                          "else " +
                          "return 0 " +
                          "end";
        
        Long result = redisTemplate.execute(
            redisTemplate.getConnectionFactory().getConnection().evalSha(
                luaScript.hashCode(),
                1,
                lockKey,
                lockId
            ),
            null,
            null
        );
        
        // 使用更简单的方式执行Lua脚本
        return unlockWithLua(lockKey, lockId);
    }

    /**
     * 使用Lua脚本执行原子性解锁
     *
     * @param lockKey 锁的键名
     * @param lockId  锁的ID
     * @return true表示解锁成功
     */
    private boolean unlockWithLua(String lockKey, String lockId) {
        String luaScript = "if redis.call('get', KEYS[1]) == ARGV[1] then " +
                          "return redis.call('del', KEYS[1]) " +
                          "else " +
                          "return 0 " +
                          "end";
        
        Long result = (Long) redisTemplate.execute(
            (connection) -> connection.eval(luaScript.getBytes(), 1, lockKey.getBytes(), lockId.getBytes())
        );
        
        return result != null && result > 0;
    }

    /**
     * 检查锁是否存在
     *
     * @param lockKey 锁的键名
     * @return true表示锁存在
     */
    public boolean isLocked(String lockKey) {
        return Boolean.TRUE.equals(redisTemplate.hasKey(lockKey));
    }

    /**
     * 获取锁的剩余过期时间
     *
     * @param lockKey 锁的键名
     * @return 剩余时间（秒），-1表示永不过期，-2表示键不存在
     */
    public long getLockExpireTime(String lockKey) {
        Long expire = redisTemplate.getExpire(lockKey, TimeUnit.SECONDS);
        return expire != null ? expire : -2;
    }
}
