package app.daymark;

import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import static app.daymark.SyncController.*;

@Service
class SyncService {
    private final SyncMapper mapper;

    SyncService(SyncMapper mapper) {
        this.mapper = mapper;
    }

    @Transactional
    public PushResult push(long user, List<Change> changes) {
        // Stable order also prevents lock cycles across users submitting overlapping UUIDs.
        var ordered = new TreeMap<UUID, Change>();
        for (Change c : changes) {
            if (ordered.put(c.id(), c) != null ||
                (!c.isDeleted() && (c.encryptedPayload().isBlank() || c.iv().isBlank()))) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            }
        }
        Long current = mapper.lockVersion(user);
        if (current == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        long version = Math.incrementExact(current);
        var conflicts = new ArrayList<UUID>();
        for (Change c : ordered.values()) {
            if (c.baseVersion() > current) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            int rows = mapper.write(user, c.id().toString(), c.encryptedPayload(), c.iv(),
                                    version, c.isDeleted(), c.baseVersion());
            if (rows == 0) conflicts.add(c.id());
        }
        if (conflicts.size() == changes.size()) return new PushResult(current, conflicts);
        if (mapper.advance(user, version) != 1) throw new IllegalStateException("Version update failed");
        return new PushResult(version, conflicts);
    }

    public Page pull(long user, String cursor, int limit) {
        long version;
        String afterId;
        try {
            String[] parts = cursor.split(":", 2);
            version = Long.parseLong(parts[0]);
            if (version < 0) throw new IllegalArgumentException();
            afterId = parts.length == 2 ? UUID.fromString(parts[1]).toString() : null;
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }

        List<Entry> rows = mapper.page(user, version, afterId, limit + 1);
        if (rows.isEmpty()) return new Page(List.of(), cursor, false);
        boolean more = rows.size() > limit;
        Entry last = rows.get(Math.min(limit, rows.size()) - 1);
        // A version alone is safe only at the end of a batch.
        String next = Long.toString(last.syncVersion());
        if (more && rows.get(limit).syncVersion() == last.syncVersion()) next += ":" + last.id();
        return new Page(rows.subList(0, Math.min(limit, rows.size())), next, more);
    }
}
