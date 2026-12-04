package vn.workspacehub.user.util;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class GeoIpUtilsTest {
    @Test
    void privateAndLoopbackAddressesAreNotGeolocated() {
        assertTrue(GeoIpUtils.isNonPublicAddress("127.0.0.1"));
        assertTrue(GeoIpUtils.isNonPublicAddress("10.0.0.5"));
        assertTrue(GeoIpUtils.isNonPublicAddress("172.18.0.3"));
        assertTrue(GeoIpUtils.isNonPublicAddress("192.168.1.10"));
        assertTrue(GeoIpUtils.isNonPublicAddress("::1"));
        assertTrue(GeoIpUtils.isNonPublicAddress("fe80::1"));
        assertTrue(GeoIpUtils.isNonPublicAddress("fd12:3456::1"));
        assertTrue(GeoIpUtils.isNonPublicAddress("not-an-ip"));
    }

    @Test
    void publicAddressesAreGeolocated() {
        assertFalse(GeoIpUtils.isNonPublicAddress("203.0.113.10"));
        assertFalse(GeoIpUtils.isNonPublicAddress("172.32.0.1"));
        assertFalse(GeoIpUtils.isNonPublicAddress("2001:db8::1"));
    }
}
