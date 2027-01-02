// The image a terminal link names shows beside the pointer while ⌘ is held on
// the link, with its path in the tooltip's place, inside the terminal and off
// the link's row; it goes when ⌘ is let go or the pointer leaves, and stays
// while its row is drawn again. On a path over two rows it moves with the
// pointer. An image written again shows as it is now. A text file, a missing
// one and a web link show none. A ⌘-click still opens the image's tab, and
// nothing of the preview is left on the way back.
// node checks/peek.mjs <dir>, after run.sh up <dir>; see check.sh.
import fs from 'node:fs';
import path from 'node:path';
import { bridgeLog, openApp, recorder, sleep, until } from './lib.mjs';

const dir = process.argv[2];
if (!dir) {
	console.error('usage: node checks/peek.mjs <dir>');
	process.exit(2);
}
const { say, step, shot, finish } = recorder(path.join(dir, 'shots'));
const bridge = bridgeLog(dir);
const repo = fs.realpathSync(path.join(dir, 'repo'));
// Outside the repo, as an agent's screenshots are.
const shots = path.join(fs.realpathSync(dir), 'pictures');
fs.mkdirSync(shots);
const icon = new URL('../../../app/src-tauri/icons/32x32.png', import.meta.url);
const svg = (w, h, fill) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${fill}"/></svg>`;
fs.writeFileSync(path.join(shots, 'wide.svg'), svg(2400, 1200, 'teal'));
fs.writeFileSync(path.join(shots, 'tall.svg'), svg(300, 3000, 'purple'));
fs.writeFileSync(path.join(shots, 'dot.svg'), svg(8, 8, 'orange'));
fs.copyFileSync(path.join(repo, 'logo.png'), path.join(shots, 'again.png'));

const { browser, page } = await openApp({ width: 1440, height: 900 });
// Without WebGL2 xterm draws with its DOM renderer, whose rows can be read.
await page.addInitScript(() => {
	const get = HTMLCanvasElement.prototype.getContext;
	HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
		return type === 'webgl2' ? null : get.call(this, type, ...rest);
	};
});
await page.reload();

const row = page.locator('main > aside:not(.files) li > button.row', { hasText: 'repo shell' });
const terminalFocused = () => page.evaluate(() => !!document.activeElement?.classList.contains('xterm-helper-textarea'));
const shownTerm = `[...document.querySelectorAll('.term')].find((t) => t.offsetParent !== null)`;
const title = () => page.evaluate(`${shownTerm}?.title ?? null`);
const type = async (line) => {
	await page.keyboard.type(line);
	await page.keyboard.press('Enter');
};
// The middle of the last row that is exactly `text`.
const middle = (text) =>
	page.evaluate((text) => {
		const term = [...document.querySelectorAll('.term')].find((t) => t.offsetParent !== null);
		const row = [...term.querySelectorAll('.xterm-rows > div')].findLast((r) => r.textContent.replace(/\u00a0/g, ' ').trimEnd() === text);
		if (!row) return null;
		const range = document.createRange();
		range.selectNodeContents(row);
		const r = range.getBoundingClientRect();
		return { x: r.x + Math.min(r.width, 60) / 2, y: r.y + r.height / 2, top: r.top, bottom: r.bottom };
	}, text);
// Prints text on a row of its own and rests the pointer on it.
async function hoverOutput(text, print = `echo ${text}`) {
	await type(print);
	const at = await until(() => middle(text), Boolean);
	if (!at) throw new Error(`no row ${text}`);
	await hoverAt(at);
	return at;
}
// From another row, where xterm drops what it knew of this one's links.
async function hoverAt(at) {
	await page.mouse.move(at.x, at.y + (at.y > 200 ? -40 : 40));
	await page.mouse.move(at.x, at.y, { steps: 2 });
}
// The preview as it shows: its box, its image's, its text, and the terminal's box.
const peek = () =>
	page.evaluate(() => {
		const box = document.querySelector('.image-peek');
		if (!box) return null;
		const r = (e) => {
			const { left, top, right, bottom, width, height } = e.getBoundingClientRect();
			return { left, top, right, bottom, width, height };
		};
		const img = box.querySelector('img');
		return { box: r(box), img: { ...r(img), natural: [img.naturalWidth, img.naturalHeight] }, text: box.textContent, term: r(box.parentElement) };
	});
const inside = (p) => p.box.left >= p.term.left - 0.5 && p.box.top >= p.term.top - 0.5 && p.box.right <= p.term.right + 0.5 && p.box.bottom <= p.term.bottom + 0.5;
const offRow = (p, at) => p.box.top >= at.bottom || p.box.bottom <= at.top;
const ratio = (p) => Math.abs(p.img.width / p.img.height - p.img.natural[0] / p.img.natural[1]) < 0.05 * (p.img.natural[0] / p.img.natural[1]);
const asked = (off) => bridge.since(off).filter((l) => l.startsWith('invoke peek_image'));
await row.waitFor({ timeout: 10000 });
await row.click();
await until(terminalFocused, Boolean);

await step('⌘ held on an image link shows the image', async () => {
	const file = path.join(shots, 'wide.svg');
	const off = bridge.offset();
	const at = await hoverOutput(file);
	const t = await until(title, Boolean, 3000);
	say('without ⌘ there is only the tooltip', t === file && (await peek()) === null && asked(off).length === 0, t);
	await page.keyboard.down('Meta');
	const p = await until(peek, Boolean, 3000);
	say('with ⌘ the image shows, outside the repo too', !!p, p);
	say('with its path, and no tooltip', p.text === file && (await title()) === '', p.text);
	say('inside the terminal, off the row, in its own shape', inside(p) && offRow(p, at) && ratio(p), p);
	await shot(page, '01-wide-below');
	await page.keyboard.up('Meta');
	const gone = await until(peek, (v) => v === null, 1000);
	say('letting ⌘ go closes it and brings the tooltip back', gone === null && (await title()) === file, gone);
});

await step('a row that is drawn again keeps it', async () => {
	const text = path.join(shots, 'dot.svg');
	// The path's row is written again every 60 ms, as an agent at work does.
	await type('clear');
	await type(`for i in $(seq 45); do printf '\\r${text}'; sleep 0.06; done; echo`);
	const at = await until(() => middle(text), Boolean);
	await hoverAt(at);
	await until(title, Boolean, 3000);
	await page.keyboard.down('Meta');
	const p = await until(peek, Boolean, 1500);
	say('it comes up while the row is written', !!p, p);
	const seen = [];
	for (let i = 0; i < 20; i++) {
		seen.push(!!(await peek()));
		await sleep(40);
	}
	say('and does not blink', seen.every(Boolean), seen);
	say('a tiny image keeps its size', p?.img.width === 8 && p?.img.height === 8, p?.img);
	await shot(page, '02-tiny');
	await page.keyboard.up('Meta');
	await sleep(1500);
});

await step('near the bottom it goes above, and shrinks to fit', async () => {
	await type('clear; for i in $(seq 80); do echo; done');
	const at = await hoverOutput(path.join(shots, 'tall.svg'));
	await page.keyboard.down('Meta');
	const p = await until(peek, Boolean, 3000);
	say('above the row, inside the terminal, in its own shape', p && p.box.bottom <= at.top && inside(p) && ratio(p), p);
	await shot(page, '03-tall-above');
	await page.mouse.move(at.x, at.y - 200, { steps: 3 });
	const gone = await until(peek, (v) => v === null, 1000);
	say('moving off the link closes it, ⌘ still down', gone === null, gone);
	await page.keyboard.up('Meta');
	await page.setViewportSize({ width: 1440, height: 420 });
	await sleep(500);
	const low = await until(() => middle(path.join(shots, 'tall.svg')), Boolean);
	await hoverAt(low);
	await page.keyboard.down('Meta');
	const q = await until(peek, Boolean, 3000);
	say('a short window shrinks it', q && inside(q) && offRow(q, low) && ratio(q), q);
	await shot(page, '04-short');
	await page.keyboard.up('Meta');
	await page.setViewportSize({ width: 1440, height: 900 });
	await sleep(500);
});

await step('on a path over two rows it stands by the pointer', async () => {
	const long = path.join(shots, `${'long-'.repeat(30)}name.svg`);
	fs.copyFileSync(path.join(shots, 'wide.svg'), long);
	await type('clear');
	await type(`echo ${long}`);
	// The last row that ends in the name is the output's second one.
	const end = () =>
		page.evaluate(() => {
			const term = [...document.querySelectorAll('.term')].find((t) => t.offsetParent !== null);
			const row = [...term.querySelectorAll('.xterm-rows > div')].findLast((r) => r.textContent.trimEnd().endsWith('name.svg'));
			if (!row) return null;
			const r = row.getBoundingClientRect();
			return { x: r.left + 20, top: r.top, bottom: r.bottom, y: r.top + r.height / 2, height: r.height };
		});
	await sleep(300);
	const low = await until(end, Boolean);
	await hoverAt({ x: low.x + 300, y: low.y - low.height });
	await page.keyboard.down('Meta');
	const p = await until(peek, Boolean, 3000);
	say('it shows from the first row', p && Math.abs(p.box.left - (low.x + 300)) < 1 && p.box.top >= low.top, p);
	await page.mouse.move(low.x, low.y);
	const q = await until(peek, (v) => v && v.box.top >= low.bottom, 1000);
	say('and moves off the second row with the pointer', q && offRow(q, low) && Math.abs(q.box.left - low.x) < 1, q);
	await page.keyboard.up('Meta');
	// Too long a path for the box's width, in a window with room on neither side.
	await page.setViewportSize({ width: 1440, height: 420 });
	await sleep(500);
	const mid = await until(end, Boolean);
	await hoverAt(mid);
	await page.keyboard.down('Meta');
	const s = await until(peek, Boolean, 3000);
	say('shrunk, it keeps its whole path inside the terminal', s && inside(s) && offRow(s, mid) && ratio(s), s);
	await shot(page, '05-long-path');
	await page.keyboard.up('Meta');
	await page.setViewportSize({ width: 1440, height: 900 });
	await sleep(500);
});

await step('an image written again shows as it is now', async () => {
	await type('clear');
	const file = path.join(shots, 'again.png');
	await hoverOutput(file);
	await page.keyboard.down('Meta');
	const before = await until(peek, Boolean, 3000);
	await page.keyboard.up('Meta');
	fs.copyFileSync(icon, file);
	await page.keyboard.down('Meta');
	const after = await until(peek, Boolean, 3000);
	say('the second time it is the new one', before?.img.natural[0] === 1024 && after?.img.natural[0] === 32, [before?.img.natural, after?.img.natural]);
	await page.keyboard.up('Meta');
});

await step('what is no image shows nothing', async () => {
	await type('clear');
	for (const text of ['docs/guide.md', 'docs/missing.png', 'https://example.com/a.png']) {
		const off = bridge.offset();
		await hoverOutput(text);
		await page.keyboard.down('Meta');
		await sleep(700);
		say(`${text} shows none`, (await peek()) === null, asked(off));
		// The app was asked, so the pointer was on the link.
		if (text === 'docs/guide.md') say('though the app was asked about it', asked(off).length === 1, asked(off));
		await page.keyboard.up('Meta');
	}
});

await step('a ⌘-click opens the tab, and the way back is clean', async () => {
	await type('clear');
	const file = path.join(repo, 'logo.png');
	const at = await hoverOutput(file);
	await page.keyboard.down('Meta');
	await until(peek, Boolean, 3000);
	await page.mouse.down();
	await page.mouse.up();
	const opened = await until(() => page.locator('.file img').count(), Boolean, 5000);
	await page.keyboard.up('Meta');
	say('the tab shows the image and the preview is gone', opened === 1 && (await peek()) === null, opened);
	await row.click();
	await until(terminalFocused, Boolean);
	await page.keyboard.down('Meta');
	await sleep(700);
	say('⌘ with the pointer on the sidebar shows none', (await peek()) === null, await peek());
	await page.keyboard.up('Meta');
	await hoverAt(at);
	await page.keyboard.down('Meta');
	const again = await until(peek, Boolean, 3000);
	say('back on the link it shows again', !!again, again?.text);
	await page.keyboard.up('Meta');
});

await browser.close();
process.exit(finish() ? 1 : 0);
