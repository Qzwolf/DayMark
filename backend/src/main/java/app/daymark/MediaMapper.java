package app.daymark;

import org.apache.ibatis.annotations.*;

@Mapper
interface MediaMapper {
    @Select("""
        SELECT m.oss_key FROM media_files m
        JOIN diary_entries d ON d.id = m.diary_id AND d.user_id = m.user_id
        WHERE m.user_id = #{user} AND m.id = CAST(#{id} AS uuid) AND NOT d.is_deleted
        """)
    String downloadKey(long user, String id);

    @Insert("""
        INSERT INTO media_files(id, user_id, diary_id, oss_key, file_iv, size_bytes)
        SELECT CAST(#{id} AS uuid), user_id, id, #{key}, #{iv}, #{size}
        FROM diary_entries
        WHERE user_id = #{user} AND id = CAST(#{diary} AS uuid) AND NOT is_deleted
        """)
    int reserve(String id, long user, String diary, String key, String iv, long size);
}
