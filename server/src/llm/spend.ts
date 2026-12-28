import fs from 'fs';
import path from 'path';
import config from '../config';
import logger from '../logger';

// OpenAI has no way to ask what credit is left with an ordinary key, so the app adds up what its
// own calls cost. The home server's bot reads this file and warns before the credit runs out.
const FILE = path.join(path.dirname(config.dbPath), 'openai-spend.json');

interface Spend {
  usd: number; // since the file was created, never reset here
  refusedAt: string | null; // set while OpenAI turns calls away: no credit, or the key's own spend limit
}

// USD per 1M tokens (developers.openai.com/api/docs/pricing)
interface Price {
  input: number;
  output: number;
  imageInput?: number;
}
const PRICES: Record<string, Price> = {
  'gpt-6.2-sol': { input: 2, output: 10 },
  'gpt-6-luna': { input: 0.1, output: 0.5 },
  'gpt-image-2.6-flare': { input: 5, imageInput: 8, output: 30 },
};
// a model missing above is counted as dear as the dearest, so the warning comes early, not late
const UNKNOWN: Price = { input: 8, output: 30 };

export interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: { image_tokens?: number };
}

export function costOf(model: string, usage: Usage): number {
  const price = PRICES[model] || UNKNOWN;
  const input = usage.input_tokens ?? usage.prompt_tokens ?? 0;
  const output = usage.output_tokens ?? usage.completion_tokens ?? 0;
  const pictures = usage.input_tokens_details?.image_tokens ?? 0;
  return (
    ((input - pictures) * price.input + pictures * (price.imageInput ?? price.input) + output * price.output) / 1e6
  );
}

function load(): Spend {
  try {
    return { usd: 0, refusedAt: null, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch {
    return { usd: 0, refusedAt: null };
  }
}

let spend: Spend | null = null;

// counting must never cost anyone their story, so a failed write is only logged
function update(change: (current: Spend) => Spend): void {
  try {
    spend = change(spend || load());
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(spend));
    fs.renameSync(`${FILE}.tmp`, FILE);
  } catch (err) {
    logger.error({ err }, 'saving the OpenAI spend failed');
  }
}

export function recordSpend(model: string, usage: Usage | null | undefined): void {
  if (!usage) return;
  update((s) => ({ usd: s.usd + costOf(model, usage), refusedAt: null }));
}

// the account has no credit left, or this key reached the spend limit set on it
const OUT_OF_MONEY = new Set(['insufficient_quota', 'api_key_spend_limit_exceeded']);

export function recordFailure(err: unknown): void {
  if (!OUT_OF_MONEY.has((err as { code?: string } | null)?.code ?? '')) return;
  update((s) => ({ ...s, refusedAt: s.refusedAt || new Date().toISOString() }));
}
