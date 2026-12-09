# AGENTS.md

## Project

Resume Assistant is a Manifest V3 Chrome extension. The unpacked extension lives
in `chrome/`; it has no package manager, bundler, or compilation step. Load that
directory through `chrome://extensions` while developing.

## Code map

- `chrome/manifest.json` defines permissions and the background service worker.
- `chrome/index.html`, `app.js`, and `styles.css` implement the extension UI.
- `chrome/settings.js` owns defaults, validation, persistence, and migrations.
- `chrome/background.js` schedules work, manages task tabs, counters, and logs.
- `chrome/task-runtime.js` contains shared task helpers; `task-config.js` holds
  the debug switch.
- `chrome/boss-delivery.js` automates the BOSS Zhipin flow.
- `chrome/translations.js`, `i18n.js`, and `chrome/_locales/` own UI and Chrome
  extension localization.

## Working conventions

- For every code change, increment the version shown in the lower-left sidebar
  (`chrome/index.html`) and keep `chrome/manifest.json`'s version in sync.
- Use plain browser JavaScript and the Chrome extension APIs already used by the
  project; do not introduce a build tool or runtime dependency without an
  explicit need.
- Keep user-visible strings localized in English and Simplified Chinese. Update
  `translations.js` and the relevant files in `_locales/` when applicable.
- Preserve settings compatibility: changes to persisted settings require updates
  to defaults, validation, and migration logic in `settings.js`.
- Treat outreach automation conservatively. If an action cannot be confirmed,
  prefer stopping or skipping it over potentially sending a duplicate message.
- Do not commit browser-profile data, secrets, webhook URLs, or generated
  extension packages.

## Validation

There is no automated build or test command. After JavaScript or manifest
changes, load/reload `chrome/` as an unpacked extension, check the extension's
service-worker console, and exercise the affected UI or task flow. See
`chrome/DEVELOPMENT.md` for behavior details.
