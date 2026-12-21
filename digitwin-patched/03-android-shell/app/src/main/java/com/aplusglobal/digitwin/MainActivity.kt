package com.aplusglobal.digitwin

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.aplusglobal.digitwin.net.SessionStore
import com.aplusglobal.digitwin.ui.ChatScreen
import com.aplusglobal.digitwin.ui.LoginScreen

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                Surface {
                    val session by SessionStore.sessionFlow.collectAsState()
                    if (session != null) {
                        ChatScreen()
                    } else {
                        LoginScreen()
                    }
                }
            }
        }
    }
}
