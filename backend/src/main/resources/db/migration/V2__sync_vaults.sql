CREATE TABLE sync_vaults (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    password_wrap TEXT NOT NULL CHECK (length(password_wrap) BETWEEN 1 AND 4096),
    recovery_wrap TEXT NOT NULL CHECK (length(recovery_wrap) BETWEEN 1 AND 4096)
);
