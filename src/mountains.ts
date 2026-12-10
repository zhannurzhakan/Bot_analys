// Раздел «Горы». Факты берём из Википедии и Wikidata, модель только пересказывает статью.
// Хранилища нет: названия гор лежат прямо в кнопках клавиатуры.
import { MAIN_KEYBOARD, OPEN_MOUNTAINS, keyboard } from "./keyboards";
import { sendChatAction, sendMessage } from "./telegram";
import { askTextModel } from "./text";

export interface MountainsEnv {
  AI: Ai;
  BOT_TOKEN: string;
}

const QUESTION = "Горы 🏔\nОтветьте на это сообщение: напишите материк или страну.";
const OTHER_PLACE = "🌍 Другая местность";
const EXIT = "🚪 Выйти";
const PREFIX = "⛰ ";
const LIST_SIZE = 8;
const ARTICLE_LIMIT = 9000;
// гора, вершина, стратовулкан, вулкан, массив
const MOUNTAIN_TYPES = ["Q8502", "Q207326", "Q169358", "Q8072", "Q1061151"];

// Викимедиа ограничивает частоту запросов с общих адресов Cloudflare: делаем их мало и повторяем один раз
async function getJson(url: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { "user-agent": "TelegramMountainBot/1.0", accept: "application/json" } });
    if (res.ok) return res.json();
    if (res.status !== 429 || attempt > 0) throw new Error(`${new URL(url).hostname} ${res.status}`);
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

function api(host: string, params: Record<string, string>): Promise<any> {
  const query = new URLSearchParams({ format: "json", formatversion: "2", ...params });
  return getJson(`https://${host}/w/api.php?${query}`);
}

const wikipedia = (params: Record<string, string>) => api("ru.wikipedia.org", { action: "query", ...params });

type Mountain = { title: string; id: string; height: number; popularity: number; countries: string[] };

const itemId = (uri: string) => uri.slice(uri.lastIndexOf("/") + 1);

/** Одним запросом: название русской статьи, высота в метрах, популярность и страны. Страны и материки отсеиваются. */
async function mountainFacts(ids: string[]): Promise<Mountain[]> {
  if (!ids.length) return [];
  const sparql = `SELECT ?item ?title ?links (MAX(?h) AS ?height) (GROUP_CONCAT(DISTINCT ?c) AS ?countries) WHERE {
    VALUES ?item { ${ids.map((id) => `wd:${id}`).join(" ")} }
    ?item p:P2044/psn:P2044/wikibase:quantityAmount ?h ; wikibase:sitelinks ?links .
    ?article schema:about ?item ; schema:isPartOf <https://ru.wikipedia.org/> ; schema:name ?title .
    OPTIONAL { ?item wdt:P17 ?c }
    FILTER NOT EXISTS { VALUES ?excluded { wd:Q6256 wd:Q3624078 wd:Q5107 wd:Q515 wd:Q46831 } ?item wdt:P31 ?excluded }
  } GROUP BY ?item ?title ?links`;
  const data = await getJson(`https://query.wikidata.org/sparql?${new URLSearchParams({ format: "json", query: sparql })}`);
  return data.results.bindings.map((row: any) => ({
    id: itemId(row.item.value),
    title: row.title.value,
    height: Math.round(Number(row.height.value)),
    popularity: Number(row.links.value),
    countries: (row.countries?.value ?? "").split(" ").filter(Boolean).map(itemId),
  }));
}

/** Самые известные горы этих стран по данным Wikidata. */
async function mountainsOfCountries(countryIds: string[]): Promise<string[]> {
  if (!countryIds.length) return [];
  const countries = countryIds.map((id) => `P17=${id}`).join("|");
  const types = MOUNTAIN_TYPES.map((type) => `P31=${type}`).join("|");
  const data = await api("www.wikidata.org", {
    action: "query",
    list: "search",
    srsearch: `haswbstatement:${countries} haswbstatement:${types}`,
    srsort: "incoming_links_desc",
    srlimit: "40",
  });
  return (data.query?.search ?? []).map((hit: any) => hit.title);
}

/** Названия, предложенные моделью, -> объекты Wikidata. Несуществующие статьи пропадают. */
async function idsByTitles(titles: string[]): Promise<string[]> {
  if (!titles.length) return [];
  const data = await wikipedia({ titles: titles.join("|"), redirects: "1", prop: "pageprops", ppprop: "wikibase_item" });
  return (data.query?.pages ?? []).map((page: any) => page.pageprops?.wikibase_item).filter(Boolean);
}

/** Из ответа модели: страны этого места и названия известных гор. */
function parseSuggestion(answer: string): { countries: string[]; mountains: string[] } {
  const names = (value: unknown) =>
    Array.isArray(value) ? value.filter((n): n is string => typeof n === "string" && n.trim() !== "").slice(0, 15) : [];
  try {
    const parsed = JSON.parse(answer.match(/\{[\s\S]*\}/)?.[0] ?? "{}");
    return { countries: names(parsed.countries), mountains: names(parsed.mountains) };
  } catch {
    return { countries: [], mountains: [] };
  }
}

export async function findMountains(env: MountainsEnv, place: string): Promise<Mountain[]> {
  const suggestion = parseSuggestion(
    await askTextModel(
      env,
      "Ты географ. Тебе дают страну или материк (или часть света). Ответь только JSON-объектом " +
        '{"countries":[...],"mountains":[...]}. ' +
        "countries: если дана страна — только она; если материк — до 8 его стран с самыми высокими и известными горами. " +
        "Названия стран — как в заголовках русской Википедии. " +
        "mountains: до 12 самых известных и высоких вершин этого места (не хребты), как в заголовках русской Википедии. " +
        'Если это не страна и не материк, ответь {"countries":[],"mountains":[]}.',
      place,
      500,
    ),
  );
  const [countryIds, suggested] = await Promise.all([
    idsByTitles(suggestion.countries),
    idsByTitles(suggestion.mountains),
  ]);
  const ofCountries = await mountainsOfCountries(countryIds);

  let list = await mountainFacts([...new Set([...suggested, ...ofCountries])].slice(0, 55));
  // отсеиваем горы из других стран
  const local = list.filter((m) => m.countries.some((c) => countryIds.includes(c)));
  if (local.length >= 2) list = local;
  if (!list.length) return [];

  const highest = list.reduce((a, b) => (b.height > a.height ? b : a));
  // холмы рядом с высокими вершинами не показываем
  const tall = list.filter((m) => m.height >= highest.height * 0.25);
  if (tall.length >= 4) list = tall;
  // самые популярные, и обязательно самая высокая
  const popular = [...list].sort((a, b) => b.popularity - a.popularity).slice(0, LIST_SIZE);
  if (!popular.includes(highest)) popular[popular.length - 1] = highest;
  return popular.sort((a, b) => b.height - a.height);
}

/** Вступление статьи и разделы о восхождениях и событиях. */
export function relevantText(article: string): string {
  const [intro, ...sections] = article.split(/\n(?===+ )/);
  const wanted = /восхожд|покорен|альпинизм|истори|экспедиц|трагеди|катастроф|событи|происшеств|рекорд|изучени/i;
  const picked = sections.filter((section) => wanted.test(section.split("\n")[0]));
  return [intro.slice(0, 3000), ...picked].join("\n").slice(0, ARTICLE_LIMIT);
}

export async function describeMountain(env: MountainsEnv, name: string): Promise<string> {
  const data = await wikipedia({
    titles: name,
    redirects: "1",
    prop: "extracts|pageprops",
    explaintext: "1",
    ppprop: "wikibase_item",
  });
  const page = data.query?.pages?.[0];
  if (!page?.extract) return `Не нашёл статью «${name}» в Википедии.`;

  const id: string | undefined = page.pageprops?.wikibase_item;
  const height = id ? (await mountainFacts([id]))[0]?.height : null;
  const title = `${PREFIX}${page.title}${height ? ` — ${height} м` : ""}`;
  const source = `Источник: https://ru.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`;

  let body = "";
  try {
    body = await askTextModel(
      env,
      "Ты справочник о горах. Отвечай по-русски и только по тексту статьи, ничего не добавляя от себя. " +
        "Без markdown, коротко, в таком формате:\n" +
        "📍 Где находится: …\n" +
        "🔝 Самая высокая точка: …\n" +
        "🧗 Первое восхождение: когда и кто\n" +
        "⭐ Знаменательные события: 2–4 пункта, каждый с новой строки, с годом\n" +
        "Если чего-то в статье нет, напиши «в статье не указано».",
      `Гора: ${page.title}\n\nСтатья:\n${relevantText(page.extract)}`,
      700,
    );
  } catch (err) {
    console.error("mountain summary failed", err);
  }
  if (!body) body = page.extract.slice(0, 700) + "…";

  return `${title}\n\n${body.slice(0, 3500)}\n\n${source}`;
}

function listKeyboard(mountains: Mountain[]) {
  const buttons = mountains.map((m) => `${PREFIX}${m.title}`);
  const rows: string[][] = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return keyboard(...rows, [OTHER_PLACE, EXIT]);
}

const ask = (env: MountainsEnv, chatId: number) => sendMessage(env, chatId, QUESTION, { force_reply: true });

/** Обрабатывает кнопки раздела и ответ на вопрос. false — сообщение не про горы. */
export async function handleMountains(
  env: MountainsEnv,
  chatId: number,
  text: string,
  repliedTo?: { from?: { is_bot?: boolean }; text?: string },
): Promise<boolean> {
  if (text === OPEN_MOUNTAINS || text === OTHER_PLACE) {
    await ask(env, chatId);
    return true;
  }
  if (text === EXIT) {
    await sendMessage(env, chatId, "Вышли из раздела гор. Напишите, что нарисовать, или выберите кнопку.", MAIN_KEYBOARD);
    return true;
  }

  const isAnswer = Boolean(repliedTo?.from?.is_bot) && repliedTo?.text === QUESTION;
  if (!text.startsWith(PREFIX) && !isAnswer) return false;

  await sendChatAction(env, chatId, "typing");
  try {
    if (text.startsWith(PREFIX)) {
      // клавиатуру не меняем: список гор остаётся, можно выбрать следующую
      await sendMessage(env, chatId, await describeMountain(env, text.slice(PREFIX.length)));
      return true;
    }
    const place = text.slice(0, 80);
    const mountains = await findMountains(env, place);
    if (!mountains.length) {
      await sendMessage(env, chatId, "Не нашёл горы для этого места. Попробуйте название страны или материка.");
      await ask(env, chatId);
      return true;
    }
    const lines = mountains.map((m, i) => `${i + 1}. ${m.title} — ${m.height} м`);
    await sendMessage(
      env,
      chatId,
      `Известные и высокие горы: ${place}\n\n${lines.join("\n")}\n\nНажмите на гору внизу, чтобы прочитать о ней.`,
      listKeyboard(mountains),
    );
  } catch (err) {
    console.error("mountains failed", err);
    await sendMessage(env, chatId, "Не получилось получить данные о горах, попробуйте ещё раз позже.", MAIN_KEYBOARD);
  }
  return true;
}
