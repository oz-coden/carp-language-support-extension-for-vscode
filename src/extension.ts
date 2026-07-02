import * as vscode from 'vscode';
import { registerFormatter } from './formatter';
import { registerCompletion } from './completion';

export function activate(context: vscode.ExtensionContext) {
    console.log('Carp Language Support is running!');

    registerFormatter(context);
    registerCompletion(context);
}

export function deactivate() { }