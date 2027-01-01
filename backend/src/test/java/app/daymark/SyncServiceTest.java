package app.daymark;

import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static app.daymark.SyncController.*;
import static org.junit.jupiter.api.Assertions.*;

class SyncServiceTest {
    private final UUID a = new UUID(0, 1);
    private final UUID b = new UUID(0, 2);
    private final Stub mapper = new Stub();
    private final SyncService service = new SyncService(mapper);

    private static class Stub implements SyncMapper {
        long version = 5;
        Map<String, Long> versions = new HashMap<>();
        List<Entry> rows = List.of();

        public Long lockVersion(long user) { return version; }
        public int advance(long user, long next) { version = next; return 1; }
        public int write(long user, String id, String payload, String iv, long next, boolean deleted, long base) {
            if (versions.getOrDefault(id, 0L) > base) return 0;
            versions.put(id, next);
            return 1;
        }
        public List<Entry> page(long user, long version, String afterId, int count) {
            return rows.stream().filter(e -> e.syncVersion() > version ||
                (afterId != null && e.syncVersion() == version && e.id().compareTo(afterId) > 0))
                .limit(count).toList();
        }
    }

    private Change edit(UUID id, long base) {
        return new Change(id, base, "cipher", "iv", false);
    }

    @Test
    void mixedBatchPreservesNewerRecordAndCommitsEqualVersion() {
        mapper.versions.put(a.toString(), 5L);
        mapper.versions.put(b.toString(), 4L);
        var result = service.push(1, List.of(edit(a, 4), edit(b, 4)));
        assertEquals(new PushResult(6, List.of(a)), result);
        assertEquals(5L, mapper.versions.get(a.toString()));
        assertEquals(6L, mapper.versions.get(b.toString()));
        assertEquals(6, mapper.version);
    }

    @Test
    void staleDeleteDoesNotAdvanceVersion() {
        mapper.versions.put(a.toString(), 5L);
        var result = service.push(1, List.of(new Change(a, 2L, "", "", true)));
        assertEquals(new PushResult(5, List.of(a)), result);
        assertEquals(5, mapper.version);
    }

    @Test
    void rejectsDuplicateAndFutureBase() {
        assertThrows(ResponseStatusException.class, () -> service.push(1, List.of(edit(a, 0), edit(a, 0))));
        assertThrows(ResponseStatusException.class, () -> service.push(1, List.of(edit(b, 6))));
        assertTrue(mapper.versions.isEmpty());
    }

    @Test
    void splitVersionResumesWithoutLosingTombstones() {
        mapper.rows = List.of(new Entry(a.toString(), "cipher", "iv", 5, false),
                              new Entry(b.toString(), "", "", 5, true));
        var first = service.pull(1, "4", 1);
        assertTrue(first.hasMore());
        assertEquals("5:" + a, first.nextCursor());
        var second = service.pull(1, first.nextCursor(), 1);
        assertTrue(second.changes().get(0).isDeleted());
        assertEquals("5", second.nextCursor());
        assertFalse(second.hasMore());
        assertTrue(service.pull(1, "5", 1).changes().isEmpty());
    }
}
