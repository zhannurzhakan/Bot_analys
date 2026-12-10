import { CARDS_KEYBOARD, handleCards } from "./cards";
import { drawImage, translateToEnglish } from "./images";
import { MAIN_KEYBOARD } from "./keyboards";
import { handleMountains } from "./mountains";
import { sendChatAction, sendMessage, sendPhoto } from "./telegram";

export interface Env {
  AI: Ai;
  IMAGES: ImagesBinding;
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number };
    from?: { id: number; first_name?: string };
    text?: string;
    reply_to_message?: { from?: { is_bot?: boolean }; text?: string; caption?: string; photo?: { file_id: string }[] };
  };
}

async function generateImage(env: Env, chatId: number, prompt: string): Promise<void> {
  try {
    await sendChatAction(env, chatId, "upload_photo");
    const jpeg = await drawImage(env, await translateToEnglish(env, prompt));
    if (!jpeg) {
      await sendMessage(env, chatId, "Не удалось сгенерировать картинку, попробуйте другой запрос.", MAIN_KEYBOARD);
      return;
    }
    await sendPhoto(env, chatId, jpeg, prompt, MAIN_KEYBOARD);
  } catch (err) {
    console.error("image generation failed", err);
    await sendMessage(env, chatId, "Ошибка генерации, попробуйте ещё раз позже.", MAIN_KEYBOARD);
  }
}

export async function handleUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const msg = update.message;
  if (!msg?.text) return;

  const text = msg.text.trim();
  if (text === "/start") {
    await sendMessage(
      env,
      msg.chat.id,
      "Привет! Опиши, что нарисовать, и я сгенерирую картинку. Или выбери HR-открытку кнопкой ниже.",
      CARDS_KEYBOARD,
    );
    return;
  }

  if (await handleMountains(env, msg.chat.id, text, msg.reply_to_message)) return;

  if (await handleCards(env, msg.chat.id, text, msg.reply_to_message)) return;

  await generateImage(env, msg.chat.id, text);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("OK");
    }

    // Telegram присылает этот заголовок, если secret_token указан в setWebhook
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }

    const update = (await request.json()) as TelegramUpdate;
    // Сразу отвечаем 200, обработка идёт в фоне
    ctx.waitUntil(handleUpdate(env, update));
    return new Response("OK");
  },
} satisfies ExportedHandler<Env>;
