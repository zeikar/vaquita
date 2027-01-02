// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { peekImage } from './files';

// Answers peek_image as the app does, and makes URLs as Tauri does.
function app(answer: string | null) {
	const invoke = vi.fn(async (_cmd: string, _args: unknown) => answer);
	vi.stubGlobal('__TAURI_INTERNALS__', { invoke, convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}` });
	return invoke;
}
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('peekImage', () => {
	it('gives the judged file a URL of its own each time, its path as it was', async () => {
		vi.useFakeTimers({ now: 1000 });
		const invoke = app('/tmp/repo/a b?#%.png');
		const first = await peekImage('~/a.png', '');
		expect(invoke.mock.calls[0].slice(0, 2)).toEqual(['peek_image', { path: '~/a.png', host: '' }]);
		expect(first).toBe('asset://localhost/%2Ftmp%2Frepo%2Fa%20b%3F%23%25.png?at=1000');
		vi.setSystemTime(2000);
		expect(await peekImage('~/a.png', '')).not.toBe(first);
	});

	it('gives nothing for what is no image', async () => {
		app(null);
		expect(await peekImage('/tmp/repo/a.ts', '')).toBeUndefined();
	});
});
