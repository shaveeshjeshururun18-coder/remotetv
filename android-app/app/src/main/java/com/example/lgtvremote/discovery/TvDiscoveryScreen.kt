package com.example.lgtvremote.discovery

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.lgtvremote.theme.LGTVRemoteTheme
import com.example.lgtvremote.theme.LgAccentIndigo
import com.example.lgtvremote.theme.LgAccentSapphire
import com.example.lgtvremote.theme.LgAccentViolet
import com.example.lgtvremote.theme.LgStatusOnline

@Composable
fun TvDiscoveryRoute(
    viewModel: TvDiscoveryViewModel,
    onTvSelected: (DiscoveredLgTv) -> Unit,
    onClose: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()

    TvDiscoveryScreen(
        state = uiState,
        onRescan = { viewModel.startScan(clearExisting = false) },
        onStopScan = { viewModel.stopScan() },
        onTvClick = { tv ->
            viewModel.selectTv(tv)
            onTvSelected(tv)
        },
        onOpenManualIp = { viewModel.openManualIpDialog() },
        onDismissManualIp = { viewModel.dismissManualIpDialog() },
        onManualIpChange = { viewModel.onManualIpChange(it) },
        onSubmitManualIp = {
            val tv = viewModel.submitManualIp()
            if (tv != null) {
                onTvSelected(tv)
            }
        },
        onDismissError = { viewModel.dismissError() },
        onClose = onClose,
        modifier = modifier,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TvDiscoveryScreen(
    state: TvDiscoveryUiState,
    onRescan: () -> Unit,
    onStopScan: () -> Unit,
    onTvClick: (DiscoveredLgTv) -> Unit,
    onOpenManualIp: () -> Unit,
    onDismissManualIp: () -> Unit,
    onManualIpChange: (String) -> Unit,
    onSubmitManualIp: () -> Unit,
    onDismissError: () -> Unit,
    onClose: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background,
                    titleContentColor = MaterialTheme.colorScheme.onBackground,
                ),
                title = {
                    Column {
                        Text(
                            text = "Nearby LG TVs",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val subtitle = when {
                            state.isWifiDisconnected -> "Wi-Fi disconnected"
                            state.isScanning -> state.scanStage.label
                            state.tvs.isEmpty() -> "No LG webOS TVs detected yet"
                            state.tvs.size == 1 -> "1 LG webOS TV ready on local Wi-Fi"
                            else -> "${state.tvs.size} LG webOS TVs ready on local Wi-Fi"
                        }
                        Text(
                            text = subtitle,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                },
                actions = {
                    IconButton(
                        onClick = onOpenManualIp,
                        modifier = Modifier.testTag("manual_ip_button"),
                    ) {
                        Icon(
                            imageVector = DiscoveryIcons.Add,
                            contentDescription = "Add LG TV by IP address",
                        )
                    }
                    IconButton(
                        onClick = if (state.isScanning) onStopScan else onRescan,
                        modifier = Modifier.testTag("rescan_button"),
                    ) {
                        Icon(
                            imageVector = if (state.isScanning) DiscoveryIcons.Close else DiscoveryIcons.Refresh,
                            contentDescription = if (state.isScanning) "Stop scanning" else "Scan for LG TVs",
                        )
                    }
                    if (onClose != null) {
                        IconButton(
                            onClick = onClose,
                            modifier = Modifier.testTag("close_discovery_button"),
                        ) {
                            Icon(
                                imageVector = DiscoveryIcons.Close,
                                contentDescription = "Close TV discovery",
                            )
                        }
                    }
                },
            )
        },
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .testTag("tv_discovery_list"),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // 1. Live Radar Scanner Banner
            item(key = "radar_header") {
                RadarScanHeroCard(
                    isScanning = state.isScanning,
                    scanStage = state.scanStage,
                    scanProgress = state.scanProgress,
                    tvCount = state.tvs.size,
                    lastScanDurationMs = state.lastScanDurationMs,
                    isWifiDisconnected = state.isWifiDisconnected,
                    onRescan = onRescan,
                    onStopScan = onStopScan,
                )
            }

            // 2. Inline Error Banner (when non-Wi-Fi error occurs alongside results)
            if (state.errorMessage != null && !state.isWifiDisconnected) {
                item(key = "error_banner") {
                    DiscoveryErrorBanner(
                        message = state.errorMessage,
                        onRetry = onRescan,
                        onDismiss = onDismissError,
                    )
                }
            }

            // 3. Discovered LG TVs Section
            if (state.tvs.isNotEmpty()) {
                item(key = "section_header") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 4.dp, bottom = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "DETECTED ON LOCAL WI-FI (${state.tvs.size})",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.8.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(
                            text = "Tap a TV to connect",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                }

                items(
                    items = state.tvs,
                    key = { it.ip },
                ) { tv ->
                    DiscoveredTvCard(
                        tv = tv,
                        isConnecting = state.connectingIp == tv.ip,
                        isConnected = state.connectedIp == tv.ip && state.connectionStatus == TvConnectionStatus.CONNECTED,
                        onClick = { onTvClick(tv) },
                        modifier = Modifier.animateItem(),
                    )
                }
            } else if (state.isWifiDisconnected) {
                item(key = "wifi_disconnected") {
                    WifiDisconnectedCard(
                        message = state.errorMessage
                            ?: "Connect your phone to the same Wi-Fi network as your LG TV to scan.",
                        onRetry = onRescan,
                    )
                }
            } else if (state.isScanning) {
                item(key = "scanning_empty") {
                    ScanningPlaceholderCard()
                }
            } else {
                item(key = "empty_results") {
                    EmptyDiscoveryCard(
                        onRescan = onRescan,
                        onManualIp = onOpenManualIp,
                    )
                }
            }

            // 4. Footer Manual IP Action (always reachable when list has TVs)
            if (state.tvs.isNotEmpty()) {
                item(key = "manual_ip_footer") {
                    OutlinedButton(
                        onClick = onOpenManualIp,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 4.dp)
                            .height(48.dp),
                        shape = RoundedCornerShape(14.dp),
                    ) {
                        Icon(
                            imageVector = DiscoveryIcons.Add,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp),
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = "Don't see your TV? Enter IP Manually",
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }
    }

    if (state.showManualIpDialog) {
        ManualIpEntryDialog(
            ipInput = state.manualIpInput,
            errorText = state.manualIpError,
            onIpChange = onManualIpChange,
            onConfirm = onSubmitManualIp,
            onDismiss = onDismissManualIp,
        )
    }
}

@Composable
private fun RadarScanHeroCard(
    isScanning: Boolean,
    scanStage: ScanStage,
    scanProgress: Float,
    tvCount: Int,
    lastScanDurationMs: Long?,
    isWifiDisconnected: Boolean,
    onRescan: () -> Unit,
    onStopScan: () -> Unit,
) {
    val gradient = Brush.linearGradient(
        colors = listOf(LgAccentSapphire, LgAccentIndigo, LgAccentViolet),
    )

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .background(gradient)
            .padding(18.dp)
            .testTag("scan_radar_header"),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                RadarPulseEmblem(isScanning = isScanning && !isWifiDisconnected)

                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = when {
                            isWifiDisconnected -> "Wi-Fi Required"
                            isScanning -> "Auto-Scanning Wi-Fi"
                            tvCount > 0 -> "Ready to Connect"
                            else -> "Scan Finished"
                        },
                        color = Color.White,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(
                        text = when {
                            isWifiDisconnected -> "Switch to home Wi-Fi to detect LG webOS TVs."
                            isScanning -> scanStage.label
                            tvCount > 0 && lastScanDurationMs != null ->
                                "Found $tvCount LG TV${if (tvCount == 1) "" else "s"} via SSDP & mDNS in ${lastScanDurationMs}ms"
                            tvCount > 0 -> "Found $tvCount LG webOS TV${if (tvCount == 1) "" else "s"} nearby"
                            else -> "Tap Scan Again or add your LG TV IP manually."
                        },
                        color = Color.White.copy(alpha = 0.88f),
                        style = MaterialTheme.typography.bodySmall,
                        lineHeight = 18.sp,
                    )
                }

                Surface(
                    onClick = if (isScanning) onStopScan else onRescan,
                    shape = RoundedCornerShape(12.dp),
                    color = if (isScanning) Color.White.copy(alpha = 0.18f) else Color.White,
                    contentColor = if (isScanning) Color.White else LgAccentIndigo,
                ) {
                    Text(
                        text = if (isScanning) "Stop" else "Scan",
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp),
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }

            AnimatedVisibility(
                visible = isScanning,
                enter = fadeIn(),
                exit = fadeOut(),
            ) {
                LinearProgressIndicator(
                    progress = { scanProgress.coerceIn(0.05f, 1f) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(CircleShape),
                    color = Color.White,
                    trackColor = Color.White.copy(alpha = 0.24f),
                )
            }
        }
    }
}

@Composable
private fun RadarPulseEmblem(isScanning: Boolean) {
    val infiniteTransition = rememberInfiniteTransition(label = "lg_radar_pulse")
    val wave1 by infiniteTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "radar_wave_1",
    )
    val wave2 by infiniteTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, delayMillis = 800, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "radar_wave_2",
    )

    Box(
        modifier = Modifier.size(56.dp),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val center = Offset(size.width / 2f, size.height / 2f)
            val maxRadius = size.minDimension / 2f
            if (isScanning) {
                drawCircle(
                    color = Color.White.copy(alpha = (1f - wave1) * 0.55f),
                    radius = maxRadius * (0.45f + wave1 * 0.55f),
                    center = center,
                    style = Stroke(width = 2.dp.toPx()),
                )
                drawCircle(
                    color = Color.White.copy(alpha = (1f - wave2) * 0.45f),
                    radius = maxRadius * (0.45f + wave2 * 0.55f),
                    center = center,
                    style = Stroke(width = 1.6.dp.toPx()),
                )
            } else {
                drawCircle(
                    color = Color.White.copy(alpha = 0.22f),
                    radius = maxRadius * 0.92f,
                    center = center,
                    style = Stroke(width = 1.5.dp.toPx()),
                )
            }
        }

        Box(
            modifier = Modifier
                .size(38.dp)
                .clip(CircleShape)
                .background(Color.White.copy(alpha = 0.22f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = DiscoveryIcons.Tv,
                contentDescription = null,
                tint = Color.White,
                modifier = Modifier.size(20.dp),
            )
        }
    }
}

@Composable
private fun DiscoveredTvCard(
    tv: DiscoveredLgTv,
    isConnecting: Boolean,
    isConnected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val activeHighlight = isConnected || tv.isActive
    val borderColor = when {
        activeHighlight -> LgAccentIndigo
        isConnecting -> LgAccentSapphire
        else -> MaterialTheme.colorScheme.outlineVariant
    }

    Card(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .clickable(
                enabled = !isConnecting,
                role = Role.Button,
                onClick = onClick,
            )
            .semantics {
                contentDescription = "Connect to ${tv.name} at ${tv.ip}"
            }
            .testTag("tv_card_${tv.ip}"),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(
            containerColor = if (activeHighlight) {
                MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.42f)
            } else {
                MaterialTheme.colorScheme.surface
            },
        ),
        border = BorderStroke(if (activeHighlight) 1.5.dp else 1.dp, borderColor),
        elevation = CardDefaults.cardElevation(defaultElevation = if (activeHighlight) 2.dp else 0.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // TV Icon Badge
            Box(
                modifier = Modifier
                    .size(46.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        if (activeHighlight) {
                            Brush.linearGradient(listOf(LgAccentSapphire, LgAccentViolet))
                        } else {
                            Brush.linearGradient(
                                listOf(
                                    MaterialTheme.colorScheme.secondaryContainer,
                                    MaterialTheme.colorScheme.secondaryContainer,
                                )
                            )
                        }
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = DiscoveryIcons.Tv,
                    contentDescription = null,
                    tint = if (activeHighlight) Color.White else MaterialTheme.colorScheme.onSecondaryContainer,
                    modifier = Modifier.size(22.dp),
                )
            }

            // TV Metadata
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = tv.name,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )

                val detailParts = buildList {
                    if (tv.modelName.isNotBlank() && !tv.name.contains(tv.modelName, ignoreCase = true)) {
                        add(tv.modelName)
                    }
                    tv.webOsVersion?.let { add(it) }
                    add("${tv.ip}:${tv.port}")
                }
                Text(
                    text = detailParts.joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )

                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = tv.protocol.label,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    tv.latencyMs?.let { ms ->
                        Text(
                            text = "· ${ms}ms",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (tv.isPaired && !activeHighlight) {
                        Text(
                            text = "· Paired",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = LgStatusOnline,
                        )
                    }
                }
            }

            // Connection Action / Status Indicator
            when {
                isConnecting -> {
                    CircularProgressIndicator(
                        modifier = Modifier.size(22.dp),
                        strokeWidth = 2.4.dp,
                        color = LgAccentIndigo,
                    )
                }

                activeHighlight -> {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(LgStatusOnline.copy(alpha = 0.14f))
                            .border(1.dp, LgStatusOnline.copy(alpha = 0.35f), RoundedCornerShape(10.dp))
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            imageVector = DiscoveryIcons.Check,
                            contentDescription = null,
                            tint = LgStatusOnline,
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            text = "Active",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = LgStatusOnline,
                        )
                    }
                }

                else -> {
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f),
                        contentColor = MaterialTheme.colorScheme.primary,
                    ) {
                        Text(
                            text = if (tv.isPaired) "Connect" else "Pair",
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ScanningPlaceholderCard() {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            CircularProgressIndicator(
                modifier = Modifier.size(28.dp),
                strokeWidth = 2.6.dp,
                color = MaterialTheme.colorScheme.primary,
            )
            Text(
                text = "Listening for LG webOS TVs…",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = "Make sure your LG TV is powered on and connected to the same Wi-Fi router.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun WifiDisconnectedCard(
    message: String,
    onRetry: () -> Unit,
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .testTag("wifi_disconnected_card"),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.35f),
        ),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.4f)),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(
                imageVector = DiscoveryIcons.WifiOff,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.error,
                modifier = Modifier.size(32.dp),
            )
            Text(
                text = "Not Connected to Wi-Fi",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Button(
                onClick = onRetry,
                shape = RoundedCornerShape(12.dp),
            ) {
                Text("Retry Scan", fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun EmptyDiscoveryCard(
    onRescan: () -> Unit,
    onManualIp: () -> Unit,
) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .testTag("empty_discovery_card"),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(
                    imageVector = DiscoveryIcons.Wifi,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(22.dp),
                )
                Text(
                    text = "No LG webOS TVs Found",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                )
            }
            Text(
                text = "Quick checks before retrying:\n• TV and phone are on the same Wi-Fi network (not Guest Wi-Fi)\n• TV is turned on (not in deep standby)\n• Enable LG Connect Apps in TV Settings → Network",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                lineHeight = 20.sp,
            )
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Button(
                    onClick = onRescan,
                    modifier = Modifier
                        .weight(1f)
                        .height(44.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = LgAccentIndigo),
                ) {
                    Text("Scan Again", fontWeight = FontWeight.Bold)
                }
                FilledTonalButton(
                    onClick = onManualIp,
                    modifier = Modifier
                        .weight(1f)
                        .height(44.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text("Enter IP", fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun DiscoveryErrorBanner(
    message: String,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.errorContainer,
        contentColor = MaterialTheme.colorScheme.onErrorContainer,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = message,
                modifier = Modifier.weight(1f),
                style = MaterialTheme.typography.bodySmall,
            )
            TextButton(onClick = onRetry) {
                Text("Retry", fontWeight = FontWeight.Bold)
            }
            IconButton(
                onClick = onDismiss,
                modifier = Modifier.size(28.dp),
            ) {
                Icon(
                    imageVector = DiscoveryIcons.Close,
                    contentDescription = "Dismiss error",
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

@Composable
private fun ManualIpEntryDialog(
    ipInput: String,
    errorText: String?,
    onIpChange: (String) -> Unit,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(
                text = "Connect by TV IP Address",
                fontWeight = FontWeight.Bold,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Find your LG TV's IP in Settings → Network → Wi-Fi Connection.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = ipInput,
                    onValueChange = onIpChange,
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("manual_ip_input"),
                    label = { Text("LG TV IPv4 Address") },
                    placeholder = { Text("192.168.1.14") },
                    singleLine = true,
                    isError = errorText != null,
                    supportingText = errorText?.let { err -> { Text(err) } },
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Done,
                    ),
                    keyboardActions = KeyboardActions(onDone = { onConfirm() }),
                )
            }
        },
        confirmButton = {
            Button(
                onClick = onConfirm,
                modifier = Modifier.testTag("manual_ip_confirm"),
            ) {
                Text("Connect", fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        },
    )
}

@Preview(showBackground = true, name = "Light - Discovered TVs")
@Composable
private fun TvDiscoveryScreenPopulatedPreview() {
    LGTVRemoteTheme(darkTheme = false, dynamicColor = false) {
        TvDiscoveryScreen(
            state = TvDiscoveryUiState(
                isScanning = false,
                scanStage = ScanStage.COMPLETED,
                scanProgress = 1f,
                lastScanDurationMs = 1420L,
                connectedIp = "192.168.1.14",
                connectionStatus = TvConnectionStatus.CONNECTED,
                tvs = listOf(
                    DiscoveredLgTv(
                        ip = "192.168.1.14",
                        name = "Living Room LG OLED C2",
                        modelName = "OLED55C2PSA",
                        webOsVersion = "webOS 22",
                        port = 3000,
                        protocol = DiscoveryProtocol.SSDP_AND_MDNS,
                        isPaired = true,
                        isActive = true,
                        latencyMs = 8,
                    ),
                    DiscoveredLgTv(
                        ip = "192.168.1.22",
                        name = "Bedroom LG 32LM636B",
                        modelName = "32LM636BPTB",
                        webOsVersion = "webOS 4.5",
                        port = 3000,
                        protocol = DiscoveryProtocol.SSDP,
                        isPaired = false,
                        isActive = false,
                        latencyMs = 19,
                    ),
                ),
            ),
            onRescan = {},
            onStopScan = {},
            onTvClick = {},
            onOpenManualIp = {},
            onDismissManualIp = {},
            onManualIpChange = {},
            onSubmitManualIp = {},
            onDismissError = {},
            onClose = {},
        )
    }
}

@Preview(showBackground = true, name = "Dark - Scanning")
@Composable
private fun TvDiscoveryScreenScanningDarkPreview() {
    LGTVRemoteTheme(darkTheme = true, dynamicColor = false) {
        TvDiscoveryScreen(
            state = TvDiscoveryUiState(
                isScanning = true,
                scanStage = ScanStage.SCANNING_SSDP,
                scanProgress = 0.45f,
                tvs = emptyList(),
            ),
            onRescan = {},
            onStopScan = {},
            onTvClick = {},
            onOpenManualIp = {},
            onDismissManualIp = {},
            onManualIpChange = {},
            onSubmitManualIp = {},
            onDismissError = {},
            onClose = {},
        )
    }
}
