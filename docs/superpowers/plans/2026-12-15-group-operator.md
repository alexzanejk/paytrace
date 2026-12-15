# Group operator implementation plan

**Approved scope:** All current members of All IN SUPPORT GROUP are trusted staff. Only messages in that exact group may invoke 777bajii actions using max709's current permissions. Normal English, Bangla and Banglish text; no website linking or private-inbox operations. Manual adjustments are explicit operator adjustments, not verified deposits.

**Architecture:** A narrow typed parser in the existing Telegram webhook, authenticated group/member checks, signed server-to-server calls to a new 777bajii operator endpoint, and a service-only transactional dispatcher invoking existing operator RPCs. Service-only configuration is disabled by default. Audit and message idempotency are committed in the same transaction as mutations. Recent repeated mutation requests return their previous result. Secrets never reach clients or group messages.

**Global constraints:** Do not modify wallet, game, deposit or payment RPC implementations. Do not change other bot claims/OCR behavior. No real balance mutations in testing. Do not add deposit-to-unlock requirements. Keep account numbers masked. Live operator role and permission checks on every dispatch; no admin-only actions.

## Tasks
1. Test and implement group-only natural requests: account/balance, transactions, bets, pending withdrawals, missing-deposit/status checks, manual add/deduct, approve/reject a specific transaction, lock/partial/unlock, withdrawal PIN reset. Ambiguous requests get examples, never guessed targets. Deposit approval requires existing recorded verification; manual adjustments remain distinct.
2. Add 777bajii signed operator adapter with exact UID resolution, permission gates, atomic idempotency, duplicate suppression, audit trail and existing RPC delegation. Read-only PayTrace verification for missing-deposit checks; no fabricated credit.
3. Connect Telegram handler with live membership checks, HMAC authentication, bounded retries using the same action identity and reply delivery records. Private, forwarded, anonymous and wrong-group requests cannot invoke actions.
4. Run parser/handler tests, isolated SQL permission/concurrency/duplicate/failure tests, existing suites, builds and Deno checks. Review the whole diff; fix material issues.
5. Apply migrations disabled, deploy, run live negative/read-only checks, configure exact group/operator with a new shared secret, activate and verify. Commit/push/merge authorized deployment changes.

**Review focus:** No privilege escalation; no duplicate balance movement on retries; no invented receipt verification; no leaking phones/secrets; failed results accurately described; live logic unchanged.

## Execution record
- Inspected configured group (-1004390200625) and max709 permissions (users/transactions/worker; worker mutations remain admin-only). Existing action RPCs retained.
- Tasks 1–3 implemented. Parser/handler tests passed; financial delegation tested against local copies of the live RPC definitions, not mocked wallet math. Eight concurrent requests moved the fixture balance once.
- Final review found three issues: overly broad language parsing, cross-message suppression of mutable account states, and a lost-reply window. All reproduced with failing tests and fixed. Mutations now require a complete imperative sentence; state setters deduplicate only the original message; incomplete/busy operator webhook delivery returns retryable HTTP 503.
- Ruling: ambiguous or unsupported wording asks for one complete request instead of guessing a financial action. Normal supported sentences need no slash commands or account linking.
- Ruling: pending deposit/charge approvals stay with the existing verified payment path; manual staff balance adjustments are separate and explicitly identified. New deposit-to-unlock requirements are not added.
- Ruling: identical monetary actions within ten minutes are suppressed even if repeated by another staff member. An intentionally separate adjustment can carry a distinct ref/reason; same-message identity remains permanent.
- Final validation: 56 PayTrace test files, 67 companion tests, both builds, both Deno checks, whole-request HMAC tests, full isolated SQL action/permission/failure/state tests and 8-way concurrent adjustment test passed.
- Disabled rollout: deployed Telegram v11 and site paytrace-operator v1. Live unsigned request returned 401; signed unknown-UID request returned not_found; signed wrong-group request returned forbidden. Existing account lookup returned ok with a balance field inside a transaction that was rolled back. No production user balances were changed during testing.
