// Вызовы Telegram Bot API. В логи пишем только метод и код ответа,
// чтобы туда не попали имена и тексты пользователей.

export interface TelegramEnv {
  BOT_TOKEN: string;
}

async function call(env: TelegramEnv, method: string, body: BodyInit, headers?: HeadersInit): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers,
    body,
  });
  if (!res.ok) {
    console.error(`${method} failed`, res.status);
  }
}

const json = { "content-type": "application/json" };

export function sendMessage(env: TelegramEnv, chatId: number, text: string, replyMarkup?: object): Promise<void> {
  return call(env, "sendMessage", JSON.stringify({ chat_id: chatId, text, reply_markup: replyMarkup }), json);
}

export function sendChatAction(env: TelegramEnv, chatId: number, action: string): Promise<void> {
  return call(env, "sendChatAction", JSON.stringify({ chat_id: chatId, action }), json);
}

export function sendPhoto(
  env: TelegramEnv,
  chatId: number,
  photo: Uint8Array | string, // байты JPEG или file_id уже отправленного фото
  caption: string,
  replyMarkup?: object,
): Promise<void> {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption.slice(0, 1000));
  if (replyMarkup) form.append("reply_markup", JSON.stringify(replyMarkup));
  if (typeof photo === "string") form.append("photo", photo);
  else form.append("photo", new Blob([photo], { type: "image/jpeg" }), "image.jpg");
  return call(env, "sendPhoto", form);
}
