package io.github.ja2stracciatella

import android.view.View
import android.os.Bundle
import org.libsdl.app.SDLActivity

open class StracciatellaActivity : SDLActivity() {
    companion object {
        @Volatile private var activityAlive = false
        @Volatile private var retiringThread: Thread? = null
        internal val gameAlive get() = activityAlive || retiringThread?.isAlive == true
        internal fun setLaunching(launching: Boolean) { activityAlive = launching }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        activityAlive = true
        super.onCreate(savedInstanceState)
    }

    override fun onDestroy() {
        retiringThread = mSDLThread
        super.onDestroy()
        activityAlive = false
    }

    override fun getLibraries(): Array<String?>? {
        return arrayOf(
            "SDL3",
            "ja2"
        )
    }

    // We suppress deprecation warnings here as our Android SDK minimum version
    // does not have replacements for those APIs yet.
    @Suppress("DEPRECATION")
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)

        // Set app to fullscreen mode
        if (hasFocus) {
            window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
        }
    }
}
