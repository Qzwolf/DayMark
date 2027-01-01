package app.daymark;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/sync/vault")
class VaultController {
    private final VaultMapper vaults;
    private final SyncMapper sync;

    VaultController(VaultMapper vaults, SyncMapper sync) {
        this.vaults = vaults;
        this.sync = sync;
    }

    record Vault(@NotBlank @Size(max = 4096) String passwordWrap,
                 @NotBlank @Size(max = 4096) String recoveryWrap) {}

    @GetMapping
    Vault get(@AuthenticationPrincipal Jwt jwt) {
        Vault vault = vaults.find(Long.parseLong(jwt.getSubject()));
        if (vault == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return vault;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public void create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Vault vault) {
        long user = Long.parseLong(jwt.getSubject());
        // Serialize first setup with pushes. A populated account cannot be re-keyed this way.
        Long version = sync.lockVersion(user);
        if (version == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        if (version != 0 || vaults.create(user, vault.passwordWrap(), vault.recoveryWrap()) == 0)
            throw new ResponseStatusException(HttpStatus.CONFLICT);
    }
}
