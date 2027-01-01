package app.daymark;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;
import static app.daymark.SyncController.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
class PostgresIT {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired SyncService sync;
    @Autowired JdbcTemplate jdbc;

    private String registerAndLogin(String email) throws Exception {
        String credentials = json.writeValueAsString(Map.of("email", email, "password", "login-password"));
        mvc.perform(post("/api/v1/auth/register").contentType("application/json").content(credentials))
            .andExpect(status().isCreated());
        var login = mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(credentials))
            .andExpect(status().isOk()).andReturn().getResponse();
        return "Bearer " + json.readTree(login.getContentAsString()).get("accessToken").asText();
    }

    @Test
    void vaultFirstWriterWinsAndMediaDownloadsAreIsolated() throws Exception {
        String email = UUID.randomUUID() + "@example.org";
        String other = UUID.randomUUID() + "@example.org";
        var pool = Executors.newFixedThreadPool(2);
        try {
            String bearer = registerAndLogin(email);
            String outsider = registerAndLogin(other);
            String path = "/api/v1/sync/vault";
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).header("Authorization", bearer)).andExpect(status().isNotFound());
            mvc.perform(post(path).header("Authorization", bearer).contentType("application/json")
                .content(json.writeValueAsString(Map.of("passwordWrap", " ", "recoveryWrap", "r"))))
                .andExpect(status().isBadRequest());
            var barrier = new CyclicBarrier(2);
            Callable<Integer> initial = () -> {
                String token = UUID.randomUUID().toString();
                var jsonBody = json.writeValueAsString(Map.of("passwordWrap", "p-" + token, "recoveryWrap", "r-" + token));
                barrier.await(5, TimeUnit.SECONDS);
                return mvc.perform(post(path).header("Authorization", bearer).contentType("application/json")
                    .content(jsonBody)).andReturn().getResponse().getStatus();
            };
            var a = pool.submit(initial);
            var b = pool.submit(initial);
            assertEquals(Set.of(201, 409), Set.of(a.get(10, TimeUnit.SECONDS), b.get(10, TimeUnit.SECONDS)));
            var stored = json.readTree(mvc.perform(get(path).header("Authorization", bearer))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
            assertEquals(stored.get("passwordWrap").asText().substring(2), stored.get("recoveryWrap").asText().substring(2));
            mvc.perform(get(path).header("Authorization", outsider)).andExpect(status().isNotFound());

            UUID diary = UUID.randomUUID();
            mvc.perform(post("/api/v1/sync/push").header("Authorization", bearer).contentType("application/json")
                .content(json.writeValueAsString(new Push(List.of(new Change(diary, 0L, "cipher", "iv", false))))))
                .andExpect(status().isOk());
            var upload = mvc.perform(post("/api/v1/media/presign-upload").header("Authorization", bearer)
                .contentType("application/json").content(json.writeValueAsString(Map.of(
                    "diaryId", diary, "fileIv", "iv", "sizeBytes", 512))))
                .andExpect(status().isOk()).andReturn().getResponse();
            var media = json.readTree(upload.getContentAsString());
            String download = "/api/v1/media/" + media.get("id").asText() + "/presign-download";
            mvc.perform(get(download).header("Authorization", outsider)).andExpect(status().isNotFound());
            mvc.perform(get(download).header("Authorization", bearer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.expiresIn").value(300))
                .andExpect(jsonPath("$.downloadUrl").value(org.hamcrest.Matchers.containsString(media.get("ossKey").asText())));
            mvc.perform(post("/api/v1/sync/push").header("Authorization", bearer).contentType("application/json")
                .content(json.writeValueAsString(new Push(List.of(new Change(diary, 1L, "", "", true))))))
                .andExpect(status().isOk());
            mvc.perform(get(download).header("Authorization", bearer)).andExpect(status().isNotFound());
        } finally {
            pool.shutdownNow();
            jdbc.update("DELETE FROM users WHERE email IN (?,?)", email, other);
        }
    }

    @Test
    void concurrentPushIsolationRollbackAndAuthentication() throws Exception {
        String email = UUID.randomUUID() + "@example.org";
        String credentials = json.writeValueAsString(Map.of("email", email, "password", "login-password"));
        mvc.perform(post("/api/v1/auth/register").contentType("application/json").content(credentials))
            .andExpect(status().isCreated());
        var login = mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(credentials))
            .andExpect(status().isOk()).andReturn().getResponse();
        var tokens = json.readTree(login.getContentAsString());
        assertEquals(8, Base64.getDecoder().decode(tokens.get("kdfSalt").asText()).length);
        String bearer = "Bearer " + tokens.get("accessToken").asText();
        String refresh = tokens.get("refreshToken").asText();
        mvc.perform(get("/api/v1/sync/pull?limit=0").header("Authorization", bearer))
            .andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/auth/refresh").contentType("application/json")
            .content(json.writeValueAsString(Map.of("refreshToken", tokens.get("accessToken").asText()))))
            .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/sync/pull").header("Authorization", "Bearer " + refresh))
            .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/v1/auth/refresh").contentType("application/json")
            .content(json.writeValueAsString(Map.of("refreshToken", refresh))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.kdfSalt").value(tokens.get("kdfSalt").asText()));

        long user = jdbc.queryForObject("SELECT id FROM users WHERE email=?", Long.class, email);
        long other = jdbc.queryForObject("""
            INSERT INTO users(email,password_hash,kdf_salt) VALUES (?, 'unused', 'unused') RETURNING id
            """, Long.class, UUID.randomUUID() + "@example.org");
        UUID id = UUID.randomUUID();
        var change = new Change(id, 0L, "first", "iv", false);
        mvc.perform(post("/api/v1/sync/push").header("Authorization", bearer).contentType("application/json")
            .content(json.writeValueAsString(new Push(List.of(change)))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.newVersion").value(1));
        mvc.perform(post("/api/v1/sync/vault").header("Authorization", bearer).contentType("application/json")
            .content(json.writeValueAsString(Map.of("passwordWrap", "p", "recoveryWrap", "r"))))
            .andExpect(status().isConflict());
        assertEquals(List.of(id), sync.push(other, List.of(change)).conflicts());
        assertTrue(sync.pull(other, "0", 50).changes().isEmpty());

        var pool = Executors.newFixedThreadPool(2);
        try {
            var barrier = new CyclicBarrier(2);
            Callable<PushResult> writer = () -> {
                barrier.await(5, TimeUnit.SECONDS);
                return sync.push(user, List.of(new Change(id, 1L, UUID.randomUUID().toString(), "iv", false)));
            };
            var first = pool.submit(writer);
            var second = pool.submit(writer);
            var one = first.get(10, TimeUnit.SECONDS);
            var two = second.get(10, TimeUnit.SECONDS);
            assertEquals(1, one.conflicts().size() + two.conflicts().size());
            assertEquals(2, one.newVersion());
            assertEquals(2, two.newVersion());
        } finally {
            pool.shutdownNow();
        }
        UUID a = new UUID(Long.MIN_VALUE, new Random().nextLong());
        UUID b = new UUID(Long.MAX_VALUE, new Random().nextLong());
        assertThrows(ResponseStatusException.class, () -> sync.push(user, List.of(
            new Change(a, 0L, "cipher", "iv", false), new Change(b, 9L, "cipher", "iv", false))));
        assertEquals(1, sync.pull(user, "0", 50).changes().size());
        var result = sync.push(user, List.of(change, new Change(a, 0L, "cipher", "iv", false),
            new Change(b, 0L, "cipher", "iv", false)));
        assertEquals(new PushResult(3, List.of(id)), result);
        var page = sync.pull(user, "2", 1);
        assertTrue(page.hasMore());
        var last = sync.pull(user, page.nextCursor(), 1);
        assertNotEquals(page.changes().get(0).id(), last.changes().get(0).id());
        assertEquals("3", last.nextCursor());

        mvc.perform(post("/api/v1/media/presign-upload").header("Authorization", bearer)
            .contentType("application/json").content(json.writeValueAsString(Map.of(
                "diaryId", id, "fileIv", "iv", "sizeBytes", 10485761))))
            .andExpect(status().isPayloadTooLarge());
        mvc.perform(post("/api/v1/media/presign-upload").header("Authorization", bearer)
            .contentType("application/json").content(json.writeValueAsString(Map.of(
                "diaryId", id, "fileIv", "iv", "sizeBytes", 512))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.expiresIn").value(300))
            .andExpect(jsonPath("$.uploadUrl").value(org.hamcrest.Matchers.containsString("content-length")));
        sync.push(user, List.of(new Change(id, 2L, "", "", true)));
        mvc.perform(get("/api/v1/sync/pull?cursor=3").header("Authorization", bearer))
            .andExpect(status().isOk()).andExpect(jsonPath("$.changes[0].isDeleted").value(true));
        jdbc.update("DELETE FROM users WHERE id IN (?,?)", user, other);
    }
}
