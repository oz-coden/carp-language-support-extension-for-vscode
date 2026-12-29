import { execFile } from 'node:child_process';
import * as path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export interface CompilerIssue {
  file: string;
  line: number;
  column: number;
  message: string;
}

export function parseOutput(output: string): CompilerIssue[] {
  const issues: CompilerIssue[] = [];
  const lines = stripVTControlCharacters(output).split(/\r?\n/);
  for (const line of new Set(lines)) {
    // A drive letter and spaces are both valid in the file portion.
    const match = /^(.+?):(\d+):(\d+):?\s+(.+)$/.exec(line);
    if (match) {
      issues.push({ file: match[1], line: Math.max(1, Number(match[2])),
        column: Math.max(1, Number(match[3])), message: match[4] });
    }
  }
  return issues;
}

export function matchesFile(reported: string, target: string, cwd: string) {
  return reported === path.basename(target) || path.relative(target, path.resolve(cwd, reported)) === '';
}

export function checkFile(executable: string, file: string, cwd: string, signal: AbortSignal, postload?: string) {
  return new Promise<{ output: string; issues: CompilerIssue[]; failure?: string }>((resolve) => {
    // Carp can exit successfully even on a type error. Always inspect both streams.
    const args = ['--check', '--no-profile'];
    if (postload) args.push('--eval-postload', postload);
    args.push(file);
    const child = execFile(executable, args, {
      cwd, signal, windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024,
      encoding: 'utf8', shell: false,
    }, (error, stdout, stderr) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      resolve({ output, issues: parseOutput(output), failure: error?.message });
    });
    child.stdin?.end();
  });
}
