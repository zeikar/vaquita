import type { Terminal } from '@xterm/xterm';
import { writeClipboard, type ClipboardWriter } from './clipboard';

type Selecting = Pick<Terminal, 'element' | 'modes' | 'getSelection'>;

// Copies what a left press, drag, double or triple click selected, once the
// button is let go. The mouse is watched rather than onSelectionChange, which
// also fires for a right click's word and Select All, and not for the same text
// selected again after typing cleared it. The terminal must be open.
export function copyOnSelect(term: Selecting, report: (message: string) => void, write: ClipboardWriter = writeClipboard): void {
	const released = (e: MouseEvent) => {
		if (e.button !== 0) return;
		document.removeEventListener('mouseup', released);
		const text = term.getSelection();
		// A double click on an empty part of a row selects spaces.
		if (!text.trim()) return;
		write(text).catch((err) => report(`copy failed: ${err instanceof Error ? err.message : String(err)}`));
	};
	term.element!.addEventListener('mousedown', (e) => {
		// A Ctrl+click is a right click.
		if (e.button !== 0 || e.ctrlKey) return;
		// With mouse tracking on, only an Option press selects; any other is the
		// program's, and a selection still shown then is an earlier one.
		if (term.modes.mouseTrackingMode !== 'none' && !e.altKey) return;
		// On the document, as a drag can end outside the terminal.
		document.addEventListener('mouseup', released);
	});
}
