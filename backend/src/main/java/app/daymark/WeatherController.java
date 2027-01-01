package app.daymark;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.*;

interface WeatherProvider {
    record Weather(String place, String condition, int temperatureC, boolean mock) {}
    Weather lookup(BigDecimal lat, BigDecimal lng);
}

@Component
class MockWeatherProvider implements WeatherProvider {
    public Weather lookup(BigDecimal lat, BigDecimal lng) {
        return new Weather("示例地点", "晴", 22, true);
    }
}

@RestController
class WeatherController {
    private final StringRedisTemplate redis;
    private final WeatherProvider provider;
    private final ObjectMapper json;

    WeatherController(StringRedisTemplate redis, WeatherProvider provider, ObjectMapper json) {
        this.redis = redis;
        this.provider = provider;
        this.json = json;
    }

    @GetMapping("/api/v1/context/weather")
    WeatherProvider.Weather weather(@RequestParam @DecimalMin("-90") @DecimalMax("90") BigDecimal lat,
                                    @RequestParam @DecimalMin("-180") @DecimalMax("180") BigDecimal lng)
                                    throws JsonProcessingException {
        BigDecimal latitude = lat.setScale(2, RoundingMode.HALF_UP);
        BigDecimal longitude = lng.setScale(2, RoundingMode.HALF_UP);
        String key = "daymark:weather:" + latitude.toPlainString() + ":" + longitude.toPlainString();
        var cache = redis.opsForValue();
        String cached = cache.get(key);
        if (cached != null) return json.readValue(cached, WeatherProvider.Weather.class);
        var result = provider.lookup(latitude, longitude);
        cache.set(key, json.writeValueAsString(result), Duration.ofMinutes(30));
        return result;
    }
}
