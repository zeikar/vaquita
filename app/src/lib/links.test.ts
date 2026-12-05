import { describe, expect, it } from 'vitest';
import { openExternal, shownUrl, trimUrl } from './links';

function opened(uri: string): string[] {
	const got: string[] = [];
	openExternal(uri, () => {}, (u) => void got.push(u));
	return got;
}

describe('openExternal', () => {
	it('opens http, https and mailto', () => {
		expect(opened('http://example.com/a')).toEqual(['http://example.com/a']);
		expect(opened('https://example.com')).toEqual(['https://example.com']);
		expect(opened('mailto:a@example.com')).toEqual(['mailto:a@example.com']);
	});

	it('reports an opener that rejects', async () => {
		const errors: unknown[] = [];
		openExternal('https://example.com', (e) => errors.push(e), () => Promise.reject(new Error('no handler')));
		await new Promise((r) => setTimeout(r, 0));
		expect(errors).toHaveLength(1);
		expect((errors[0] as Error).message).toBe('no handler');
	});

	it('ignores other schemes and non-URLs', () => {
		for (const u of ['file:///etc/passwd', 'javascript:alert(1)', 'tel:123', 'ssh://host', 'not a url', '']) {
			expect(opened(u)).toEqual([]);
		}
	});
});

describe('trimUrl', () => {
	it('cuts an address at a parenthesis it did not open', () => {
		expect(trimUrl('https://example.com/)에')).toBe('https://example.com/');
		expect(trimUrl('https://example.com/a).')).toBe('https://example.com/a');
	});
	it('keeps parentheses the address opened, and letters of any script', () => {
		expect(trimUrl('https://en.wikipedia.org/wiki/Mercury_(planet)')).toBe('https://en.wikipedia.org/wiki/Mercury_(planet)');
		expect(trimUrl('https://en.wikipedia.org/wiki/Mercury_(planet))에')).toBe('https://en.wikipedia.org/wiki/Mercury_(planet)');
		expect(trimUrl('https://ko.wikipedia.org/wiki/바키타')).toBe('https://ko.wikipedia.org/wiki/바키타');
	});
	it('leaves other links alone', () => {
		expect(trimUrl('file:///tmp/repo/a)b.ts')).toBe('file:///tmp/repo/a)b.ts');
		expect(trimUrl('mailto:a@example.com)')).toBe('mailto:a@example.com)');
	});
});

describe('shownUrl', () => {
	it('cuts a target the line shows right after a (', () => {
		expect(shownUrl('https://example.com/)에', '라이브(https://example.com/)에 새')).toBe('https://example.com/');
		expect(shownUrl('https://example.com/)%EC%97%90', '라이브(https://example.com/)에 새')).toBe('https://example.com/');
	});
	it('keeps a target shown elsewhere or under a label of its own', () => {
		expect(shownUrl('https://example.com/a)b.pdf', 'file at https://example.com/a)b.pdf')).toBe('https://example.com/a)b.pdf');
		expect(shownUrl('https://example.com/a)b.pdf', 'get it (download)')).toBe('https://example.com/a)b.pdf');
		expect(shownUrl('https://example.com/%E0%A4%A)', '(https://example.com/x')).toBe('https://example.com/%E0%A4%A)');
	});
});
