package com.aplusglobal.digitwin.net

import com.aplusglobal.digitwin.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class AuthSession(
    val accessToken: String,
    val refreshToken: String,
    val userEmail: String,
)

data class ChatResult(
    val reply: String,
    val taskId: String?,
    val taskStatus: String?,
)

/**
 * Atomic in-memory session store.
 * For persistence across app restarts, encrypt tokens with Android Keystore / Tink + Jetpack DataStore.
 */
object SessionStore {
    private val _session = MutableStateFlow<AuthSession?>(null)
    val sessionFlow: StateFlow<AuthSession?> = _session.asStateFlow()

    val current: AuthSession?
        get() = _session.value

    val accessToken: String?
        get() = _session.value?.accessToken

    val refreshToken: String?
        get() = _session.value?.refreshToken

    val userEmail: String?
        get() = _session.value?.userEmail

    val isAuthenticated: Boolean
        get() = _session.value?.accessToken?.isNotBlank() == true

    fun update(access: String, refresh: String, email: String) {
        _session.value = AuthSession(accessToken = access, refreshToken = refresh, userEmail = email)
    }

    fun clear() {
        _session.value = null
    }
}

object ManusClient {
    private val jsonMedia = "application/json".toMediaType()
    private val refreshMutex = Mutex()
    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private fun baseUrl(): String = BuildConfig.WORKER_BASE_URL.trimEnd('/')

    private fun JSONObject.optNullableString(key: String): String? =
        if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() }

    private fun parseErrorDetail(code: Int, raw: String): String {
        return try {
            val detail = JSONObject(raw).optString("detail")
            if (detail.isNotBlank()) detail else "Request failed ($code)"
        } catch (_: Exception) {
            raw.ifBlank { "Request failed ($code)" }
        }
    }

    private fun saveAuthResponse(raw: String) {
        val json = JSONObject(raw)
        val user = json.optJSONObject("user")
        SessionStore.update(
            access = json.getString("access_token"),
            refresh = json.getString("refresh_token"),
            email = user?.optString("email", "").orEmpty(),
        )
    }

    suspend fun register(email: String, password: String, displayName: String) = withContext(Dispatchers.IO) {
        val obj = JSONObject()
            .put("email", email)
            .put("password", password)
        if (displayName.isNotBlank()) obj.put("display_name", displayName)
        val req = Request.Builder()
            .url("${baseUrl()}/v1/auth/register")
            .post(obj.toString().toRequestBody(jsonMedia))
            .build()
        http.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            if (!res.isSuccessful) error(parseErrorDetail(res.code, raw))
            saveAuthResponse(raw)
        }
    }

    suspend fun login(email: String, password: String) = withContext(Dispatchers.IO) {
        val payload = JSONObject()
            .put("email", email)
            .put("password", password)
            .toString()
            .toRequestBody(jsonMedia)
        val req = Request.Builder().url("${baseUrl()}/v1/auth/login").post(payload).build()
        http.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            if (!res.isSuccessful) error(parseErrorDetail(res.code, raw))
            saveAuthResponse(raw)
        }
    }

    private suspend fun refreshAccessToken(failedAccessToken: String): Boolean = refreshMutex.withLock {
        val current = SessionStore.current ?: return@withLock false
        // Short-circuit if another coroutine already refreshed while we waited on the mutex.
        if (current.accessToken != failedAccessToken) {
            return@withLock true
        }
        val payload = JSONObject().put("refresh_token", current.refreshToken).toString().toRequestBody(jsonMedia)
        val req = Request.Builder().url("${baseUrl()}/v1/auth/refresh").post(payload).build()
        http.newCall(req).execute().use { res ->
            if (res.code == 401 || res.code == 403) {
                SessionStore.clear()
                return@withLock false
            }
            if (!res.isSuccessful) {
                // Keep session intact on transient 5xx responses.
                return@withLock false
            }
            saveAuthResponse(res.body?.string().orEmpty())
            return@withLock true
        }
    }

    suspend fun logout() = withContext(Dispatchers.IO) {
        val refresh = SessionStore.refreshToken
        if (!refresh.isNullOrBlank()) {
            try {
                val payload = JSONObject().put("refresh_token", refresh).toString().toRequestBody(jsonMedia)
                val req = Request.Builder()
                    .url("${baseUrl()}/v1/auth/logout")
                    .post(payload)
                    .build()
                http.newCall(req).execute().close()
            } catch (_: Exception) {
            }
        }
        SessionStore.clear()
    }

    suspend fun sendMessage(text: String): ChatResult = withContext(Dispatchers.IO) {
        val bodyStr = JSONObject()
            .put("text", text)
            .put("channel", "android")
            .toString()

        fun executeOnce(): Triple<Int, String, String> {
            val token = SessionStore.accessToken ?: error("Not signed in")
            val req = Request.Builder()
                .url("${baseUrl()}/v1/chat")
                .addHeader("Authorization", "Bearer $token")
                .post(bodyStr.toRequestBody(jsonMedia))
                .build()
            return http.newCall(req).execute().use { response ->
                Triple(response.code, response.body?.string().orEmpty(), token)
            }
        }

        var (code, raw, usedToken) = executeOnce()
        if (code == 401 && refreshAccessToken(usedToken)) {
            val retried = executeOnce()
            code = retried.first
            raw = retried.second
        }
        if (code == 401) {
            SessionStore.clear()
        }
        if (code !in 200..299) error(parseErrorDetail(code, raw))
        val json = JSONObject(raw)
        ChatResult(
            reply = json.optNullableString("reply") ?: "(no reply)",
            taskId = json.optNullableString("task_id"),
            taskStatus = json.optNullableString("task_status"),
        )
    }
}
