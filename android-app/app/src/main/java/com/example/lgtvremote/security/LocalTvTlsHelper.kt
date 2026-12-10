package com.example.lgtvremote.security

import okhttp3.OkHttpClient
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * Security helper enforcing:
 * 1. Standard platform TLS certificate & hostname verification for general/PC HTTP(S) traffic.
 * 2. Narrowly scoped RFC1918 local-LAN-only pinned SHA-256 fingerprint verification for
 *    LG webOS self-signed `wss://:3001` endpoints (requiring explicit user approval per TV IP).
 * 3. Fixed WebViewAssetLoader HTTPS origin allowlisting so external web pages can never load
 *    inside the WebView or access the native Android JavaScript bridge.
 */
object LocalTvTlsHelper {
    const val WEBVIEW_APP_HOST = "appassets.androidplatform.net"
    const val WEBVIEW_ENTRY_URL = "https://$WEBVIEW_APP_HOST/assets/remote.html"

    /**
     * Returns true ONLY for the trusted local WebViewAssetLoader HTTPS app origin.
     */
    fun isAllowedWebViewUrl(scheme: String?, host: String?): Boolean {
        return scheme.equals("https", ignoreCase = true) &&
            host.equals(WEBVIEW_APP_HOST, ignoreCase = true)
    }

    /**
     * Validates that [host] is strictly a private RFC 1918 IPv4 LAN address
     * (10.0.0.0/8, 172.16.0.0/12, or 192.168.0.0/16).
     */
    fun isPrivateLanIpv4(host: String): Boolean {
        val clean = host.trim()
        val parts = clean.split(".")
        if (parts.size != 4) return false
        val octets = parts.map { part ->
            if (part.isEmpty() || part.length > 3 || !part.all { it.isDigit() }) return false
            val v = part.toIntOrNull() ?: return false
            if (v !in 0..255) return false
            v
        }
        val a = octets[0]
        val b = octets[1]
        return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168)
    }

    fun sha256Fingerprint(cert: X509Certificate): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(cert.encoded)
        return digest.joinToString(":") { byte -> "%02X".format(byte) }
    }

    fun fingerprintsMatch(expected: String?, actual: String?): Boolean {
        val a = expected?.trim()?.uppercase() ?: return false
        val b = actual?.trim()?.uppercase() ?: return false
        if (a.isEmpty() || b.isEmpty()) return false
        return MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))
    }

    private fun systemDefaultTrustManager(): X509TrustManager {
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        tmf.init(null as KeyStore?)
        return tmf.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
            ?: throw IllegalStateException("No system X509TrustManager available")
    }

    /**
     * Standard OkHttpClient with full platform CA certificate validation and strict hostname verification.
     * Used for PC server forwarding and all non-TV HTTP(S) traffic.
     */
    fun createStandardOkHttpClient(): OkHttpClient {
        return OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build()
    }

    /**
     * Builds an OkHttpClient strictly scoped to a single private-LAN LG TV IP.
     * - Standard CA-signed certificates are always validated normally.
     * - Self-signed TV certificates on RFC1918 LAN IPs are accepted ONLY if their leaf SHA-256
     *   fingerprint matches the user-approved pin stored for [expectedTvHost].
     * - Unknown self-signed certificates fail closed with [CertificateException] and trigger
     *   [onUnknownCertificate] so the UI can ask the user to inspect and approve the fingerprint.
     */
    fun createPinnedLanTvOkHttpClient(
        expectedTvHost: String,
        pinnedFingerprintProvider: (host: String) -> String?,
        onUnknownCertificate: (host: String, fingerprint: String) -> Unit
    ): OkHttpClient {
        val cleanHost = expectedTvHost.trim()
        val defaultTm = systemDefaultTrustManager()
        val defaultVerifier = HttpsURLConnection.getDefaultHostnameVerifier()

        // If the configured host is not a private LAN IPv4 address, fall back strictly to standard TLS.
        if (!isPrivateLanIpv4(cleanHost)) {
            return OkHttpClient.Builder()
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .pingInterval(15, TimeUnit.SECONDS)
                .build()
        }

        val pinnedTrustManager = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                defaultTm.checkClientTrusted(chain, authType)
            }

            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                if (chain.isNullOrEmpty()) {
                    throw CertificateException("Empty server certificate chain for $cleanHost")
                }
                try {
                    defaultTm.checkServerTrusted(chain, authType)
                    return
                } catch (standardError: CertificateException) {
                    val leaf = chain[0]
                    val actualFp = sha256Fingerprint(leaf)
                    val pinnedFp = pinnedFingerprintProvider(cleanHost)
                    if (fingerprintsMatch(pinnedFp, actualFp)) {
                        return
                    }
                    onUnknownCertificate(cleanHost, actualFp)
                    throw CertificateException(
                        "Self-signed TLS certificate for $cleanHost ($actualFp) is not pinned. User approval required.",
                        standardError
                    )
                }
            }

            override fun getAcceptedIssuers(): Array<X509Certificate> = defaultTm.acceptedIssuers
        }

        val sslContext = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf<TrustManager>(pinnedTrustManager), SecureRandom())
        }

        val scopedHostnameVerifier = HostnameVerifier { hostname, session ->
            if (defaultVerifier.verify(hostname, session)) {
                return@HostnameVerifier true
            }
            if (hostname != cleanHost || !isPrivateLanIpv4(hostname)) {
                return@HostnameVerifier false
            }
            val peerCert = try {
                session.peerCertificates.firstOrNull() as? X509Certificate
            } catch (_: Exception) {
                null
            } ?: return@HostnameVerifier false

            val actualFp = sha256Fingerprint(peerCert)
            val pinnedFp = pinnedFingerprintProvider(cleanHost)
            fingerprintsMatch(pinnedFp, actualFp)
        }

        return OkHttpClient.Builder()
            .sslSocketFactory(sslContext.socketFactory, pinnedTrustManager)
            .hostnameVerifier(scopedHostnameVerifier)
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .pingInterval(15, TimeUnit.SECONDS)
            .build()
    }
}
