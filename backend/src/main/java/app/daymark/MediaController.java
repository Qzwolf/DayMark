package app.daymark;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.time.Duration;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import software.amazon.awssdk.auth.credentials.*;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

@Configuration
class StorageConfig {
    @Bean
    S3Presigner presigner(@Value("${daymark.storage.endpoint}") URI endpoint,
                          @Value("${daymark.storage.access-key}") String access,
                          @Value("${daymark.storage.secret-key}") String secret,
                          @Value("${daymark.storage.region}") String region) {
        return S3Presigner.builder().endpointOverride(endpoint).region(Region.of(region))
            .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(access, secret)))
            .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
            .build();
    }
}

@RestController
class MediaController {
    private final MediaMapper media;
    private final S3Presigner presigner;
    private final String bucket;
    private final long maxBytes;

    MediaController(MediaMapper media, S3Presigner presigner,
                    @Value("${daymark.storage.bucket}") String bucket,
                    @Value("${daymark.storage.max-bytes}") long maxBytes) {
        this.media = media;
        this.presigner = presigner;
        this.bucket = bucket;
        this.maxBytes = maxBytes;
    }

    record Upload(@NotNull UUID diaryId, @NotBlank @Size(max = 32) String fileIv,
                  @NotNull @Positive Long sizeBytes) {}
    record Signed(UUID id, String ossKey, String uploadUrl, long expiresIn) {}
    record Download(String downloadUrl, long expiresIn) {}

    @GetMapping("/api/v1/media/{id}/presign-download")
    Download download(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        String key = media.downloadKey(Long.parseLong(jwt.getSubject()), id.toString());
        if (key == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        var signed = presigner.presignGetObject(p -> p.signatureDuration(Duration.ofMinutes(5))
            .getObjectRequest(r -> r.bucket(bucket).key(key)));
        return new Download(signed.url().toString(), 300);
    }

    @Transactional
    @PostMapping("/api/v1/media/presign-upload")
    public Signed upload(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Upload body) {
        if (body.sizeBytes() > maxBytes) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        long user = Long.parseLong(jwt.getSubject());
        UUID id = UUID.randomUUID();
        String key = "users/" + user + "/" + id;
        if (media.reserve(id.toString(), user, body.diaryId().toString(), key,
                          body.fileIv(), body.sizeBytes()) == 0)
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        var signed = presigner.presignPutObject(p -> p.signatureDuration(Duration.ofMinutes(5))
            .putObjectRequest(r -> r.bucket(bucket).key(key).contentLength(body.sizeBytes())));
        if (!signed.signedHeaders().containsKey("content-length"))
            throw new IllegalStateException("Missing signed Content-Length");
        return new Signed(id, key, signed.url().toString(), 300);
    }
}
