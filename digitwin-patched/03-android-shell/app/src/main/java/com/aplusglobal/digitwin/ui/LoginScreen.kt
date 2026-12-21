package com.aplusglobal.digitwin.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.aplusglobal.digitwin.net.ManusClient
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoginScreen() {
    val scope = rememberCoroutineScope()
    var isRegister by remember { mutableStateOf(false) }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var displayName by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    val passwordValid = if (isRegister) password.length >= 8 else password.isNotBlank()

    Scaffold(topBar = { TopAppBar(title = { Text(if (isRegister) "Create DigiTwin Account" else "DigiTwin Sign In") }) }) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (error != null) {
                Text(error!!, color = MaterialTheme.colorScheme.error)
            }
            if (isRegister) {
                OutlinedTextField(
                    value = displayName,
                    onValueChange = { displayName = it },
                    label = { Text("Display Name") },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true,
                )
            }
            OutlinedTextField(
                value = email,
                onValueChange = { email = it },
                label = { Text("Email") },
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Email,
                    imeAction = ImeAction.Next,
                ),
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text(if (isRegister) "Password (min 8 chars)" else "Password") },
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Password,
                    imeAction = ImeAction.Done,
                ),
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            Button(
                modifier = Modifier.fillMaxWidth(),
                enabled = !loading && email.isNotBlank() && passwordValid,
                onClick = {
                    loading = true
                    error = null
                    scope.launch {
                        try {
                            if (isRegister) {
                                ManusClient.register(email.trim(), password, displayName.trim())
                            } else {
                                ManusClient.login(email.trim(), password)
                            }
                        } catch (e: Exception) {
                            error = e.message ?: "Authentication failed"
                        } finally {
                            loading = false
                        }
                    }
                },
            ) { Text(if (isRegister) "Create Account" else "Sign In") }

            TextButton(onClick = { isRegister = !isRegister; error = null }) {
                Text(if (isRegister) "Already have an account? Sign in" else "Need an account? Register")
            }
        }
    }
}
