package app.daymark;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.*;
import javax.crypto.SecretKey;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import app.daymark.UserMapper.Account;

@RestController
@RequestMapping("/api/v1/auth")
class AuthController {
    private final UserMapper users;
    private final BCryptPasswordEncoder passwords;
    private final JwtEncoder encoder;
    private final JwtDecoder refreshDecoder;
    private final SecureRandom random = new SecureRandom();
    private final String dummyHash;

    AuthController(UserMapper users, BCryptPasswordEncoder passwords, JwtEncoder encoder, SecretKey key) {
        this.users = users;
        this.passwords = passwords;
        this.encoder = encoder;
        this.refreshDecoder = SecurityConfig.decoder(key, "refresh");
        this.dummyHash = passwords.encode(UUID.randomUUID().toString());
    }

    record Credentials(@Email @NotBlank @Size(max = 254) String email,
                       @NotBlank @Size(min = 8, max = 72) String password) {
        Credentials {
            if (email != null) email = email.strip().toLowerCase(Locale.ROOT);
            if (password != null && password.getBytes(StandardCharsets.UTF_8).length > 72)
                throw new IllegalArgumentException("Password exceeds bcrypt byte limit");
        }
    }
    record Refresh(@NotBlank @Size(max = 4096) String refreshToken) {}
    record Tokens(String accessToken, String refreshToken, String kdfSalt, long expiresIn) {}

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    void register(@Valid @RequestBody Credentials body) {
        byte[] salt = new byte[8];
        random.nextBytes(salt);
        if (users.register(body.email(), passwords.encode(body.password()),
                Base64.getEncoder().encodeToString(salt)) == 0)
            throw new ResponseStatusException(HttpStatus.CONFLICT);
    }

    @PostMapping("/login")
    Tokens login(@Valid @RequestBody Credentials body) {
        Account account = users.byEmail(body.email());
        if (!passwords.matches(body.password(), account == null ? dummyHash : account.passwordHash())
                || account == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return tokens(account);
    }

    @PostMapping("/refresh")
    Tokens refresh(@Valid @RequestBody Refresh body) {
        try {
            Jwt token = refreshDecoder.decode(body.refreshToken());
            Account account = users.byId(Long.parseLong(token.getSubject()));
            if (account != null) return tokens(account);
        } catch (JwtException | NumberFormatException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    }

    private Tokens tokens(Account user) {
        return new Tokens(issue(user.id(), "access", 900), issue(user.id(), "refresh", 2592000),
                          user.kdfSalt(), 900);
    }

    private String issue(long user, String type, long seconds) {
        Instant now = Instant.now();
        var claims = JwtClaimsSet.builder().issuer("daymark").subject(Long.toString(user))
            .issuedAt(now).expiresAt(now.plusSeconds(seconds)).id(UUID.randomUUID().toString())
            .claim("token_use", type).build();
        return encoder.encode(JwtEncoderParameters.from(
            JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
    }
}
