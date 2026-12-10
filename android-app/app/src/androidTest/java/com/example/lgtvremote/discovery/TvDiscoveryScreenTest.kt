package com.example.lgtvremote.discovery

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.lgtvremote.theme.LGTVRemoteTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class TvDiscoveryScreenTest {

    @get:Rule
    val composeTestRule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun discoveredLgTvs_areDisplayedAndSelectable() {
        var selectedIp: String? = null
        val tvs = listOf(
            DiscoveredLgTv(
                ip = "192.168.1.14",
                name = "Living Room LG OLED C2",
                modelName = "OLED55C2",
                webOsVersion = "webOS 22",
                protocol = DiscoveryProtocol.SSDP_AND_MDNS,
                isPaired = true,
                latencyMs = 9,
            ),
            DiscoveredLgTv(
                ip = "192.168.1.22",
                name = "Bedroom LG webOS TV",
                protocol = DiscoveryProtocol.SSDP,
                latencyMs = 17,
            ),
        )

        composeTestRule.setContent {
            LGTVRemoteTheme(darkTheme = false, dynamicColor = false) {
                TvDiscoveryScreen(
                    state = TvDiscoveryUiState(
                        isScanning = false,
                        scanStage = ScanStage.COMPLETED,
                        scanProgress = 1f,
                        tvs = tvs,
                    ),
                    onRescan = {},
                    onStopScan = {},
                    onTvClick = { selectedIp = it.ip },
                    onOpenManualIp = {},
                    onDismissManualIp = {},
                    onManualIpChange = {},
                    onSubmitManualIp = {},
                    onDismissError = {},
                )
            }
        }

        composeTestRule.onNodeWithText("Nearby LG TVs").assertIsDisplayed()
        composeTestRule.onNodeWithText("Living Room LG OLED C2").assertIsDisplayed()
        composeTestRule.onNodeWithText("Bedroom LG webOS TV").assertIsDisplayed()

        composeTestRule.onNodeWithTag("tv_card_192.168.1.14").performClick()
        assertEquals("192.168.1.14", selectedIp)
    }

    @Test
    fun wifiDisconnectedState_showsActionableMessage() {
        composeTestRule.setContent {
            LGTVRemoteTheme(darkTheme = false, dynamicColor = false) {
                TvDiscoveryScreen(
                    state = TvDiscoveryUiState(
                        isScanning = false,
                        isWifiDisconnected = true,
                        errorMessage = "Connect your phone to the same Wi-Fi network.",
                    ),
                    onRescan = {},
                    onStopScan = {},
                    onTvClick = {},
                    onOpenManualIp = {},
                    onDismissManualIp = {},
                    onManualIpChange = {},
                    onSubmitManualIp = {},
                    onDismissError = {},
                )
            }
        }

        composeTestRule.onNodeWithTag("wifi_disconnected_card").assertIsDisplayed()
        composeTestRule.onNodeWithText("Not Connected to Wi-Fi").assertIsDisplayed()
        composeTestRule.onNodeWithText("Retry Scan").assertIsDisplayed()
    }
}
