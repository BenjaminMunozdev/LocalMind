package com.localmind

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Módulos propios: no hay autolinking para lo que vive en la app.
          add(KeepAlivePackage())
          add(MemoryPackage())
          add(GgufPackage())
          add(LiteRtPackage())
          add(SecretStorePackage())
          add(SystemBarsPackage())
          add(SharePackage())
          add(DocumentsPackage())
          add(PrintPackage())
          add(DownloadsPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
  }
}
