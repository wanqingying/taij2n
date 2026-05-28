-- 用户表：包含常见字段类型（VARCHAR、INTEGER、BOOLEAN、TIMESTAMP、TEXT）
CREATE TABLE IF NOT EXISTS users (
    id           BIGSERIAL PRIMARY KEY,
    username     VARCHAR(50)  NOT NULL UNIQUE,
    email        VARCHAR(100) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name    VARCHAR(100),
    phone        VARCHAR(20),
    age          INTEGER,
    is_active    BOOLEAN      NOT NULL DEFAULT TRUE,
    avatar_url   TEXT,
    created_at   TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMP    NOT NULL DEFAULT NOW()
);
