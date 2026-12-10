// Генерация картинки: перевод запроса на английский и Flux.

// Самая дешёвая актуальная image-модель Workers AI (~4.8 нейрона за тайл 512x512 + 9.6 за шаг).
// SDXL/DreamShaper с ценой $0 помечены как deprecated с 20.11.2026.
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const TRANSLATION_MODEL = "@cf/meta/m2m100-1.2b";
const MAX_PROMPT_LENGTH = 2000;

// Определяем язык по алфавиту: казахские буквы -> kk, прочая кириллица -> ru.
// Текст без кириллицы считаем английским и не переводим.
function detectSourceLang(text: string): "kk" | "ru" | null {
  if (/[әіңғүұқөһӘІҢҒҮҰҚӨҺ]/.test(text)) return "kk";
  if (/[Ѐ-ӿ]/.test(text)) return "ru";
  return null;
}

// Flux лучше понимает английский, поэтому переводим запрос.
// При любой ошибке перевода возвращаем исходный текст.
export async function translateToEnglish(env: { AI: Ai }, text: string): Promise<string> {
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

/** Возвращает JPEG или null, если модель не вернула картинку. */
export async function drawImage(env: { AI: Ai }, englishPrompt: string): Promise<Uint8Array | null> {
  // seed модель не принимает (ошибка 5006), поэтому только prompt
  const result = (await env.AI.run(IMAGE_MODEL, {
    prompt: englishPrompt.slice(0, MAX_PROMPT_LENGTH),
  })) as { image?: string };
  if (!result.image) return null;
  return Uint8Array.from(atob(result.image), (c) => c.charCodeAt(0));
}
