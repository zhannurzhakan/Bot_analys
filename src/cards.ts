// HR-открытки. Хранилища нет: сценарий узнаём по тексту вопроса, на который отвечает пользователь.
// Имя никогда не уходит в модели и не пишется в логи.
import { drawImage, translateToEnglish } from "./images";
import { MAIN_KEYBOARD, OPEN_CARDS, OPEN_MOUNTAINS, PLAIN_PICTURE, keyboard } from "./keyboards";
import { addOrnament } from "./ornament";
import { sendChatAction, sendMessage, sendPhoto } from "./telegram";
import { askTextModel } from "./text";

export interface CardsEnv {
  AI: Ai;
  IMAGES: ImagesBinding;
  BOT_TOKEN: string;
}

const MAX_FIELD_LENGTH = 100;

const STYLE =
  "Elegant hand painted watercolor illustration on ivory paper, sage green, dusty blue and warm ochre, " +
  "rich layered washes, painted background filling the whole sheet, detailed composition, refined editorial art, " +
  "uncluttered bottom right corner, no text, no letters, no signature";

type Kind = "birthday" | "welcome" | "vacancy" | "holiday";

const SCENARIOS: Record<Kind, { button: string; question: string }> = {
  birthday: {
    button: "День рождения",
    question: "День рождения 🎂\nОтветьте на это сообщение: напишите имя.",
  },
  welcome: {
    button: "Welcome новичку",
    question: "Welcome новичку 👋\nОтветьте на это сообщение: напишите имя.",
  },
  vacancy: {
    button: "Вакансия",
    question: "Вакансия 💼\nОтветьте на это сообщение: должность и город через запятую.",
  },
  holiday: {
    button: "Другой праздник",
    question: "Другой праздник 🎉\nОтветьте на это сообщение: праздник и имя через запятую.",
  },
};

const KINDS = Object.keys(SCENARIOS) as Kind[];

export const CARDS_KEYBOARD = keyboard(
  [SCENARIOS.birthday.button, SCENARIOS.welcome.button],
  [SCENARIOS.vacancy.button, SCENARIOS.holiday.button],
  [PLAIN_PICTURE, OPEN_MOUNTAINS],
);

function ask(env: CardsEnv, chatId: number, kind: Kind): Promise<void> {
  return sendMessage(env, chatId, SCENARIOS[kind].question, { force_reply: true });
}

/** «первое, второе» по последней запятой; null, если чего-то не хватает. */
function splitPair(text: string): [string, string] | null {
  const comma = text.lastIndexOf(",");
  const first = text.slice(0, comma).trim();
  const second = text.slice(comma + 1).trim();
  return comma > 0 && first && second ? [first, second] : null;
}

/** Убирает имя (и его падежные формы), чтобы оно не попало в модели. */
function removeName(text: string, name: string): string {
  const stems = name
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((part) => part.length >= 2)
    .map((part) => part.slice(0, Math.max(3, part.length - 1)));
  return text
    .replace(/\p{L}+/gu, (word) => (stems.some((stem) => word.toLowerCase().startsWith(stem)) ? "" : word))
    .replace(/\s+/g, " ")
    .trim();
}

export function stripName(holiday: string, name: string): string {
  const cleaned = removeName(holiday, name);
  return /\p{L}/u.test(cleaned) ? cleaned : "праздник";
}

/** 2–3 предложения от модели или null, если не получилось. */
async function writeGreeting(env: CardsEnv, holiday: string): Promise<string | null> {
  try {
    const text = await askTextModel(
      env,
      "Ты пишешь тёплые поздравления коллегам на русском языке. Ровно 2–3 предложения. " +
        "Без имён и обращения по имени, без подписи, без кавычек и без мест для подстановки.",
      `Праздник: ${holiday}`,
    );
    return text && !/[[\]{}]/.test(text) ? text : null;
  } catch (err) {
    console.error("greeting failed", err);
    return null;
  }
}

/** Что нарисовать для праздника (по-английски). Простого перевода названия Flux не хватает. */
async function describeScene(env: CardsEnv, holiday: string): Promise<string> {
  try {
    const description = await askTextModel(
      env,
      "You brief an illustrator. In one short English sentence, list the concrete objects and nature symbols " +
        "traditionally associated with the given holiday in Kazakhstan, starting with its season. " +
        "No people, no writing, no signs, no explanations. " +
        "Do not use winter or New Year decorations unless the holiday is in winter.",
      `Holiday: ${holiday}`,
    );
    if (description) return description;
  } catch (err) {
    console.error("scene description failed", err);
  }
  return `traditional symbols of the holiday "${await translateToEnglish(env, holiday)}"`;
}

async function sendCard(env: CardsEnv, chatId: number, scene: Promise<string>, caption: Promise<string>): Promise<void> {
  await sendChatAction(env, chatId, "upload_photo");
  const picture = scene
    .then((prompt) => drawImage(env, `${STYLE}. Scene: ${prompt}`))
    .catch((err) => {
      console.error("card image failed", err);
      return null;
    });
  const [jpeg, text] = await Promise.all([picture, caption]);
  if (!jpeg) {
    // без картинки поздравление всё равно отправляем текстом
    await sendMessage(env, chatId, text, CARDS_KEYBOARD);
    return;
  }
  // клавиатуру прикрепляем к результату: после «ответа» на вопрос Telegram может её скрыть
  await sendPhoto(env, chatId, await addOrnament(env, jpeg), text, CARDS_KEYBOARD);
  await sendMessage(env, chatId, REVIEW_HINT);
}

const SCENES = {
  birthday:
    "a large round birthday cake on a table in the center, lit candles standing on top of the cake, balloons and confetti around",
  welcome: "bright cozy office desk with green plants and a wrapped gift box with a ribbon, morning light",
  vacancy: "cozy modern workplace with an empty comfortable chair, desk lamp, plants and a bright window",
};

// Начала подписей: по ним бот узнаёт свою открытку, на которую ответили
const birthdayHead = (name: string) => `${name}, с днём рождения! 🎉`;
const welcomeHead = (name: string) => `${name}, добро пожаловать в команду! 👋`;
const vacancyHead = (position: string, city: string) => `Мы ищем: ${position} 📍 ${city}.`;
const holidayCaption = (name: string, holiday: string, text: string | null) =>
  `${text ? `${name}!\n${text}` : `С праздником, ${name}!`}\n🎉 ${holiday}`;

type Card = { kind: Kind; name: string; holiday: string; head: string };

/** Разбирает подпись под открыткой. null — это не открытка. */
export function parseCard(caption: string): Card | null {
  let m = caption.match(/^(.+), с днём рождения! 🎉/);
  if (m) return { kind: "birthday", name: m[1], holiday: "день рождения", head: birthdayHead(m[1]) };
  m = caption.match(/^(.+), добро пожаловать в команду! 👋/);
  if (m) return { kind: "welcome", name: m[1], holiday: "первый рабочий день новичка", head: welcomeHead(m[1]) };
  m = caption.match(/^Мы ищем: (.+) 📍 (.+?)\.(?:\n| Присоединяйтесь)/);
  if (m) return { kind: "vacancy", name: "", holiday: `вакансия: ${m[1]}, ${m[2]}`, head: vacancyHead(m[1], m[2]) };
  const holiday = caption.match(/\n🎉 (.+)$/)?.[1];
  const name = (caption.match(/^С праздником, (.+)!\n/) ?? caption.match(/^(.+)!\n/))?.[1];
  if (holiday && name) return { kind: "holiday", name, holiday, head: `${name}!` };
  return null;
}

const APPROVE_WORDS = new Set(
  ("да отлично супер класс ок окей хорошо устраивает подходит нравится прекрасно замечательно спасибо " +
    "меня мне всё все открытка очень рахмет").split(" "),
);

export function isApproval(text: string): boolean {
  if (/^[👍✅❤️🔥\s]+$/u.test(text)) return true;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.length > 0 && words.every((word) => APPROVE_WORDS.has(word));
}

const COMMAND_WORDS =
  /(переделай|переделать|перерисуй|перепиши|измени|поменяй|замени|сделай|пожалуйста|другую|другая|другой|другое|новую|новая|новый|новое|картинку|картинка|рисунок|текст|поздравление|подпись)(?!\p{L})/giu;

/** Что именно переделать и какие пожелания остались после слов-команд. */
export function parseRework(text: string): { target: "text" | "picture"; wishes: string } {
  const lower = text.toLowerCase();
  const aboutPicture = /картин|рисун|фон|нарисуй|перерисуй/.test(lower);
  const aboutText = /текст|поздравлен|подпис|напиши|перепиши|короче|длиннее|стих/.test(lower);
  const wishes = text.replace(COMMAND_WORDS, "").replace(/\s+/g, " ").replace(/^[\s,.:;!—-]+|[\s,.:;!—-]+$/g, "");
  return { target: aboutText && !aboutPicture ? "text" : "picture", wishes };
}

const REVIEW_HINT =
  "Ответьте на открытку (свайп по картинке):\n" +
  "• «отлично» — если всё устраивает\n" +
  "• «другая картинка» или «другой текст»\n" +
  "• или напишите пожелание, например «добавь тюльпаны»";

/** Новая картинка для той же открытки: прежняя сцена плюс пожелания без имени. */
async function redrawCard(env: CardsEnv, chatId: number, card: Card, caption: string, wishes: string): Promise<void> {
  const scene = card.kind === "holiday" ? describeScene(env, card.holiday) : Promise.resolve(SCENES[card.kind]);
  const safe = removeName(wishes, card.name);
  const english = safe ? translateToEnglish(env, safe) : Promise.resolve("");
  const prompt = Promise.all([english, scene]).then(([extra, base]) => (extra ? `${extra}. ${base}` : base));
  await sendCard(env, chatId, prompt, Promise.resolve(caption));
}

/** Новое поздравление при той же картинке: фото пересылаем по file_id. */
async function rewriteCard(env: CardsEnv, chatId: number, card: Card, photo: string, wishes: string): Promise<void> {
  await sendChatAction(env, chatId, "typing");
  const safe = removeName(wishes, card.name);
  const topic = safe ? `${card.holiday}. Пожелания к тексту: ${safe}` : `${card.holiday}. Придумай другой вариант`;
  const text = await writeGreeting(env, topic);
  if (!text) {
    await sendMessage(env, chatId, "Не получилось переписать текст, попробуйте ещё раз.", CARDS_KEYBOARD);
    return;
  }
  const caption =
    card.kind === "holiday"
      ? holidayCaption(card.name, card.holiday, text)
      : `${card.head}${card.kind === "vacancy" ? "\n" : " "}${text}`;
  await sendPhoto(env, chatId, photo, caption, CARDS_KEYBOARD);
  await sendMessage(env, chatId, REVIEW_HINT);
}

/** Ответ на открытку: одобрение или переделка. */
async function reviewCard(env: CardsEnv, chatId: number, card: Card, caption: string, photo: string, text: string) {
  if (isApproval(text)) {
    await sendMessage(env, chatId, "Отлично! Открытка готова, пересылайте 🎉", CARDS_KEYBOARD);
    return;
  }
  const { target, wishes } = parseRework(text.slice(0, 300));
  if (target === "text") await rewriteCard(env, chatId, card, photo, wishes);
  else await redrawCard(env, chatId, card, caption, wishes);
}

async function makeCard(env: CardsEnv, chatId: number, kind: Kind, answer: string): Promise<void> {
  if (kind === "birthday" || kind === "welcome") {
    const name = answer.slice(0, MAX_FIELD_LENGTH);
    const caption =
      kind === "birthday"
        ? `${birthdayHead(name)} Желаем здоровья, ярких идей и радости в каждом дне. Мы рады, что вы в нашей команде!`
        : `${welcomeHead(name)} Рады, что вы с нами. Не стесняйтесь задавать вопросы, мы поможем.`;
    return sendCard(env, chatId, Promise.resolve(SCENES[kind]), Promise.resolve(caption));
  }

  const pair = splitPair(answer);
  if (!pair) return ask(env, chatId, kind);
  const [first, second] = pair.map((part) => part.slice(0, MAX_FIELD_LENGTH));

  if (kind === "vacancy") {
    const caption = `${vacancyHead(first, second)} Присоединяйтесь к нашей команде! Откликнитесь или перешлите тому, кому это интересно.`;
    return sendCard(env, chatId, Promise.resolve(SCENES.vacancy), Promise.resolve(caption));
  }

  const holiday = stripName(first, second);
  const scene = describeScene(env, holiday).then((description) => `${description}`);
  const caption = writeGreeting(env, holiday).then((text) => holidayCaption(second, holiday, text));
  return sendCard(env, chatId, scene, caption);
}

/** Обрабатывает кнопки и ответы на вопросы бота. false — это обычный запрос. */
export async function handleCards(
  env: CardsEnv,
  chatId: number,
  text: string,
  repliedTo?: { from?: { is_bot?: boolean }; text?: string; caption?: string; photo?: { file_id: string }[] },
): Promise<boolean> {
  if (text === OPEN_CARDS) {
    await sendMessage(env, chatId, "Выберите открытку 👇", CARDS_KEYBOARD);
    return true;
  }
  if (text === PLAIN_PICTURE) {
    await sendMessage(env, chatId, "Напишите, что нарисовать, и я сделаю картинку.", MAIN_KEYBOARD);
    return true;
  }

  const pressed = KINDS.find((kind) => SCENARIOS[kind].button === text);
  if (pressed) {
    await ask(env, chatId, pressed);
    return true;
  }

  const answered = repliedTo?.from?.is_bot && KINDS.find((kind) => SCENARIOS[kind].question === repliedTo.text);
  if (!answered) {
    const photo = repliedTo?.from?.is_bot ? repliedTo.photo?.at(-1)?.file_id : undefined;
    const card = photo && repliedTo?.caption ? parseCard(repliedTo.caption) : null;
    if (card) {
      await reviewCard(env, chatId, card, repliedTo!.caption!, photo!, text);
      return true;
    }
    // команда без ответа на открытку (или ответ на подсказку): не отправляем её в модели
    const orphan =
      repliedTo?.text === REVIEW_HINT ||
      /^(переделай|перерисуй|другая картинка|другой текст)/i.test(text) ||
      (isApproval(text) && /отлично|устраивает/i.test(text));
    if (!orphan) return false;
    await sendMessage(env, chatId, "Чтобы одобрить или переделать, ответьте на саму открытку (свайп по картинке).");
    return true;
  }
  await makeCard(env, chatId, answered, text);
  return true;
}
