import Anthropic from '@anthropic-ai/sdk';
import config from '../config';
import logger from '../logger';
import { LLMPrompt } from '../types';

let client: Anthropic | null = null;

function getClient(): Anthropic {
  if (!client) {
    if (!config.anthropicApiKey) {
      throw new Error('ANTHROPIC_API_KEY is not set');
    }
    client = new Anthropic({ apiKey: config.anthropicApiKey });
  }
  return client;
}

// Newer Claude models think by default, out of the same budget as the answer: without headroom and
// a low effort the thinking can use it all up and the story comes back empty.
const THINKING_HEADROOM_TOKENS = 8000;

function thinkingOptions() {
  if (/haiku-4|sonnet-4-5|opus-4-[015]|claude-3/.test(config.llmModel)) return {};
  return { thinking: { type: 'adaptive' as const }, output_config: { effort: 'low' as const } };
}

export async function generateStory(
  { system, user, maxTokens }: LLMPrompt,
  onText?: (soFar: string) => void
): Promise<string> {
  const start = Date.now();
  try {
    const stream = getClient().messages.stream({
      model: config.llmModel,
      max_tokens: maxTokens + THINKING_HEADROOM_TOKENS,
      ...thinkingOptions(),
      system,
      messages: [{ role: 'user', content: user }],
    });
    if (onText) stream.on('text', (_more, soFar) => onText(soFar));
    const response = await stream.finalMessage();

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();

    logger.debug(
      { model: config.llmModel, durationMs: Date.now() - start, usage: response.usage },
      'anthropic messages.stream succeeded'
    );
    return text;
  } catch (err) {
    logger.error(
      { err, model: config.llmModel, durationMs: Date.now() - start },
      'anthropic messages.stream failed'
    );
    throw err;
  }
}
