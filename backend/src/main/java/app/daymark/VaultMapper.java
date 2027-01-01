package app.daymark;

import org.apache.ibatis.annotations.*;

@Mapper
interface VaultMapper {
    @Select("SELECT password_wrap, recovery_wrap FROM sync_vaults WHERE user_id = #{user}")
    VaultController.Vault find(long user);

    @Insert("""
        INSERT INTO sync_vaults(user_id, password_wrap, recovery_wrap)
        SELECT #{user}, #{passwordWrap}, #{recoveryWrap}
        WHERE NOT EXISTS (SELECT 1 FROM diary_entries WHERE user_id = #{user})
        ON CONFLICT (user_id) DO NOTHING
        """)
    int create(long user, String passwordWrap, String recoveryWrap);
}
