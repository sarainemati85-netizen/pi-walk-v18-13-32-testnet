# Pi Walk — v18-13-32 (Testnet Development)

This repository contains the **v18-13-32 development build** of Pi Walk for testing in Pi Browser and the Pi Network Testnet environment.

- **Development repository:** `sarainemati85-netizen/pi-walk-v18-13-32-testnet`
- **GitHub Pages:** https://sarainemati85-netizen.github.io/pi-walk-v18-13-32-testnet/
- **Pi Sandbox app:** https://sandbox.minepi.com/mobile-app-ui/app/piwalk-nhz9
- **Supabase Edge Function:** `pi-auth`
- **Official stable version:** `v18-13-31` — keep this version unchanged.

> This is a test build. A successful file update or GitHub Pages publication does not by itself prove that the complete Pi sign-in flow, Supabase function, or App Studio integration is working. Confirm those separately in Pi Sandbox.

## Repository contents

Expected project structure:

```text
/
├── index.html
└── supabase/
    └── functions/
        └── pi-auth/
            └── index.ts
```

`index.html` is the complete v18-13-32 application file. The Supabase function source belongs at `supabase/functions/pi-auth/index.ts` and is deployed to the Supabase project separately; GitHub Pages does not deploy Edge Functions.

## Pi Network sign-in flow

The initial sign-in is designed to request **only the `username` permission**:

1. The browser loads the official Pi SDK (`https://sdk.minepi.com/pi-sdk.js`).
2. The app initializes the SDK with `Pi.init({ version: '2.0' })`.
3. When the user selects **Continue with Pi Network**, the app calls:
   `Pi.authenticate(['username'], onIncompletePaymentFound)`.
4. The browser sends only the returned `accessToken` to the Supabase Edge Function:
   `POST https://dqzfeopcjmnjwuwmkfjf.supabase.co/functions/v1/pi-auth`
   with JSON body `{ "accessToken": "<Pi access token>" }`.
5. The Edge Function contacts Pi App Studio server-to-server to validate/exchange the access token. The browser must not call the App Studio authentication endpoint directly.
6. The Edge Function uses the trusted `uid` and `username` returned by App Studio, creates or updates the matching `pioneer_profiles` record, and returns a Pi Walk session.
7. The browser stores only the **Pi Walk internal session token** and its expiry in `sessionStorage`. The session lifetime is 12 hours. The Pi access token must not be stored in `localStorage`, `sessionStorage`, cookies, or the HTML.
8. Session verification uses:
   `POST https://dqzfeopcjmnjwuwmkfjf.supabase.co/functions/v1/pi-auth?action=verify`
   with `Authorization: Bearer <Pi Walk session token>`.

The browser must not treat browser-supplied `uid` or `username` as authoritative. The identity used by the app must come from the server-validated App Studio response.

## Wallet permission is separate

- Initial sign-in must not request `wallet_address`.
- Connecting a Pi wallet is a separate action that requires the user's explicit choice and the appropriate Pi SDK permission.
- Do not combine Pi account sign-in with Pi wallet connection.
- Wallet transfer, receive, conversion, and staking functions must remain unavailable until their secure server-side processing and required integrations are implemented and tested.

## Supabase configuration

Supabase project URL:

`https://dqzfeopcjmnjwuwmkfjf.supabase.co`

Function name and source path:

- Function: `pi-auth`
- Source: `supabase/functions/pi-auth/index.ts`

Required server-side secrets:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `PIWALK_SESSION_SECRET` — use a cryptographically random secret with at least 32 characters.

**Never place `SUPABASE_SERVICE_ROLE_KEY` or `PIWALK_SESSION_SECRET` in `index.html`, GitHub, GitHub Pages, or any client-side code.** The App Studio authentication endpoint and any private credentials must remain server-side.

For this Pi access-token entry flow, the Supabase Edge Function setting **Verify JWT must be OFF**, as the function validates the Pi access token through App Studio and separately verifies the Pi Walk internal session token. This setting does not mean that the database should be exposed.

### Database

The function uses the `public.pioneer_profiles` table. Confirm that the actual table schema includes:

- `pi_uid` — text, unique, not null
- `pi_username` — text
- `pwc_wallet_id` — the function reads this field

The function intentionally does not write `updated_at`, because that column may not exist in the current table. If the schema differs, update the function to match the real table before deployment.

Keep Row Level Security enabled. The Edge Function accesses the table using the server-side service role. Do not add a public client policy or expose the service role key to solve database access problems.

### CORS and browser policy

The function's CORS allow-origin must match the actual GitHub Pages origin:

`https://sarainemati85-netizen.github.io`

The HTML Content Security Policy `connect-src` currently permits:

- `'self'`
- `https://socialchain.app`
- `https://dqzfeopcjmnjwuwmkfjf.supabase.co`

The Pi App Studio authentication endpoint is called by the Edge Function, not by the browser.

## Deployment and test checklist

1. Keep the official `v18-13-31` source and repository unchanged.
2. In this Testnet repository, replace the root `index.html` with the complete v18-13-32 file.
3. Confirm the repository contains the matching `supabase/functions/pi-auth/index.ts` source.
4. Configure the required Supabase secrets without copying private values into GitHub.
5. Confirm the `pioneer_profiles` schema and the `pi-auth` CORS origin.
6. Confirm **Verify JWT = OFF** for `pi-auth`.
7. Deploy the Edge Function to the intended Supabase project.
8. Open the app in Pi Browser / Pi Sandbox and test the full sign-in flow.
9. Confirm that the function returns a valid Pi Walk session, that session verification works, and that reopening the app behaves as expected.
10. Test the separate wallet-connection flow only when it is implemented and explicitly enabled.

Do not mark the integration as production-ready until real Pi Sandbox tests confirm the complete browser → Supabase Edge Function → Pi App Studio validation path.

## Security reminders

- Never commit secrets, access tokens, session tokens, or private credentials.
- Do not store the Pi access token in browser storage.
- Do not request wallet permission during initial sign-in.
- Do not trust identity fields supplied by the browser.
- Keep this Testnet development build separate from the official stable build.
