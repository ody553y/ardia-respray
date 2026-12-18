// Builds plugin/ext/style/color-engine.js from Dark Reader's source at a pinned commit (MIT, https://github.com/darkreader/darkreader).
// Usage: npm install && node build.mjs   (needs git and network access to github.com)
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as esbuild from 'esbuild';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', '..', 'plugin', 'ext', 'style', 'color-engine.js');
const PROXY_OUT = join(HERE, '..', '..', 'plugin', 'ext', 'style', 'color-proxy.js');
const LICENSE_OUT = join(HERE, '..', '..', 'plugin', 'ext', 'style', 'color-engine.LICENSE.txt');
const TAG = 'v4.9.135';
const SHA = 'dbf2a1029131280d9dab21ed29f1dfdeb51a6cc7';
const REPO = 'https://github.com/darkreader/darkreader.git';
const SRC = join(HERE, '.cache', 'darkreader');

// Fetch the tag once and insist on the exact commit.
if (!existsSync(join(SRC, 'package.json'))) {
    rmSync(SRC, {recursive: true, force: true});
    mkdirSync(join(HERE, '.cache'), {recursive: true});
    execFileSync('git', ['clone', '--depth', '1', '--branch', TAG, REPO, SRC], {stdio: 'inherit'});
}
const head = execFileSync('git', ['-C', SRC, 'rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
if (head !== SHA) {
    throw new Error(`Dark Reader checkout is ${head}, expected ${SHA}. Delete tools/color-engine/.cache and rebuild.`);
}

// Replace one exact snippet in a source file. Fails loudly if the upstream text moved.
const patch = (text, from, to, file) => {
    const count = text.split(from).length - 1;
    if (count !== 1) throw new Error(`${file}: expected one match for the Respray patch, found ${count}`);
    return text.replace(from, to);
};
const PATCHES = {
    'src/inject/dynamic-theme/index.ts': [
        // A change of Respray's settings only recolours the registered colours (the cheap path), never a full DOM pass.
        ["        'sepia',\n    ];", "        'sepia',\n        'respray' as keyof Theme,\n    ];"],
    ],
    'src/inject/dynamic-theme/modify-css.ts': [
        // The page's backdrop stays the site's own: a background on <html> would stop <body>'s from covering the whole page,
        // and it would show below the first screen on sites whose body is one screen tall. entry.ts adds one where there is none.
        ["        lines.push('html {');\n        lines.push(`    background-color: ${modifyBackgroundColor({r: 255, g: 255, b: 255}, theme)} !important;`);\n        lines.push('}');\n", ''],
        ["isIFrame ? '' : 'html, body'", "''"],
    ],
    'src/inject/dynamic-theme/style-manager.ts': [
        // A destroyed manager must never render again: a queued update (fetch, rule load) would re-attach its sync style after removal.
        ['    let cancelAsyncOperations = false;\n', '    let cancelAsyncOperations = false;\n    let respraySettled = false;\n'],
        ['    function render(theme: Theme, ignoreImageAnalysis: string[]) {\n', '    function render(theme: Theme, ignoreImageAnalysis: string[]) {\n        if (respraySettled) {\n            return;\n        }\n'],
        ['    function destroy() {\n', '    function destroy() {\n        respraySettled = true;\n'],
        // Respray's own style sheet is not part of the page.
        ["        !element.classList.contains('darkreader') &&\n", "        !element.classList.contains('darkreader') &&\n        !element.closest('[data-respray-ui]') &&\n"],
    ],
    'src/inject/dynamic-theme/network.ts': [
        // Cross-origin text (CSS @import, linked sheets) goes through the fetch method set in entry.ts, which asks the background worker.
        ["import {generateUID} from '../../utils/uid';\n", "import {generateUID} from '../../utils/uid';\nimport {callFetchMethod} from '../../api/fetch';\n"],
        ["export async function bgFetch(request: FetchRequest): Promise<string> {\n", "export async function bgFetch(request: FetchRequest): Promise<string> {\n    if (request.responseType === 'text') {\n        return (await callFetchMethod(request.url)).text();\n    }\n"],
    ],
    'src/inject/dynamic-theme/inline-style.ts': [
        // Respray's own elements (the editor popover) keep their inline styles.
        ['export function overrideInlineStyle(element: HTMLElement, theme: Theme, ignoreInlineSelectors: string[], ignoreImageSelectors: string[]): void {\n',
            "export function overrideInlineStyle(element: HTMLElement, theme: Theme, ignoreInlineSelectors: string[], ignoreImageSelectors: string[]): void {\n    if (element.closest('[data-respray-ui]')) {\n        return;\n    }\n"],
    ],
    'src/inject/dynamic-theme/watch/style-position.ts': [
        // Respray starts the engine with immediateModify, so "DOM ready" can come before <body> exists (a fast reload reads the
        // saved respray before the body is parsed). Reading body.children then threw and stopped the engine halfway: style sheets
        // were recoloured, inline colours never were. Without a body, the scan waits for it (unless the engine stopped meanwhile).
        ['        forEach(document.body.children, (el) => {\n            if (el.shadowRoot && !observedRoots.has(el)) {\n                subscribeForShadowRootChanges(el);\n                deepObserve(el.shadowRoot);\n            }\n        });\n',
            "        const scanBody = () => forEach(document.body?.children ?? [], (el) => {\n            if (el.shadowRoot && !observedRoots.has(el)) {\n                subscribeForShadowRootChanges(el);\n                deepObserve(el.shadowRoot);\n            }\n        });\n        if (document.body) {\n            scanBody();\n        } else {\n            document.addEventListener('DOMContentLoaded', () => observers.length > 0 && scanBody(), {once: true});\n        }\n"],
    ],
};

const srcRoot = SRC;
const plugin = {
    name: 'respray',
    setup(build) {
        // Respray's colour mapping replaces Dark Reader's, keeping the same exports.
        build.onLoad({filter: /[\\/]inject[\\/]dynamic-theme[\\/]modify-colors\.ts$/}, (args) => ({
            contents: readFileSync(join(HERE, 'overlay', 'modify-colors.ts'), 'utf8'),
            loader: 'ts',
            resolveDir: dirname(args.path),
        }));
        build.onResolve({filter: /^@plus\//}, () => ({path: join(HERE, 'overlay', 'plus-stub.ts')}));
        build.onLoad({filter: /\.ts$/}, async (args) => {
            const rel = args.path.slice(srcRoot.length + 1).split('\\').join('/');
            const edits = PATCHES[rel];
            if (!edits) return undefined;
            let text = readFileSync(args.path, 'utf8');
            for (const [from, to] of edits) text = patch(text, from, to, rel);
            return {contents: text, loader: 'ts', resolveDir: dirname(args.path)};
        });
    },
};

// The entries live in the checkout's src/ so their imports resolve like Dark Reader's own.
copyFileSync(join(HERE, 'overlay', 'entry.ts'), join(SRC, 'src', 'respray-entry.ts'));
copyFileSync(join(HERE, 'overlay', 'proxy-entry.ts'), join(SRC, 'src', 'respray-proxy-entry.ts'));

const banner = (what) => [
    '/*!',
    ` * Respray ${what}, built from Dark Reader v4.9.135 (MIT, Copyright (c) Dark Reader Ltd.)`,
    ` * Source: ${REPO} at ${SHA}. Colour mapping replaced by Respray (tools/color-engine/overlay/modify-colors.ts).`,
    ' * Generated by tools/color-engine/build.mjs. Do not edit by hand. Licence: color-engine.LICENSE.txt next to this file.',
    ' */',
].join('\n');

const common = {
    bundle: true,
    format: 'iife',
    target: ['chrome120'],
    platform: 'browser',
    minify: false,
    legalComments: 'none',
    logLevel: 'warning',
    define: {
        __DEBUG__: 'false', __CHROMIUM_MV2__: 'false', __CHROMIUM_MV3__: 'true', __FIREFOX_MV2__: 'false',
        __THUNDERBIRD__: 'false', __TEST__: 'false', __PLUS__: 'false', __LOG__: 'false', __WATCH__: 'false', __PORT__: '0',
    },
    plugins: [plugin],
};
await esbuild.build({
    ...common,
    entryPoints: [join(SRC, 'src', 'respray-entry.ts')],
    outfile: OUT,
    banner: {js: banner('colour engine')},
});
await esbuild.build({
    ...common,
    entryPoints: [join(SRC, 'src', 'respray-proxy-entry.ts')],
    outfile: PROXY_OUT,
    banner: {js: banner('stylesheet proxy')},
});
copyFileSync(join(SRC, 'LICENSE'), LICENSE_OUT);
console.log(`wrote ${OUT} (${readFileSync(OUT).length} bytes) and ${PROXY_OUT} (${readFileSync(PROXY_OUT).length} bytes)`);
