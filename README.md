# My Space Planner

A self-hosted personal planner for tasks, calendar items, reminders, and attachments.
This checkout uses private local storage. No personal data or provider tokens are included.

## Install a private instance

Use Docker with Compose and an HTTPS origin. From the checkout root run:

    bash self-hosted/install.sh https://planner.example.invalid

Replace the example with your own origin (no path). The installer generates a login
password and session secrets under `self-hosted/secrets/`, then starts the service
on host loopback port 3180. Keep the generated password private and put the service
behind your own HTTPS reverse proxy before using the configured origin. Back up
your instance's data separately; never publish the volume or the secrets folder.

## Integrations are optional

- **Google Sheets**: in Settings, use an Apps Script URL from your account to connect, test, replace, or disconnect. This existing task link can read the selected row and update its selected status cell. The saved script URL is not echoed by the settings API.
- **Google Inbox** uses the provided Google Apps Script and the app's Incoming
  settings, not Google OAuth. Use a spreadsheet you control. Do not reuse any
  spreadsheet ID or connection secret from another deployment.
- **Telegram and assistant** use credentials supplied to the server by the
  operator; inspect variable names in `.env.example`. They are not a shared
  service, and no settings screen for these credentials is claimed.
- **Alfa**: in self-hosted Settings → Finance · Alfa-Bank, the owner can check the fields locally, save, replace or disconnect a read-only BaaS connection for a business account. Provide your assigned API key and TLS certificate/private-key PEM pair. The check validates format, date and matching TLS files without sending a bank request. Credentials are encrypted in the instance's data directory; keep the server session secret and data backups private. The browser sees only connection state and last four account digits. Actual statement refresh uses only the allowlisted read methods on the bank host. No payment API is exposed. The optional server-config override remains available for operators; in-app disconnection disables it for the current instance without modifying its files.

## Development and validation

Linux, Node.js 22.13 or newer (Node 24 recommended), and Corepack/pnpm 11.25.0:

    bash scripts/sites-env.sh -- bash scripts/install-pnpm.sh
    PLANNER_SELF_HOSTED=true node scripts/run-framework.mjs build
    node scripts/test-self-hosted.mjs
    node scripts/test-integration-settings.mjs # uses openssl for an ephemeral local certificate
    node scripts/test-google-settings.mjs
    node scripts/test-google-script.mjs
    node scripts/test-inbox-script.mjs

Tests use fresh local storage and fictional fixtures. The included hosting JSON
only maps local binding names; it is not a deployment account configuration.

## License

My Space Planner is licensed under the [MIT License](LICENSE). Third-party
notices in `build/` and `vendor/` are preserved.
