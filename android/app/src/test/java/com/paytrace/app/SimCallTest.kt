package com.paytrace.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SimCallTest {
    @Test fun theHashIsEncodedSoTheCodeIsNotAnOrdinaryNumber() {
        assertEquals("tel:*247%23", SimCall.address("*247#"))
        assertEquals("tel:*167%23", SimCall.address("*167#"))
    }

    @Test fun theAccountIsTheOneOfThatSimsSubscription() {
        val accounts = listOf(SimCall.Account(7, "a"), SimCall.Account(3, "b"))
        assertEquals(1, SimCall.pick(accounts, 3))
        assertEquals(0, SimCall.pick(accounts, 7))
    }

    @Test fun olderAndroidMatchesTheAccountIdToTheSubscription() {
        val accounts = listOf(SimCall.Account(null, "5"), SimCall.Account(null, "9"))
        assertEquals(1, SimCall.pick(accounts, 9))
    }

    @Test fun neverGuessesByPosition() {
        // Two accounts that cannot be matched: a guess could open the OTHER SIM's wallet, so the dialer way is used.
        val accounts = listOf(SimCall.Account(null, "8991000000000000001"), SimCall.Account(null, "8991000000000000002"))
        assertNull(SimCall.pick(accounts, 4))
        assertNull(SimCall.pick(accounts, null))
        assertNull(SimCall.pick(emptyList(), 1))
    }

    @Test fun onlyAFailureBeforeAnythingWasTypedFallsBack() {
        assertTrue(SimCall.shouldFallBack("direct_no_menu", ok = false, pinSent = false))
        assertTrue(SimCall.shouldFallBack("dialled_as_call", ok = false, pinSent = false))
        assertFalse(SimCall.shouldFallBack("direct_no_menu", ok = false, pinSent = true))
        assertFalse(SimCall.shouldFallBack("wallet_refused", ok = false, pinSent = false))
        assertFalse(SimCall.shouldFallBack(null, ok = true, pinSent = true))
    }

    @Test fun twoMissesInARowSwitchItOffAndASuccessResets() {
        var fails = SimCall.failsAfter(0, "direct_no_menu", ok = false)
        assertTrue(SimCall.enabled(fails))
        fails = SimCall.failsAfter(fails, "direct_no_menu", ok = false)
        assertFalse(SimCall.enabled(fails))
        assertEquals(0, SimCall.failsAfter(1, null, ok = true))
        // A wallet refusal means the menu DID open: the direct call worked.
        assertEquals(0, SimCall.failsAfter(1, "wallet_refused", ok = false))
    }

    @Test fun becomingAnOrdinaryCallSwitchesItOffAtOnce() {
        assertFalse(SimCall.enabled(SimCall.failsAfter(0, "dialled_as_call", ok = false)))
    }
}
