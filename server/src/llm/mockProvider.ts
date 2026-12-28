import { LLMPrompt } from '../types';

const page = (n: number) => `זה עמוד ${n} בסיפור לדוגמה.\n"הופ!" אמר האריה.`;

// a canned, offline answer in the same shape the real models are asked for
export async function generateStory(_prompt: LLMPrompt, onText?: (soFar: string) => void): Promise<string> {
  const story = ['סיפור לדוגמה', page(1), page(2), page(3)].join('\n===\n');
  for (let end = 10; end < story.length; end += 10) onText?.(story.slice(0, end));
  return story;
}
