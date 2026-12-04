package vn.workspacehub.user.util;

import lombok.extern.slf4j.Slf4j;

import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Slf4j
public class GeoIpUtils {

    // Kept well under the frontend session request timeout so a slow lookup cannot drop a rotated cookie.
    private static final Duration CONNECT_TIMEOUT = Duration.ofMillis(1_000);
    private static final Duration REQUEST_TIMEOUT = Duration.ofMillis(1_500);
    private static final String UNKNOWN_LOCATION = "Unknown";
    private static final String LOCAL_NETWORK = "Local Network";
    // Dotted IPv4 or anything containing ':' (IPv6) is parsed by InetAddress without a DNS lookup.
    private static final Pattern IP_LITERAL =
            Pattern.compile("^(\\d{1,3}(\\.\\d{1,3}){3}|[0-9a-fA-F:.]*:[0-9a-fA-F:.]*)$");

    private static final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(CONNECT_TIMEOUT)
            .build();

    public static String getLocationFromIp(String ipAddress) {
        if (ipAddress == null || ipAddress.isBlank()) {
            return UNKNOWN_LOCATION;
        }

        if (isNonPublicAddress(ipAddress)) {
            return LOCAL_NETWORK;
        }

        try {
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create("http://ip-api.com/json/" + ipAddress + "?fields=status,country,city"))
                    .timeout(REQUEST_TIMEOUT)
                    .GET()
                    .build();

            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());

            if (response.statusCode() == 200) {
                String body = response.body();
                if (body.contains("\"status\":\"success\"")) {
                    String city = extractField(body, "city");
                    String country = extractField(body, "country");
                    if (city != null && country != null) {
                        return city + ", " + country;
                    }
                }
            }
        } catch (Exception e) {
            log.warn("Failed to fetch GeoIP for {}: {}", ipAddress, e.getMessage());
        }

        return UNKNOWN_LOCATION;
    }

    /** Literal-only parse (no DNS): loopback, link-local, RFC1918 and IPv6 ULA addresses are not geolocatable. */
    static boolean isNonPublicAddress(String ipAddress) {
        if (!IP_LITERAL.matcher(ipAddress).matches()) {
            return true;
        }
        try {
            InetAddress address = InetAddress.getByName(ipAddress);
            if (address.isLoopbackAddress() || address.isLinkLocalAddress()
                    || address.isSiteLocalAddress() || address.isAnyLocalAddress()) {
                return true;
            }
            byte[] bytes = address.getAddress();
            return bytes.length == 16 && (bytes[0] & 0xFE) == 0xFC;
        } catch (UnknownHostException e) {
            return true;
        }
    }

    private static String extractField(String json, String field) {
        Pattern pattern = Pattern.compile("\"" + field + "\":\"([^\"]+)\"");
        Matcher matcher = pattern.matcher(json);
        if (matcher.find()) {
            return matcher.group(1);
        }
        return null;
    }
}

