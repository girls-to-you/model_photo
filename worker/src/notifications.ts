import type { Env } from "./lib";
// Telegram owner alerts. Silent no-op until TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID secrets exist.
// Failures log a constant string only (the request URL contains the bot token).
export async function notify(env: Env, text: string): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }) });
  } catch { console.error("telegram_failed"); }
}
