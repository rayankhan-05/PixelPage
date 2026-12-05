package com.toolpage.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import java.util.concurrent.Executors

/**
 * Lightweight external VIEW/SEND entry router.
 *
 * Isolates external caller task/Recents flags (such as WhatsApp/Chooser flags or
 * ACTION_VIEW root intents) from MainActivity's Launcher-rooted Recents task so
 * PixelPage always remains visible as a normal task in Android Recent Apps and never
 * recreates or destroys an existing MainActivity session.
 */
class IncomingDocumentActivity : Activity() {
    private val stageExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val incoming = intent
        if (incoming == null || !IncomingIntentHelper.isIncomingDocumentAction(incoming.action)) {
            finish()
            return
        }

        stageExecutor.execute {
            val staged = try {
                IncomingIntentHelper.stageIncomingIntent(applicationContext, incoming)
            } catch (_: Exception) {
                null
            }
            runOnUiThread {
                if (staged == null || staged.length() == 0) {
                    Toast.makeText(applicationContext, "Selected file is empty or unreadable", Toast.LENGTH_SHORT).show()
                    finish()
                    return@runOnUiThread
                }
                val launch = Intent(applicationContext, MainActivity::class.java).apply {
                    action = Intent.ACTION_MAIN
                    addCategory(Intent.CATEGORY_LAUNCHER)
                    addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                            Intent.FLAG_ACTIVITY_SINGLE_TOP
                    )
                    putExtra(IncomingIntentHelper.EXTRA_STAGED_INCOMING_JSON, staged.toString())
                }
                try {
                    startActivity(launch)
                    @Suppress("DEPRECATION")
                    overridePendingTransition(0, 0)
                } catch (_: Exception) {
                    Toast.makeText(applicationContext, "Could not open that file", Toast.LENGTH_SHORT).show()
                }
                finish()
            }
        }
    }

    override fun onDestroy() {
        try { stageExecutor.shutdown() } catch (_: Exception) {}
        super.onDestroy()
    }
}
