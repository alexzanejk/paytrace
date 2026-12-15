# 777bajii group support checks

Goal: Check missing deposits and withdrawal status from the configured Telegram group without financial mutations.

Architecture: A signed-in player issues a ten-minute linking code on 777bajii. The bot exchanges it privately for an expiring, revocable capability restricted to that player's support records. Every lookup checks the selected operator's current transaction permission. Existing PayTrace verification and site transaction records supply independent statuses. Never approve, reject, credit, debit, reset a PIN, or infer payout from fee verification.

Scope approved in chat: two automated checks, UID/TrxID verification, same operator permissions; no wallet, game or deposit logic changes. Operator identity must be supplied before activation.

- [ ] Test parsing, verification failures, privacy and repeated commands before implementing handlers.
- [ ] Add isolated support-link storage and read-only status lookup; test cross-account denial, expired links, permissions, and no financial writes.
- [ ] Add link controls to the existing support page; preserve its existing contact controls.
- [ ] Route explicit support commands before payment-claim parsing; allow only configured group and privately linked sender. Keep original claim/OCR flow unchanged.
- [ ] Run tests/build/type checks. Enable only after permission identity and live deployment are verified.

Review focus: copied UIDs, forwarded commands, missing/held/used/ambiguous payments, unavailable APIs, repeated Telegram deliveries. Group replies must not expose phone numbers, balances, other accounts, tokens or internal errors.
