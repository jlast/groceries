import { db } from "./db";

export function monthlyTokenLimits() {
  return {
    input: Number(process.env.AI_MONTHLY_INPUT_TOKENS || 2_000_000),
    output: Number(process.env.AI_MONTHLY_OUTPUT_TOKENS || 40_000),
  };
}

export async function requestAiCompletion(request: Record<string, unknown>, signal: AbortSignal, onReserved?: () => void) {
  if (!process.env.OPENAI_API_KEY) throw new Error("Voeg OPENAI_API_KEY toe om de keukenassistent en menuplanner te gebruiken.");
  signal.throwIfAborted();
  const encoded = JSON.stringify(request);
  const reserveInput = Buffer.byteLength(encoded) + 4096;
  const reserveOutput = typeof request.max_completion_tokens === "number" ? request.max_completion_tokens : 4096;
  const month = new Date().toISOString().slice(0, 7);
  const { input: inputLimit, output: outputLimit } = monthlyTokenLimits();
  db().prepare("INSERT OR IGNORE INTO usage(month) VALUES (?)").run(month);
  const reservation = db().prepare("UPDATE usage SET input=input+?,output=output+? WHERE month=? AND input+?<=? AND output+?<=?").run(reserveInput, reserveOutput, month, reserveInput, inputLimit, reserveOutput, outputLimit);
  if (!reservation.changes) throw new Error("De maandelijkse AI-tokenlimiet is onvoldoende voor dit verzoek. Je kunt alle handmatige planningsfuncties blijven gebruiken.");
  onReserved?.();
  // Uncertain network failures retain their reservation; reported usage is reconciled per request.
  const response = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" }, body: encoded, signal });
  if (!response.ok) {
    db().prepare("UPDATE usage SET input=input-?,output=output-? WHERE month=?").run(reserveInput, reserveOutput, month);
    throw new Error(`De AI-aanbieder heeft dit verzoek geweigerd (${response.status}). Controleer de API-sleutel, het model en de facturering van je account.`);
  }
  const result = await response.json();
  if (result.usage && Number.isInteger(result.usage.prompt_tokens) && result.usage.prompt_tokens >= 0 && Number.isInteger(result.usage.completion_tokens) && result.usage.completion_tokens >= 0) {
    db().prepare("UPDATE usage SET input=input-?+?,output=output-?+? WHERE month=?").run(reserveInput, result.usage.prompt_tokens, reserveOutput, result.usage.completion_tokens, month);
  }
  return result;
}
