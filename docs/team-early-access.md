# Team avatars

## Customer flow

A signed-in user selects 2–15 photos and confirms permission from everyone. The first two or three people get a portrait and a small group image. The browser receives watermarked images at up to 320 px wide for each portrait and 640 px for the group. Each account can start one batch in a rolling 24-hour period, including accounts that have already paid. A refresh, a retry or a return from Stripe uses the existing batch.

The original number of photos determines the one-time price. Teams of 2–5 pay USD 4.99 and teams of 6–15 pay USD 19.99. New checkouts require a completed preview. The database copies portraits to the order at checkout, including the group only when everyone was in the preview. The server releases originals after Stripe payment verification. Existing orders keep their original delivery flow.

After payment, teams of 2–3 can download immediately. Larger teams continue generation for the remaining members and the full group. The server draws a connected circular outline around the finished portraits in upload order, with up to five people per row. The watermarked group preview and team.png share the same composition for the same members. This step makes no additional model request. Older saved group images stay available unchanged. Individual downloads keep the white background. ZIP downloads optionally remove the background in the browser.

## Data and recovery

- The browser keeps pending resized photos in tab session storage. Closing the tab or changing devices can require reselecting photos for unfinished portraits. The database stores generated images only.
- Preview access expires 24 hours after creation. A scheduled job removes expired previews every ten minutes. The independent checkout copy survives a delayed payment. The existing hourly job removes unpaid orders after 48 hours and paid orders after 30 days.
- The service role owns all image access. Preview generation permits three attempts per slot with a three-minute lease. If watermarking fails, the API returns an error and keeps the saved image available for retry.
- Setting TEAM_CHECKOUT_DISABLED=true blocks new previews, new preview generation and new checkout sessions. Existing sessions and paid orders can still be recovered.

## Release checks

1. Apply the team orders migration first, then `supabase/migrations/20261228090000_team_previews.sql` in the target database before deploying the new endpoints. Apply `supabase/migrations/20270101030000_small_team_price.sql` before deploying the USD 4.99 price. It preserves existing USD 9.99 orders. Verify pg_cron schedules both cleanup jobs. The migration adds private preview tables, functions and a cleanup job. The checkout function saves the order and images in one transaction. It leaves existing orders intact.
2. Confirm the Gemini, Supabase and Stripe configuration and the app return URL. Use Stripe test credentials on a preview deployment. Verify that the function bundle for `/api/ai/team` includes `public/watermark.png`.
3. Run `npm test` and `npm run build`. Check a three-person and a six-person batch. Interrupt generation, resume, cancel checkout and return, verify no unpaid downloads, then test payment recovery and both ZIP formats. A six-person batch should reuse three portraits and generate three more plus the full group.
4. When releasing, publish the matching ten locale files from the same commit with `bash infra/static/release.sh deploy` alongside the web deployment. To roll back the web app, keep the additive migration while any new checkouts are outstanding.

## Analytics

Compare unique users at team_page_view, team_preview_start, team_preview_complete, team_checkout and confirmed purchase. Segment by source, language and team size where available. The team_complete event tracks completion of a paid generation run. Small teams can download directly without this event. Exclude test traffic.


## Team testers

Only verified accounts in the service-only team_preview_testers table can use the free unlock on Vercel preview and production deployments. Membership is granted by user ID. Removing the membership revokes access. Normal checkout never falls back to a test unlock. Test batches stay in the preview tables for 30 days after unlocking and do not create orders, payment records or purchase events. A tester can start a new batch after unlocking the previous one. Image generation still uses the configured Gemini API.
