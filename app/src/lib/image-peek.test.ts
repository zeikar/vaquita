// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImagePeek } from './image-peek';

const SHOT = '/tmp/repo/shot.png';

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function setup(load = vi.fn(async (path: string, _host: string): Promise<string | undefined> => `asset://localhost${path}`)) {
	const container = document.createElement('div');
	document.body.append(container);
	const peek = new ImagePeek(container, load);
	peek.start();
	const hover = (text: string) => peek.hover(text);
	const move = (init: MouseEventInit) => container.dispatchEvent(new MouseEvent('mousemove', init));
	const meta = (down: boolean) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key: 'Meta', metaKey: down }));
	const box = () => container.querySelector<HTMLElement>('.image-peek');
	// The image the last request made loads, which happy-dom does not do itself.
	const made = vi.spyOn(document, 'createElement');
	const loaded = () => {
		const img = made.mock.results.map((r) => r.value as HTMLElement).findLast((e) => e.tagName === 'IMG');
		img?.dispatchEvent(new Event('load'));
	};
	const held = async () => {
		await vi.advanceTimersByTimeAsync(200);
		loaded();
	};
	return { container, peek, load, hover, move, meta, box, loaded, held };
}

describe('ImagePeek', () => {
	it('shows the target as the tooltip and no image while ⌘ is up', async () => {
		const t = setup();
		t.hover(SHOT);
		await t.held();
		expect(t.container.title).toBe(SHOT);
		expect(t.load).not.toHaveBeenCalled();
		t.peek.leave();
		expect(t.container.title).toBe('');
	});

	it('shows the image with its path once ⌘ is held, until it is let go', async () => {
		const t = setup();
		t.hover(SHOT);
		t.meta(true);
		await vi.advanceTimersByTimeAsync(199);
		expect(t.load).not.toHaveBeenCalled();
		await t.held();
		expect(t.load.mock.calls).toEqual([[SHOT, '']]);
		expect(t.box()?.querySelector('img')?.src).toBe(`asset://localhost${SHOT}`);
		expect(t.box()?.textContent).toBe(SHOT);
		// The preview has the path; a tooltip would come up over it.
		expect(t.container.title).toBe('');
		t.meta(false);
		expect(t.box()).toBeNull();
		expect(t.container.title).toBe(SHOT);
	});

	it('shows it too when the pointer comes with ⌘ down', async () => {
		const t = setup();
		t.move({ metaKey: true });
		t.hover(SHOT);
		await t.held();
		expect(t.box()).not.toBeNull();
	});

	it('hands on the host of a file URL and asks nothing for a web link', async () => {
		const t = setup();
		t.meta(true);
		t.hover('https://example.com/a.png');
		await t.held();
		expect(t.load).not.toHaveBeenCalled();
		t.hover('file://host/tmp/a%20b.png');
		await t.held();
		expect(t.load.mock.calls).toEqual([['/tmp/a b.png', 'host']]);
	});

	it('shows nothing for a file that is no image, or that cannot be read', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const load = vi.fn(async (path: string, _host: string): Promise<string | undefined> => {
			if (path.endsWith('.png')) throw new Error('no such file');
			return undefined;
		});
		const t = setup(load);
		t.meta(true);
		t.hover('/tmp/repo/a.ts');
		await t.held();
		t.hover(SHOT);
		await t.held();
		expect(load).toHaveBeenCalledTimes(2);
		expect(t.box()).toBeNull();
		expect(t.container.title).toBe(SHOT);
		expect(warn).toHaveBeenCalledOnce();
	});

	it('stays through its row being drawn again, and goes when the link is left', async () => {
		const t = setup();
		t.hover(SHOT);
		t.meta(true);
		await vi.advanceTimersByTimeAsync(150);
		t.peek.leave();
		t.hover(SHOT);
		await vi.advanceTimersByTimeAsync(50);
		t.loaded();
		const box = t.box();
		expect(box).not.toBeNull();
		t.peek.leave();
		t.hover(SHOT);
		await vi.advanceTimersByTimeAsync(100);
		expect(t.box()).toBe(box);
		expect(t.container.title).toBe('');
		expect(t.load).toHaveBeenCalledOnce();
		t.peek.leave();
		await vi.advanceTimersByTimeAsync(50);
		expect(t.box()).toBeNull();
		expect(t.container.title).toBe('');
	});

	it('leaves no tooltip when ⌘ changes just as the link is left', async () => {
		const t = setup();
		t.hover(SHOT);
		t.meta(true);
		await t.held();
		t.peek.leave();
		t.meta(false);
		await vi.advanceTimersByTimeAsync(300);
		expect(t.container.title).toBe('');
		t.hover(SHOT);
		t.peek.leave();
		t.meta(true);
		await t.held();
		expect(t.container.title).toBe('');
		expect(t.box()).toBeNull();
		expect(t.load).toHaveBeenCalledOnce();
	});

	it('stands by the pointer, not where it came onto the link, and follows it to another row', async () => {
		const t = setup();
		t.container.getBoundingClientRect = () => new DOMRect(100, 50, 800, 600);
		t.move({ clientX: 110, clientY: 60 });
		t.hover(SHOT);
		t.move({ clientX: 400, clientY: 60 });
		t.meta(true);
		await t.held();
		expect([t.box()?.style.left, t.box()?.style.top]).toEqual(['300px', '30px']);
		t.move({ clientX: 400, clientY: 75, metaKey: true });
		t.peek.leave();
		t.hover(SHOT);
		expect(t.box()?.style.top).toBe('45px');
	});

	it('does not count ⌘ on a move while another app has the focus, whose release is not seen', async () => {
		const t = setup();
		vi.mocked(document.hasFocus).mockReturnValue(false);
		t.move({ metaKey: true });
		t.hover(SHOT);
		await t.held();
		expect(t.load).not.toHaveBeenCalled();
	});

	it('drops an answer that comes after ⌘ was let go or another link was hovered', async () => {
		const answers: ((src: string) => void)[] = [];
		const t = setup(vi.fn((_path: string, _host: string) => new Promise<string | undefined>((resolve) => answers.push(resolve))));
		t.hover(SHOT);
		t.meta(true);
		await vi.advanceTimersByTimeAsync(200);
		t.meta(false);
		answers[0]('asset://localhost/late');
		await t.held();
		expect(t.box()).toBeNull();
		t.meta(true);
		await vi.advanceTimersByTimeAsync(200);
		t.hover('/tmp/repo/other.png');
		await vi.advanceTimersByTimeAsync(200);
		answers[2]('asset://localhost/other');
		answers[1]('asset://localhost/late');
		await t.held();
		expect(t.container.querySelectorAll('.image-peek')).toHaveLength(1);
		expect(t.box()?.querySelector('img')?.src).toBe('asset://localhost/other');
	});

	it('goes when the window loses the focus or the terminal is hidden, and hears nothing then', async () => {
		const t = setup();
		t.hover(SHOT);
		t.meta(true);
		await t.held();
		// ⌘Tab: the key is let go in another app.
		window.dispatchEvent(new Event('blur'));
		expect(t.box()).toBeNull();
		t.meta(true);
		await t.held();
		expect(t.box()).not.toBeNull();
		t.peek.stop();
		expect(t.box()).toBeNull();
		t.meta(true);
		await t.held();
		expect(t.box()).toBeNull();
	});
});
