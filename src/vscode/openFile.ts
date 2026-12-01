import * as vscode from 'vscode';

import { readOnlyDocUri } from './content/readOnlyDocs';
import { notify } from './notices';

/** Open a real file in its native editor; a missing file is reported by path and never created. */
export async function openFile(file: string, what: string): Promise<void> {
  const uri = vscode.Uri.file(file);
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    notify('file.notFound', { what, file });
    return;
  }
  await vscode.commands.executeCommand('vscode.open', uri);
}

/** A file the built-in Markdown preview can render. */
export function isMarkdownFile(file: string): boolean {
  return /\.(md|markdown)$/i.test(file);
}

/**
 * Open a real file for reading: a Markdown file in the built-in preview, replacing the editor tab, any other file in
 * its native editor. A preview that cannot open (the Markdown extension is disabled) falls back to the editor.
 */
export async function openForReading(file: string, what: string): Promise<void> {
  if (!isMarkdownFile(file)) {
    await openFile(file, what);
    return;
  }
  const uri = vscode.Uri.file(file);
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    notify('file.notFound', { what, file });
    return;
  }
  try {
    await vscode.commands.executeCommand('markdown.showPreview', uri);
  } catch {
    await vscode.commands.executeCommand('vscode.open', uri);
  }
}

/** Open a real file as a read-only document; a missing file is reported by path and never created. */
export async function openReadOnly(file: string, what: string): Promise<void> {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(file));
  } catch {
    notify('file.notFound', { what, file });
    return;
  }
  const document = await vscode.workspace.openTextDocument(readOnlyDocUri(file));
  await vscode.window.showTextDocument(document, { preview: false });
}
