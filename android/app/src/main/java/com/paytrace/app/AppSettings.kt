package com.paytrace.app

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.os.Build
import android.util.Base64
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Keeps secrets encrypted with a key that never leaves the phone's hardware-backed keystore.
 *  `slot` picks which secret: "v" is the optional shared secret, "device" is this phone's own key. */
class SecretStore(ctx: Context, private val slot: String = "v") {
    private val alias = "paytrace_secret_key"
    private val prefs: SharedPreferences = ctx.getSharedPreferences("paytrace_secret", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    fun get(): String {
        val stored = prefs.getString(slot, null) ?: return ""
        if (stored.startsWith(PLAIN)) return stored.removePrefix(PLAIN)
        return try {
            val raw = Base64.decode(stored, Base64.NO_WRAP)
            val iv = raw.copyOfRange(0, 12)
            val data = raw.copyOfRange(12, raw.size)
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            String(c.doFinal(data), Charsets.UTF_8)
        } catch (e: Exception) {
            ""
        }
    }

    fun set(value: String) {
        if (value.isEmpty()) {
            prefs.edit().remove(slot).apply()
            return
        }
        try {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, key())
            val data = c.doFinal(value.toByteArray(Charsets.UTF_8))
            prefs.edit().putString(slot, Base64.encodeToString(c.iv + data, Base64.NO_WRAP)).apply()
        } catch (e: Exception) {
            // Some phones' keystores refuse this key (suspected on the Oppo A15 and the Realme C12, Android 10, which
            // crashed on every first start). Keeping the value in the app's private storage beats a crash: only this app
            // can read it, and a phone without a working keystore had no other choice anyway.
            prefs.edit().putString(slot, PLAIN + value).apply()
        }
    }

    private companion object { const val PLAIN = "plain:" }
}

class AppSettings(ctx: Context) {
    private val p: SharedPreferences = ctx.applicationContext.getSharedPreferences("paytrace", Context.MODE_PRIVATE)
    private val store = SecretStore(ctx.applicationContext)
    private val deviceStore = SecretStore(ctx.applicationContext, "device")

    /** Built in, so a new phone needs no typing. Can still be changed under Settings → Advanced. */
    var serverUrl: String
        get() = p.getString("url", null)?.takeIf { it.isNotBlank() } ?: DEFAULT_SERVER_URL
        set(v) { p.edit().putString("url", v.trim()).apply() }

    /** Optional shared secret (older setup). When empty, the phone uses its own approved device key. */
    var secret: String
        get() = store.get()
        set(v) { store.set(v) }

    /** This phone's own random key, made once on first use. Pairing sends only its hash; the server keeps only the hash. */
    val deviceKey: String
        get() {
            val existing = deviceStore.get()
            if (existing.isNotEmpty()) return existing
            val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
            val key = Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.URL_SAFE or Base64.NO_PADDING)
            deviceStore.set(key)
            return key
        }

    /** After the dashboard removed this phone, make a fresh key so it can ask for approval again. */
    fun resetDeviceKey() {
        deviceStore.set("")
        deviceStatus = "unpaired"
    }

    val deviceKeyHash: String
        get() = MessageDigest.getInstance("SHA-256").digest(deviceKey.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    /** Same code the server and dashboard show, e.g. "3F9A-01BC". */
    val pairCode: String
        get() = deviceKeyHash.let { it.substring(0, 4).uppercase() + "-" + it.substring(4, 8).uppercase() }

    val deviceName: String
        get() = (Build.MANUFACTURER.replaceFirstChar { it.uppercase() } + " " + Build.MODEL).take(60)

    /** Last answer from the server: "unpaired", "pending", "approved" or "revoked". */
    var deviceStatus: String
        get() = p.getString("device_status", "unpaired") ?: "unpaired"
        set(v) { p.edit().putString("device_status", v).apply() }

    val ready: Boolean
        get() = serverUrl.isNotBlank() && (secret.isNotBlank() || deviceStatus == "approved")

    /** "POST" or "GET". */
    var method: String
        get() = p.getString("method", "POST") ?: "POST"
        set(v) { p.edit().putString("method", v).apply() }

    /** Extra attempts after the first one fails. */
    var maxRetries: Int
        get() = p.getInt("retries", 3)
        set(v) { p.edit().putInt("retries", v).apply() }

    var retryMinutes: Int
        get() = p.getInt("retry_min", 15)
        set(v) { p.edit().putInt("retry_min", v).apply() }

    var monitoring: Boolean
        get() = p.getBoolean("monitoring", true)
        set(v) { p.edit().putBoolean("monitoring", v).apply() }

    var fields: Set<String>
        get() = (p.getStringSet("fields", DEFAULT_FIELDS) ?: DEFAULT_FIELDS).toSet()
        set(v) { p.edit().putStringSet("fields", v).apply() }

    /** Where the next inbox scan continues from (null = never scanned). See CatchUp.resumeFrom. */
    var inboxResumeFrom: Long?
        get() = p.getLong("inbox_resume", -1L).takeIf { it >= 0 }
        set(v) { p.edit().apply { if (v == null) remove("inbox_resume") else putLong("inbox_resume", v) }.apply() }

    /** When the inbox was last read successfully, for showing on screen. */
    var inboxCheckedAt: Long?
        get() = p.getLong("inbox_checked", -1L).takeIf { it >= 0 }
        set(v) { p.edit().apply { if (v == null) remove("inbox_checked") else putLong("inbox_checked", v) }.apply() }

    /** How many missed messages the inbox scan has picked up since the app was installed. */
    var recoveredTotal: Int
        get() = p.getInt("recovered_total", 0)
        set(v) { p.edit().putInt("recovered_total", v).apply() }

    /** Which steps of the phone-settings guide the owner has ticked (Setup.guide). Android cannot read these settings. */
    var guideDone: Set<String>
        get() = p.getStringSet("guide_done_v3", emptySet())?.toSet() ?: emptySet()
        set(v) { p.edit().putStringSet("guide_done_v3", HashSet(v)).apply() }

    /** The owner ticked "I did this" for the phone-brand auto-start setting, which Android does not let an app read. */
    var autostartConfirmed: Boolean
        // v2: the checklist grew (high background power use, lock in recents...), so phones confirmed under the short
        // version are asked once more.
        get() = p.getBoolean("autostart_confirmed_v2", false)
        set(v) { p.edit().putBoolean("autostart_confirmed_v2", v).apply() }

    /** Permissions the app has already asked for once. After that Android will not show the question again, so the
     *  setup screen sends the owner to the phone's app settings instead. */
    fun wasAsked(permission: String): Boolean = p.getBoolean("asked_$permission", false)
    fun markAsked(permission: String) { p.edit().putBoolean("asked_$permission", true).apply() }

    /** The one-time "make PayTrace your SMS app?" question has been shown. */
    var defaultSmsPrompted: Boolean
        get() = p.getBoolean("default_sms_prompted", false)
        set(v) { p.edit().putBoolean("default_sms_prompted", v).apply() }

    /** This phone's Firebase push address (what the server uses to wake it). Empty until Firebase hands one out. */
    var pushToken: String
        get() = p.getString("push_token", "") ?: ""
        set(v) { p.edit().putString("push_token", v).apply() }

    /** The address last included in a heartbeat, and when, so it is sent when new and then only now and then. */
    var pushSentToken: String
        get() = p.getString("push_sent_token", "") ?: ""
        set(v) { p.edit().putString("push_sent_token", v).apply() }
    var pushSentAt: Long
        get() = p.getLong("push_sent_at", 0L)
        set(v) { p.edit().putLong("push_sent_at", v).apply() }

    /** Wake-up pushes received, and when the latest arrived (shown on the Phones page, so a push that never arrives is obvious). */
    var wakeCount: Int
        get() = p.getInt("wake_count", 0)
        set(v) { p.edit().putInt("wake_count", v).apply() }
    var lastWakeAt: Long
        get() = p.getLong("last_wake_at", 0L)
        set(v) { p.edit().putLong("last_wake_at", v).apply() }

    /** Extra-strong keep-alive: a 5-minute "alarm clock" backup. Shows an alarm icon in the status bar. On by default. */
    var strongAlarm: Boolean
        get() = p.getBoolean("strong_alarm", true)
        set(v) { p.edit().putBoolean("strong_alarm", v).apply() }

    /** Dark look (the default) or light. */
    var darkMode: Boolean
        get() = p.getBoolean("dark_mode", true)
        set(v) { p.edit().putBoolean("dark_mode", v).apply() }

    /** Ring for five seconds when a job appears. On by default; the owner's agents can switch it off on their own phone. */
    var jobSound: Boolean
        get() = p.getBoolean("job_sound", true)
        set(v) { p.edit().putBoolean("job_sound", v).apply() }

    /** When each open job last rang (JSON: "provider|balance time" to milliseconds), so a job rings once, then every 10 minutes while open. */
    var jobAlertState: String
        get() = p.getString("job_alert_state", "") ?: ""
        set(v) { p.edit().putString("job_alert_state", v).apply() }

    /** Uptime-clock reading (SystemClock.elapsedRealtime) of the last heartbeat attempt. 0 = none yet. */
    var lastBeatElapsed: Long
        get() = p.getLong("last_beat_elapsed", 0L)
        set(v) { p.edit().putLong("last_beat_elapsed", v).apply() }

    /** How many times the phone stopped PayTrace (a gap of 5+ minutes while the phone stayed on) since it was installed. */
    var stoppedCount: Int
        get() = p.getInt("stopped_count", 0)
        set(v) { p.edit().putInt("stopped_count", v).apply() }

    /** Length in minutes of the most recent such stop. */
    var lastGapMin: Int
        get() = p.getInt("last_gap_min", 0)
        set(v) { p.edit().putInt("last_gap_min", v).apply() }

    /** Language of the phone-settings guide: "bn" (the default) or "en". */
    var guideLang: String
        get() = p.getString("guide_lang", "bn") ?: "bn"
        set(v) { p.edit().putString("guide_lang", v).apply() }

    // ---- the stay-awake test (StayAwake.kt) ----
    /** Uptime-clock reading when the test was started; 0 = no test running. */
    var testStartElapsed: Long
        get() = p.getLong("test_start_elapsed", 0L)
        set(v) { p.edit().putLong("test_start_elapsed", v).apply() }

    /** Wall-clock time the test was started (shown to the owner). */
    var testStartedAt: Long
        get() = p.getLong("test_started_at", 0L)
        set(v) { p.edit().putLong("test_started_at", v).apply() }

    /** The longest silence between two heartbeats while the test ran. */
    var testMaxGapMs: Long
        get() = p.getLong("test_max_gap_ms", 0L)
        set(v) { p.edit().putLong("test_max_gap_ms", v).apply() }

    /** Heartbeats (30 s apart) that were sent with the screen off during the test. */
    var testScreenOffBeats: Int
        get() = p.getInt("test_screen_off_beats", 0)
        set(v) { p.edit().putInt("test_screen_off_beats", v).apply() }

    /** The last finished test: "pass", "fail" or "short" (not enough time with the screen off). Empty = never tested. */
    var testResult: String
        get() = p.getString("test_result", "") ?: ""
        set(v) { p.edit().putString("test_result", v).apply() }

    var testResultAt: Long
        get() = p.getLong("test_result_at", 0L)
        set(v) { p.edit().putLong("test_result_at", v).apply() }

    /** Longest silence of the last finished test, in seconds. */
    var testResultGapS: Int
        get() = p.getInt("test_result_gap_s", 0)
        set(v) { p.edit().putInt("test_result_gap_s", v).apply() }

    /** Minutes with the screen off during the last finished test. */
    var testScreenOffMin: Int
        get() = p.getInt("test_screen_off_min", 0)
        set(v) { p.edit().putInt("test_screen_off_min", v).apply() }

    /** The newest-version file as last read from the download address (see Update.kt), when it was read, and the version
     *  the phone has already been told about with a notification. */
    var updateJson: String
        get() = p.getString("update_json", "") ?: ""
        set(v) { p.edit().putString("update_json", v).apply() }
    var updateCheckedAt: Long
        get() = p.getLong("update_checked_at", 0L)
        set(v) { p.edit().putLong("update_checked_at", v).apply() }
    var updateNotifiedCode: Int
        get() = p.getInt("update_notified_code", 0)
        set(v) { p.edit().putInt("update_notified_code", v).apply() }

    /** Dashboard-driven Nagad balance check (see UssdService.kt). Off until someone switches it on, on this phone. The PIN is
     *  not here: it is kept encrypted by SecretStore(ctx, "ussd_pin"). [ussdSlot] is which SIM menu entry to tap (0 = SIM 1, 1 = SIM 2). */
    var ussdAllowed: Boolean
        get() = p.getBoolean("ussd_allowed", false)
        set(v) { p.edit().putBoolean("ussd_allowed", v).apply() }
    var ussdSlot: Int
        get() = p.getInt("ussd_slot", 0).coerceIn(0, 1)
        set(v) { p.edit().putInt("ussd_slot", v.coerceIn(0, 1)).apply() }
    var ussdLast: String
        get() = p.getString("ussd_last", "") ?: ""
        set(v) { p.edit().putString("ussd_last", v).apply() }
    /** The same settings for each wallet. Nagad keeps the unsuffixed keys it had before there was more than one wallet,
     *  so no phone loses its SIM choice; every wallet added later gets its own. */
    private fun own(provider: String): String? = if (provider == "nagad") null else "_" + provider
    fun ussdSlotOf(provider: String): Int =
        own(provider)?.let { p.getInt("ussd_slot$it", 0).coerceIn(0, 1) } ?: ussdSlot
    fun setUssdSlotOf(provider: String, v: Int) {
        val k = own(provider)
        if (k != null) p.edit().putInt("ussd_slot$k", v.coerceIn(0, 1)).apply() else ussdSlot = v
    }
    fun ussdLastOf(provider: String): String =
        own(provider)?.let { p.getString("ussd_last$it", "") ?: "" } ?: ussdLast
    fun setUssdLastOf(provider: String, v: String) {
        val k = own(provider)
        if (k != null) p.edit().putString("ussd_last$k", v).apply() else ussdLast = v
    }

    /** What AccessibilityRepair did, newest first (a few lines), and how many times it brought the service back. */
    var a11yRepairLog: String
        get() = p.getString("a11y_repair_log", "") ?: ""
        set(v) { p.edit().putString("a11y_repair_log", v).apply() }
    var a11yRepairs: Int
        get() = p.getInt("a11y_repairs", 0)
        set(v) { p.edit().putInt("a11y_repairs", v).apply() }

    /** The wallet's own number, typed on the phone (owner 2026-11-03), and the SIM slot the app FOUND it in (-1 = not found
     *  yet; the chosen slot is still ussdSlotOf). Numbers are not secret: customers are shown them on the pay page. */
    fun walletNumberOf(provider: String): String = p.getString("wallet_number_$provider", "") ?: ""
    fun setWalletNumberOf(provider: String, v: String) { p.edit().putString("wallet_number_$provider", v.filter { it.isDigit() }.take(13)).apply() }
    fun walletSimFoundOf(provider: String): Int = p.getInt("wallet_sim_found_$provider", -1)
    /** True when the person chose the SIM themselves after the app could not find it (owner 2026-11-04). */
    fun walletSimByHandOf(provider: String): Boolean = p.getBoolean("wallet_sim_by_hand_$provider", false)
    fun setWalletSimByHandOf(provider: String, v: Boolean) { p.edit().putBoolean("wallet_sim_by_hand_$provider", v).apply() }
    fun setWalletSimFoundOf(provider: String, v: Int) { p.edit().putInt("wallet_sim_found_$provider", v).apply() }

    /** Use the dialer way (Accessibility presses the dialer) instead of Android's direct USSD request. For phones where the direct
     *  request fails (the Vivo V2120 answers failure code -1 or "try later" while the same code dialed by hand works). */
    var ussdDialerWay: Boolean
        get() = p.getBoolean("ussd_dialer_way", false)
        set(v) { p.edit().putBoolean("ussd_dialer_way", v).apply() }

    /** Whether this phone will do a cash-in the dashboard asks for. OFF until someone switches it on, on the phone
     *  itself, so a phone can never be made to send money from the dashboard alone. */
    var cashInAllowed: Boolean
        get() = p.getBoolean("cash_in_allowed", false)
        set(v) { p.edit().putBoolean("cash_in_allowed", v).apply() }

    /** The touch freeze during dashboard tasks (TaskShield; dashboard switch `allow.shield`, off by default). */
    var taskShield: Boolean
        get() = p.getBoolean("task_shield", false)
        set(v) { p.edit().putBoolean("task_shield", v).apply() }
    /** Whether the owner lets this phone show its Personal accounts section (dashboard switch, migration 065; off by default). */
    var personalAllowed: Boolean
        get() = p.getBoolean("personal_allowed", false)
        set(v) { p.edit().putBoolean("personal_allowed", v).apply() }
    /** A personal account's number and SIM (-1 = no SIM chosen yet). Its PIN is in PersonalAccounts.pinStore. A phone may hold
     *  TWO personal accounts of one wallet, one per SIM (owner 2026-11-16): [n] is 1 or 2. Account 1 keeps the original keys,
     *  so nothing saved before is lost. */
    private fun personalKey(what: String, provider: String, n: Int) = if (n == 2) "personal2_${what}_$provider" else "personal_${what}_$provider"
    fun personalNumberOf(provider: String, n: Int = 1): String = p.getString(personalKey("number", provider, n), "") ?: ""
    fun setPersonalNumberOf(provider: String, v: String, n: Int = 1) { p.edit().putString(personalKey("number", provider, n), v.filter { it.isDigit() }.take(13)).apply() }
    fun personalSlotOf(provider: String, n: Int = 1): Int = p.getInt(personalKey("slot", provider, n), -1).let { if (it in 0..1) it else -1 }
    fun setPersonalSlotOf(provider: String, v: Int, n: Int = 1) { p.edit().putInt(personalKey("slot", provider, n), if (v in 0..1) v else -1).apply() }
    /** Which personal account (1 or 2; 0 = neither) is signed in to the wallet's personal app on this phone. That app holds
     *  one account at a time. PayTrace does not drive the personal app yet; this tells the dashboard which one it is. */
    fun personalAppOf(provider: String): Int = p.getInt("personal_app_$provider", 0).let { if (it in 1..2) it else 0 }
    fun setPersonalAppOf(provider: String, n: Int) { p.edit().putInt("personal_app_$provider", if (n in 1..2) n else 0).apply() }

    /** How many dialer-way runs in a row found that the straight-to-SIM call (SimCall) brought no wallet menu. At
     *  [SimCall.GIVE_UP_AFTER] the phone stops trying it; Settings can set it back to 0. */
    var ussdSimCallFails: Int
        get() = p.getInt("ussd_sim_call_fails", 0)
        set(v) { p.edit().putInt("ussd_sim_call_fails", v).apply() }

    /** How many runs in a row the direct way failed on this phone (see UssdDirectHealth). Reset whenever it works. */
    var ussdDirectFails: Int
        get() = p.getInt("ussd_direct_fails", 0)
        set(v) { p.edit().putInt("ussd_direct_fails", v).apply() }

    fun providerEnabled(provider: String): Boolean = p.getBoolean("prov_$provider", true)
    fun setProviderEnabled(provider: String, on: Boolean) {
        p.edit().putBoolean("prov_$provider", on).apply()
    }

    companion object {
        const val DEFAULT_SERVER_URL = "https://mkjcqwkfbamnuibmurcd.supabase.co/functions/v1/ingest"

        /** Always sent: the server needs the original text and the sender ID to verify a payment, and the SIM slot to
         *  keep two wallets of the same kind on one phone apart. */
        val LOCKED = setOf("raw_message", "sender_id", "sim_slot")
        val DEFAULT_FIELDS = setOf(
            "platform", "trx_id", "amount", "sender", "fee", "commission",
            "balance", "datetime", "raw_message", "sender_id", "timestamp", "sim_slot",
        )
        val FIELD_LABELS = listOf(
            "platform" to "Platform (BKASH / NAGAD …)",
            "trx_id" to "Transaction ID",
            "amount" to "Amount",
            "sender" to "Payer phone number",
            "fee" to "Fee",
            "commission" to "Commission",
            "balance" to "Balance",
            "datetime" to "Date and time from SMS",
            "timestamp" to "Time received on phone",
            "raw_message" to "Original SMS text (always sent)",
            "sender_id" to "SMS sender ID (always sent)",
            "sim_slot" to "Which SIM the SMS arrived on (always sent)",
        )
    }
}
