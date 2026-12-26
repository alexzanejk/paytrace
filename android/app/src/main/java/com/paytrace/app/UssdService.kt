package com.paytrace.app

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.telecom.TelecomManager
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.Locale

/** How a run ended. [error] is a short code (see [UssdText.error]); [balance] is set when [ok]. [pinSent] is true only if the PIN was
 *  really submitted (then nothing is ever retried by itself). [trace] is a short log of the steps, never containing the PIN. */
data class UssdOutcome(
    val ok: Boolean,
    val balance: Double?,
    val error: String?,
    val pinSent: Boolean = false,
    val trace: String = "",
    /** The wallet's own receipt number, for a cash-in that went through. */
    val trx: String? = null,
    /** What the wallet showed, word for word, for a statement. Read on the server, not here. */
    val screens: List<String> = emptyList(),
)

/** Plain wording for the codes above, for the screen on the phone. */
object UssdText {
    fun error(code: String?): String = when (code) {
        null, "" -> ""
        "not_allowed" -> "Balance checks are switched off for this phone on the dashboard, so nothing was done."
        "no_accessibility" -> "PayTrace is not switched on in Accessibility settings."
        "accessibility_not_running" -> "Accessibility says PayTrace is switched on, but the phone never actually started it, so nothing was watching the screen. Switch PayTrace OFF and then ON again in Settings, Accessibility, Downloaded apps. On Xiaomi/Redmi also allow \"Display pop-up windows while running in the background\"."
        "no_call_permission" -> "The phone-call permission is missing."
        "personal_off" -> "Personal accounts are switched off for this phone on the dashboard, so nothing was sent."
        "no_personal" -> "The personal account is not set up on this phone (number and SIM), or the wallet opened the agent menu instead, so nothing was sent."
        "no_pin" -> "No Nagad PIN is saved on this phone."
        "busy" -> "Another check is still running."
        "no_answer_after_hold" -> "The bKash app was told to send (tap and hold) but no result screen came. Check the bKash app or its statement before trying again."
        "app_stopped_before_send" -> "The bKash app Cash In stopped before the tap and hold, so nothing was sent."
        "insufficient_balance" -> "The bKash wallet has less than the amount, so nothing was sent."
        "pin_refused" -> "The bKash app did not accept the PIN. It was not typed again and nothing was sent. Check the saved bKash PIN."
        "network_refused" -> "The provider answered that the service is not available right now. Try again a little later."
        "too_soon" -> "A check just finished. Wait about a minute and try again."
        "ussd_failed" -> "The wallet answered, but Android does not pass that kind of answer on to an app. PayTrace has moved this phone to the Dialer way, which reads the phone's own menu. Try the check again."
        "timeout" -> "The phone did not answer in time. The PIN was never typed, so nothing was sent. Try again."
        "dialer_blocked" -> "The phone did not let PayTrace open its dialer, so nothing was typed and nothing was sent. On Xiaomi/Redmi/Poco: Settings, Apps, PayTrace, Other permissions, turn ON \"Display pop-up windows while running in the background\" (on HyperOS: \"Open new windows while running in the background\"), and also \"Show on Lock screen\"."
        "no_answer_after_pin" -> "The PIN was entered but no balance came back. PayTrace did not try the PIN again. Check the Nagad SMS, then try again later."
        "unexpected_screen" -> "The wallet's menu looked different from what PayTrace expects, so it stopped. Nothing was sent."
        "too_many_steps" -> "The menu took too many steps, so it stopped."
        "balance_not_shown" -> "The bKash app opened and logged in, but the balance did not show after three taps on Tap for Balance."
        "no_input_box", "no_send_button" -> "PayTrace could not use the phone's menu box."
        "sim_not_found" -> "Could not pick the SIM. Check the SIM number in settings."
        "dialled_as_call" -> "The phone turned the menu code into an ordinary call instead of opening the menu. PayTrace stopped it. Try the check again."
        "sim_no_service" -> "The SIM chosen here is grey on the phone's own screen, so it has no network and cannot be used. Choose the other SIM above, or put a working SIM in that slot."
        "dial_failed" -> "The phone could not start the code."
        "unsupported" -> "This phone's app does not know that command yet. Update the app."
        "phone_locked" -> "This phone has a screen lock (PIN, pattern or fingerprint). Android does not let any app open a locked phone, so the wallet's menu cannot be reached. Unlock the phone and try again, or take the screen lock off this phone."
        "wallet_refused" -> "The wallet itself said no (for example the amount is under its minimum, or the PIN was wrong). Nothing was sent."
        "cash_in_off" -> "Sending money is switched off for this phone on the dashboard."
        "bad_cash_in" -> "The amount or the number was not something this phone will send. Nothing was sent."
        "confirm_does_not_match" -> "The wallet's own screen did not show that number and that amount, so PayTrace stopped before the PIN. NOTHING was sent."
        "bad_entry" -> "That is not a statement entry PayTrace can ask for."
        "entry_not_found" -> "The wallet's statement does not go back far enough to show that entry."
        else -> "It did not work."
    }
}

/** What the phone's accessibility tree shows for one dialog: the message words, the input box, the buttons, the dialer's
 *  Call button and any "SIM 1 / SIM 2" rows. The input box's own text (where the PIN is typed) is never read. */
class UssdWindow(
    val text: String,
    val edit: AccessibilityNodeInfo?,
    val buttons: List<AccessibilityNodeInfo>,
    val callButton: AccessibilityNodeInfo?,
    val simRows: List<AccessibilityNodeInfo>,
    val positive: AccessibilityNodeInfo? = null,
    val negative: AccessibilityNodeInfo? = null,
    /** Everything on the screen that can be tapped, in the order the phone drew it. Used to pick a SIM on a phone whose
     *  chooser names the networks ("Grameenphone ... No signal") instead of "SIM 1" and "SIM 2". The words usually sit on
     *  the row's children, not the row itself, so each one's text is gathered from everything inside it. */
    val choices: List<AccessibilityNodeInfo> = emptyList(),
    /** The window's own top node, for finding rows by the shape of the screen when nothing on them can be clicked. */
    val root: AccessibilityNodeInfo? = null,
)

private class Collector {
    val texts = ArrayList<String>()
    var edit: AccessibilityNodeInfo? = null
    val buttons = ArrayList<AccessibilityNodeInfo>()
    val callButtons = ArrayList<AccessibilityNodeInfo>()
    val simRows = ArrayList<AccessibilityNodeInfo>()
    /** The dialog's own positive and negative buttons, found by their view id, for phones whose buttons carry a word
     *  PayTrace does not know (another language) or are not of class Button. */
    var positive: AccessibilityNodeInfo? = null
    var negative: AccessibilityNodeInfo? = null
    val choices = ArrayList<AccessibilityNodeInfo>()
    var root: AccessibilityNodeInfo? = null

    fun window() = UssdWindow(texts.joinToString("\n"), edit, buttons, lowestOnScreen(callButtons), simRows, positive, negative, choices, root)
}

/** Of several things that look like a Call button, the one nearest the bottom of the screen.
 *
 *  WHY: the phone's dialer lists recent calls ABOVE the keypad, each with its own little call icon, and every failed try
 *  adds one more. Pressing one of those redials that old number: the owner's video shows the dialer holding "*247#" while
 *  the call goes out to "*247*", an earlier broken attempt. The keypad's own Call button is always the lowest one. */
private fun lowestOnScreen(nodes: List<AccessibilityNodeInfo>): AccessibilityNodeInfo? {
    // First choice, and the certain one: the button the dialer itself calls its keypad Call button. Only that button
    // calls what is typed in; the icons beside recent calls redial their own old numbers.
    nodes.firstOrNull { UssdLabels.isDialpadCallId(it.viewIdResourceName) }?.let { return it }
    var best: AccessibilityNodeInfo? = null
    var bestY = Int.MIN_VALUE
    val box = android.graphics.Rect()
    for (n in nodes) {
        try { n.getBoundsInScreen(box) } catch (e: Exception) { continue }
        if (box.centerY() > bestY) { bestY = box.centerY(); best = n }
    }
    return best
}

private fun walk(n: AccessibilityNodeInfo?, c: Collector, depth: Int) {
    if (n == null || depth > 25) return
    val cls = n.className?.toString() ?: ""
    val text = n.text?.toString()
    val id = n.viewIdResourceName
    if (id != null) {
        if (c.positive == null && UssdLabels.isPositiveId(id)) c.positive = n
        if (c.negative == null && UssdLabels.isNegativeId(id)) c.negative = n
    }
    if (cls.endsWith("EditText") || n.isEditable) {
        if (c.edit == null) c.edit = n
    } else {
        // Any clickable thing with a word on it counts as a button: on some phones the dialog's Send is not of class Button.
        if (cls.endsWith("Button") || (n.isClickable && !text.isNullOrBlank())) c.buttons.add(n)
        if (n.isClickable && !cls.endsWith("Button")) c.choices.add(n)
        if (cls.endsWith("TextView") && !text.isNullOrBlank()) c.texts.add(text)
        // The dialer's Call button is an icon: found by its description, its own text or its view id (any of the three).
        if ((UssdLabels.isCallButton(n.contentDescription?.toString()) || UssdLabels.isCallButton(text) || UssdLabels.isCallButtonId(n.viewIdResourceName)) &&
            (n.isClickable || n.parent?.isClickable == true)
        ) c.callButtons.add(n)
        if (UssdLabels.namesSim(text, 0) || UssdLabels.namesSim(text, 1)) c.simRows.add(n)
    }
    for (i in 0 until n.childCount) walk(n.getChild(i), c, depth + 1)
}

/** Everything written inside one node, joined: a row of the SIM chooser keeps its words on its children. */
private fun allWords(n: AccessibilityNodeInfo?, depth: Int = 0): String {
    if (n == null || depth > 6) return ""
    val mine = n.text?.toString()?.trim().orEmpty()
    val kids = StringBuilder()
    for (i in 0 until n.childCount) {
        val k = allWords(n.getChild(i), depth + 1)
        if (k.isNotBlank()) { if (kids.isNotEmpty()) kids.append(' '); kids.append(k) }
    }
    return listOf(mine, kids.toString()).filter { it.isNotBlank() }.joinToString(" ")
}

/** Tapping a row that cannot be clicked the ordinary way: the phone is asked to touch the middle of it, as a finger would.
 *  Some SIM choosers draw rows that report no click of their own. */
private fun tapOnScreen(svc: AccessibilityService?, node: AccessibilityNodeInfo?): Boolean {
    if (svc == null || node == null) return false
    return try {
        val box = android.graphics.Rect()
        node.getBoundsInScreen(box)
        if (box.width() <= 0 || box.height() <= 0) return false
        val path = android.graphics.Path().apply { moveTo(box.exactCenterX(), box.exactCenterY()) }
        val stroke = android.accessibilityservice.GestureDescription.StrokeDescription(path, 0, 60)
        Gestures.send(svc, android.accessibilityservice.GestureDescription.Builder().addStroke(stroke).build())
    } catch (e: Exception) {
        false
    }
}

/** The two rows of a SIM chooser, found by the shape of the screen instead of by any word on it.
 *
 *  WHY: on the owner's Redmi (run log, 2026-11-02) the chooser is read perfectly — "Choose SIM for this call",
 *  "Grameenphone ... No signal", "Grameenphone ..." — but no row could be picked, because the rows of a list report no
 *  click of their own (the list itself takes the tap), and nothing on them says "SIM". So the rows are looked for as what
 *  they are: the deepest place on the screen that holds exactly two things, both with words on them, neither of them the
 *  question itself. */
private fun twoRows(root: AccessibilityNodeInfo?): List<AccessibilityNodeInfo>? {
    var best: List<AccessibilityNodeInfo>? = null
    var bestLength = 0

    fun look(n: AccessibilityNodeInfo?, depth: Int) {
        if (n == null || depth > 20) return
        if (n.childCount == 2) {
            val a = n.getChild(0)
            val b = n.getChild(1)
            val ta = allWords(a)
            val tb = allWords(b)
            // Both sides must carry words, and neither may be the question itself (that would be title beside list).
            if (a != null && b != null && ta.isNotBlank() && tb.isNotBlank() &&
                !UssdLabels.asksWhichSim(ta) && !UssdLabels.asksWhichSim(tb)
            ) {
                // The list of SIMs holds more words than any single row inside it, so the wordiest pair is the list.
                val length = ta.length + tb.length
                if (length > bestLength) { bestLength = length; best = listOf(a, b) }
            }
        }
        for (i in 0 until n.childCount) look(n.getChild(i), depth + 1)
    }

    look(root, 0)
    return best
}

private fun clickUp(node: AccessibilityNodeInfo?): Boolean {
    var n = node
    var guard = 0
    while (n != null && guard < 6) {
        if (n.isClickable) return n.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        n = n.parent
        guard++
    }
    return false
}

private fun clickButton(w: UssdWindow, vararg labels: String): Boolean {
    val b = w.buttons.firstOrNull { btn -> labels.any { it.equals(btn.text?.toString()?.trim(), ignoreCase = true) } }
    if (b != null && clickUp(b)) return true
    // No button with a word PayTrace knows: use the dialog's own positive (Send) or negative (Cancel) button, found by its view id.
    val byId = when {
        labels.any { it == "send" } -> w.positive
        labels.any { it == "cancel" } -> w.negative
        else -> null
    }
    return byId != null && clickUp(byId)
}

/** One run at a time, driven by a slow clock instead of by window events: every 0.4 s it looks at the screen as it is NOW,
 *  and only acts once the screen has stopped changing, with a pause between actions. A typed reply is checked and pressed
 *  with retries; a plain reply that was ignored is said once more; the PIN is typed once and never again.
 *  Only while a run is active does it look at any window, and then only the phone's own call/USSD windows. Main thread only. */
object UssdSession {
    private const val TICK_MS = 400L
    private const val GAP_MS = 800L
    private const val TYPE_TO_SEND_MS = 500L
    private const val STUCK_MS = 7_000L
    private const val MAX_TRIES = 4
    private const val MAX_SIM_TRIES = 6
    /** How long a screen PayTrace does not know is given to finish drawing before the run gives up on it. */
    private const val UNKNOWN_WAIT_MS = 5_000L
    /** Android binds an accessibility service a moment after it is switched on. Longer than this and it is not coming,
     *  so the run says so instead of waiting out its whole ninety seconds with nobody watching the screen. */
    private const val NO_SERVICE_MS = 6_000L
    /** How long the service may see nothing of the dialer before that is worth writing down. */
    private const val BLIND_MS = 5_000L
    /** The dialer has been opened twice by now; if no window of it has been seen at all, the phone is not letting PayTrace
     *  open it (Xiaomi/HyperOS: "Display pop-up windows / Open new windows while running in the background" is off). The run
     *  stops here instead of sitting out ninety seconds. Nothing has been typed, so nothing can have been sent. */
    const val DIALER_BLOCKED_MS = 12_000L

    private class Act(val text: String, val secret: Boolean, val sig: String) {
        var typed = false
        var typedAt = 0L
        var sent = false
        var sentAt = 0L
        var tries = 0
        var retried = false
    }

    private val main = Handler(Looper.getMainLooper())
    private val tickRunnable = Runnable { tick() }
    private var flow: BalanceFlow? = null
    private var onFinish: ((UssdOutcome) -> Unit)? = null
    private var slot = 0
    private var timeout: Runnable? = null
    private var service: AccessibilityService? = null
    private var dialerPackage: String? = null
    // 0 = waiting for the dialer's Call button to be pressed; 1 = Call was pressed (or the SIM question / a menu is already showing).
    private var phase = 0
    // True once the first Nagad menu (or the SIM question) shows up; screens before that are just the dialer keypad.
    private var seenUssd = false
    private var lastSig = ""
    private var lastActionAt = 0L
    private var act: Act? = null
    private var simTries = 0
    private var pinSubmitted = false
    // The PIN went into the box (Send may or may not have been pressed). A timeout after this is never called a plain timeout.
    private var pinTyped = false
    // A window of the dialer or the phone's call screens has been read at least once in this run.
    private var dialerSeen = false
    /** When the wallet's menu, once seen, went off the screen (0 = it is on screen). */
    private var lostSince = 0L
    private var systemBacks = 0
    private var systemBackAt = 0L
    private var startedAt = 0L
    // The code was placed straight to the SIM (SimCall): there is no dialer and no Call button to press.
    private var direct = false
    private var chooserSeen = false
    private var unknownSig = ""
    private var unknownSince = 0L
    private var lastText = ""
    private val trace = ArrayList<String>()
    private val noted = HashSet<String>()

    @Synchronized fun active(): Boolean = flow != null

    @Synchronized fun start(slot: Int, flow: BalanceFlow, timeoutMs: Long, dialer: String?, earlier: String, direct: Boolean = false, onFinish: (UssdOutcome) -> Unit) {
        this.slot = slot
        this.flow = flow
        this.onFinish = onFinish
        this.dialerPackage = dialer
        this.direct = direct
        this.chooserSeen = false
        // Placed straight to the SIM: the call is already under way, nothing to press in a dialer.
        this.phase = if (direct) 1 else 0
        this.seenUssd = false
        this.lastSig = ""
        this.lastActionAt = 0L
        this.act = null
        this.simTries = 0
        this.pinSubmitted = false
        this.pinTyped = false
        this.dialerSeen = false
        this.lostSince = 0L
        this.systemBacks = 0
        this.systemBackAt = 0L
        this.startedAt = SystemClock.elapsedRealtime()
        this.unknownSig = ""
        this.unknownSince = 0L
        this.lastText = ""
        trace.clear()
        noted.clear()
        if (earlier.isNotBlank()) trace.addAll(earlier.lines().take(40))
        TaskShield.raise(service, "a wallet menu (USSD) task")
        val t = Runnable { finish(UssdOutcome(false, null, "timeout")) }
        timeout = t
        main.postDelayed(t, timeoutMs)
        main.postDelayed(tickRunnable, TICK_MS)
    }

    fun attach(s: AccessibilityService?) { service = s }

    /** True while the dialer is waiting for its Call button to be pressed. */
    @Synchronized fun stillDialing(): Boolean = flow != null && phase == 0

    /** The accessibility service's own context, which Android lets open screens more freely than a background service. */
    fun launchContext(): Context? = service

    /** TRUE only when Android has really bound PayTrace's accessibility service. The switch in Accessibility settings
     *  can read "on" while the service was never started — the owner's Redmi did exactly that (2026-11-02): its run log
     *  showed the dialer opening and then nothing at all, because there was nothing on our side looking at the screen. */
    fun connected(): Boolean = service != null

    /** Only the phone's own call and menu windows may be read: the system ones, plus the phone's chosen dialer app. */
    fun allowedPackage(pkg: String): Boolean =
        pkg == "com.android.phone" || pkg == "com.android.server.telecom" || pkg == "com.android.contacts" ||
            pkg.contains("incallui") || pkg.contains("dialer") || pkg.contains("telecom") ||
            (dialerPackage != null && pkg == dialerPackage)

    fun note(msg: String) {
        if (trace.size < 60) trace.add(String.format(Locale.US, "%4.1fs %s", (SystemClock.elapsedRealtime() - startedAt) / 1000.0, msg))
    }

    private fun noteOnce(key: String, msg: String) { if (noted.add(key)) note(msg) }

    private fun tick() {
        if (!active()) return
        main.postDelayed(tickRunnable, TICK_MS)
        val since = SystemClock.elapsedRealtime() - startedAt
        if (service == null) {
            // Nothing of ours is watching the screen. Android binds the service a moment after it is switched on, so a
            // short wait is normal; after that it is not coming, and waiting out the whole run teaches nobody anything.
            noteOnce("nosvc", "PayTrace's accessibility service is not running on this phone")
            if (since > NO_SERVICE_MS) { finish(UssdOutcome(false, null, "accessibility_not_running")); return }
            return
        }
        noteOnce("svc", "accessibility service connected")
        service?.let { if (CallDecline.declineRinging(it)) note("an incoming call was declined") }
        try {
            step()
        } catch (e: Exception) {
            noteOnce("err" + e.javaClass.simpleName, "problem: " + e.javaClass.simpleName)
        }
        if (direct && !seenUssd && !chooserSeen && since > SimCall.WAIT_MS) {
            // The straight-to-SIM call brought no wallet menu. Nothing was typed: hang up and let the dialer way run.
            note("no wallet menu came from the direct call")
            service?.let { endCallOnScreen(it) }
            finish(UssdOutcome(false, null, "direct_no_menu"))
            return
        }
        if (phase == 0 && !dialerSeen && since > DIALER_BLOCKED_MS) {
            note("the dialer never came on screen" + (if (ScreenWake.miui()) "; Xiaomi's pop-up permission is " + ScreenWake.popupWord(service) else ""))
            finish(UssdOutcome(false, null, "dialer_blocked"))
        }
    }

    /** Ends an ordinary call PayTrace placed by mistake, by its own End button, else Back. */
    private fun endCallOnScreen(svc: AccessibilityService) {
        try {
            val w = readScreen(svc)
            val end = w?.buttons?.firstOrNull { UssdLabels.isEndCall(it.text?.toString(), it.viewIdResourceName) }
                ?: w?.buttons?.firstOrNull { UssdLabels.isEndCall(it.contentDescription?.toString(), it.viewIdResourceName) }
            if (end != null && clickUp(end)) note("call ended") else svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        } catch (e: Exception) {
            // Best effort.
        }
    }

    /** Every window on the screen that belongs to the phone's own call or menu apps, not only the one Android calls "active":
     *  on many phones the USSD dialog is drawn over the dialer and is not the active window, which is why a run could sit
     *  there doing nothing. Of the windows found, the menu is picked: the one the flow recognises, else the one with a box
     *  to type in, else the wordiest. */
    private fun readScreen(svc: AccessibilityService): UssdWindow? {
        val roots = ArrayList<AccessibilityNodeInfo>()
        try {
            for (win in svc.windows) {
                val r = try { win.root } catch (e: Exception) { null }
                if (r != null) roots.add(r)
            }
        } catch (e: Exception) {
            // Some phones refuse the window list; the active window alone has to do.
        }
        svc.rootInActiveWindow?.let { roots.add(it) }
        val f = flow
        var best: UssdWindow? = null
        var bestScore = -1
        for (r in roots) {
            val pkg = r.packageName?.toString() ?: continue
            // Never PayTrace's own screens: its Settings card asks "which SIM is your bKash in?", and a run once tapped
            // SIM 1 there (2026-11-17) because that question looked like the dialer's SIM chooser.
            if (pkg == svc.packageName) continue
            val c = Collector()
            c.root = r
            walk(r, c, 0)
            val w = c.window()
            if (w.text.isBlank() && w.edit == null && w.callButton == null) continue
            val asksSim = UssdLabels.asksWhichSim(w.text)
            // Normally only the phone's own call and menu windows are read. The dialog that asks which SIM to call with can
            // come from another part of the phone on some brands, so a window that IS that question is read as well: it is
            // the one thing a run cannot get past on its own, and nothing is done with it but tapping the chosen SIM.
            if (!allowedPackage(pkg) && !asksSim) continue
            if (!allowedPackage(pkg)) { noteOnce("simpkg", "the SIM question belongs to " + pkg) } else { dialerSeen = true }
            val score = (if (f != null && f.recognises(w.text)) 9000 else 0) +
                (if (asksSim) 9000 else 0) +
                (if (w.edit != null) 1000 else 0) + w.text.length.coerceAtMost(900)
            if (score > bestScore) { bestScore = score; best = w }
        }
        return best
    }

    private fun step() {
        val svc = service ?: return
        val w = readScreen(svc)
        if (w == null && dialerSeen) {
            // The menu was on screen and now is not: something took the screen. The menu belongs to the phone and cannot be
            // opened again, so the shade is closed if it was pulled down, and what took the screen goes in the log once.
            val now = SystemClock.elapsedRealtime()
            if (lostSince == 0L) lostSince = now
            if (now - lostSince > TaskGuard.LEFT_MS) {
                val front = TaskGuard.onScreen(svc).filter { it != svc.packageName && !allowedPackage(it) }
                if (front.firstOrNull() == "com.android.systemui") TaskGuard.clearScreen(svc)
                val who = TaskGuard.intruder(front, emptySet())
                if (who != null) noteOnce("took:$who", "$who took the screen over the wallet's menu")
            }
        } else if (w != null) lostSince = 0L
        if (w == null && !dialerSeen && systemBacks < 2 && SystemClock.elapsedRealtime() - systemBackAt > 3_000 &&
            TaskGuard.isSystemDialog(svc.rootInActiveWindow?.packageName?.toString())) {
            // An Android pop-up covers the screen before the dialer could be read: Back closes it without choosing anything.
            systemBacks++; systemBackAt = SystemClock.elapsedRealtime()
            note("an Android pop-up covered the screen: closing it with Back")
            svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        }
        if (w == null) {
            if (SystemClock.elapsedRealtime() - startedAt > BLIND_MS) {
                val seen = try { svc.windows.mapNotNull { it.root?.packageName?.toString() }.distinct().take(4).joinToString(", ") } catch (e: Exception) { "" }
                noteOnce("blind", "nothing of the dialer can be read" + (if (seen.isBlank()) " (no windows at all)" else ", windows: " + seen))
            }
            return
        }
        val sig = w.text + "|" + (if (w.callButton != null) "C" else "") + (if (w.edit != null) "E" else "") + (if (w.simRows.isNotEmpty()) "S" else "")
        if (sig.length <= 3) return
        if (w.text.isNotBlank()) lastText = w.text
        // Wait until the screen has stopped changing before touching it.
        if (sig != lastSig) { lastSig = sig; return }
        if (SystemClock.elapsedRealtime() - lastActionAt < GAP_MS) return
        evaluate(w, sig)
    }

    /** A screen whose words PayTrace does not know yet. While a dialog is still being drawn it reads like this, so it is given
     *  [UNKNOWN_WAIT_MS] to settle before the run gives up on it. Returns true when the run should wait and look again. */
    private fun waitForUnknown(sig: String, text: String, now: Long): Boolean {
        if (unknownSig != sig) { unknownSig = sig; unknownSince = now; return true }
        if (now - unknownSince < UNKNOWN_WAIT_MS) return true
        noteOnce("unknown" + sig.hashCode(), "screen not recognised: " + UssdRedact.snippet(text))
        return false
    }

    private fun evaluate(w: UssdWindow, sig: String) {
        val f = synchronized(this) { flow } ?: return
        val now = SystemClock.elapsedRealtime()
        val lower = w.text.lowercase()
        val chooser = UssdLabels.asksWhichSim(w.text)
        val ussdScreen = f.recognises(w.text)
        // The dialer is open with *167# typed in: press its Call button, as a person does. Looked for again on every tick.
        if (phase == 0) {
            if (!chooser && !ussdScreen) {
                val btn = w.callButton
                if (btn == null) { noteOnce("nocall", "dialer open, looking for the Call button [" + UssdRedact.snippet(w.text, 60) + "]"); return }
                // Only the icon itself, or a parent that is just the icon's wrapper. Never a whole row: a recent-calls row
                // carries an old number, and clicking it would redial that instead of what is typed in.
                val wrapper = btn.parent
                val pressed = (btn.isClickable && btn.performAction(AccessibilityNodeInfo.ACTION_CLICK)) ||
                    (wrapper != null && wrapper.isClickable && allWords(wrapper).length <= 20 && wrapper.performAction(AccessibilityNodeInfo.ACTION_CLICK)) ||
                    tapOnScreen(service, btn)
                if (pressed) { note("Call pressed"); phase = 1; lastActionAt = now }
                return
            }
            phase = 1
        }
        // "Choose SIM for this call": tap the SIM picked in settings.
        if (chooser) {
            chooserSeen = true
            simTries++
            // Written down once, so a chooser PayTrace cannot work out can be read afterwards (no long numbers).
            noteOnce("chooser", "SIM question: " + UssdRedact.snippet(w.text))
            // First a row that names the SIM ("SIM 2", "SIM2 +880 ..."). Failing that, the rows of the dialog in the order
            // the phone drew them, which is SIM 1 then SIM 2 on every chooser seen so far; only when there are exactly two,
            // so a one-off dialog can never be tapped by position.
            // The Vivo writes "SIM1 +880 ..." on the row itself; the Redmi writes "Grameenphone", the number and "No signal"
            // on the row's children, so each row's words are gathered from everything inside it.
            val nodes = when {
                w.simRows.isNotEmpty() -> w.simRows
                else -> {
                    val tappable = w.choices.filter { UssdLabels.isChoice(allWords(it)) }
                    // A row of a list reports no click of its own, so when nothing tappable is found the two rows are
                    // looked for by the shape of the screen and touched in the middle instead.
                    if (tappable.size == 2) tappable else twoRows(w.root) ?: tappable
                }
            }
            val rows = nodes.map { SimRow(allWords(it), it.isEnabled) }
            when (val pick = UssdSimPick.choose(rows, slot)) {
                is UssdSimPick.Pick.Tap -> {
                    val row = nodes[pick.index]
                    // The ordinary way first; if the row reports no click of its own, touch the middle of it instead.
                    if (clickUp(row)) {
                        note("SIM " + (slot + 1) + " tapped")
                        lastActionAt = now
                        return
                    }
                    if (tapOnScreen(service, row)) {
                        note("SIM " + (slot + 1) + " touched on screen")
                        lastActionAt = now
                        return
                    }
                }
                is UssdSimPick.Pick.Stop -> {
                    note("SIM " + (slot + 1) + " is grey on this screen: " + UssdRedact.snippet(w.text))
                    finish(UssdOutcome(false, null, pick.reason))
                    return
                }
                is UssdSimPick.Pick.Wait -> Unit
            }
            if (simTries >= MAX_SIM_TRIES) {
                note("could not pick the SIM on this screen: " + UssdRedact.snippet(w.text))
                finish(UssdOutcome(false, null, "sim_not_found"))
            }
            return
        }
        // The code went out as an ordinary call with its hash lost, so no menu will ever come: say so at once.
        if (!seenUssd && UssdLabels.looksLikeACall(w.text)) {
            note("the code went out as a call, not a menu: " + UssdRedact.snippet(w.text, 40))
            // Do not leave a call running on the owner's phone.
            val end = w.buttons.firstOrNull { UssdLabels.isEndCall(it.text?.toString(), it.viewIdResourceName) }
                ?: w.buttons.firstOrNull { UssdLabels.isEndCall(it.contentDescription?.toString(), it.viewIdResourceName) }
            if (end != null && clickUp(end)) note("call ended") else service?.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
            finish(UssdOutcome(false, null, "dialled_as_call"))
            return
        }
        // The phone's own refusal of the code.
        if (lower.contains("connection problem") || lower.contains("invalid mmi")) { note("phone refused the code"); finish(UssdOutcome(false, null, "dial_failed")); return }
        // The provider's own refusal ("service is not available at the moment, please try again later").
        if (lower.contains("not available") || lower.contains("try again later")) { note("provider said the service is not available"); finish(UssdOutcome(false, null, "network_refused")); return }
        // Until the first menu appears, what is on the screen is only the dialer's keypad: wait for the menu.
        if (ussdScreen) {
            seenUssd = true
            unknownSince = 0L
            unknownSig = ""
        } else {
            if (!seenUssd) return
            if (waitForUnknown(sig, w.text, now)) return
        }
        // An answer already under way for this very screen: keep going with it (type, press Send, wait).
        val under = act
        if (under != null) {
            if (under.sig == sig) { continueAct(under, w); return }
            act = null // the screen changed, so the answer was taken
        }
        when (val a = f.onScreen(w.text)) {
            is UssdAction.Wait -> Unit
            is UssdAction.Reply -> {
                val fresh = Act(a.text, a.secret, sig)
                act = fresh
                note(if (a.secret) "menu: typing the PIN" else "menu: typing " + a.text)
                continueAct(fresh, w)
            }
            is UssdAction.Done -> {
                note(if (a.screens.isNotEmpty()) "statement read, " + a.screens.size + " screen(s)" else if (a.trx == null) "balance read" else "done, receipt number read")
                finish(UssdOutcome(true, a.balance, null, trx = a.trx, screens = a.screens))
            }
            is UssdAction.Fail -> { note("stopped: " + a.reason + " [" + UssdRedact.snippet(w.text) + "]"); finish(UssdOutcome(false, null, a.reason)) }
        }
    }

    private fun continueAct(a: Act, w: UssdWindow) {
        val now = SystemClock.elapsedRealtime()
        if (a.sent) {
            // Waiting for the phone's answer. A plain reply that was ignored for a while is said once more; the PIN never is.
            if (!a.secret && !a.retried && now - a.sentAt > STUCK_MS) {
                a.retried = true; a.typed = false; a.sent = false; a.tries = 0
                note("no answer, saying it again")
            }
            return
        }
        if (!a.typed) {
            val edit = w.edit
            val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, a.text) }
            if (edit != null && edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
                a.typed = true; a.typedAt = now; lastActionAt = now
                if (a.secret) pinTyped = true
            } else if (++a.tries >= MAX_TRIES) {
                note("could not type"); finish(UssdOutcome(false, null, "no_input_box"))
            }
            return
        }
        // A short pause so the dialog accepts the typed text before Send is pressed.
        if (now - a.typedAt < TYPE_TO_SEND_MS) return
        if (clickButton(w, "send", "ok", "reply", "submit", "continue")) {
            a.sent = true; a.sentAt = now; lastActionAt = now
            if (a.secret) pinSubmitted = true
            note("sent")
        } else if (++a.tries >= MAX_TRIES) {
            note("could not press Send"); finish(UssdOutcome(false, null, "no_send_button"))
        }
    }

    fun abort(error: String) = finish(UssdOutcome(false, null, error))

    private fun finish(outcome0: UssdOutcome) {
        TaskShield.lower { note(it) }
        // So a failed run can be read later: what was last on the screen, with every long number hidden.
        if (!outcome0.ok && lastText.isNotBlank()) noteOnce("last", "last screen: " + UssdRedact.snippet(lastText))
        val cb: ((UssdOutcome) -> Unit)?
        val sent: Boolean
        synchronized(this) {
            if (flow == null) return
            flow = null
            cb = onFinish
            onFinish = null
            sent = pinSubmitted || pinTyped
            timeout?.let { main.removeCallbacks(it) }
            timeout = null
            main.removeCallbacks(tickRunnable)
        }
        // A timeout after the PIN went in is a different, more careful message: nothing is retried by itself.
        val error = if (outcome0.error == "timeout" && sent) "no_answer_after_pin" else outcome0.error
        val outcome = outcome0.copy(error = error, pinSent = sent, trace = trace.joinToString("\n"))
        // Close the menu the phone left open, then go back to the home screen.
        main.post {
            try {
                val root = service?.rootInActiveWindow
                if (root != null && allowedPackage(root.packageName?.toString() ?: "")) {
                    val c = Collector()
                    walk(root, c, 0)
                    clickButton(c.window(), "cancel", "dismiss", "ok", "close")
                }
            } catch (e: Exception) {
                // Best effort: the run is over either way.
            }
            main.postDelayed({ try { service?.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME) } catch (e: Exception) { } }, 500)
        }
        cb?.invoke(outcome)
    }
}

/** The service the owner switches on once per phone in Accessibility settings. All the work is done by [UssdSession]'s own
 *  clock while a run is active; this class only has to be switched on and bound. */
class UssdAccessibilityService : AccessibilityService() {
    override fun onServiceConnected() {
        super.onServiceConnected()
        UssdSession.attach(this)
    }

    override fun onKeyEvent(event: android.view.KeyEvent?): Boolean =
        event != null && TaskShield.swallows(event.keyCode)

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        TaskShield.lower()
        UssdSession.attach(null)
        return super.onUnbind(intent)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // The sessions read the screen themselves, on their own clock. The one thing they cannot read is a TOAST (a
        // short message that is not part of any window), which a wallet app may use to say the PIN is wrong: keep those.
        if (event?.eventType == AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED && event.parcelableData !is android.app.Notification) {
            WalletToasts.add(event.packageName?.toString(), event.text?.joinToString(" ") { it.toString() })
        }
    }

    override fun onInterrupt() {}
}

/** Toasts shown by the wallet apps (bKash, Nagad) while PayTrace drives them: the last few, newest last. */
object WalletToasts {
    data class Toast(val at: Long, val pkg: String, val text: String)
    private val list = ArrayList<Toast>()

    @Synchronized fun add(pkg: String?, text: String?) {
        val p = pkg ?: return
        val t = text?.trim()?.takeIf { it.isNotEmpty() } ?: return
        if (!NagadRead.isNagad(p) && "bkash" !in p.lowercase()) return
        list.add(Toast(android.os.SystemClock.elapsedRealtime(), p, t.take(200)))
        while (list.size > 6) list.removeAt(0)
    }

    /** Toasts shown after [since] (elapsedRealtime). */
    @Synchronized fun since(since: Long): List<Toast> = list.filter { it.at >= since }
}

object UssdSetup {
    fun accessibilityOn(ctx: Context): Boolean {
        val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val me = ComponentName(ctx, UssdAccessibilityService::class.java)
        return enabled.split(':').any { ComponentName.unflattenFromString(it) == me }
    }

    fun callPermission(ctx: Context): Boolean =
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED

    /** Where each wallet's PIN is kept: encrypted, on this phone only. */
    fun pinStore(ctx: Context, provider: String): SecretStore = SecretStore(
        ctx.applicationContext,
        when (provider) {
            UssdProviders.BKASH -> "ussd_pin_bkash"
            UssdProviders.ROCKET -> "ussd_pin_rocket"
            else -> "ussd_pin" // Nagad's, from before there was more than one wallet; left as it is so no phone loses its PIN.
        },
    )

    fun pinSaved(ctx: Context, provider: String = UssdProviders.NAGAD): Boolean = pinStore(ctx, provider).get().isNotEmpty()
}

/** Runs a balance check for one wallet (Nagad or bKash). First choice is the direct way ([UssdApi]: no dialer, no buttons, the answer
 *  comes back as text): Nagad as one code, bKash one menu at a time. If the phone cannot do that, the dialer way is used: open the
 *  dialer with the provider's code typed in and let [UssdSession] press Call, pick the SIM and walk the menus. Everything is checked
 *  first; the PIN is read from the encrypted store only now and kept in memory for this run. A failed dialer try before the PIN was
 *  really submitted is tried once more; after the PIN, never. */
object UssdRunner {
    private const val RUN_MS = 90_000L
    /** A statement pages through up to [StatementFlow.MAX_PAGES] pages after the menus, so it gets longer (the server
     *  gives a running command 3 minutes). */
    private const val STATEMENT_RUN_MS = 150_000L
    private const val DIAL_FALLBACK_MS = 3_500L
    private const val RETRY_PAUSE_MS = 4_000L
    /** After a bKash session was opened by the direct way and could not go on, let the network drop it before the dialer way starts. */
    private const val SWITCH_PAUSE_MS = 4_000L

    fun run(ctx: Context, provider: String, onFinish: (UssdOutcome) -> Unit) {
        val app = ctx.applicationContext
        // An app update switches PayTrace off in Accessibility settings, and a killed app leaves the service listed but dead.
        // Where the phone lets it, mend that first and give Android a moment to start the service before the dialer way needs it.
        AccessibilityHeal.prepare(app) { note -> attempt(app, provider, 1, note) { outcome -> onFinish(afterRun(app, outcome)) } }
    }

    /** A cash-in the owner asked for from the dashboard. It MOVES MONEY, so it is deliberately the plainest path there is:
     *  always through the phone's own dialer and menu (never the direct request, whose answers Android hides), never tried
     *  again by itself, and only when this phone has been switched on for it. The flow itself refuses to type the PIN
     *  unless the wallet's own screen shows this number and this amount. */
    fun runCashIn(ctx: Context, order: CashInOrder, onFinish: (UssdOutcome) -> Unit) {
        val app = ctx.applicationContext
        val s = AppSettings(app)
        fun fail(e: String) = onFinish(UssdOutcome(false, null, e))
        if (!UssdProviders.isKnown(order.provider)) return fail("unsupported")
        if (!order.sane()) return fail("bad_cash_in")
        if (!s.ussdAllowed) return fail("not_allowed")
        if (!s.cashInAllowed) return fail("cash_in_off")
        if (!UssdSetup.callPermission(app)) return fail("no_call_permission")
        val pin = UssdSetup.pinStore(app, order.provider).get()
        if (pin.isEmpty()) return fail("no_pin")
        if (UssdSession.active() || UssdApi.active() || AppReader.active()) return fail("busy")
        AccessibilityHeal.prepare(app) { note ->
            if (!UssdSetup.accessibilityOn(app)) return@prepare fail("no_accessibility")
            viaDialer(app, order.provider, 1, note, onFinish, s, pin, { UssdProviders.cashIn(order) { pin } }, retryable = false)
        }
    }

    /** A payout from a PERSONAL bKash account (owner 2026-11-08): the wallet's own Send Money menu, from the personal
     *  account's SIM, with the personal account's own PIN. Like a cash-in it moves money, so it is the plainest path:
     *  the dialer way only, never tried again by itself, and only when the dashboard allows sending money AND personal
     *  accounts on this phone. [SendMoneyFlow] stops on the agent menu (wrong SIM) and types the PIN only on the wallet's
     *  confirmation of this number and this amount. */
    /** Send Money from personal account [n] (1 or 2, owner 2026-11-17: the dashboard chooses which), on its own SIM with
     *  its own PIN. */
    fun runSendMoney(ctx: Context, order: CashInOrder, n: Int = 1, onFinish: (UssdOutcome) -> Unit) {
        val app = ctx.applicationContext
        val s = AppSettings(app)
        fun fail(e: String) = onFinish(UssdOutcome(false, null, e))
        if (order.provider != UssdProviders.BKASH) return fail("unsupported")
        if (!order.sane()) return fail("bad_cash_in")
        if (!s.ussdAllowed) return fail("not_allowed")
        if (!s.cashInAllowed) return fail("cash_in_off")
        if (!s.personalAllowed) return fail("personal_off")
        val slot = s.personalSlotOf(order.provider, n)
        if (s.personalNumberOf(order.provider, n).isEmpty() || slot !in 0..1) return fail("no_personal")
        if (!UssdSetup.callPermission(app)) return fail("no_call_permission")
        val pin = PersonalAccounts.pinStore(app, order.provider, n).get()
        if (pin.isEmpty()) return fail("no_pin")
        if (UssdSession.active() || UssdApi.active() || AppReader.active()) return fail("busy")
        AccessibilityHeal.prepare(app) { note ->
            if (!UssdSetup.accessibilityOn(app)) return@prepare fail("no_accessibility")
            viaDialer(app, order.provider, 1, note, onFinish, s, pin, { SendMoneyFlow(order) { pin } }, retryable = false, slotOverride = slot)
        }
    }

    /** The balance of personal bKash account [n] (1 or 2), on its own SIM [slot] with its own PIN (owner's recording
     *  2026-11-17). Read only, so a try that fails before the PIN is tried once more, like an agent balance check. The
     *  dialer way only: the direct request cannot walk a menu (Android hides answers that keep a session open). */
    fun runPersonalBalance(ctx: Context, n: Int, slot: Int, onFinish: (UssdOutcome) -> Unit) {
        val app = ctx.applicationContext
        val s = AppSettings(app)
        fun fail(e: String) = onFinish(UssdOutcome(false, null, e))
        if (!s.ussdAllowed) return fail("not_allowed")
        if (!s.personalAllowed) return fail("personal_off")
        if (slot !in 0..1) return fail("no_personal")
        if (!UssdSetup.callPermission(app)) return fail("no_call_permission")
        val pin = PersonalAccounts.pinStore(app, UssdProviders.BKASH, n).get()
        if (pin.isEmpty()) return fail("no_pin")
        if (UssdSession.active() || UssdApi.active() || AppReader.active()) return fail("busy")
        AccessibilityHeal.prepare(app) { note ->
            if (!UssdSetup.accessibilityOn(app)) return@prepare fail("no_accessibility")
            viaDialer(app, UssdProviders.BKASH, 1, note, onFinish, s, pin, { PersonalBalanceFlow { pin } }, slotOverride = slot)
        }
    }

    /** The wallet's own statement, asked for from the dashboard. Read-only: it brings back the list of recent
     *  transactions, or one entry of it, exactly as the wallet wrote them. Always the dialer way, like a cash-in: the
     *  direct request cannot carry a menu session (Android hides every answer that keeps one open). Safe to try twice
     *  because nothing is sent and nothing changes. */
    fun runStatement(ctx: Context, provider: String, item: Int?, onFinish: (UssdOutcome) -> Unit) {
        val app = ctx.applicationContext
        val s = AppSettings(app)
        fun fail(e: String) = onFinish(UssdOutcome(false, null, e))
        if (!UssdProviders.isKnown(provider)) return fail("unsupported")
        if (item != null && (item < 1 || item > 40)) return fail("bad_entry")
        if (!s.ussdAllowed) return fail("not_allowed")
        if (!UssdSetup.callPermission(app)) return fail("no_call_permission")
        val pin = UssdSetup.pinStore(app, provider).get()
        if (pin.isEmpty()) return fail("no_pin")
        if (UssdSession.active() || UssdApi.active() || AppReader.active()) return fail("busy")
        AccessibilityHeal.prepare(app) { note ->
            if (!UssdSetup.accessibilityOn(app)) return@prepare fail("no_accessibility")
            viaDialer(app, provider, 1, note, onFinish, s, pin, { StatementFlow(provider, item) { pin } }, runMs = STATEMENT_RUN_MS)
        }
    }

    /** A phone whose modem will not send a balance code from an app (the owner's Vivo: "failure code -1", or the network's
     *  "try again later", while the same code dialed by hand works) moves itself to the dialer way, rather than failing every
     *  time until someone notices. It says so in the run's own log, and Settings still lets it be moved back by hand. */
    private fun afterRun(app: Context, outcome: UssdOutcome): UssdOutcome {
        val s = AppSettings(app)
        if (s.ussdDialerWay) return outcome
        val fails = UssdDirectHealth.count(s.ussdDirectFails, outcome.trace, outcome.ok)
        s.ussdDirectFails = fails
        if (!UssdDirectHealth.shouldSwitch(fails, UssdSetup.accessibilityOn(app))) return outcome
        s.ussdDialerWay = true
        s.ussdDirectFails = 0
        val line = "this phone cannot send the code from the app, so it has moved itself to the dialer way"
        return outcome.copy(trace = (outcome.trace + "\n" + line).trim())
    }

    private fun attempt(app: Context, provider: String, n: Int, earlier: String, onFinish: (UssdOutcome) -> Unit) {
        val s = AppSettings(app)
        fun fail(e: String) = onFinish(UssdOutcome(false, null, e, trace = earlier))
        if (!UssdProviders.isKnown(provider)) return fail("unsupported")
        if (!s.ussdAllowed) return fail("not_allowed")
        if (!UssdSetup.callPermission(app)) return fail("no_call_permission")
        val pin = UssdSetup.pinStore(app, provider).get()
        if (pin.isEmpty()) return fail("no_pin")
        if (UssdSession.active() || UssdApi.active() || AppReader.active()) return fail("busy")
        val slot = s.ussdSlotOf(provider)
        if (n == 1) {
            if (UssdApi.tooSoon()) return fail("too_soon")
            if (!s.ussdDialerWay && UssdApi.available(app)) {
                if (UssdProviders.oneCode(provider)) {
                    UssdApi.run(app, slot, pin, onFinish) { viaDialer(app, provider, 1, "", onFinish, s, pin) }
                } else {
                    UssdApi.runSteps(app, slot, UssdProviders.flow(provider) { pin }, UssdProviders.dialCode(provider), onFinish) { trace ->
                        Handler(Looper.getMainLooper()).postDelayed({ viaDialer(app, provider, 1, trace, onFinish, s, pin) }, SWITCH_PAUSE_MS)
                    }
                }
                return
            }
        }
        viaDialer(app, provider, n, earlier, onFinish, s, pin)
    }

    @Suppress("DEPRECATION")
    private fun viaDialer(
        app: Context,
        provider: String,
        n: Int,
        earlier: String,
        onFinish: (UssdOutcome) -> Unit,
        s: AppSettings,
        pin: String,
        /** A flow other than the plain balance check (a cash-in, a statement). */
        special: (() -> BalanceFlow)? = null,
        /** A run that moves money is never tried again by itself. */
        retryable: Boolean = true,
        /** True on the second pass, after the phone was asked to wake up. */
        woke: Boolean = false,
        /** The SIM to pick instead of the wallet's agent SIM (a personal account's own SIM). */
        slotOverride: Int? = null,
        /** How long the whole run may take. */
        runMs: Long = RUN_MS,
        /** Try the straight-to-SIM call first (SimCall). False on the fall-back pass, which is the dialer way as before. */
        direct: Boolean = true,
    ) {
        fun fail(e: String) = onFinish(UssdOutcome(false, null, e, trace = earlier))
        if (!UssdSetup.accessibilityOn(app)) return fail("no_accessibility")
        if (UssdSession.active()) return fail("busy")

        // The menus PayTrace walks are drawn by the phone's own dialer, so a sleeping or locked phone has nothing to
        // read and nothing to press. A phone with no real lock is woken and its lock screen pushed aside; a phone with
        // a PIN or pattern cannot be opened by any app, so the run stops here and says so plainly.
        when (ScreenWake.state(app)) {
            ScreenGate.State.LOCKED_SECURE -> return fail("phone_locked")
            ScreenGate.State.WAKE_NEEDED -> if (!woke) {
                UssdSession.note("phone asleep or on the lock screen: waking it")
                ScreenWake.wakeUp(UssdSession.launchContext() ?: app)
                Handler(Looper.getMainLooper()).postDelayed({
                    viaDialer(app, provider, n, earlier, onFinish, s, pin, special, retryable, woke = true, slotOverride = slotOverride, runMs = runMs, direct = direct)
                }, ScreenWake.WAKE_MS)
                return
            }
            // Already woken once and still not reported as awake: carry on anyway, the dialer is opened through the
            // wake window below either way.
            ScreenGate.State.READY -> Unit
        }
        val code = UssdProviders.dialCode(provider)
        // The phone's own dialer, so the right app opens whatever the brand or the home screen looks like.
        val dialer = try { (app.getSystemService(Context.TELECOM_SERVICE) as TelecomManager).defaultDialerPackage } catch (e: Exception) { null }
        val head = if (n > 1) earlier + "\n-- second try --" else earlier
        val flow = special?.invoke() ?: UssdProviders.flow(provider) { pin }
        val slot = slotOverride ?: s.ussdSlotOf(provider)
        // The straight-to-SIM call, when this phone has not given up on it and its account for that SIM can be named.
        val call = if (direct && SimCall.enabled(s.ussdSimCallFails)) SimCall.intent(app, code, slot) else null
        UssdSession.start(slot, flow, runMs, dialer, head, direct = call != null) { outcome ->
            if (call != null) {
                s.ussdSimCallFails = SimCall.failsAfter(s.ussdSimCallFails, outcome.error, outcome.ok)
                // No menu came, or it became an ordinary call: nothing was typed, so the dialer way runs as before.
                if (SimCall.shouldFallBack(outcome.error, outcome.ok, outcome.pinSent)) {
                    Handler(Looper.getMainLooper()).postDelayed({
                        viaDialer(app, provider, n, outcome.trace + "\n-- now the dialer way --", onFinish, s, pin, special, retryable,
                            slotOverride = slotOverride, runMs = runMs, direct = false)
                    }, SWITCH_PAUSE_MS)
                    return@start
                }
            }
            // A cash-in is NEVER tried again by itself: it moves money, and a second run could send it twice.
            if (retryable && UssdRetry.shouldRetry(outcome.error, outcome.ok, outcome.pinSent, n)) {
                Handler(Looper.getMainLooper()).postDelayed({
                    // The same kind of run again: a statement retried as a statement (it used to come back as a balance check).
                    if (special != null) viaDialer(app, provider, n + 1, outcome.trace, onFinish, s, pin, special, retryable, slotOverride = slotOverride, runMs = runMs)
                    else attempt(app, provider, n + 1, outcome.trace, onFinish)
                }, RETRY_PAUSE_MS)
            } else {
                onFinish(outcome)
            }
        }
        UssdSession.note("start, " + (if (call != null) "direct call to SIM " + (slot + 1) else "dialer way") + ", " + UssdProviders.label(provider) + ", try " + n + (if (call == null && dialer != null) ", dialer " + dialer else ""))
        try {
            // The phone's screen may be off: wake it so the menu can be shown.
            val pm = app.getSystemService(Context.POWER_SERVICE) as PowerManager
            pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "paytrace:ussd").acquire(runMs + 5_000)
        } catch (e: Exception) {
            // The call may still work with the screen on.
        }
        val opener = UssdSession.launchContext() ?: app
        // Nothing may sit over the menu: the notification shade and system pop-ups are closed first (TaskGuard).
        TaskGuard.clearScreen(opener)
        if (call != null) {
            // Placed straight to the SIM: no dialer screen, no SIM question. Through the wake window when the phone was asleep.
            if (woke) {
                UssdSession.note("placing the call through the wake window")
                ScreenWake.wakeUp(opener, call)
            } else {
                try {
                    opener.startActivity(call)
                    UssdSession.note("direct call placed")
                } catch (e: Exception) {
                    UssdSession.note("the direct call could not be placed: " + e.javaClass.simpleName)
                    UssdSession.abort("direct_no_menu")
                }
            }
            return
        }
        // NOT withSim: naming the SIM on the dialer turns the menu code into an ordinary call on the owner's phones
        // (video 2026-11-02: the dialer holds "*247#", the call goes out as "*247*", the hash gone, and no menu ever opens).
        val dial = Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(code))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (dialer != null) dial.setPackage(dialer)
        // A phone that was asleep a moment ago has nothing in front of it, and some brands (MIUI on the owner's Redmi)
        // will not let a background service open another app's screen then: the screen comes on and the run goes no
        // further. So the dialer is opened BY the wake window, which is itself in front. A phone that was already awake
        // keeps the plain way, which is proven on the Vivo and the OnePlus.
        if (woke) {
            UssdSession.note("opening the dialer through the wake window")
            ScreenWake.wakeUp(opener, dial)
        } else {
            try {
                opener.startActivity(dial)
                UssdSession.note("dialer opened")
            } catch (e: Exception) {
                try {
                    dial.setPackage(null)
                    opener.startActivity(dial)
                    UssdSession.note("dialer opened (any dialer)")
                } catch (e2: Exception) {
                    UssdSession.abort("dial_failed")
                    return
                }
            }
        }
        // If the Call button was not found and pressed in a few seconds, open the dialer once more and look again.
        // A menu code is NEVER placed with ACTION_CALL: Android treats that as an ordinary call and the code's hash is
        // lost on the way (the owner's video shows "*247#" in the dialer going out as a call to "*247*").
        Handler(Looper.getMainLooper()).postDelayed({
            if (UssdSession.stillDialing()) {
                UssdSession.note("no Call button yet, opening the dialer again")
                val again = UssdSession.launchContext() ?: app
                if (woke) {
                    ScreenWake.wakeUp(again, dial)
                } else {
                    try {
                        again.startActivity(dial)
                    } catch (e: Exception) {
                        UssdSession.abort("dial_failed")
                    }
                }
            }
        }, DIAL_FALLBACK_MS)
    }
}

/** Command ids this phone has already taken (owner 2026-11-19). The server once handed the same Cash In to two
 *  heartbeats at the same moment: one copy sent the money and the other answered "busy", and that answer marked the
 *  payout failed although it had gone. The server now hands a command out once (migration 106); this is the second
 *  lock: a repeat of an id seen in this process is ignored, never answered. */
class SeenIds(private val max: Int = 64) {
    private val ids = LinkedHashSet<String>()
    @Synchronized fun firstTime(id: String): Boolean {
        if (!ids.add(id)) return false
        while (ids.size > max) ids.remove(ids.first())
        return true
    }
}

/** A command from the dashboard, delivered on the heartbeat reply. Runs it and reports the answer back. */
object UssdCommands {
    private val seen = SeenIds()

    /** An app run that may be force-stopped and started again once when it is stuck before any PIN (AppRestart). */
    private fun restartable(app: Context, nagad: Boolean, launch: ((UssdOutcome) -> Unit) -> Unit, back: (UssdOutcome) -> Unit) =
        AppRestart.run(UssdSession.launchContext() as? AccessibilityService, { if (nagad) NagadApp.findApp(app) else AppRecorder.findApp(app) }, launch, back)

    fun onReply(ctx: Context, body: String?) {
        if (body == null) return
        // What the owner allowed on the dashboard is applied first, so a command that arrives in the same reply is judged by it.
        RemoteSwitches.apply(ctx, body)
        val cmd = try { JSONObject(body).optJSONObject("command") } catch (e: Exception) { null } ?: return
        val id = cmd.optString("id")
        if (id.isBlank()) return
        // The same command twice (two heartbeats at once): run it once, and say nothing for the copy.
        if (!seen.firstTime(id)) return
        waitThenDispatch(ctx, cmd, id, 0)
    }

    /** A full close of a wallet app (ForceStop) takes up to 15 s; a command that arrives meanwhile waits for it instead
     *  of answering "busy" (which, for a payout, would release its transactions as a safe error). */
    private fun waitThenDispatch(ctx: Context, cmd: JSONObject, id: String, waited: Int) {
        if (ForceStop.running && waited < 30) {
            Handler(Looper.getMainLooper()).postDelayed({ waitThenDispatch(ctx, cmd, id, waited + 1) }, 1_000)
            return
        }
        dispatch(ctx, cmd, id)
    }

    private fun dispatch(ctx: Context, cmd: JSONObject, id: String) {
        // Phone controls (restart, inbox, resend, screen, ring) name no wallet, so they are routed BEFORE the wallet
        // check below, which would otherwise answer "unsupported" to every one of them.
        val kind = cmd.optString("kind")
        // The Nagad agent app (owner 2026-11-11): its own three kinds, so nothing on the server mixes them with bKash's
        // (migration 093).
        if (kind in NagadApp.KINDS) {
            val app = ctx.applicationContext
            val look = AppLook.parse(cmd.optJSONObject("look"))
            val back: (UssdOutcome) -> Unit = { outcome -> report(ctx, id, outcome, kind) }
            Handler(Looper.getMainLooper()).post {
                when (kind) {
                    NagadApp.RECORD_KIND -> AppRecorder.start(app, id, NagadRead.APP, back)
                    NagadApp.SEARCH_KIND ->
                        if (look?.query == null) back(UssdOutcome(false, null, "bad_search")) else restartable(app, true, { cb -> NagadApp.start(app, NagadTask.Search(look.query), cb) }, back)
                    else -> {
                        val now = System.currentTimeMillis()
                        // Back far enough for any held payment the server names, never more than 7 days.
                        val asked = look?.backTo?.let { maxOf(it - 600_000L, now - 7 * 86_400_000L) }
                        val cut = NagadApp.cutoff(app, now).let { c -> if (asked != null) minOf(c, asked) else c }
                        restartable(app, true, { cb -> NagadApp.start(app, NagadTask.Read(cut), cb) }, back)
                    }
                }
            }
            return
        }
        // The owner's own search of the bKash app (owner 2026-11-11): a TrxID or a phone number, read only.
        if (kind == AppReader.SEARCH_KIND) {
            val look = AppLook.parse(cmd.optJSONObject("look"))
            if (look?.query == null) { report(ctx, id, UssdOutcome(false, null, "bad_search"), kind); return }
            Handler(Looper.getMainLooper()).post { restartable(ctx.applicationContext, false, { cb -> AppReader.start(ctx.applicationContext, look, cb) }) { outcome -> report(ctx, id, outcome, kind) } }
            return
        }
        // The balance of every personal bKash account on this phone (owner 2026-11-17). Names no wallet on the server.
        if (kind == PersonalBalance.KIND) {
            // migration 103: the dashboard may ask for one account (1 or 2); absent = every account, as before.
            val only = cmd.optInt("account", 0).let { if (it == 1 || it == 2) it else 0 }
            Handler(Looper.getMainLooper()).post { PersonalBalance.runAll(ctx, only) { outcome -> report(ctx, id, outcome, kind) } }
            return
        }
        if (PhoneActions.isAction(kind)) {
            // An app read may carry what the server wants found (AppLook: how far back, which rows to open).
            PhoneActions.run(ctx, kind, AppLook.parse(cmd.optJSONObject("look")), id) { outcome -> report(ctx, id, outcome, kind) }
            return
        }
        val provider = cmd.optString("provider")
        if (!UssdProviders.isKnown(provider)) {
            report(ctx, id, UssdOutcome(false, null, "unsupported"))
            return
        }
        when (cmd.optString("kind")) {
            "balance" -> {
                val finish: (UssdOutcome) -> Unit = { outcome ->
                    remember(ctx, provider, outcome)
                    report(ctx, id, outcome)
                }
                // migration 089: the dashboard chose the bKash app for this balance check instead of *247#.
                if (cmd.optString("via") == "app") {
                    if (provider == UssdProviders.NAGAD) Handler(Looper.getMainLooper()).post { restartable(ctx, true, { cb -> NagadApp.start(ctx, NagadTask.Balance, cb) }, finish) }
                    else restartable(ctx, false, { cb -> AppBalance.start(ctx, provider, cb) }, finish)
                } else UssdRunner.run(ctx, provider, finish)
            }
            "cashin" -> {
                val order = CashInOrder(provider, cmd.optString("to_number"), cmd.optDouble("amount", -1.0))
                val finish: (UssdOutcome) -> Unit = { outcome ->
                    remember(ctx, provider, outcome)
                    report(ctx, id, outcome, "cashin")
                }
                // migration 082: the dashboard chose the bKash app for this one instead of USSD.
                if (cmd.optString("via") == "app") {
                    if (provider == UssdProviders.NAGAD) Handler(Looper.getMainLooper()).post { NagadApp.start(ctx, NagadTask.CashIn(order), finish) }
                    else restartable(ctx, false, { cb -> AppCashIn.start(ctx, order, cb) }, finish)
                } else UssdRunner.runCashIn(ctx, order, finish)
            }
            "sendmoney" -> {
                val order = CashInOrder(provider, cmd.optString("to_number"), cmd.optDouble("amount", -1.0))
                // migration 103: which personal account to send from (absent = account 1, as before).
                UssdRunner.runSendMoney(ctx, order, PersonalAccounts.accountOf(cmd.optInt("account", 1))) { outcome ->
                    report(ctx, id, outcome, "sendmoney")
                }
            }
            "btob" -> {
                // migration 083: a B2B transfer to the wallet's DSO, only ever through the bKash app ("btob": the server's
                // command names are letters only).
                if (provider != UssdProviders.BKASH) report(ctx, id, UssdOutcome(false, null, "unsupported"), "btob")
                else restartable(ctx, false, { cb -> AppB2b.start(ctx, B2bOrder(cmd.optString("to_number").takeIf { it.isNotBlank() && it != "null" }, cmd.optDouble("amount", -1.0)), cb) }) { outcome ->
                    remember(ctx, provider, outcome)
                    report(ctx, id, outcome, "btob")
                }
            }
            "statement" -> {
                val item = if (cmd.has("item")) cmd.optInt("item", -1) else -1
                UssdRunner.runStatement(ctx, provider, item.takeIf { it > 0 }) { outcome ->
                    remember(ctx, provider, outcome)
                    report(ctx, id, outcome, "statement")
                }
            }
            else -> report(ctx, id, UssdOutcome(false, null, "unsupported"))
        }
    }

    /** Kept on the phone so the Settings card can show the last result of each wallet. */
    fun remember(ctx: Context, provider: String, o: UssdOutcome) {
        val j = JSONObject().put("at", System.currentTimeMillis()).put("ok", o.ok)
        if (o.balance != null) j.put("balance", o.balance)
        if (o.error != null) j.put("error", o.error)
        if (o.trace.isNotBlank()) j.put("trace", o.trace.take(2500))
        AppSettings(ctx).setUssdLastOf(provider, j.toString())
    }

    private fun report(ctx: Context, id: String, o: UssdOutcome, kind: String = "balance") {
        Thread {
            try {
                val j = JSONObject().put("action", "command_result").put("id", id).put("ok", o.ok).put("kind", kind)
                if (o.balance != null) j.put("balance", o.balance)
                if (o.trx != null) j.put("trx_id", o.trx)
                // The wallet's screens, and on a failure the run's own step log too (never the PIN), so the dashboard can
                // show what the phone saw instead of only an error code (owner 2026-11-04: "Open" failing with no clue why).
                val shown = ArrayList(o.screens.take(11))
                if (!o.ok && o.trace.isNotBlank()) shown.add("What the phone saw:\n" + o.trace)
                if (shown.isNotEmpty()) {
                    val arr = org.json.JSONArray()
                    shown.take(12).forEach { arr.put(it.take(2000)) }
                    j.put("screens", arr)
                }
                if (o.error != null) j.put("error", o.error)
                Sender.send(AppSettings(ctx.applicationContext), j)
            } catch (e: Exception) {
                // The server marks the command failed after a few minutes if no answer arrives.
            }
        }.start()
    }
}
