// Кнопки переключения. Режим нигде не хранится: любой обычный текст — это запрос на картинку.
export const OPEN_CARDS = "💌 Открытки";
export const PLAIN_PICTURE = "🎨 Просто картинка";
export const OPEN_MOUNTAINS = "🏔 Горы";

export const keyboard = (...rows: string[][]) => ({
  keyboard: rows.map((row) => row.map((text) => ({ text }))),
  resize_keyboard: true,
  is_persistent: true,
});

/** Короткая клавиатура под обычными картинками. */
export const MAIN_KEYBOARD = keyboard([OPEN_CARDS, PLAIN_PICTURE], [OPEN_MOUNTAINS]);
