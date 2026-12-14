# OwnCycle

A private period tracker that keeps your health data yours — with optional, revocable partner sharing.

**Live app:** [owncycle.brandondam.dev](https://owncycle.brandondam.dev)

| Home | History | Sharing |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home.png" alt="OwnCycle home screen" width="240" /> | <img src="docs/screenshots/history.png" alt="OwnCycle history screen" width="240" /> | <img src="docs/screenshots/sharing.png" alt="OwnCycle partner sharing screen" width="240" /> |

## Why OwnCycle

Most period apps sell or share intimate health data, or force an all-or-nothing choice on privacy. OwnCycle is built to stay quiet, simple, and private by default — no ads, no tracking, no social feed, no bloated wellness noise.

## What you can do

- **Track your cycle quickly.** Log periods and daily flow in a couple of taps, view your history and calendar, and see simple estimates for your next cycle.
- **Keep private notes private.** Add personal notes encrypted at rest on the server — never visible to anyone you share with.
- **Share only what you choose.** Invite a partner with a single-use link, pick exactly what they can see (everything is off by default), and revoke access anytime.
- **Discreet reminders.** Optional installable web app (PWA) with subtle reminders that never put health details on your lock screen.
- **Full control of your account.** Delete your account and data anytime, directly from settings.

## Privacy, honestly

OwnCycle encrypts private notes at rest on the server (not end-to-end) and never sells or shares your data. It is a personal tracker, not a medical or fertility device.

## Tech stack

Next.js · React · TypeScript · Tailwind CSS · Prisma · PostgreSQL · Better Auth · Vitest · GitHub Actions · Vercel

## Run it locally

```bash
npm ci
docker compose up -d
cp .env.example .env
npm run db:deploy
npm run dev
```

Curious how it's built? See [docs/](docs/) — [architecture](docs/architecture.md) and [security](docs/security.md).

MIT License — see [LICENSE](LICENSE).
