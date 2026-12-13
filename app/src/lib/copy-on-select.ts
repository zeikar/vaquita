import type { Terminal } from '@xterm/xterm';
import { writeClipboard, type ClipboardWriter } from './clipboard';
import type { Tone } from './manager';

type Selecting = Pick<Terminal, 'element' | 'modes' | 'getSelection' | 'getSelectionPosition'>;

// Copies what a left press, drag, double or triple click selected, once the
// button is let go. The mouse is watched rather than onSelectionChange, which
// also fires for a right click's word and Select All, and not for the same text
// selected again after typing cleared it. The terminal must be open.
export function copyOnSelect(term: Selecting, report: (message: string, tone?: Tone) => void, write: ClipboardWriter = writeClipboard): void {
	const element = term.element!;
	const position = () => JSON.stringify(term.getSelectionPosition());
	// The selection a Shift press found, which it may extend or leave as it is;
	// any other press starts a new one, as does every one under mouse tracking.
	let found: string | undefined;
	const released = (e: MouseEvent) => {
		if (e.button !== 0) return;
		window.removeEventListener('mouseup', released);
		// The terminal was disposed during the drag.
		if (!element.isConnected) return;
		if (found !== undefined && position() === found) return;
		const text = term.getSelection();
		// A double click on an empty part of a row selects spaces.
		if (!text.trim()) return;
		const n = [...text].length;
		write(text).then(
			() => report(`copied ${n} character${n === 1 ? '' : 's'}`, 'info'),
			(err) => report(`copy failed: ${err instanceof Error ? err.message : String(err)}`),
		);
	};
	const pressed = (e: MouseEvent) => {
		// A Ctrl+click is a right click.
		if (e.button !== 0 || e.ctrlKey) return;
		// With mouse tracking on, only an Option press selects; any other is the
		// program's, and a selection still shown then is an earlier one.
		const tracked = term.modes.mouseTrackingMode !== 'none';
		if (tracked && !e.altKey) return;
		found = e.shiftKey && !tracked ? position() : undefined;
		// A drag can end outside the terminal. On the window, so after xterm's own
		// handler on the document, which takes a short Option press for a click
		// that moves the cursor and drops what it selected.
		window.addEventListener('mouseup', released);
	};
	// Captured, so before xterm changes the selection.
	element.addEventListener('mousedown', pressed, true);
}
