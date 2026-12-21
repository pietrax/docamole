import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { UpdatePanel } from './components/Updates';
import type { UpdateStatus } from './desktop';

function panel(phase: UpdateStatus['phase'], patch: Partial<UpdateStatus> = {}, busy = false) {
  const updates = {
    status: vi.fn(), check: vi.fn(), setAutomatic: vi.fn(), download: vi.fn(),
    restart: vi.fn(), onChange: vi.fn(), openRelease: vi.fn(),
  };
  return renderToStaticMarkup(createElement(UpdatePanel, {
    updates, dialog: createRef<HTMLDialogElement>(), busy, dirty: false,
    failed: false, pending: false, run: vi.fn(),
    status: { current: '3.0.0', available: '3.1.0', platform: 'mac', automatic: true, phase, ...patch },
  }));
}

it('keeps the automatic preference separate from a manual update check', () => {
  expect(panel('idle')).toContain('Installed version · 3.0.0');
  expect(panel('idle')).toContain('type="checkbox" checked=""');
  const manual = panel('current', { automatic: false });
  expect(manual).not.toContain('checked=""');
  expect(manual).toContain('Check for updates');
  expect(manual).toContain('Docamole is up to date.');
  expect(panel('checking')).toContain('disabled="">Check for updates');
  expect(panel('unsupported')).not.toContain('Check for updates');
});

it('discloses install behavior and separates download, progress and restart', () => {
  const available = panel('available');
  expect(available).toContain('class="update-notice"');
  expect(available).toContain('Docamole 3.1.0 is available.');
  expect(available).toContain('when you quit Docamole');
  expect(available).toContain('If you use MCP');
  expect(available).toContain('>Download update</button>');
  expect(available).not.toContain('>Restart and update</button>');
  const downloading = panel('downloading', { platform: 'windows', percent: 42 });
  expect(downloading).not.toContain('when you quit Docamole');
  expect(downloading).toContain('If you use MCP');
  expect(downloading).toContain('<progress');
  expect(downloading).toContain('value="42"');
  expect(downloading).not.toContain('>Download update</button>');
  expect(panel('ready')).toContain('class="primary">Restart and update');
  const rendering = panel('ready', {}, true);
  expect(rendering).toContain('disabled="">Restart and update');
  expect(rendering).toContain('Wait for the current operation');
  const connected = panel('ready', { error: 'mcp' });
  expect(connected).toContain('role="alert">Quit the assistants');
  expect(connected).toContain('class="primary">Restart and update');
});

it('keeps network errors in the dialog and offers a manual fallback on installation failure', () => {
  const offline = panel('error', { error: 'check' });
  expect(offline).not.toContain('update-notice');
  expect(offline).toContain('Check your connection');
  expect(offline).toContain('Check for updates');
  expect(panel('error', { error: 'download' })).toContain('download or verify');
  for (const error of ['location', 'install'] as const) {
    const markup = panel('error', { error });
    expect(markup).toContain('Open release on GitHub');
    expect(markup).not.toContain('href=');
  }
});
