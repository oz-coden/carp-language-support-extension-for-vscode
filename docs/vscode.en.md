# Writing Carp in VS Code

[Overview](../README.md) · [日本語](vscode.ja.md) · [Other editors](../SERVER.md#english-setup) · [Carp](https://github.com/carp-lang/Carp)

## Install the extension

1. Open the Extensions view in VS Code 1.96 or later.
2. Choose **… → Install from VSIX…** and select `carp-<version>.vsix`. If you have a source checkout, [build the VSIX](../DEVELOPMENT.md) first.
3. Open a project folder and create `hello.carp`. Check that the language mode in the status bar is **Carp**.

The extension is listed as **Carp Language Support** with the ID `oz-coden.carp`. It starts its bundled language server automatically. You can use the installed extension without a separate Node.js installation.

## Try the editor

```carp
(defn count-items [items]
  (Array.length &items))

(defn main []
  (println* (count-items [10 20 30])))
```

| Action | Result |
| --- | --- |
| Trigger completion after `Array.` | Browse members such as `length`. |
| Hover over `Array.length` | See its type, usage and description. |
| Press F12 on `Array.length` | Open a read-only tab with English and Japanese reference text. |
| Press F12 on the call to `count-items` | Jump to the function definition. |
| Press Shift+F12 or F2 on `count-items` | List references or rename the function and its calls. |

To look up a function without knowing its name, open **Carp: Search Core API** from the Command Palette. Search descriptions in the selected documentation language, for example `length of the array` in English, or enter part of a type.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| `carp.documentationLanguage` | `auto` | Set `ja` or `en` to override the default. Automatic mode uses Japanese on Japanese VS Code installations and English elsewhere. |
| `carp.inlayHints` | `true` | Set to `false` to keep inferred types in hovers only. |
| `carp.executablePath` | `carp` | Set the executable name on PATH or its absolute path in user settings. Omit arguments. |

Command names and syntax diagnostics follow the VS Code display language. Compiler messages retain their original language.

## Inspect types and macros

Install [Carp](https://github.com/carp-lang/Carp), configure `CARP_DIR` and make `carp` available on `PATH` in the environment that starts VS Code. The compiler can evaluate code while loading a file. Run it only in trusted projects. Opening or saving a document never starts the compiler.

Save this example as a separate `.carp` file.

```carp
(defn bump [x] (+ x 1))
(defmacro doubled [x] (list '+ x x))
(defn main [] (println* (doubled 21)))
```

Use the context menu or Command Palette. These results were verified with Carp 0.5.5.

| Command | Example |
| --- | --- |
| Carp: Check Saved File | Inspect diagnostics in **Problems** and compiler messages in **Output → Carp**. |
| Carp: Infer Types in Saved File | Look for `: Int` next to `x` and `→ Int` after the parameter list of `bump`. |
| Carp: Show Expression Type | Select `21` to see `Int`. |
| Carp: Clear Inferred Types | Remove inferred types from hovers and inline hints in this file. |
| Carp: Preview Macro Expansion | Place the cursor in `(doubled 21)` to compare it with `(+ 21 21)`. |
| Carp: Preview Typed Expansion | Compare the same expression with `(Int.+ 21 21)`. |

Editing or closing the file discards the results. Run inference again after changing dependencies. Queries for selected expressions run at the top level. If an expression depends on an enclosing parameter, infer types in the file and hover over the parameter. The server omits local types when it cannot identify the binding reliably.

## Use the REPL

**Carp: Start REPL** opens an integrated terminal. Select `(+ 2 3)` and run **Carp: Send Selection to REPL** to evaluate just that expression. The extension reuses a terminal for the same working directory and executable. Load your project or send a function definition first if the expression calls it.

## Troubleshooting

- **No inline types** — Save the document and run inference. Check `carp.inlayHints` and the editor’s inlay hint setting. Compiler versions with different output formats may not provide hints.
- **Multiple matches** — With both `(use String)` and `(use Array)`, the name `length` has multiple candidates. Qualify it as `String.length` or `Array.length`.
- **Rename refused** — Core entries, module names and type names are protected. Rename also stops on conflicts, changes in name resolution and [incomplete workspace searches](../SERVER.md#workspace-limits).

[Japanese guide to Carp](https://github.oz-coden.com/carp-language-documents-for-japanese/) · [Japanese Core API reference](https://github.oz-coden.com/carp-language-documents-for-japanese/api/core/index.html)
