// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { sendCompositionOnBlur } from './composition-blur';

const tick = () => new Promise((r) => setTimeout(r, 5));

// happy-dom's CompositionEvent drops data.
function composition(type: string, data: string): CompositionEvent {
	return Object.assign(new CompositionEvent(type), { data }) as CompositionEvent;
}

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
		textarea.dispatchEvent(composition('compositionupdate', syllable));
	};
	const end = (data: string) => textarea.dispatchEvent(composition('compositionend', data));
	const blur = () => textarea.dispatchEvent(new FocusEvent('blur'));
	cleanups.push(() => {
		off();
		term.dispose();
		element.remove();
	});
	return { sent, textarea, compose, end, blur };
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

	it('does not type output that xterm put in the textarea', async () => {
		const t = setup();
		t.compose('한');
		await tick();
		// xterm fills the textarea with the selection on a right click.
		t.textarea.value = 'rm -rf /tmp/repo';
		t.blur();
		t.end('');
		await tick();
		expect(t.sent).toEqual([]);
	});

	it('sends a syllable that a key already ended once', async () => {
		const t = setup();
		t.compose('한');
		await tick();
		t.end('한');
		t.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', keyCode: 37, bubbles: true }));
		t.blur();
		await tick();
		expect(t.sent.filter((d) => d === '한')).toEqual(['한']);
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
