import assert from 'node:assert/strict';
import test from 'node:test';
import request from 'supertest';
import { app, cleanup } from './testApp';

test.after(() => cleanup());

test('the page is never cached and asks for its code and styles by release', async () => {
  const page = await request(app).get('/').expect(200);
  assert.equal(page.headers['cache-control'], 'no-store');
  const css = page.text.match(/href="(styles\.css\?v=\w{10})"/);
  assert.ok(css);
  assert.match(page.text, /src="app\.js\?v=\w{10}"/);
  await request(app).get(`/${css[1]}`).expect(200);
});
