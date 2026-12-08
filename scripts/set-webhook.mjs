// Использование:
//   BOT_TOKEN=... WEBHOOK_SECRET=... node scripts/set-webhook.mjs https://bot-analys.<account>.workers.dev
const url = process.argv[2];
const { BOT_TOKEN, WEBHOOK_SECRET } = process.env;

if (!url || !BOT_TOKEN || !WEBHOOK_SECRET) {
  console.error("Нужны: URL воркера (аргумент), BOT_TOKEN и WEBHOOK_SECRET (env)");
  process.exit(1);
}

const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url, secret_token: WEBHOOK_SECRET, allowed_updates: ["message"] }),
});
console.log(await res.json());
