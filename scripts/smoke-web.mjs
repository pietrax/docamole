#!/usr/bin/env node
// In CI, reuse Mermaid's browser and Puppeteer installation. Keep them out of the app.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer } from '../dist/server/app.js';

const require = createRequire(resolve(process.argv[2], 'package.json'));
const { default: puppeteer } = await import(pathToFileURL(require.resolve('puppeteer')).href);
const home = await mkdtemp(join(tmpdir(), 'docamole-web-'));
process.env.DOCAMOLE_HOME = home;
process.env.DOCAMOLE_TEMPLATES_DIR = join(home, 'templates');
let server, browser;
try {
  server = await startServer({ port: 0, open: false, offline: true });
  browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(server.url);
  await page.waitForSelector('.thumb.selected');
  assert.equal(await page.title(), 'Docamole');
  await page.waitForFunction(() => document.querySelector('.brand img')?.naturalWidth > 0);
  for (const [width, lang] of [[375, 'it'], [1366, 'en']]) {
    await page.setViewport({ width, height: 850 });
    await page.select('.topbar select', lang);
    await page.waitForFunction((l) => document.documentElement.lang === l, {}, lang);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'Unexpected horizontal scrolling at ' + width);
    console.log('Docamole editor loaded:', lang, width);
  }
  const preview = page.waitForResponse((response) => response.url() === server.url + '/api/render');
  await page.type('#markdown', '# Dispatch');
  const response = await preview;
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /^application\/pdf/);
  assert.equal(response.request().headers()['x-docamole'], '1');
  await page.waitForSelector('.preview iframe');
  assert.deepEqual(errors, []);
  console.log('Docamole preview rendered');
} finally {
  await browser?.close();
  await server?.close();
  await rm(home, { recursive: true, force: true });
}
