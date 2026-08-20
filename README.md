# dsh-plugin-file-preview

A [DeepSeek Harness](https://github.com/anywhere-labs/deepseek-harness) plugin that lists the files your agent created or modified in the **right-hand details column** and previews them inline — images, PDFs, text/code, HTML and Excel tables.

## Features

- **Right-panel file list** — shows produced files of the current session (history included, via the built-in `deliverables` location data).
- **Inline preview** — click a file to preview:
  - images (`png/jpg/jpeg/gif/webp/svg/...`)
  - PDF (iframe via blob URL)
  - text & code
  - HTML (sandboxed iframe)
  - Excel (`xlsx/xls` parsed into an HTML table via `read-excel-file`)
- **Reveal in folder** — open the file's folder in Finder/Explorer/file manager.
- **Ghost-file filtering** — tool-recorded paths that no longer exist on disk are hidden (relative paths are cross-checked against a directory scan).
- **Path safety** — the Node side only serves files inside the session working directory (relative paths) or inside your home directory (absolute paths); traversal attempts are rejected.

## Install

### Via the plugin gateway (DSH Desktop)

~~~sh
dsh-plugin add dsh-plugin-file-preview
~~~

### Manually

Add to your profile's package.json:

~~~json
{
  "dependencies": { "dsh-plugin-file-preview": "^1.0.0" },
  "dsh": { "profile": { "bundles": ["...", "dsh-plugin-file-preview"] } }
}
~~~

Then restart DSH Desktop. A **📂 文件** button appears in the input dock; click it to open the produced-files panel on the right.

## How it works

```
Client (browser)                    Node side (Host, webServer)
  details panel (slot 'details')     GET /dsh-file-preview/read
  · list produced files              GET /dsh-file-preview/list
  · inline preview                   GET /dsh-file-preview/reveal
  · reveal-in-folder button
```

- **Client** (`lib/client.js`) registers into the `details` slot (the layout's right column) and reads produced-file paths from the conversation timeline's location data (published by the built-in `deliverables` definition), plus a directory scan of the session working directory.
- **Node** (`lib/index.js`) registers three routes on the `webServer` service:
  - `/dsh-file-preview/list` — scans the working directory (recent files, noise dirs excluded).
  - `/dsh-file-preview/read` — streams file content with the right MIME type; `.xlsx`/`.xls` are parsed into an HTML table.
  - `/dsh-file-preview/reveal` — opens the file's folder in the system file manager.

## Security notes

- Relative paths are resolved against the session working directory and must stay inside it.
- Absolute paths are allowed only under the user's home directory.
- `..` traversal, Windows drive letters and leading `/` (for the cwd-relative mode) are rejected.

## Development

~~~sh
git clone https://github.com/<your-github-name>/dsh-plugin-file-preview
cd dsh-plugin-file-preview
node --check lib/index.js && node --check lib/client.js
~~~

To try it locally, link the package into your profile and add it to `dsh.profile.bundles`.

## License

MIT
