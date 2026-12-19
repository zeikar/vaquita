// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { sendCompositionOnBlur } from './composition-blur';

const tick = () => new Promise((r) => setTimeout(r, 5));

// A real xterm, as the bug is in how its composition helper and its blur
// handler meet. happy-dom does not cancel a composition when the textarea is
// emptied, so each test fires the compositionend that WKWebView does.
function setup(fix = true) {
	const element = document.createElement('div');
	document.body.append(element);
	const term = new Terminal();
	term.open(element);
	const sent: string[] = [];
	term.onData((d) => sent.push(d));
	const textarea = term.textarea!;
	const off = fix ? sendCompositionOnBlur(term.element!, textarea, (text) => term.input(text, true)) : () => {};
	textarea.focus();
	// Earlier input stays in the textarea until it loses focus.
	textarea.value = 'ab';
	const compose = (syllable: string) => {
		textarea.dispatchEvent(new CompositionEvent('compositionstart'));
		textarea.value += syllable;
		textarea.dispatchEvent(new CompositionEvent('compositionupdate', { data: syllable }));
	};
	const end = (data: string) => textarea.dispatchEvent(new CompositionEvent('compositionend', { data }));
	const blur = () => textarea.dispatchEvent(new FocusEvent('blur'));
	cleanups.push(() => {
		off();
		term.dispose();
		element.remove();
	});
	return { sent, compose, end, blur };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const c of cleanups.splice(0)) c();
});

describe('sendCompositionOnBlur', () => {
	it('sends the syllable being composed when the window loses focus', async () => {
		for (const fix of [false, true]) {
			const t = setup(fix);
			t.compose('한');
			await tick();
			// The order recorded in the released app: blur, then the cancelled
			// composition ends with no text.
			t.blur();
			t.end('');
			await tick();
			expect(t.sent).toEqual(fix ? ['한'] : []);
		}
	});

	it('sends a composition that ended just before the blur once', async () => {
		for (const fix of [false, true]) {
			const t = setup(fix);
			t.compose('한');
			await tick();
			t.end('한');
			t.blur();
			await tick();
			expect(t.sent).toEqual(fix ? ['한'] : []);
		}
	});

	it('leaves a composition xterm has already sent alone', async () => {
		const t = setup();
		t.compose('한');
		await tick();
		t.end('한');
		await tick();
		t.blur();
		await tick();
		expect(t.sent).toEqual(['한']);
	});

	it('sends nothing on a blur with no composition', async () => {
		const t = setup();
		t.blur();
		await tick();
		expect(t.sent).toEqual([]);
	});
});
