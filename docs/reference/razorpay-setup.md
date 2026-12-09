# Razorpay setup (P10 billing)

Everything below uses **test mode** until launch. Nothing here moves real money.

## 1. In the Razorpay dashboard (test mode)
1. Settings → API Keys → generate a **test** key pair (`rzp_test_...`). Keep the secret in the secret stores only.
2. Subscriptions must be enabled for the account (Products → Subscriptions).
3. Settings → Webhooks → Add webhook:
   - URL: `https://<your app>/api/webhooks/razorpay` (for example `https://scalepods-marketing-saas.vercel.app/api/webhooks/razorpay`)
   - Secret: a random string of at least 16 characters (this becomes `RAZORPAY_WEBHOOK_SECRET`)
   - Events: `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `invoice.paid`
     (`payment.failed` is acknowledged but not needed: a failed renewal arrives as `subscription.pending`.)

## 2. Environment variables
| Variable | Where | Notes |
|---|---|---|
| `RAZORPAY_KEY_ID` | Vercel (web) | test key id |
| `RAZORPAY_KEY_SECRET` | Vercel (web) | test key secret, server-only |
| `RAZORPAY_WEBHOOK_SECRET` | Vercel (web) | the webhook secret from step 1.3 |

The worker needs none of them. Redeploy the web app after adding them.

## 3. Create the plans in Razorpay and link them
Prices live in the `plans` table (paise). Run once with test keys in the environment (for example from `apps/web/.env.local`):

```
pnpm --filter @growth-os/billing sync-plans            # dry run: shows what would be created
pnpm --filter @growth-os/billing sync-plans -- --apply # creates monthly + yearly plans and stores their ids
```

The script refuses live keys, skips plans that already have an id, and never prints keys.

## 4. Check it (test card)
Sign in as a workspace owner → Settings → Billing → Subscribe. Pay with Razorpay's test card or UPI test id. Within a few seconds the webhook arrives: the plan, limits and monthly credits change. Replaying the same webhook from the dashboard changes nothing.

## Prices are placeholders
INR prices in migration `20261209000026_billing.sql` are placeholders (decision input #13 is still open). Change them with a new migration, then re-run step 3 for any plan whose price changed (Razorpay plans cannot be edited: create new ones and clear the old ids).
