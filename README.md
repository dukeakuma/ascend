# Ascend

A personal level-up app for four pillars: Looks, Finances, Status and Social. It runs as a home screen web app on iPhone.

Live app: https://dukeakuma.github.io/ascend/

## What's in here

- `index.html`: the whole app. Data is saved in the browser on each device, so export a backup from Setup now and then.
- `icon.png`: the home screen icon.
- `server/worker.js`: the Cloudflare Worker that talks to Plaid for bank sync.

## Bank server settings

The Worker is `ascend-bank` on Cloudflare. It needs:

- A KV namespace bound as `KV`
- Variables: `PLAID_ENV` (`sandbox` or `production`) and `ALLOWED_ORIGIN` (`https://dukeakuma.github.io`)
- Secrets: `PLAID_CLIENT_ID`, `PLAID_SECRET` and `APP_KEY`

Secrets live in Cloudflare only and never go in this repo.
