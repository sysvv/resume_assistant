# Resume Assistant 

**English** · [简体中文](chrome/README.zh-CN.md)

Resume Assistant is a Chrome extension for managing job searches and automating outreach across recruitment platforms. Set your job preferences, schedule tasks, and track which greetings were sent or skipped from one workspace. The extension requires no separate account or build step.

## Features

- **Job preferences** — Set up a platform search link and filter jobs by title or description, recruiter activity, excluded companies, and excluded job-title keywords.
- **Greeting messages** — Send a custom greeting to eligible recruiters. Conversations with an existing outgoing message are skipped.
- **Task controls** — Start or stop a task from the console. Configure weekdays, daily execution windows, repeated rounds, and wait intervals.
- **Daily limits and run logs** — Set a daily outreach limit, see today's successful sends, and review or clear the latest 300 log entries.
- **Local settings** — Preferences, counters, and logs are stored in the current Chrome profile. The extension interface supports English and Simplified Chinese.

## Platforms

- **Available now** — BOSS Zhipin. It uses your existing BOSS Zhipin login in Chrome.
- **Planned** — Liepin, Zhaopin, 51job, and Lagou.

## Quick start 

1. Download or clone this repository.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the repository's `chrome` folder.
4. Open **Resume Assistant** from the Chrome toolbar and select a supported platform under **Job platforms**.
5. Sign in to the selected platform in Chrome. Enable it in the extension, configure your job preferences and outreach rules, and save.
6. Set your schedule in **Global settings**. Start the task from **Console** and review the results in **Run logs**.

## Documentation and license

- [Development and implementation notes](chrome/DEVELOPMENT.md) (Simplified Chinese)
- [MIT License](LICENSE) — Permits commercial use, modification, and redistribution with the copyright and license notices retained.

The MIT License covers the extension's original code and documentation. Third-party platform names, logos, and screen content are subject to their respective rights.

## Screenshots

![Resume Assistant screenshot 1](chrome/images/Snipaste_2026-11-19_14-21-08.png)

![Resume Assistant screenshot 2](chrome/images/Snipaste_2026-11-19_14-21-28.png)

