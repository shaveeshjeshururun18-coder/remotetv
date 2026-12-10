package com.example.lgtvremote.discovery

enum class DiscoveryProtocol(val label: String) {
    SSDP("SSDP"),
    MDNS("mDNS"),
    SSDP_AND_MDNS("SSDP + mDNS"),
    PORT_PROBE("LAN Probe"),
    SAVED("Saved TV"),
}

enum class ScanStage(val label: String) {
    CHECKING_WIFI("Checking local Wi-Fi network…"),
    SCANNING_SSDP("Scanning LG webOS via SSDP…"),
    SCANNING_MDNS("Scanning local mDNS services…"),
    VERIFYING_WEBOS("Verifying LG webOS endpoints…"),
    COMPLETED("Scan complete"),
}

enum class TvConnectionStatus {
    IDLE,
    CONNECTING,
    CONNECTED,
    PAIRING_REQUIRED,
    ERROR,
}

data class DiscoveredLgTv(
    val ip: String,
    val name: String,
    val modelName: String = "LG webOS TV",
    val webOsVersion: String? = null,
    val macAddress: String? = null,
    val usn: String? = null,
    val port: Int = 3000,
    val protocol: DiscoveryProtocol = DiscoveryProtocol.SSDP,
    val isPaired: Boolean = false,
    val isActive: Boolean = false,
    val latencyMs: Int? = null,
    val lastSeenEpochMs: Long = System.currentTimeMillis(),
)

data class UpnpTvInfo(
    val friendlyName: String?,
    val modelName: String?,
    val modelNumber: String?,
    val manufacturer: String?,
)

/**
 * Pure, deterministic parsing, validation, deduplication, and sorting logic
 * for local LG webOS TV network discovery (SSDP, mDNS, UPnP XML, and manual IP).
 */
object LgDiscoveryParser {

    private val lgMarkers = listOf(
        "lge-com:service:webos-second-screen",
        "webos",
        "lge webos tv",
        "lg electronics",
        "_webos._tcp",
        "_lg-smart-tv._tcp",
        "lge-tv",
        "lgtv",
        "lg smart tv",
    )

    private val ipv4Regex = Regex(
        "^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$"
    )

    private val webOsVersionRegex = Regex(
        "(?:webos|webos\\s*tv)[/\\s_-]*([0-9]+(?:\\.[0-9]+)?)",
        RegexOption.IGNORE_CASE,
    )

    fun isLgWebOsResponse(raw: String): Boolean {
        if (raw.isBlank()) return false
        val lower = raw.lowercase()
        return lgMarkers.any { lower.contains(it) }
    }

    fun isValidIpv4(ip: String): Boolean {
        return ipv4Regex.matches(ip.trim())
    }

    fun extractHeader(ssdpResponse: String, headerName: String): String? {
        val targetPrefix = "${headerName.lowercase()}:"
        return ssdpResponse
            .lineSequence()
            .map { it.trim() }
            .firstOrNull { it.lowercase().startsWith(targetPrefix) }
            ?.substringAfter(':')
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
    }

    fun extractWebOsVersion(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val match = webOsVersionRegex.find(raw) ?: return null
        val version = match.groupValues.getOrNull(1)?.takeIf { it.isNotBlank() } ?: return null
        return "webOS $version"
    }

    fun parseUpnpDeviceDescription(xml: String): UpnpTvInfo? {
        if (xml.isBlank()) return null
        val friendlyName = extractXmlTag(xml, "friendlyName")
        val modelName = extractXmlTag(xml, "modelName")
        val modelNumber = extractXmlTag(xml, "modelNumber")
        val manufacturer = extractXmlTag(xml, "manufacturer")
        if (friendlyName == null && modelName == null && modelNumber == null && manufacturer == null) {
            return null
        }
        return UpnpTvInfo(
            friendlyName = friendlyName,
            modelName = modelName,
            modelNumber = modelNumber,
            manufacturer = manufacturer,
        )
    }

    fun extractMdnsFriendlyName(rawAscii: String, fallbackIp: String): String {
        val cleaned = rawAscii
            .replace(Regex("[^\\x20-\\x7E]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        val lgMatch = Regex(
            "(?:\\[LG\\]\\s*webOS\\s*TV\\s*[A-Za-z0-9._ -]{2,28}|LG\\s+(?:OLED|QNED|NanoCell|UHD|webOS)?[A-Za-z0-9._ -]{2,28})",
            RegexOption.IGNORE_CASE,
        ).find(cleaned)?.value?.trim()
        return lgMatch?.takeIf { it.length >= 4 } ?: "LG webOS TV ($fallbackIp)"
    }

    fun mergeDiscoveredTv(existing: DiscoveredLgTv?, incoming: DiscoveredLgTv): DiscoveredLgTv {
        if (existing == null) return incoming

        val mergedProtocol = when {
            existing.protocol == incoming.protocol -> existing.protocol
            (existing.protocol == DiscoveryProtocol.SSDP && incoming.protocol == DiscoveryProtocol.MDNS) ||
                (existing.protocol == DiscoveryProtocol.MDNS && incoming.protocol == DiscoveryProtocol.SSDP) ||
                existing.protocol == DiscoveryProtocol.SSDP_AND_MDNS ||
                incoming.protocol == DiscoveryProtocol.SSDP_AND_MDNS -> DiscoveryProtocol.SSDP_AND_MDNS
            existing.protocol == DiscoveryProtocol.SAVED -> incoming.protocol
            incoming.protocol == DiscoveryProtocol.SAVED -> existing.protocol
            else -> existing.protocol
        }

        val existingGenericName = existing.name.startsWith("LG webOS TV (")
        val incomingGenericName = incoming.name.startsWith("LG webOS TV (")
        val mergedName = when {
            !incomingGenericName && existingGenericName -> incoming.name
            !existingGenericName -> existing.name
            else -> incoming.name
        }

        val mergedModel = when {
            incoming.modelName != "LG webOS TV" && existing.modelName == "LG webOS TV" -> incoming.modelName
            existing.modelName != "LG webOS TV" -> existing.modelName
            else -> incoming.modelName
        }

        val mergedLatency = listOfNotNull(existing.latencyMs, incoming.latencyMs).minOrNull()

        return existing.copy(
            name = mergedName,
            modelName = mergedModel,
            webOsVersion = existing.webOsVersion ?: incoming.webOsVersion,
            macAddress = existing.macAddress ?: incoming.macAddress,
            usn = existing.usn ?: incoming.usn,
            port = if (incoming.port == 3000 || incoming.port == 3001) incoming.port else existing.port,
            protocol = mergedProtocol,
            isPaired = existing.isPaired || incoming.isPaired,
            isActive = existing.isActive || incoming.isActive,
            latencyMs = mergedLatency,
            lastSeenEpochMs = maxOf(existing.lastSeenEpochMs, incoming.lastSeenEpochMs),
        )
    }

    fun sortDiscoveredTvs(tvs: List<DiscoveredLgTv>): List<DiscoveredLgTv> {
        return tvs.sortedWith(
            compareByDescending<DiscoveredLgTv> { it.isActive }
                .thenByDescending { it.isPaired }
                .thenBy { it.latencyMs ?: Int.MAX_VALUE }
                .thenBy { it.name.lowercase() }
                .thenBy { it.ip }
        )
    }

    private fun extractXmlTag(xml: String, tag: String): String? {
        val regex = Regex("<$tag\\b[^>]*>(.*?)</$tag>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
        return regex.find(xml)
            ?.groupValues
            ?.getOrNull(1)
            ?.replace("&amp;", "&")
            ?.replace("&lt;", "<")
            ?.replace("&gt;", ">")
            ?.replace("&quot;", "\"")
            ?.replace("&#39;", "'")
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
    }
}
