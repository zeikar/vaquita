// Text selected in a terminal with the mouse is copied once the button is let
// go: a drag, the same drag again after typing cleared it, a double click and a
// Shift+click that extends; not a plain click, a right click, Select All or a
// double click on blanks. With a program
// that tracks the mouse, a plain drag copies nothing and an Option-drag copies,
// and a ⌘-click afterwards does not copy that selection again.
// node checks/copy.mjs <dir>, after run.sh up <dir>; see check.sh.
import path from 'node:path';
import { openApp, recorder, sleep, until } from './lib.mjs';

const dir = process.argv[2];
if (!dir) {
	console.error('usage: node checks/copy.mjs <dir>');
	process.exit(2);
}
const { say, step, shot, finish } = recorder(path.join(dir, 'shots'));

const { browser, page } = await openApp({ width: 1440, height: 900 });
// Without WebGL2 xterm draws with its DOM renderer, whose rows can be read.
await page.addInitScript(() => {
	const get = HTMLCanvasElement.prototype.getContext;
	HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
		return type === 'webgl2' ? null : get.call(this, type, ...rest);
	};
});
await page.reload();

const terminalFocused = () => page.evaluate(() => !!document.activeElement?.classList.contains('xterm-helper-textarea'));
const type = async (line) => {
	await page.keyboard.type(line);
	await page.keyboard.press('Enter');
};
const copies = () => page.evaluate(() => window.__vqLog.filter((l) => l.cmd === 'plugin:clipboard-manager|write_text').map((l) => l.args.text));
// What fn copied, waiting for a first copy when one is expected.
async function copied(fn, expected = true) {
	const before = (await copies()).length;
	await fn();
	if (expected) await until(copies, (c) => c.length > before, 3000);
	await sleep(300);
	return (await copies()).slice(before);
}
// The last row that is exactly `text` (an echo's output, not the typed command):
// its left edge, its middle and a cell's width.
const row = (text) =>
	until(
		() =>
			page.evaluate((text) => {
				const term = [...document.querySelectorAll('.term')].find((t) => t.offsetParent !== null);
				const el = [...term.querySelectorAll('.xterm-rows > div')].findLast((r) => r.textContent.replace(/ /g, ' ').trimEnd() === text);
				if (!el) return null;
				const range = document.createRange();
				range.selectNodeContents(el);
				const r = range.getBoundingClientRect();
				return { x: r.x, y: r.y + r.height / 2, cell: r.width / el.textContent.length };
			}, text),
		Boolean,
	);
// Drags over columns from..to of a row, to the right.
async function drag(r, from, to) {
	await page.mouse.move(r.x + r.cell * (from + 0.1), r.y);
	await page.mouse.down();
	await page.mouse.move(r.x + r.cell * (to - 0.1), r.y, { steps: 5 });
	await page.mouse.up();
}
const is = (got, ...want) => JSON.stringify(got) === JSON.stringify(want);

const session = page.locator('main > aside:not(.files) li > button.row', { hasText: 'repo shell' });
await session.waitFor({ timeout: 10000 });
await session.click();
await until(terminalFocused, Boolean);

await step('in a shell', async () => {
	await type('echo alpha beta gamma');
	const r = await row('alpha beta gamma');
	const first = await copied(() => drag(r, 6, 10));
	say('a drag copies what it selected', is(first, 'beta'), first);
	const said = await until(() => page.locator('footer .report').textContent({ timeout: 1000 }).catch(() => null), Boolean);
	say('the status line says so', said === 'copied 4 characters', said);
	await shot(page, '01-drag');
	await page.keyboard.type(' ');
	const again = await copied(() => drag(r, 6, 10));
	say('the same drag copies again after typing cleared it', is(again, 'beta'), again);
	const click = await copied(() => page.mouse.click(r.x + r.cell * 2.5, r.y), false);
	say('a click copies nothing', is(click), click);
	await sleep(600);
	const word = await copied(() => page.mouse.dblclick(r.x + r.cell * 12.5, r.y));
	say('a double click copies the word', is(word.slice(-1), 'gamma'), word);
	await sleep(600);
	const right = await copied(() => page.mouse.click(r.x + r.cell * 2.5, r.y, { button: 'right' }), false);
	say('a right click copies nothing', is(right), right);
	await page.keyboard.press('Escape');
	await drag(r, 0, 5);
	await sleep(600);
	const extended = await copied(async () => {
		await page.keyboard.down('Shift');
		await page.mouse.click(r.x + r.cell * 9.9, r.y);
		await page.keyboard.up('Shift');
	});
	say('a Shift+click copies the selection it extends', is(extended, 'alpha beta'), extended);
	await page.keyboard.press('Meta+a');
	const all = await copied(async () => {
		await page.keyboard.down('Shift');
		await page.mouse.click(r.x + r.cell * 9.9, r.y);
		await page.keyboard.up('Shift');
	}, false);
	say('⌘A, then a Shift+click, copies nothing', is(all), all);
	await sleep(600);
	const blank = await copied(() => page.mouse.dblclick(r.x + r.cell * 40.5, r.y), false);
	say('a double click on blanks copies nothing', is(blank), blank);
});

await step('in a program that tracks the mouse', async () => {
	await page.keyboard.press('Control+c');
	await type("clear; printf '\\033[?1002h\\033[?1006hone two three\\n'; cat >/dev/null");
	const r = await row('one two three');
	const plain = await copied(() => drag(r, 4, 7), false);
	say('a plain drag copies nothing', is(plain), plain);
	const option = await copied(async () => {
		await page.keyboard.down('Alt');
		await drag(r, 4, 7);
		await page.keyboard.up('Alt');
	});
	say('an Option-drag copies what it selected', is(option, 'two'), option);
	const command = await copied(async () => {
		await page.keyboard.down('Meta');
		await page.mouse.click(r.x + r.cell * 10.5, r.y);
		await page.keyboard.up('Meta');
	}, false);
	say('a ⌘-click afterwards copies nothing', is(command), command);
	await page.keyboard.press('Control+c');
	await type("printf '\\033[?1002l\\033[?1006l'");
});

await browser.close();
process.exit(finish() ? 1 : 0);
