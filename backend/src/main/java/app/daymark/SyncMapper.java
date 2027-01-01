package app.daymark;

import java.util.List;
import org.apache.ibatis.annotations.*;
import app.daymark.SyncController.Entry;

@Mapper
interface SyncMapper {
    @Select("SELECT current_version FROM users WHERE id = #{user} FOR UPDATE")
    Long lockVersion(long user);

    @Update("UPDATE users SET current_version = #{version} WHERE id = #{user}")
    int advance(long user, long version);

    // A global UUID collision must never change the owner, even on concurrent inserts.
    @Insert("""
        INSERT INTO diary_entries(id, user_id, encrypted_payload, iv, sync_version, is_deleted)
        VALUES (CAST(#{id} AS uuid), #{user}, #{payload}, #{iv}, #{version}, #{deleted})
        ON CONFLICT (id) DO UPDATE SET
          encrypted_payload = EXCLUDED.encrypted_payload, iv = EXCLUDED.iv,
          sync_version = EXCLUDED.sync_version, is_deleted = EXCLUDED.is_deleted,
          updated_at = clock_timestamp()
        WHERE diary_entries.user_id = EXCLUDED.user_id
          AND diary_entries.sync_version <= #{base}
        """)
    int write(long user, String id, String payload, String iv, long version, boolean deleted, long base);

    @Select("""
        <script>
        SELECT id::text, encrypted_payload, iv, sync_version, is_deleted
        FROM diary_entries WHERE user_id = #{user} AND
        <choose>
          <when test="afterId != null">
            (sync_version, id) &gt; (#{version}, CAST(#{afterId} AS uuid))
          </when>
          <otherwise>sync_version &gt; #{version}</otherwise>
        </choose>
        ORDER BY sync_version, id LIMIT #{count}
        </script>
        """)
    List<Entry> page(long user, long version, String afterId, int count);
}
