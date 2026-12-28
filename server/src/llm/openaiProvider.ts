import OpenAI from 'openai';
import config from '../config';
import logger from '../logger';
import { LLMPrompt } from '../types';
import { recordFailure, recordSpend } from './spend';

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!client) {
    if (!config.openaiApiKey) {
      throw new Error('OPENAI_API_KEY is not set');
    }
    client = new OpenAI({ apiKey: config.openaiApiKey });
  }
  return client;
}

// Reasoning models refuse max_tokens and spend their budget thinking before they write, so they
// get room on top of the story and are told to keep the thinking short.
const REASONING_HEADROOM_TOKENS = 8000;

export function modelLimits(model: string, maxTokens: number) {
  if (/^gpt-(3|4)/.test(model)) return { max_tokens: maxTokens };
  return {
    max_completion_tokens: maxTokens + REASONING_HEADROOM_TOKENS,
    reasoning_effort: 'low' as const,
  };
}

export async function generateStory(
  { system, user, maxTokens }: LLMPrompt,
  onText?: (soFar: string) => void
): Promise<string> {
  const start = Date.now();
  try {
    const stream = await getClient().chat.completions.create({
      model: config.llmModel,
      ...modelLimits(config.llmModel, maxTokens),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      stream: true,
      stream_options: { include_usage: true },
    });

    let text = '';
    let usage: OpenAI.CompletionUsage | null | undefined;
    for await (const chunk of stream) {
      const more = chunk.choices[0]?.delta?.content;
      if (more) {
        text += more;
        onText?.(text);
      }
      if (chunk.usage) usage = chunk.usage;
    }
    recordSpend(config.llmModel, usage);
    logger.debug(
      { model: config.llmModel, durationMs: Date.now() - start, usage },
      'openai chat.completions.create succeeded'
    );
    return text.trim();
  } catch (err) {
    recordFailure(err);
    logger.error(
      { err, model: config.llmModel, durationMs: Date.now() - start },
      'openai chat.completions.create failed'
    );
    throw err;
  }
}
