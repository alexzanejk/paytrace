package com.paytrace.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager

/**
 * Dialing a wallet's menu code STRAIGHT to one SIM, without the dialer screen or the "Choose SIM" pop-up (owner 2026-12-26,
 * learned from reading the KarentPay payout app; none of its code was copied). Two things make it work:
 *  1. the code is placed as a call (ACTION_CALL) with its "#" written as "%23", so Android dials it as a menu code and not
 *     as an ordinary number;
 *  2. the SIM is named on the call as Android's own phone account for that SIM, so nothing asks which SIM to use.
 *
 * Why it was not done before: on 2026-11-02 a menu code "went out as a call to *247*", and the rule became "never place a
 * code as a call". The same day the real cause of that call was found: PayTrace pressed an old recent-calls row in the
 * dialer and redialled it. So this is tried FIRST on every menu run, and when it does not bring up the wallet's menu
 * within [WAIT_MS] (or it does turn into an ordinary call) the run hangs up and the dialer way runs exactly as before.
 * Nothing has been typed at that point, so the fall-back is safe even for a run that moves money. Two such failures in a
 * row switch it off for this phone (Settings shows it and can switch it back on).
 *
 * Safety: the SIM is named only when the phone account can be matched to that SIM's own subscription. If it cannot be
 * matched, this way is skipped: a guess by position could open the menu of the OTHER SIM's wallet.
 */
object SimCall {
    /** The wallet's menu (or the SIM question) must show up this long after the call is placed. */
    const val WAIT_MS = 9_000L
    /** This many failures in a row and the phone stops trying it until it is switched back on. */
    const val GIVE_UP_AFTER = 2
    /** How a direct call fails before anything was typed; only these fall back to the dialer way. */
    val FALLBACK = setOf("direct_no_menu", "dialled_as_call")

    /** The code as a call address, the "#" encoded so it reaches the network (pure; the app uses Uri.encode, which is the same). */
    fun address(code: String): String = "tel:" + code.replace("#", "%23")

    data class Account(val subId: Int?, val id: String)

    /** Which of the phone's call accounts belongs to subscription [wantSub]. Null = cannot tell, so do not use this way. */
    fun pick(accounts: List<Account>, wantSub: Int?): Int? {
        if (wantSub == null || wantSub < 0) return null
        val bySub = accounts.indexOfFirst { it.subId == wantSub }
        if (bySub >= 0) return bySub
        // Older Android: the account's own id is the subscription number on most phones.
        val byId = accounts.indexOfFirst { it.subId == null && it.id == wantSub.toString() }
        return if (byId >= 0) byId else null
    }

    fun enabled(fails: Int): Boolean = fails < GIVE_UP_AFTER

    /** A failed direct call that typed nothing goes on to the dialer way. */
    fun shouldFallBack(error: String?, ok: Boolean, pinSent: Boolean): Boolean = !ok && !pinSent && error in FALLBACK

    /** The new count of failures in a row after a run that tried the direct call. "Dialled as a call" is decisive at once. */
    fun failsAfter(prev: Int, error: String?, ok: Boolean): Int = when {
        error == "dialled_as_call" -> GIVE_UP_AFTER
        !ok && error in FALLBACK -> prev + 1
        else -> 0
    }

    /** Old brand-specific ways of naming the SIM on a call, beside Android's own (harmless where unknown). */
    private val SLOT_EXTRAS = listOf(
        "com.android.phone.extra.slot", "slot", "simslot", "sim_slot", "simSlot", "slot_id", "slotId", "slotIdx",
        "extra_asus_dial_use_dualsim",
    )

    /** The call to place, or null when this phone's account for SIM [slot] cannot be found (then the dialer way is used). */
    @Suppress("MissingPermission")
    fun intent(ctx: Context, code: String, slot: Int): Intent? {
        return try {
            val sm = ctx.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as SubscriptionManager
            val sub = sm.getActiveSubscriptionInfoForSimSlotIndex(slot)?.subscriptionId ?: return null
            val tc = ctx.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
            val handles: List<PhoneAccountHandle> = tc.callCapablePhoneAccounts ?: return null
            val tm = ctx.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
            val accounts = handles.map { h ->
                val s = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    try { tm.getSubscriptionId(h).takeIf { it >= 0 } } catch (e: Exception) { null }
                } else null
                Account(s, h.id ?: "")
            }
            val i = pick(accounts, sub) ?: return null
            Intent(Intent.ACTION_CALL, Uri.parse("tel:" + Uri.encode(code))).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                putExtra(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handles[i])
                putExtra("com.android.phone.force.slot", true)
                for (k in SLOT_EXTRAS) putExtra(k, slot)
            }
        } catch (e: Exception) {
            null
        }
    }
}
