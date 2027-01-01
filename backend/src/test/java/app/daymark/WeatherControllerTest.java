package app.daymark;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.*;

class WeatherControllerTest {
    @Test
    @SuppressWarnings("unchecked")
    void cachesOnlyRoundedCoordinatesForThirtyMinutes() throws Exception {
        var redis = mock(StringRedisTemplate.class);
        ValueOperations<String, String> cache = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(cache);
        var provider = mock(WeatherProvider.class);
        var json = new ObjectMapper();
        var api = new WeatherController(redis, provider, json);
        var result = new WeatherProvider.Weather("示例地点", "晴", 22, true);
        when(provider.lookup(new BigDecimal("31.24"), new BigDecimal("-1.20"))).thenReturn(result);
        var key = "daymark:weather:31.24:-1.20";
        var encoded = json.writeValueAsString(result);
        when(cache.get(key)).thenReturn(null, encoded);
        assertEquals(result, api.weather(new BigDecimal("31.235"), new BigDecimal("-1.2")));
        verify(cache).set(key, encoded, Duration.ofMinutes(30));
        assertEquals(result, api.weather(new BigDecimal("31.239"), new BigDecimal("-1.201")));
        verify(provider, times(1)).lookup(any(), any());
    }
}
