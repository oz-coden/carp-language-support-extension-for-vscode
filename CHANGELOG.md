# Changelog

## 0.2.0

- Find references and rename user-defined symbols across Carp files, including unsaved edits. Check for collisions and changes in scope before renaming.
- Compare macro expansions and typed expansions with the original call in read-only editors.
- Inspect expression types and show inferred types in hovers and inline. Discard stale results after edits and allow inline hints to be disabled independently.
- Run compiler queries only on request in a trusted workspace with a saved file.

## 0.1.1

- Resolve nested module references, loop bindings and pattern variables within their scopes.
- Preserve later name segments during completion. Show all applicable Core imports and group variadic arguments in signature help.
- Cache workspace definitions, track external changes and prefer unsaved buffers.
- Reduce the work needed for live delimiter checks and prevent cascading errors for missing inner brackets.

## 0.1.0

- Add an offline English and Japanese Core catalog, API search, completion, hover, signature help and read-only reference documents.
- Add document symbols and go-to-definition for local bindings, modules and workspace declarations.
- Handle reader macros, character literals, patterns, raw strings and comments in syntax analysis and indentation.
- Add live delimiter checks, manual compiler diagnostics and trusted REPL commands.
- Localize the command palette and settings for English and Japanese.

## 0.0.1

- Initial Carp language support, snippets and formatting.
