// Текстовая модель Workers AI.
const TEXT_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

export async function askTextModel(env: { AI: Ai }, system: string, user: string, maxTokens = 250): Promise<string> {
  const res = (await env.AI.run(TEXT_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    max_tokens: maxTokens,
  })) as { response?: unknown; choices?: { message?: { content?: string } }[] };
  const answer = res.response ?? res.choices?.[0]?.message?.content ?? "";
  // если ответ похож на JSON, Workers AI может вернуть уже разобранный объект
  return (typeof answer === "string" ? answer : JSON.stringify(answer)).trim();
}
