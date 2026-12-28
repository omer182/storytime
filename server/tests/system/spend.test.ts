import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('spending adds up in a file, and running out of credit is marked until a call works again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storytime-'));
  process.env.DB_PATH = path.join(dir, 'stories.db');
  const { costOf, recordFailure, recordSpend } = await import('../../src/llm/spend');
  const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'openai-spend.json'), 'utf8'));

  // a picture drawn from three cards: 500 text + 1200 picture tokens in, 824 out
  const picture = { input_tokens: 1700, input_tokens_details: { image_tokens: 1200 }, output_tokens: 824 };
  assert.ok(Math.abs(costOf('gpt-image-2.6-flare', picture) - 0.03682) < 1e-9);
  recordSpend('gpt-image-2.6-flare', picture);
  recordSpend('gpt-6.2-sol', { prompt_tokens: 1000, completion_tokens: 1000 });
  assert.ok(Math.abs(saved().usd - 0.04882) < 1e-9);

  recordFailure({ code: 'moderation_blocked' });
  assert.equal(saved().refusedAt, null);
  recordFailure({ code: 'insufficient_quota' });
  assert.ok(saved().refusedAt);
  recordSpend('gpt-6-luna', { prompt_tokens: 10, completion_tokens: 10 });
  assert.equal(saved().refusedAt, null);
  recordFailure({ code: 'api_key_spend_limit_exceeded' });
  assert.ok(saved().refusedAt);
});
