package app.daymark;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/sync")
class SyncController {
    private final SyncService service;

    SyncController(SyncService service) {
        this.service = service;
    }

    record Change(@NotNull UUID id, @NotNull @PositiveOrZero Long baseVersion,
                  @NotNull @Size(max = 1048576) String encryptedPayload,
                  @NotNull @Size(max = 32) String iv, @NotNull Boolean isDeleted) {}

    record Push(@NotEmpty @Size(max = 100) List<@NotNull @Valid Change> changes) {}
    record PushResult(long newVersion, List<UUID> conflicts) {}
    record Entry(String id, String encryptedPayload, String iv, long syncVersion, boolean isDeleted) {}
    record Page(List<Entry> changes, String nextCursor, boolean hasMore) {}

    @PostMapping("/push")
    PushResult push(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Push body) {
        return service.push(Long.parseLong(jwt.getSubject()), body.changes());
    }

    @GetMapping("/pull")
    Page pull(@AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue = "0") String cursor,
              @RequestParam(defaultValue = "50") @Min(1) @Max(200) int limit) {
        return service.pull(Long.parseLong(jwt.getSubject()), cursor, limit);
    }
}
