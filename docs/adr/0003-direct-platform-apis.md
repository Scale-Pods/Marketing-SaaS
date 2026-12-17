# ADR 0003 — Connect and publish through each platform's own official API

- **Status:** Accepted
- **Date:** 2026-12-17
- **Decider(s):** Hrishikesh (owner)
- **Related:** P05 Social and publishing, D01 domain (ADR 0002)

## Context
The social provider choice (an aggregator such as bundle.social or Zernio, or the platforms' own APIs) had been on hold since P05. The owner decided on 2026-12-17 to use no third party: Growth OS registers its own apps with LinkedIn, Google (YouTube), Meta (Instagram and Facebook) and X, and uses their official APIs with our own app keys. LinkedIn and Google apps exist; the Meta app is in progress.

Two pull requests (#5 LinkedIn, #6 YouTube) built the first connections as Supabase Edge Functions with their own tables. That worked, but it was a second publishing system beside the one P05 built: posts sent from it skipped approval, scheduling, plan limits, retries and the job record.

## Options considered
| Option | Pros | Cons | Cost |
|---|---|---|---|
| Aggregator provider | One integration for all platforms, no app review | Monthly fee per channel, third party holds customer logins, their limits | Per-channel fees |
| Direct APIs, new Edge Functions (PRs #5, #6) | Works now for LinkedIn and YouTube | Second pipeline, bypasses approval and limits, tables made outside migrations | None |
| Direct APIs behind the existing `SocialProvider` interface | One pipeline; every platform added the same way; fake provider stays for tests | Each platform needs its own app review and adapter | None |

## Decision
Direct APIs, behind the existing `SocialProvider` interface (`SOCIAL_PROVIDER=direct`). Each platform is an adapter in `packages/social/src/direct`; the shared provider holds token lookup, early refresh and error mapping. Logins are stored encrypted in Supabase Vault, one per connected account, readable only by server code (`social_account_credentials`, migration 29). The worker publishes, schedules, checks health and syncs numbers exactly as before.

## Consequences
- Adding Instagram, Facebook or X means writing one adapter file and its tests; nothing else changes.
- LinkedIn standard apps get no refresh token (about 60 days of access): the Channels page warns a week before and the daily check flags it as "needs reconnect".
- LinkedIn video and documents, private and public comment replies, and LinkedIn numbers are not available yet and refuse with a clear message.
- YouTube: one upload costs 1,600 of the default 10,000 daily quota units (about 6 uploads a day) and an unaudited Google project can only upload private videos. Both need Google's quota and audit requests before launch.
- The Edge Functions deployed on the cloud project and the hand-made `social_connections` / `oauth_states` tables are retired (migration 29 drops the tables; the functions are deleted from the Supabase dashboard).
- Revisit if platform app reviews take too long for launch: an aggregator can be added as a second provider behind the same interface.
