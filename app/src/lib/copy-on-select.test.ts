// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { copyOnSelect } from './copy-on-select';

function setup(write = vi.fn((_text: string) => Promise.resolve())) {
	const element = document.createElement('div');
	document.body.append(element);
	const term = { element, modes: { mouseTrackingMode: 'none' }, selection: '', getSelection: () => term.selection };
	const report = vi.fn();
	copyOnSelect(term as never, report, write);
	const down = (init: MouseEventInit = {}) => element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, ...init }));
	const up = (init: MouseEventInit = {}) => document.dispatchEvent(new MouseEvent('mouseup', init));
	return { term, write, report, down, up };
}

describe('copyOnSelect', () => {
	it('copies the selection when the button is let go, outside the terminal too', () => {
		const t = setup();
		t.down();
		t.term.selection = 'hello';
		expect(t.write).not.toHaveBeenCalled();
		t.up();
		expect(t.write.mock.calls).toEqual([['hello']]);
	});

	it('copies the same text again when it is selected again', () => {
		const t = setup();
		t.term.selection = 'hello';
		t.down();
		t.up();
		t.down();
		t.up();
		expect(t.write).toHaveBeenCalledTimes(2);
	});

	it('leaves the clipboard alone when nothing or only blanks are selected', () => {
		const t = setup();
		for (const selection of ['', '  \n ']) {
			t.down();
			t.term.selection = selection;
			t.up();
		}
		expect(t.write).not.toHaveBeenCalled();
	});

	it('ignores a right click, a Ctrl+click and a release that no press here began', () => {
		const t = setup();
		t.term.selection = 'word';
		t.down({ button: 2 });
		t.up({ button: 2 });
		t.down({ ctrlKey: true });
		t.up({ ctrlKey: true });
		t.up();
		expect(t.write).not.toHaveBeenCalled();
	});

	it('waits for the left button when another is let go during the drag', () => {
		const t = setup();
		t.down();
		t.term.selection = 'hello';
		t.up({ button: 2 });
		expect(t.write).not.toHaveBeenCalled();
		t.up();
		expect(t.write).toHaveBeenCalledTimes(1);
	});

	it('copies only an Option selection while a program tracks the mouse', () => {
		const t = setup();
		t.term.modes.mouseTrackingMode = 'drag';
		t.term.selection = 'earlier';
		t.down();
		t.up();
		t.down({ metaKey: true });
		t.up({ metaKey: true });
		expect(t.write).not.toHaveBeenCalled();
		t.down({ altKey: true });
		t.up();
		expect(t.write).toHaveBeenCalledTimes(1);
	});

	it('reports a failed copy', async () => {
		const t = setup(vi.fn((_text: string) => Promise.reject(new Error('denied'))));
		t.term.selection = 'hello';
		t.down();
		t.up();
		await vi.waitFor(() => expect(t.report).toHaveBeenCalledWith('copy failed: denied'));
	});
});
