package com.example.lgtvremote

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation3.runtime.entryProvider
import androidx.navigation3.runtime.rememberNavBackStack
import androidx.navigation3.ui.NavDisplay
import com.example.lgtvremote.discovery.AndroidLgWebOsDiscoveryEngine
import com.example.lgtvremote.discovery.DiscoveredLgTv
import com.example.lgtvremote.discovery.TvDiscoveryRoute
import com.example.lgtvremote.discovery.TvDiscoveryViewModel
import com.example.lgtvremote.ui.main.MainScreen

@Composable
fun MainNavigation(
  startDestination: androidx.navigation3.runtime.NavKey = TvDiscovery,
  tvClient: LGTVClient? = null,
  onTvConnected: ((DiscoveredLgTv) -> Unit)? = null,
) {
  val backStack = rememberNavBackStack(startDestination)

  NavDisplay(
    backStack = backStack,
    onBack = { backStack.removeLastOrNull() },
    entryProvider =
      entryProvider {
        entry<Main> {
          MainScreen(
            onItemClick = { navKey -> backStack.add(navKey) },
            modifier = Modifier.safeDrawingPadding().padding(16.dp),
          )
        }
        entry<TvDiscovery> {
          val context = LocalContext.current.applicationContext
          val scanner = remember(context, tvClient) {
            AndroidLgWebOsDiscoveryEngine(
              context = context,
              activeHostProvider = { tvClient?.host.orEmpty() },
              activeModelProvider = { tvClient?.tvModel.orEmpty() },
              isPairedProvider = { ip -> tvClient?.isHostPaired(ip) ?: false },
            )
          }
          val discoveryViewModel: TvDiscoveryViewModel = viewModel(
            factory = TvDiscoveryViewModel.factory(
              scanner = scanner,
              initialConnectedIp = tvClient?.host?.takeIf { tvClient.isConnected },
              autoScanOnStart = true,
            ),
          )
          TvDiscoveryRoute(
            viewModel = discoveryViewModel,
            onTvSelected = { tv ->
              tvClient?.updateSettings(
                newHost = tv.ip,
                newMac = tv.macAddress ?: tvClient.mac,
                newPcUrl = tvClient.pcServerUrl,
                newMode = "direct",
              )
              discoveryViewModel.markConnected(tv.ip)
              onTvConnected?.invoke(tv)
            },
            onClose = if (backStack.size > 1) {
              { backStack.removeLastOrNull() }
            } else {
              null
            },
          )
        }
      },
  )
}
