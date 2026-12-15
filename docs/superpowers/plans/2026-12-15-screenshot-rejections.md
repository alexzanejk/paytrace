# Screenshot Rejections Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans; implement inline with one final independent review.

**Goal:** Recognize staff rejection requests attached to or replying to a screenshot, require clear UID/reference/reason, then use the existing operator rejection path.

**Architecture:** A strict imperative parser extracts only rejection intent from staff text. A separate service-only image queue uses the existing OCR worker protocol, keeping screenshots out of payment receipt matching. OCR supplies identifiers only; the existing signed operator endpoint validates the UID, unique pending transaction and live permissions atomically.

**Tech Stack:** TypeScript, Supabase Edge Functions/Postgres, existing Tesseract worker.

**Spec:** User-approved proposal in this chat: screenshot/reply context, Bengali clarification when incomplete, existing rejection RPC, duplicate protection, Bengali result. No wallet/game/deposit logic changes.

## Global Constraints
- Only configured support group and currently verified members. No forwarded/anonymous/private requests.
- Never infer UID from phone/amount; never take action/reason from OCR instructions.
- Missing UID, reference or reason means clarification. Staff can reply to the screenshot with UID and reason.
- No historical replay or live financial test mutations.
- Existing legacy payment OCR path and financial RPCs remain unchanged.

## Review Focus
- Duplicate worker callbacks and crash after site commit must not duplicate a rejection/refund.
- Conflicting OCR references/UIDs must clarify rather than choose one.
- Replied-to images must be from the same group and explicit reply, never a global last image.
- Permission removal, disabled configuration or expired requests during OCR must prevent execution.
- Worker failures must produce a Bengali clarification instead of disappearing or entering payment claims.

### Task 1: Rejection intent and evidence
- [x] Write/run failing tests for Bengali/Banglish captions, negation, UID/ref conflicts, charge-ref exclusion, image selection.
- [x] Add operatorRejection.ts and connect handler; run targeted tests.

### Task 2: Durable OCR handoff
- [x] Test queue deduplication, permissions, lease expiry, immutable OCR and rate limits in local Postgres.
- [x] Add service-only image queue migration and integrate worker polling/photo/completion in telegram/index.ts.
- [x] Add handler tests for delayed OCR, same envelope on duplicate and no execution without sufficient evidence.

### Task 3: Verify and release
- [x] Run full Node tests, Deno check and production build; independently review whole diff.
- [x] Apply additive migration and deploy Telegram function; verify source and read-only live state.
- [ ] Commit/push/merge after CI; report supported wording and required missing details.

## Decisions and evidence
- Require explicit rejection reason and UID (typed or unambiguous labelled screenshot field); a masked phone or amount cannot establish identity. This preserves existing operator validation and avoids a wrong-account rejection.
- Final review fixes verified RED→GREEN: all legacy reject forms use image evidence, conflicting/malformed references clarify, failed OCR never dispatches, ordinary text replies cannot fill identifiers, operator polling errors do not affect receipt completion, background scheduling does not hold the worker response, revoked-member reply failures retry.
- Reason whitespace was regraded important because it corrupts the recorded rejection reason; fixed with the same trimmed source for offsets and covered by a regression assertion.
- Local PostgreSQL test exercised the existing site rejection RPC, wrong UID refusal and repeated request with exactly one refund, inside a rolled-back fixture transaction. No production player records were used.
- Verification: 59 Node test files; Deno 2.1.4 check; production build; local queue/permission/refund SQL assertions; live Telegram v13 ACTIVE and byte-identical to source; queue grants deny anon/authenticated.
