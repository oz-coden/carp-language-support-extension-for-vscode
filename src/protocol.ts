import type { Range } from 'vscode-languageserver/node';
import type { InspectionKind, QueryError } from './inspection';

export const commands = {
  'carp.server.checkFile': 'check',
  'carp.server.inferTypes': 'types',
  'carp.server.showType': 'expression',
  'carp.server.expandMacro': 'expand',
  'carp.server.expandCompiled': 'compiled',
  'carp.server.clearTypes': 'clear',
} as const;
export type Action = InspectionKind | 'check' | 'clear';

export interface InspectParams {
  uri: string;
  version?: number;
  range?: Range;
}

export type Report = {
  status: 'ok' | 'cancelled' | 'failed' | 'diagnostics' | 'unsaved' | 'unavailable' | QueryError;
  value?: string;
  expression?: string;
  output?: string;
};
