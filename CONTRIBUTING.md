# Contributing

Thanks for helping improve SCU Timetable Desktop.

## Development

- Use Windows with Node.js 22.12 or newer and npm.
- Run `npm test` before opening a pull request. The test suite uses Node.js built-ins and does not require downloading Electron.
- Use fictional schedules in tests and screenshots. Never commit personal course schedules, account details, passwords, cookies, or verification codes.
- Keep the browser extension version independent from the desktop app version; update its manifest only when the extension itself changes.
- For data-format changes, add a migration and tests for both the previous format and unsupported future formats.

## Pull requests

Describe the user-visible change, tests performed, and any migration or privacy impact. Keep changes focused and include synthetic fixtures for parser changes.
