package com.example.lgtvremote.discovery

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class TvDiscoveryViewModelTest {

    private val testDispatcher = StandardTestDispatcher()

    @Before
    fun setUp() {
        Dispatchers.setMain(testDispatcher)
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    @Test
    fun init_automaticallyScansAndMergesDiscoveredLgTvs() = runTest {
        val fakeScanner = FakeLgTvScanner(
            events = listOf(
                ScanEvent.StageChanged(ScanStage.SCANNING_SSDP, 0.35f),
                ScanEvent.TvFound(
                    DiscoveredLgTv(
                        ip = "192.168.1.14",
                        name = "LG webOS TV (192.168.1.14)",
                        protocol = DiscoveryProtocol.SSDP,
                        latencyMs = 20,
                    )
                ),
                ScanEvent.TvFound(
                    DiscoveredLgTv(
                        ip = "192.168.1.14",
                        name = "Living Room OLED C2",
                        modelName = "OLED55C2",
                        protocol = DiscoveryProtocol.MDNS,
                        isPaired = true,
                        latencyMs = 9,
                    )
                ),
                ScanEvent.TvFound(
                    DiscoveredLgTv(
                        ip = "192.168.1.22",
                        name = "Bedroom LG 32LM636B",
                        protocol = DiscoveryProtocol.SSDP,
                        latencyMs = 15,
                    )
                ),
                ScanEvent.Completed(durationMs = 820L),
            )
        )

        val viewModel = TvDiscoveryViewModel(scanner = fakeScanner, autoScanOnStart = true)
        advanceUntilIdle()

        val state = viewModel.uiState.value
        assertFalse(state.isScanning)
        assertEquals(ScanStage.COMPLETED, state.scanStage)
        assertEquals(820L, state.lastScanDurationMs)
        assertEquals(2, state.tvs.size)
        assertEquals("Living Room OLED C2", state.tvs[0].name)
        assertEquals(DiscoveryProtocol.SSDP_AND_MDNS, state.tvs[0].protocol)
        assertEquals("192.168.1.22", state.tvs[1].ip)
    }

    @Test
    fun wifiDisconnectedEvent_setsWifiDisconnectedState() = runTest {
        val fakeScanner = FakeLgTvScanner(
            events = listOf(
                ScanEvent.Failed(
                    message = "Connect your phone to Wi-Fi.",
                    isWifiDisconnected = true,
                )
            )
        )

        val viewModel = TvDiscoveryViewModel(scanner = fakeScanner, autoScanOnStart = true)
        advanceUntilIdle()

        val state = viewModel.uiState.value
        assertFalse(state.isScanning)
        assertTrue(state.isWifiDisconnected)
        assertEquals("Connect your phone to Wi-Fi.", state.errorMessage)
    }

    @Test
    fun manualIpEntry_validatesAndAddsValidTv() = runTest {
        val viewModel = TvDiscoveryViewModel(
            scanner = FakeLgTvScanner(emptyList()),
            autoScanOnStart = false,
        )

        viewModel.openManualIpDialog()
        viewModel.onManualIpChange("999.168.1.2")
        assertNull(viewModel.submitManualIp())
        assertNotNull(viewModel.uiState.value.manualIpError)

        viewModel.onManualIpChange("192.168.1.55")
        val added = viewModel.submitManualIp()
        assertNotNull(added)
        assertEquals("192.168.1.55", added?.ip)
        assertFalse(viewModel.uiState.value.showManualIpDialog)
        assertEquals("192.168.1.55", viewModel.uiState.value.connectingIp)
        assertEquals(1, viewModel.uiState.value.tvs.size)
    }
}

private class FakeLgTvScanner(
    private val events: List<ScanEvent>,
) : LgTvScanner {
    override fun scan(): Flow<ScanEvent> = flow {
        events.forEach { emit(it) }
    }
}
