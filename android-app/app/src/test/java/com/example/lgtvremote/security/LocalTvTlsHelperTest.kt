package com.example.lgtvremote.security

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalTvTlsHelperTest {

    @Test
    fun `isAllowedWebViewUrl permits only fixed HTTPS appassets origin`() {
        assertTrue(LocalTvTlsHelper.isAllowedWebViewUrl("https", "appassets.androidplatform.net"))
        assertFalse(LocalTvTlsHelper.isAllowedWebViewUrl("http", "appassets.androidplatform.net"))
        assertFalse(LocalTvTlsHelper.isAllowedWebViewUrl("https", "evil.example"))
        assertFalse(LocalTvTlsHelper.isAllowedWebViewUrl("file", ""))
        assertFalse(LocalTvTlsHelper.isAllowedWebViewUrl("javascript", null))
    }

    @Test
    fun `isPrivateLanIpv4 accepts RFC1918 addresses and rejects public or loopback hosts`() {
        assertTrue(LocalTvTlsHelper.isPrivateLanIpv4("192.168.1.2"))
        assertTrue(LocalTvTlsHelper.isPrivateLanIpv4("10.0.0.15"))
        assertTrue(LocalTvTlsHelper.isPrivateLanIpv4("172.16.0.1"))
        assertTrue(LocalTvTlsHelper.isPrivateLanIpv4("172.31.255.254"))

        assertFalse(LocalTvTlsHelper.isPrivateLanIpv4("127.0.0.1"))
        assertFalse(LocalTvTlsHelper.isPrivateLanIpv4("169.254.169.254"))
        assertFalse(LocalTvTlsHelper.isPrivateLanIpv4("172.32.0.1"))
        assertFalse(LocalTvTlsHelper.isPrivateLanIpv4("8.8.8.8"))
        assertFalse(LocalTvTlsHelper.isPrivateLanIpv4("example.com"))
    }

    @Test
    fun `fingerprintsMatch performs case-insensitive constant-time comparison and rejects blanks`() {
        val fp = "AA:BB:CC:DD:EE:FF"
        assertTrue(LocalTvTlsHelper.fingerprintsMatch(fp, "aa:bb:cc:dd:ee:ff"))
        assertFalse(LocalTvTlsHelper.fingerprintsMatch(fp, "AA:BB:CC:DD:EE:00"))
        assertFalse(LocalTvTlsHelper.fingerprintsMatch(null, fp))
        assertFalse(LocalTvTlsHelper.fingerprintsMatch("", ""))
    }
}
