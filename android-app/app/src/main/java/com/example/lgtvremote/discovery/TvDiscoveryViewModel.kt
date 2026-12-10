package com.example.lgtvremote.discovery

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class TvDiscoveryUiState(
    val isScanning: Boolean = false,
    val scanStage: ScanStage = ScanStage.CHECKING_WIFI,
    val scanProgress: Float = 0f,
    val tvs: List<DiscoveredLgTv> = emptyList(),
    val connectingIp: String? = null,
    val connectedIp: String? = null,
    val connectionStatus: TvConnectionStatus = TvConnectionStatus.IDLE,
    val errorMessage: String? = null,
    val isWifiDisconnected: Boolean = false,
    val showManualIpDialog: Boolean = false,
    val manualIpInput: String = "",
    val manualIpError: String? = null,
    val lastScanDurationMs: Long? = null,
)

class TvDiscoveryViewModel(
    private val scanner: LgTvScanner,
    initialConnectedIp: String? = null,
    autoScanOnStart: Boolean = true,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        TvDiscoveryUiState(
            connectedIp = initialConnectedIp?.takeIf { it.isNotBlank() },
            connectionStatus = if (!initialConnectedIp.isNullOrBlank()) {
                TvConnectionStatus.CONNECTED
            } else {
                TvConnectionStatus.IDLE
            },
        )
    )
    val uiState: StateFlow<TvDiscoveryUiState> = _uiState.asStateFlow()

    private val discoveredByIp = linkedMapOf<String, DiscoveredLgTv>()
    private var activeScanJob: Job? = null

    init {
        if (autoScanOnStart) {
            startScan()
        }
    }

    fun startScan(clearExisting: Boolean = false) {
        activeScanJob?.cancel()
        if (clearExisting) {
            discoveredByIp.clear()
        }

        _uiState.update { state ->
            state.copy(
                isScanning = true,
                scanStage = ScanStage.CHECKING_WIFI,
                scanProgress = 0.08f,
                tvs = if (clearExisting) emptyList() else state.tvs,
                errorMessage = null,
                isWifiDisconnected = false,
            )
        }

        activeScanJob = viewModelScope.launch {
            scanner.scan()
                .catch { throwable ->
                    _uiState.update {
                        it.copy(
                            isScanning = false,
                            scanProgress = 0f,
                            errorMessage = throwable.localizedMessage ?: "Network scan failed.",
                        )
                    }
                }
                .collect { event ->
                    when (event) {
                        is ScanEvent.StageChanged -> {
                            _uiState.update {
                                it.copy(
                                    scanStage = event.stage,
                                    scanProgress = event.progress.coerceIn(0f, 1f),
                                )
                            }
                        }

                        is ScanEvent.TvFound -> {
                            val currentConnected = _uiState.value.connectedIp
                            val normalized = event.tv.copy(
                                isActive = event.tv.isActive || event.tv.ip == currentConnected,
                            )
                            val merged = LgDiscoveryParser.mergeDiscoveredTv(
                                existing = discoveredByIp[normalized.ip],
                                incoming = normalized,
                            )
                            discoveredByIp[merged.ip] = merged
                            val sorted = LgDiscoveryParser.sortDiscoveredTvs(discoveredByIp.values.toList())
                            _uiState.update {
                                it.copy(
                                    tvs = sorted,
                                    errorMessage = null,
                                    isWifiDisconnected = false,
                                )
                            }
                        }

                        is ScanEvent.Completed -> {
                            _uiState.update {
                                it.copy(
                                    isScanning = false,
                                    scanStage = ScanStage.COMPLETED,
                                    scanProgress = 1f,
                                    lastScanDurationMs = event.durationMs,
                                )
                            }
                        }

                        is ScanEvent.Failed -> {
                            _uiState.update {
                                it.copy(
                                    isScanning = false,
                                    scanProgress = 0f,
                                    errorMessage = event.message,
                                    isWifiDisconnected = event.isWifiDisconnected,
                                )
                            }
                        }
                    }
                }
        }
    }

    fun stopScan() {
        activeScanJob?.cancel()
        activeScanJob = null
        _uiState.update {
            it.copy(
                isScanning = false,
                scanStage = ScanStage.COMPLETED,
            )
        }
    }

    fun selectTv(tv: DiscoveredLgTv) {
        _uiState.update {
            it.copy(
                connectingIp = tv.ip,
                connectionStatus = TvConnectionStatus.CONNECTING,
                errorMessage = null,
            )
        }
    }

    fun markConnected(ip: String) {
        val cleanIp = ip.trim()
        discoveredByIp.entries.forEach { (key, tv) ->
            discoveredByIp[key] = tv.copy(isActive = key == cleanIp)
        }
        val sorted = LgDiscoveryParser.sortDiscoveredTvs(discoveredByIp.values.toList())
        _uiState.update {
            it.copy(
                tvs = sorted,
                connectingIp = null,
                connectedIp = cleanIp,
                connectionStatus = TvConnectionStatus.CONNECTED,
                errorMessage = null,
            )
        }
    }

    fun markConnectionError(message: String) {
        _uiState.update {
            it.copy(
                connectingIp = null,
                connectionStatus = TvConnectionStatus.ERROR,
                errorMessage = message,
            )
        }
    }

    fun dismissError() {
        _uiState.update { it.copy(errorMessage = null) }
    }

    fun openManualIpDialog() {
        _uiState.update {
            it.copy(
                showManualIpDialog = true,
                manualIpError = null,
            )
        }
    }

    fun dismissManualIpDialog() {
        _uiState.update {
            it.copy(
                showManualIpDialog = false,
                manualIpError = null,
            )
        }
    }

    fun onManualIpChange(value: String) {
        _uiState.update {
            it.copy(
                manualIpInput = value.filter { ch -> ch.isDigit() || ch == '.' }.take(15),
                manualIpError = null,
            )
        }
    }

    fun submitManualIp(): DiscoveredLgTv? {
        val candidate = _uiState.value.manualIpInput.trim()
        if (!LgDiscoveryParser.isValidIpv4(candidate)) {
            _uiState.update {
                it.copy(manualIpError = "Enter a valid local IPv4 address (for example 192.168.1.14).")
            }
            return null
        }

        val manualTv = DiscoveredLgTv(
            ip = candidate,
            name = "LG webOS TV ($candidate)",
            modelName = "Manual LG webOS TV",
            port = 3000,
            protocol = DiscoveryProtocol.SAVED,
            isPaired = false,
            isActive = candidate == _uiState.value.connectedIp,
        )
        val merged = LgDiscoveryParser.mergeDiscoveredTv(discoveredByIp[candidate], manualTv)
        discoveredByIp[candidate] = merged
        val sorted = LgDiscoveryParser.sortDiscoveredTvs(discoveredByIp.values.toList())

        _uiState.update {
            it.copy(
                tvs = sorted,
                showManualIpDialog = false,
                manualIpInput = "",
                manualIpError = null,
                connectingIp = merged.ip,
                connectionStatus = TvConnectionStatus.CONNECTING,
                errorMessage = null,
            )
        }
        return merged
    }

    override fun onCleared() {
        activeScanJob?.cancel()
        super.onCleared()
    }

    companion object {
        fun factory(
            scanner: LgTvScanner,
            initialConnectedIp: String? = null,
            autoScanOnStart: Boolean = true,
        ): ViewModelProvider.Factory = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return TvDiscoveryViewModel(
                    scanner = scanner,
                    initialConnectedIp = initialConnectedIp,
                    autoScanOnStart = autoScanOnStart,
                ) as T
            }
        }
    }
}
