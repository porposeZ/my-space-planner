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

- **Google Inbox** uses the provided Google Apps Script and the app's Incoming
  settings, not Google OAuth. Use a spreadsheet you control. Do not reuse any
  spreadsheet ID or connection secret from another deployment.
- **Telegram and assistant** use credentials supplied to the server by the
  operator; inspect variable names in `.env.example`. They are not a shared
  service, and no settings screen for these credentials is claimed.
- **Alfa** is not mounted in the base Compose file. For the optional read-only
  bank connection, inspect the example Compose override; the default install
  does not require it.

## Development and validation

Linux, Node.js 22.13 or newer (Node 24 recommended), and Corepack/pnpm 11.25.0:

    bash scripts/sites-env.sh -- bash scripts/install-pnpm.sh
    PLANNER_SELF_HOSTED=true node scripts/run-framework.mjs build
    node scripts/test-self-hosted.mjs
    node scripts/test-google-script.mjs
    node scripts/test-inbox-script.mjs

Tests use fresh local storage and fictional fixtures. The included hosting JSON
only maps local binding names; it is not a deployment account configuration.

## License

My Space Planner is licensed under the [MIT License](LICENSE). Third-party
notices in `build/` and `vendor/` are preserved.
