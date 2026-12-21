import { expect, it } from 'vitest';
import { renderBatch, type Job } from '../web/src/desktop.js';

it('converts sequentially, pins the selected revision and continues on failure', async () => {
  const sources = ['a', 'b', 'c'].map((id) => ({ id, name: 'same.md' }));
  const events: Job[] = [];
  let active = 0;
  const settings = { template: 'proposal@5', formats: ['pdf' as const, 'docx' as const], folder: 'output', lang: 'it' as const };
  const requests: unknown[] = [];
  const order: number[] = [];
  await renderBatch(sources, async (request) => {
    requests.push(request);
    order.push(++active);
    await Promise.resolve();
    active--;
    if (request.id === 'b') throw new Error('Bad Markdown');
    return { warnings: ['Review figure'], outputs: [{ id: request.id + '1', name: 'same.pdf' }] };
  }, settings, (_, job) => events.push(job));
  expect(order).toEqual([1, 1, 1]);
  expect(requests).toEqual(sources.map(({ id }) => ({ id, ...settings })));
  expect(events.map((e) => e.state)).toEqual(['working', 'done', 'working', 'failed', 'working', 'done']);
  expect(events[3]).toMatchObject({ id: 'b', error: 'Bad Markdown' });
  expect(events[5]).toMatchObject({ id: 'c', result: { outputs: [{ id: 'c1' }], warnings: ['Review figure'] } });
});
