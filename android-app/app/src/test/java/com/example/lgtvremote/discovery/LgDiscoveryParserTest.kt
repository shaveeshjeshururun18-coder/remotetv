package com.example.lgtvremote.discovery

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LgDiscoveryParserTest {

    @Test
    fun isLgWebOsResponse_identifiesSsdpAndMdnsResponses() {
        val ssdp = """
            HTTP/1.1 200 OK
            ST: urn:lge-com:service:webos-second-screen:1
            SERVER: Linux/4.4.84 UPnP/1.0 LGE WebOS TV/4.5
            LOCATION: http://192.168.1.14:1524/desc.xml
        """.trimIndent()
        assertTrue(LgDiscoveryParser.isLgWebOsResponse(ssdp))
        assertTrue(LgDiscoveryParser.isLgWebOsResponse("_webos._tcp.local Living Room LG"))
        assertFalse(LgDiscoveryParser.isLgWebOsResponse("SERVER: Roku/12.5 UPnP/1.0"))
        assertFalse(LgDiscoveryParser.isLgWebOsResponse(""))
    }

    @Test
    fun extractHeaderAndWebOsVersion_parsesMetadataCleanly() {
        val ssdp = """
            HTTP/1.1 200 OK
            LOCATION: http://192.168.1.14:1524/desc.xml
            SERVER: Linux/4.4.84 UPnP/1.0 LGE WebOS TV/22.0
            USN: uuid:1234-5678::urn:lge-com:service:webos-second-screen:1
        """.trimIndent()

        assertEquals(
            "http://192.168.1.14:1524/desc.xml",
            LgDiscoveryParser.extractHeader(ssdp, "location"),
        )
        assertEquals(
            "webOS 22.0",
            LgDiscoveryParser.extractWebOsVersion(LgDiscoveryParser.extractHeader(ssdp, "SERVER")),
        )
    }

    @Test
    fun parseUpnpDeviceDescription_extractsFriendlyNameAndModel() {
        val xml = """
            <?xml version="1.0" encoding="utf-8"?>
            <root xmlns="urn:schemas-upnp-org:device-1-0">
              <device>
                <friendlyName>[LG] webOS TV OLED55C2 &amp; Sound</friendlyName>
                <manufacturer>LG Electronics</manufacturer>
                <modelName>OLED55C2PSA</modelName>
                <modelNumber>OLED55C2</modelNumber>
              </device>
            </root>
        """.trimIndent()

        val parsed = LgDiscoveryParser.parseUpnpDeviceDescription(xml)
        assertNotNull(parsed)
        assertEquals("[LG] webOS TV OLED55C2 & Sound", parsed?.friendlyName)
        assertEquals("OLED55C2PSA", parsed?.modelName)
        assertEquals("LG Electronics", parsed?.manufacturer)
        assertNull(LgDiscoveryParser.parseUpnpDeviceDescription("<empty/>"))
    }

    @Test
    fun isValidIpv4_rejectsInvalidOctetsAndAcceptsLocalIps() {
        assertTrue(LgDiscoveryParser.isValidIpv4("192.168.1.14"))
        assertTrue(LgDiscoveryParser.isValidIpv4("10.0.0.5"))
        assertFalse(LgDiscoveryParser.isValidIpv4("192.168.1.999"))
        assertFalse(LgDiscoveryParser.isValidIpv4("192.168.1"))
        assertFalse(LgDiscoveryParser.isValidIpv4("not-an-ip"))
    }

    @Test
    fun mergeDiscoveredTv_combinesProtocolsAndPreservesRicherMetadata() {
        val ssdpTv = DiscoveredLgTv(
            ip = "192.168.1.14",
            name = "LG webOS TV (192.168.1.14)",
            modelName = "LG webOS TV",
            protocol = DiscoveryProtocol.SSDP,
            latencyMs = 24,
        )
        val mdnsEnriched = DiscoveredLgTv(
            ip = "192.168.1.14",
            name = "Living Room LG OLED C2",
            modelName = "OLED55C2PSA",
            webOsVersion = "webOS 22",
            protocol = DiscoveryProtocol.MDNS,
            isPaired = true,
            latencyMs = 9,
        )

        val merged = LgDiscoveryParser.mergeDiscoveredTv(ssdpTv, mdnsEnriched)
        assertEquals(DiscoveryProtocol.SSDP_AND_MDNS, merged.protocol)
        assertEquals("Living Room LG OLED C2", merged.name)
        assertEquals("OLED55C2PSA", merged.modelName)
        assertEquals("webOS 22", merged.webOsVersion)
        assertTrue(merged.isPaired)
        assertEquals(9, merged.latencyMs)
    }

    @Test
    fun sortDiscoveredTvs_ordersActiveThenPairedThenLowestLatency() {
        val tvSlow = DiscoveredLgTv(ip = "192.168.1.30", name = "Den TV", latencyMs = 42)
        val tvPaired = DiscoveredLgTv(ip = "192.168.1.20", name = "Bedroom TV", isPaired = true, latencyMs = 15)
        val tvActive = DiscoveredLgTv(ip = "192.168.1.14", name = "Living Room TV", isActive = true, latencyMs = 20)
        val tvFast = DiscoveredLgTv(ip = "192.168.1.18", name = "Office TV", latencyMs = 6)

        val sorted = LgDiscoveryParser.sortDiscoveredTvs(listOf(tvSlow, tvFast, tvPaired, tvActive))
        assertEquals(
            listOf("192.168.1.14", "192.168.1.20", "192.168.1.18", "192.168.1.30"),
            sorted.map { it.ip },
        )
    }
}
