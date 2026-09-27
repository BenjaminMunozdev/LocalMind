package com.localmind

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Almacén de secretos: las claves de API de los proveedores remotos.
 *
 * Una clave AES-256 vive en el AndroidKeyStore y no sale nunca de él: no se
 * puede exportar, ni desde la app. Con ella se cifra cada secreto en AES-GCM
 * y lo cifrado va a unas SharedPreferences privadas. Nada de esto pasa por
 * MMKV, que guarda en claro.
 *
 * Cada secreto se cifra con su id como datos asociados: si alguien cambiara
 * dos entradas de sitio en el archivo, ninguna descifraría con el id ajeno.
 *
 * Sin autenticación de usuario a propósito. La segunda completion de un turno
 * con búsqueda web puede ocurrir con la pantalla bloqueada, y una clave atada
 * al desbloqueo la haría fallar justo ahí.
 *
 * El archivo está excluido del backup y de la transferencia entre
 * dispositivos (res/xml): la clave del Keystore no viaja, así que lo cifrado
 * llegaría a otro teléfono sin forma de abrirse.
 *
 * Como KeepAliveModule, es un módulo legado sobre la nueva arquitectura: la
 * capa de interoperabilidad lo expone sin codegen.
 */
class SecretStoreModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val prefs: SharedPreferences by lazy {
        reactApplicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    override fun getName(): String = NAME

    /**
     * Cifra y guarda. Resuelve cuando está escrito en disco: `commit`, no
     * `apply`, porque quien llama da la clave por guardada al resolver.
     *
     * Lint sugiere la extensión `edit {}` de KTX; no sirve aquí porque devuelve
     * Unit y se pierde el resultado de `commit`, que es lo que dice si falló.
     */
    @ReactMethod
    fun set(id: String, value: String, promise: Promise) {
        if (!isValidId(id)) {
            promise.reject(E_ARGS, "id de secreto no válido")
            return
        }
        val sealed =
            try {
                seal(id, value)
            } catch (e: GeneralSecurityException) {
                // El mensaje es nuestro: el de la excepción no aporta nada al
                // usuario, y así no hay forma de que arrastre el valor.
                promise.reject(E_KEYSTORE, "el Keystore no pudo cifrar la clave")
                return
            }
        if (!prefs.edit().putString(id, sealed).commit()) {
            promise.reject(E_STORAGE, "no se pudo escribir la clave cifrada")
            return
        }
        promise.resolve(null)
    }

    /**
     * `{state: 'ok', value}`, `{state: 'absent'}` o `{state: 'unreadable'}`.
     * Ilegible no es un error: es lo que pasa tras restaurar datos en otro
     * dispositivo o si el sistema invalida la clave, y la UI lo dice.
     */
    @ReactMethod
    fun get(id: String, promise: Promise) {
        val map = Arguments.createMap()
        when (val opened = open(id)) {
            is Opened.Ok -> {
                map.putString("state", "ok")
                map.putString("value", opened.value)
            }
            Opened.Absent -> map.putString("state", "absent")
            Opened.Unreadable -> map.putString("state", "unreadable")
        }
        promise.resolve(map)
    }

    /**
     * El mismo estado que `get`, sin devolver el valor: para enseñar si una
     * clave está bien sin traerla a JS.
     */
    @ReactMethod
    fun check(id: String, promise: Promise) {
        promise.resolve(
            when (open(id)) {
                is Opened.Ok -> "ok"
                Opened.Absent -> "absent"
                Opened.Unreadable -> "unreadable"
            }
        )
    }

    @ReactMethod
    fun remove(id: String, promise: Promise) {
        if (!isValidId(id)) {
            promise.reject(E_ARGS, "id de secreto no válido")
            return
        }
        if (!prefs.edit().remove(id).commit()) {
            promise.reject(E_STORAGE, "no se pudo borrar la clave")
            return
        }
        promise.resolve(null)
    }

    /* ─── Cifrado ─── */

    private sealed interface Opened {
        data class Ok(val value: String) : Opened

        data object Absent : Opened

        data object Unreadable : Opened
    }

    @Synchronized
    private fun seal(id: String, value: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        try {
            cipher.init(Cipher.ENCRYPT_MODE, keyForWriting())
        } catch (e: KeyPermanentlyInvalidatedException) {
            // Solo pasa con claves atadas al bloqueo, que esta no es; si aun así
            // ocurre, la clave vieja ya no abre nada y se sustituye.
            deleteKey()
            cipher.init(Cipher.ENCRYPT_MODE, keyForWriting())
        }
        cipher.updateAAD(id.toByteArray(Charsets.UTF_8))
        val sealed = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        // El IV lo genera el Keystore en cada cifrado: nunca se repite.
        return "$FORMAT:${encode(cipher.iv)}:${encode(sealed)}"
    }

    @Synchronized
    private fun open(id: String): Opened {
        if (!isValidId(id)) {
            return Opened.Absent
        }
        val stored = prefs.getString(id, null) ?: return Opened.Absent
        val parts = stored.split(':')
        if (parts.size != 3 || parts[0] != FORMAT) {
            return Opened.Unreadable
        }
        return try {
            // Sin crear: si falta la clave, lo guardado ya no se puede abrir.
            val key = existingKey() ?: return Opened.Unreadable
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, decode(parts[1])))
            cipher.updateAAD(id.toByteArray(Charsets.UTF_8))
            Opened.Ok(String(cipher.doFinal(decode(parts[2])), Charsets.UTF_8))
        } catch (e: GeneralSecurityException) {
            Opened.Unreadable
        } catch (e: IllegalArgumentException) {
            // Base64 roto.
            Opened.Unreadable
        }
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    private fun existingKey(): SecretKey? = keyStore().getKey(KEY_ALIAS, null) as? SecretKey

    private fun keyForWriting(): SecretKey {
        existingKey()?.let {
            return it
        }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(KEY_BITS)
                .build()
        )
        return generator.generateKey()
    }

    private fun deleteKey() {
        try {
            keyStore().deleteEntry(KEY_ALIAS)
        } catch (e: GeneralSecurityException) {
            // No había nada que borrar.
        }
    }

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun decode(text: String): ByteArray = Base64.decode(text, Base64.NO_WRAP)

    private fun isValidId(id: String): Boolean = ID_PATTERN.matches(id)

    companion object {
        const val NAME: String = "LocalMindSecretStore"

        /** Mismo nombre que excluyen res/xml/backup_rules y data_extraction_rules. */
        private const val PREFS_NAME = "localmind_secrets"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val KEY_ALIAS = "localmind.secrets.v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val KEY_BITS = 256
        private const val TAG_BITS = 128
        /** Versión del formato guardado, por si algún día cambia el cifrado. */
        private const val FORMAT = "v1"

        private val ID_PATTERN = Regex("^[A-Za-z0-9._-]{1,128}$")

        private const val E_ARGS = "E_ARGS"
        private const val E_KEYSTORE = "E_KEYSTORE"
        private const val E_STORAGE = "E_STORAGE"
    }
}
