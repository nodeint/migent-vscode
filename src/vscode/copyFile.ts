import { execFile } from 'node:child_process';
import path from 'node:path';

import * as vscode from 'vscode';

import { text } from '../text';
import { notify } from './notices';

const COPY_TIMEOUT_MS = 10_000;
const STATUS_MESSAGE_MS = 2000;

interface ClipboardCommand {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

/** The OS command that puts a file or folder on the system clipboard, as Ctrl+C does in a file manager. */
function clipboardCommand(file: string): ClipboardCommand | undefined {
  if (process.platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -LiteralPath $env:MIGENT_COPY_FILE'],
      env: { ...process.env, MIGENT_COPY_FILE: file },
    };
  }
  if (process.platform === 'darwin') {
    return {
      command: 'osascript',
      args: ['-e', 'on run argv', '-e', 'set the clipboard to (POSIX file (item 1 of argv))', '-e', 'end run', file],
    };
  }
  return undefined;
}

/** Copy a file or folder to the system clipboard so it can be pasted in a file manager. Failures are reported. */
export async function copyFileToClipboard(file: string): Promise<void> {
  const spec = clipboardCommand(file);
  if (spec === undefined) {
    notify('file.copyUnsupported');
    return;
  }
  const failure = await new Promise<string | undefined>((resolve) => {
    const options = { env: spec.env, timeout: COPY_TIMEOUT_MS, windowsHide: true };
    execFile(spec.command, spec.args, options, (error, _out, stderr) => {
      resolve(error === null ? undefined : stderr.trim() || error.message);
    });
  });
  if (failure !== undefined) {
    notify('file.copyFailed', { detail: failure });
    return;
  }
  vscode.window.setStatusBarMessage(text('prompts.copiedFile', { name: path.basename(file) }), STATUS_MESSAGE_MS);
}
