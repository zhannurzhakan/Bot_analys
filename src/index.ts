export interface Env {
  AI: Ai;
  BOT_TOKEN: string;
  WEBHOOK_SECRET: string;
}

// Самая дешёвая актуальная image-модель Workers AI (~4.8 нейрона за тайл 512x512 + 9.6 за шаг).
// SDXL/DreamShaper с ценой $0 помечены как deprecated с 20.11.2026.
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const TRANSLATION_MODEL = "@cf/meta/m2m100-1.2b";
const MAX_PROMPT_LENGTH = 2000;

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number };
    from?: { id: number; first_name?: string };
    text?: string;
  };
}

async function sendMessage(env: Env, chatId: number, text: string): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  if (!res.ok) {
    console.error("sendMessage failed", res.status, await res.text());
  }
}

async function sendChatAction(env: Env, chatId: number, action: string): Promise<void> {
  await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendChatAction`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, action }),
  });
}

async function sendPhoto(env: Env, chatId: number, jpegBase64: string, caption: string): Promise<void> {
  const bytes = Uint8Array.from(atob(jpegBase64), (c) => c.charCodeAt(0));
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption.slice(0, 1000));
  form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "image.jpg");

  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    console.error("sendPhoto failed", res.status, await res.text());
  }
}

// Определяем язык по алфавиту: казахские буквы -> kk, прочая кириллица -> ru.
// Текст без кириллицы считаем английским и не переводим.
function detectSourceLang(text: string): "kk" | "ru" | null {
  if (/[әіңғүұқөһӘІҢҒҮҰҚӨҺ]/.test(text)) return "kk";
  if (/[Ѐ-ӿ]/.test(text)) return "ru";
  return null;
}

// Flux лучше понимает английский, поэтому переводим запрос.
// При любой ошибке перевода возвращаем исходный текст.
async function translateToEnglish(env: Env, text: string): Promise<string> {
  const lang = detectSourceLang(text);
  if (!lang) return text;
  try {
    const res = (await env.AI.run(TRANSLATION_MODEL, {
      text,
      source_lang: lang,
      target_lang: "en",
    })) as { translated_text?: string };
    return res.translated_text?.trim() || text;
  } catch (err) {
    console.error("translation failed", err);
    return text;
  }
}

async function generateImage(env: Env, chatId: number, prompt: string): Promise<void> {
  try {
    await sendChatAction(env, chatId, "upload_photo");
    const englishPrompt = await translateToEnglish(env, prompt);
    // seed модель не принимает (ошибка 5006), поэтому только prompt
    const result = (await env.AI.run(IMAGE_MODEL, {
      prompt: englishPrompt.slice(0, MAX_PROMPT_LENGTH),
    })) as { image?: string };

    if (!result.image) {
      await sendMessage(env, chatId, "Не удалось сгенерировать картинку, попробуйте другой запрос.");
      return;
    }
    await sendPhoto(env, chatId, result.image, prompt);
  } catch (err) {
    console.error("image generation failed", err);
    await sendMessage(env, chatId, "Ошибка генерации, попробуйте ещё раз позже.");
  }
}

async function handleUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const msg = update.message;
  if (!msg?.text) return;

  const text = msg.text.trim();
  if (text === "/start") {
    await sendMessage(env, msg.chat.id, "Привет! Опиши, что нарисовать, и я сгенерирую картинку.");
    return;
  }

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
