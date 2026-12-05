// A path in the terminal's output is a link only when it is on the disk: it
// shows its target on hover when it exists and nothing when it does not, a
// shell variable is a path only when its command assigns it and the expansion
// exists, the disk is asked once for a row and then not again for a while, and
// a web link beside a path still links, and a program's web link ends at a
// parenthesis it did not open. A bare file name links to the one file of that
// name in the repo, asked once for a row and then cached, and not when
// two files share it or only an ignored folder has it; the starting folder's
// own file counts with the repo's, an ignored one too. A ⌘-click on a path
// with :line:col opens the editor with the cursor there, also on a tab that
// is open already, a column past the line's end at its end. With a program that
// takes mouse clicks, a ⌘-click opens the link and does not reach the program,
// which still gets a plain click.
// node checks/links.mjs <dir>, after run.sh up <dir>; see check.sh.
import fs from 'node:fs';
import path from 'node:path';
import { bridgeLog, openApp, recorder, sleep, until } from './lib.mjs';

const dir = process.argv[2];
if (!dir) {
	console.error('usage: node checks/links.mjs <dir>');
	process.exit(2);
}
const { say, step, shot, finish } = recorder(path.join(dir, 'shots'));
const bridge = bridgeLog(dir);
// The session starts in the canonical path (the temp folder is a symlink on macOS).
const repo = fs.realpathSync(path.join(dir, 'repo'));

const { browser, page } = await openApp({ width: 1440, height: 900 });
// Without WebGL2 xterm draws with its DOM renderer, whose rows can be read.
await page.addInitScript(() => {
	const get = HTMLCanvasElement.prototype.getContext;
	HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
		return type === 'webgl2' ? null : get.call(this, type, ...rest);
	};
});
await page.reload();

const sidebar = page.locator('main > aside:not(.files)');
const terminalFocused = () => page.evaluate(() => !!document.activeElement?.classList.contains('xterm-helper-textarea'));
const shownTerm = `[...document.querySelectorAll('.term')].find((t) => t.offsetParent !== null)`;
const rowTexts = () =>
	page.evaluate(`(${shownTerm})?.querySelectorAll('.xterm-rows > div') ? [...${shownTerm}.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()) : []`);
// The last row that is exactly `text`: the echo's output, not the typed command
// (which has the prompt and the echo in front of it).
const outputRow = async (text) => {
	const rows = await rowTexts();
	return rows.lastIndexOf(text);
};
// Moves the mouse onto `text` in row `index`, the box from a DOM Range.
async function hover(index, text) {
	const box = await page.evaluate(
		({ index, text }) => {
			const term = [...document.querySelectorAll('.term')].find((t) => t.offsetParent !== null);
			const row = term.querySelectorAll('.xterm-rows > div')[index];
			const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
			// Text nodes are split by spans; find the one run holding `text`.
			const nodes = [];
			for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
			const whole = nodes.map((n) => n.data).join('').replace(/ /g, ' ');
			const at = whole.indexOf(text);
			if (at < 0) return null;
			const find = (offset) => {
				let left = offset;
				for (const n of nodes) {
					if (left < n.data.length) return [n, left];
					left -= n.data.length;
				}
			};
			const [a, ao] = find(at);
			const [b, bo] = find(at + text.length - 1);
			const range = document.createRange();
			range.setStart(a, ao);
			range.setEnd(b, bo + 1);
			const r = range.getBoundingClientRect();
			return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
		},
		{ index, text },
	);
	if (!box) throw new Error(`no ${text} in row ${index}`);
	// A jiggle: xterm only looks at real moves.
	await page.mouse.move(box.x - 2, box.y);
	await page.mouse.move(box.x, box.y, { steps: 2 });
}
// What the hover handler set on the terminal's container.
const title = () => page.evaluate(`${shownTerm}?.title ?? null`);
// Off the row, onto another one, so the next hover asks again.
async function leaveRow(index) {
	const rows = await rowTexts();
	await hover(index === 0 ? 1 : 0, rows[index === 0 ? 1 : 0] || ' ').catch(() => {});
	await page.mouse.move(700, 800);
	await sleep(150);
}
const type = async (line) => {
	await page.keyboard.type(line);
	await page.keyboard.press('Enter');
};
const calls = (off) => bridge.since(off).filter((l) => l.startsWith('invoke paths_exist'));
const nameCalls = (off) => bridge.since(off).filter((l) => l.startsWith('invoke find_names'));

await sidebar.locator('li > button.row', { hasText: 'repo shell' }).waitFor({ timeout: 10000 });
await sidebar.locator('li > button.row', { hasText: 'repo shell' }).click();
await until(terminalFocused, Boolean);

await step('an existing path links, a missing one does not', async () => {
	await type('echo docs/guide.md docs/missing.md');
	const out = 'docs/guide.md docs/missing.md';
	const i = await until(() => outputRow(out), (n) => n >= 0);
	say('the output row is there', i >= 0, i);
	await hover(i, 'docs/guide.md');
	const t = await until(title, Boolean, 3000);
	say('hovering the existing path shows its file', t === path.join(repo, 'docs/guide.md'), t);
	await shot(page, '01-existing');
	await leaveRow(i);
	await hover(i, 'docs/missing.md');
	await sleep(600);
	const m = await title();
	say('hovering the missing one shows nothing', m === '', m);
});

await step('a shell variable nothing assigns is no path', async () => {
	await type(`echo '"$S/battle_b_frames.png"'`);
	const out = '"$S/battle_b_frames.png"';
	const i = await until(() => outputRow(out), (n) => n >= 0);
	say('the output row is there', i >= 0, i);
	await hover(i, '$S/battle_b_frames.png');
	await sleep(600);
	const t = await title();
	say('hovering it shows nothing', t === '', t);
});

await step('a shell variable its command assigns links as its expansion', async () => {
	await type(`echo 'S=./docs && cat "$S/guide.md" "$S/missing.md"'`);
	const out = 'S=./docs && cat "$S/guide.md" "$S/missing.md"';
	const i = await until(() => outputRow(out), (n) => n >= 0);
	say('the output row is there', i >= 0, i);
	await hover(i, '$S/guide.md');
	const t = await until(title, Boolean, 3000);
	// Not path.join: the expansion keeps the ./ of the value, as the app hands it on.
	say('hovering it shows the expanded file', t === `${repo}/./docs/guide.md`, t);
	await shot(page, '02-variable');
	await leaveRow(i);
	await hover(i, '$S/missing.md');
	await sleep(600);
	const m = await title();
	say('hovering a missing expansion shows nothing', m === '', m);
});

// Paths of their own: the first step left docs/guide.md cached.
let row;
await step('one call per row, then the cache', async () => {
	const out = 'src/lib/util.ts src/lib/later.ts';
	await type('echo src/lib/util.ts src/lib/later.ts');
	await sleep(300);
	row = await outputRow(out);
	await leaveRow(row);
	const off = bridge.offset();
	await hover(row, 'src/lib/util.ts');
	await until(title, Boolean, 3000);
	const first = calls(off);
	say('the first hover of the row asks the disk once', first.length === 1, first);
	await leaveRow(row);
	const off2 = bridge.offset();
	await hover(row, 'src/lib/util.ts');
	await until(title, Boolean, 3000);
	await sleep(300);
	const again = calls(off2);
	say('coming back within 5 s asks nothing', again.length === 0, again);
});

await step('a file created later links', async () => {
	fs.writeFileSync(path.join(repo, 'src/lib/later.ts'), 'example\n');
	await sleep(6000);
	await leaveRow(row);
	await hover(row, 'src/lib/later.ts');
	const t = await until(title, Boolean, 3000);
	say('the file now shows', t === path.join(repo, 'src/lib/later.ts'), t);
});

await step('a web link beside a path still links', async () => {
	await type('echo https://example.com/a src/index.ts');
	const out = 'https://example.com/a src/index.ts';
	const i = await until(() => outputRow(out), (n) => n >= 0);
	await leaveRow(i);
	const off = bridge.offset();
	await hover(i, 'https://example.com/a');
	const t = await until(title, Boolean, 3000);
	await sleep(300);
	say('the URL shows as the title', t === 'https://example.com/a', t);
	const c = calls(off);
	say('the row asked the disk once', c.length === 1, c);
	await shot(page, '03-url-and-path');
});

await step("a program's web link ends at a parenthesis it did not open", async () => {
	// Marked as Claude Code marks an address in parentheses, the prose after it
	// included; ')에' is under that link alone, not the plain-text URL detector.
	const osc8 = (uri, text) => `\\033]8;;${uri}\\033\\\\${text}\\033]8;;\\033\\\\`;
	const out = 'live (https://example.com/b)에 up';
	await type(`printf 'live (${osc8('https://example.com/b)에', 'https://example.com/b)에')} up\\n'`);
	const i = await until(() => outputRow(out), (n) => n >= 0);
	await leaveRow(i);
	await hover(i, ')에');
	const t = await until(title, Boolean, 3000);
	say('the title is the address alone', t === 'https://example.com/b', t);
	const off = bridge.offset();
	await page.keyboard.down('Meta');
	await page.mouse.down();
	await page.mouse.up();
	await page.keyboard.up('Meta');
	const opened = await until(() => bridge.since(off).filter((l) => l.startsWith('invoke plugin:opener|open_url')), (l) => l.length > 0, 3000);
	say('a ⌘-click opens the address alone', opened?.length === 1 && opened[0].includes('"https://example.com/b"'), opened);

	// Not after a parenthesis, an unmatched ')' is the address's own, and so it
	// is under a label of the link's own.
	const own = 'file at https://example.com/a)b.pdf (download)';
	await type(`printf 'file at ${osc8('https://example.com/a)b.pdf', 'https://example.com/a)b.pdf')} (${osc8('https://example.com/a)b.pdf', 'download')})\\n'`);
	const j = await until(() => outputRow(own), (n) => n >= 0);
	await leaveRow(j);
	await hover(j, ')b.pdf');
	const u = await until(title, Boolean, 3000);
	say("a link that follows no '(' keeps its ')'", u === 'https://example.com/a)b.pdf', u);
	await leaveRow(j);
	await hover(j, 'download');
	const v = await until(title, Boolean, 3000);
	say("a link with a label keeps its ')'", v === 'https://example.com/a)b.pdf', v);

	// Wrapped: the '(' a dozen columns from the right edge, so the link goes on
	// in the next row, which xterm hands over by itself.
	await type(`printf "%$(( $(stty size | cut -d' ' -f2) - 12 ))s(" ''; printf '${osc8('https://example.com/c)에', 'https://example.com/c)에')} end\\n'`);
	const k = await until(async () => (await rowTexts()).findLastIndex((r) => r.endsWith(')에 end') && !r.includes('printf')), (n) => n >= 0);
	const rows = await rowTexts();
	say('the link wraps', k > 0 && rows[k - 1].includes('(https://') && !rows[k].includes('https'), [rows[k - 1], rows[k]]);
	await leaveRow(k);
	await hover(k, ')에');
	const w = await until(title, Boolean, 3000);
	say('its next row opens the address alone', w === 'https://example.com/c', w);
});

await step('a bare file name links to the one file in the repo that has it', async () => {
	// A twin of src/index.ts, untracked and not ignored, so git lists both.
	fs.writeFileSync(path.join(repo, 'docs/index.ts'), 'example\n');
	const out = 'util.ts:12 index.ts index.js';
	await type(`echo ${out}`);
	const i = await until(() => outputRow(out), (n) => n >= 0);
	say('the output row is there', i >= 0, i);
	await leaveRow(i);
	const off = bridge.offset();
	await hover(i, 'util.ts:12');
	const t = await until(title, Boolean, 3000);
	say('hovering the name shows the one file of that name', t === path.join(repo, 'src/lib/util.ts'), t);
	await sleep(300);
	const asked = nameCalls(off);
	say('the row asks for its names once', asked.length === 1, asked);
	say('and asks the disk nothing', calls(off).length === 0, calls(off));
	await shot(page, '04-name');
	await leaveRow(i);
	const off2 = bridge.offset();
	await hover(i, 'util.ts:12');
	await until(title, Boolean, 3000);
	await sleep(300);
	const again = nameCalls(off2);
	say('coming back at once asks nothing', again.length === 0, again);
	await leaveRow(i);
	await hover(i, 'index.ts');
	await sleep(600);
	const shared = await title();
	say('a name two files share shows nothing', shared === '', shared);
	await leaveRow(i);
	await hover(i, 'index.js');
	await sleep(600);
	const ignored = await title();
	say('a name only an ignored folder has shows nothing', ignored === '', ignored);
});

await step("the starting folder's own file counts with the repo's", async () => {
	const out = 'README.md .env';
	await type(`echo ${out}`);
	const i = await until(() => outputRow(out), (n) => n >= 0);
	say('the output row is there', i >= 0, i);
	await leaveRow(i);
	await hover(i, 'README.md');
	await sleep(600);
	const shared = await title();
	say('README.md, which src/lib has too, shows nothing', shared === '', shared);
	await leaveRow(i);
	await hover(i, '.env');
	const t = await until(title, Boolean, 3000);
	say('.env, ignored and only in the starting folder, shows its file', t === path.join(repo, '.env'), t);
});

// The shown editor's lines, top to bottom (Monaco does not keep its line
// elements in order), and whether it has the focus.
const editor = () =>
	page.evaluate(() => {
		const ed = document.querySelector('.file .text:not([hidden]) .monaco-editor');
		if (!ed) return null;
		const lines = [...ed.querySelectorAll('.view-lines .view-line')]
			.sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
			.map((l) => l.textContent.replace(/\u00a0/g, ' '));
		return { lines, focused: ed.contains(document.activeElement) };
	});
// Cmd+clicks `text` in row `index` once its link is up, then types a mark at
// the editor's cursor, which shows where the cursor went.
async function openAt(text, index, mark) {
	await leaveRow(index);
	await hover(index, text);
	const t = await until(title, Boolean, 3000);
	await page.keyboard.down('Meta');
	await page.mouse.down();
	await page.mouse.up();
	await page.keyboard.up('Meta');
	await until(editor, (e) => e?.focused && e.lines.length > 0, 15000);
	await page.keyboard.type(mark);
	return { title: t, lines: (await until(editor, (e) => e?.lines.join('\n').includes(mark), 3000))?.lines };
}

await step('a path with :line:col opens the editor there', async () => {
	fs.writeFileSync(path.join(repo, 'src/lib/lines.txt'), 'first\nsecond\nthird line\nfourth\n');
	const out = 'src/lib/lines.txt:3:2 src/lib/lines.txt:2:99';
	await type(`echo ${out}`);
	const i = await until(() => outputRow(out), (n) => n >= 0);
	say('the output row is there', i >= 0, i);
	const first = await openAt('src/lib/lines.txt:3:2', i, 'X');
	say('the hover shows the file without the line', first.title === path.join(repo, 'src/lib/lines.txt'), first.title);
	say('the cursor is on line 3, column 2', first.lines?.[2] === 'tXhird line', first.lines);
	await shot(page, '05-line-col');
	// Back to the terminal; the file's tab stays open, edited.
	await sidebar.locator('li > button.row', { hasText: 'repo shell' }).click();
	await until(terminalFocused, Boolean);
	const again = await openAt('src/lib/lines.txt:2:99', i, 'Y');
	say('on the open tab, a column past the end is the end of line 2', again.lines?.[1] === 'secondY', again.lines);
});

await step('a ⌘-click on a link does not reach a program that takes clicks', async () => {
	await sidebar.locator('li > button.row', { hasText: 'repo shell' }).click();
	await until(terminalFocused, Boolean);
	await type('clear');
	// The tty echoes each report the terminal sends, ESC as ^[.
	const out = 'docs/guide.md';
	await type(`printf '\\033[?1000h\\033[?1006h${out}\\n'; cat >/dev/null`);
	const i = await until(() => outputRow(out), (n) => n >= 0);
	say('the output row is there', i >= 0, i);
	const reports = async () => (await rowTexts()).join('\n').match(/\^\[\[<\d+;\d+;\d+[Mm]/g) ?? [];
	const tab = () => page.locator('.tabs', { hasText: 'guide.md' }).count();
	await leaveRow(i);
	await hover(i, out);
	const t = await until(title, Boolean, 3000);
	say('the path links', t === path.join(repo, out), t);
	await page.mouse.down();
	await page.mouse.up();
	const plain = await until(reports, (r) => r.length >= 2, 3000);
	say('a plain click is reported, down and up', plain.length === 2, plain);
	say('and opens nothing', (await tab()) === 0, await tab());
	await page.keyboard.down('Meta');
	await page.mouse.down();
	await page.mouse.up();
	await page.keyboard.up('Meta');
	const opened = await until(tab, Boolean, 10000);
	say('a ⌘-click opens the file', opened === 1, opened);
	await sidebar.locator('li > button.row', { hasText: 'repo shell' }).click();
	await until(terminalFocused, Boolean);
	// Echoed by the same tty, so after any report the click sent.
	await type('after-click');
	const echoed = await until(async () => (await rowTexts()).some((r) => r.endsWith('after-click')), Boolean);
	const after = await reports();
	say('and is not reported', echoed && after.length === plain.length, after);
	await page.keyboard.press('Control+c');
	await type(`printf '\\033[?1000l\\033[?1006l'`);
});

await browser.close();
process.exit(finish() ? 1 : 0);
