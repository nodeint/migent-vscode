import * as vscode from 'vscode';

import { text } from '../../text';
import type { LogChannels } from '../log/channels';
import { type CommandHost, resolve } from './sessionCommands';

/** Open the log channel of a session. */
export function registerTimelineCommands(host: CommandHost, logs: LogChannels): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('migent.session.showLog', async (arg: unknown) => {
      const resolved = await resolve(host, arg, text('prompts.logWhich'));
      if (resolved === undefined) return;
      logs.show(resolved.context.key, resolved.snapshot);
    }),
  ];
}
