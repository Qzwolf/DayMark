package app.daymark;

import org.apache.ibatis.annotations.*;

@Mapper
interface UserMapper {
    record Account(long id, String passwordHash, String kdfSalt) {}

    @Insert("""
        INSERT INTO users(email, password_hash, kdf_salt) VALUES(#{email}, #{hash}, #{salt})
        ON CONFLICT(email) DO NOTHING
        """)
    int register(String email, String hash, String salt);

    @Select("SELECT id, password_hash, kdf_salt FROM users WHERE email = #{email}")
    Account byEmail(String email);

    @Select("SELECT id, password_hash, kdf_salt FROM users WHERE id = #{id}")
    Account byId(long id);
}
