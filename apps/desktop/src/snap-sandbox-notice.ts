import type {MessageBoxOptions} from 'electron';
import {mkdir, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {atomicWrite, boundedRead} from './project-files.js';

type SnapSandboxMode = 'connected' | 'disconnected';
type NoticeCatalog = Record<'title' | SnapSandboxMode | 'details' | 'continue', string>;

export async function showSnapSandboxNotice(
  userData: string, locales: string, language: 'de' | 'en', mode: SnapSandboxMode,
  show: (options: MessageBoxOptions) => Promise<unknown>,
): Promise<void> {
  const acknowledgement = join(userData, 'snap-sandbox-notice');
  const previous = await boundedRead(acknowledgement, 16).catch(() => undefined);
  if (previous?.toString('utf8') === mode) return;

  const catalog = JSON.parse(await readFile(join(locales, 'snap-' + language + '.json'), 'utf8')) as NoticeCatalog;
  await show({
    type: 'info',
    title: catalog.title,
    message: catalog[mode],
    detail: catalog.details,
    buttons: [catalog.continue],
    noLink: true,
  });
  try {
    await mkdir(userData, {recursive: true, mode: 0o700});
    await atomicWrite(acknowledgement, Buffer.from(mode));
  } catch {
    console.warn('Could not save the Snap sandbox notice acknowledgement.');
  }
}
