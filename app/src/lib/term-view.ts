import { ClipboardAddon } from '@xterm/addon-clipboard';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type IBufferRange } from '@xterm/xterm';
import { clipboardProvider } from './clipboard-provider';
import { copyOnSelect } from './copy-on-select';
import { installHangulFix, type HangulFix } from './hangul-fix';
import { sendCompositionOnBlur } from './composition-blur';
import { keyHandler } from './keys';
import { layoutHeld } from './layout-hold';
import { shownUrl, trimUrl } from './links';
import { activateUri, type LineCol, type LinkText } from './file-links';
import { ImagePeek } from './image-peek';
import type { Tone, ViewLike } from './manager';
import { createNameFinder, pathChecker } from './path-exists';
import { pathLinkProvider } from './path-link-provider';
import type { SessionCore, Size } from './session-core';
import { MONO_FONT, theme } from './theme';

export function createTerminal(cols: number, rows: number): Terminal {
	return new Terminal({
		cols,
		rows,
		// session-core uses the parser, unicode and buffer APIs.
		allowProposedApi: true,
		scrollback: 2000,
		theme,
		fontFamily: MONO_FONT,
		fontSize: 13,
		// Plain drag selects only when the app has mouse reporting off; Option forces it.
		macOptionClickForcesSelection: true,
	});
}

// TermView is a session terminal's DOM side. The terminal is opened the first
// time its session is shown and stays open, as xterm cannot un-open; while
// hidden it has no WebGL context (xterm draws with its DOM renderer) and no
// resize observer.
export class TermView implements ViewLike {
	private container?: HTMLElement;
	private fit?: FitAddon;
	private webgl?: WebglAddon;
	private observer?: ResizeObserver;
	private hangul?: HangulFix;
	private peek?: ImagePeek;
	private stopCompositionOnBlur?: () => void;
	private visible = false;

	constructor(
		private readonly term: Terminal,
		private readonly core: SessionCore,
		private readonly report: (message: string, tone?: Tone) => void,
		private readonly cwd: string,
		private readonly onView: (path: string, at?: LineCol) => void,
		// False while something covers the terminal, such as a file tab, which
		// typing must not pass through to it.
		private readonly mayFocus: () => boolean,
	) {}

	// Types text into the session, e.g. dropped file paths.
	sendInput(text: string): void {
		this.core.sendInput(text);
	}

	attach(container: HTMLElement): void {
		if (this.container) return;
		this.container = container;
		this.term.open(container);
		this.hangul = this.installHangul();
		this.stopCompositionOnBlur = sendCompositionOnBlur(this.term.element!, this.term.textarea!, (text) => this.term.input(text, true));
		// The held syllable goes out ahead of whatever xterm sends next: Enter,
		// arrows, Ctrl keys, a paste, the Shift+Enter translation.
		this.core.beforeData = this.hangul.flush;
		this.fit = new FitAddon();
		this.term.loadAddon(this.fit);
		// Output chooses both the visible text and the URI, so a link opens only on
		// Cmd+click and its URI is shown while hovered (ImagePeek). For OSC 8
		// hyperlinks xterm passes the link's URI to linkHandler, not the visible text.
		// Without allowNonHttpProtocols xterm would drop file: links; activateUri is
		// the one gate that decides what a click opens. The path provider asks the
		// disk on hover and drops a path that is not there, and looks up which file
		// a bare file name names, from the starting folder's repo, linking it only
		// when there is one. Both only filter what is underlined: a click still
		// goes through activateUri. Only the path provider hands on a position:
		// xterm calls linkHandler's activate with the link's range third.
		const activate = (e: MouseEvent, uri: LinkText, at?: LineCol) => activateUri(e, uri, at, this.report, this.onView);
		const activateUrl = (e: MouseEvent, uri: string) => activate(e, uri);
		const peek = new ImagePeek(container);
		this.peek = peek;
		const hover = (_e: MouseEvent, uri: string) => peek.hover(uri);
		const leave = () => peek.leave();
		// xterm hands over the link's part on one row; the decision is made on its
		// whole line, so every row of a wrapped link opens the same place. A target
		// with nothing to cut leaves the buffer unread.
		const osc8 = (uri: string, range: IBufferRange) => (trimUrl(uri) === uri ? uri : shownUrl(uri, this.logicalLine(range.start.y - 1)));
		this.term.options.linkHandler = {
			activate: (e, uri, range) => activateUrl(e, osc8(uri, range)),
			hover: (e, uri, range) => hover(e, osc8(uri, range)),
			leave,
			allowNonHttpProtocols: true,
		};
		this.term.loadAddon(new WebLinksAddon(activateUrl, { hover, leave }));
		this.term.registerLinkProvider(pathLinkProvider(this.term.buffer, this.cwd, { activate, hover, leave }, pathChecker, createNameFinder(this.cwd)));
		this.keepCommandClicks();
		copyOnSelect(this.term, this.report);
		this.term.loadAddon(new ClipboardAddon(undefined, clipboardProvider(() => this.core.pendingReplay > 0, this.report)));
		this.term.attachCustomKeyEventHandler(
			keyHandler(
				(text) => this.core.sendInput(text),
				() => this.hangul?.commit(),
			),
		);
		// The pane can show a view before it has created the view's element.
		if (this.visible) this.start(container);
	}

	// Row y's text with the rows it wraps from and onto.
	private logicalLine(y: number): string {
		const buf = this.term.buffer.active;
		let top = y;
		while (top > 0 && buf.getLine(top)?.isWrapped) top--;
		let text = '';
		for (let r = top; r === top || buf.getLine(r)?.isWrapped; r++) text += buf.getLine(r)?.translateToString(true) ?? '';
		return text;
	}

	show(): void {
		if (this.visible) return;
		this.visible = true;
		if (this.container) this.start(this.container);
	}

	hide(): void {
		this.visible = false;
		this.stop();
	}

	focus(): void {
		this.term.focus();
	}

	// fit() is never called: it would resize the terminal itself, hiding the
	// change from the core, which resizes the terminal and the session.
	refit(): void {
		if (layoutHeld()) return;
		const d = this.proposed();
		if (d) this.core.fitted(d.cols, d.rows);
	}

	proposed(): Size | undefined {
		const d = this.fit?.proposeDimensions();
		// NaN while the container has no layout size.
		return d && !isNaN(d.cols) && !isNaN(d.rows) ? d : undefined;
	}

	dispose(): void {
		this.hide();
		this.core.beforeData = undefined;
		this.hangul?.dispose();
		this.hangul = undefined;
		this.stopCompositionOnBlur?.();
		this.stopCompositionOnBlur = undefined;
	}

	private installHangul(): HangulFix {
		const term = this.term;
		// open() has created the element and the textarea; cols and rows are
		// read through getters as the terminal resizes.
		return installHangulFix(
			{
				element: term.element!,
				textarea: term.textarea!,
				get cols() {
					return term.cols;
				},
				get rows() {
					return term.rows;
				},
				buffer: term.buffer,
				options: term.options,
				onCursorMove: term.onCursorMove,
				onWriteParsed: term.onWriteParsed,
			},
			(text) => term.input(text, true),
		);
	}

	// A Cmd+click is the app's, for links. A mouse report has no bit for Cmd, so
	// a program that takes clicks would read it as a plain one, and Claude Code
	// would open the file in its own panel as well. xterm follows links on the
	// screen element and reports from the element around it, so a press stopped
	// here still opens a link; with no press reported, no release is either.
	// Option forces a selection, which xterm starts on the outer element.
	private keepCommandClicks(): void {
		this.term.element!.querySelector<HTMLElement>('.xterm-screen')!.addEventListener('mousedown', (e) => {
			if (!e.metaKey || e.altKey || e.button !== 0 || this.term.modes.mouseTrackingMode === 'none') return;
			e.stopPropagation();
			// What xterm does on a press before it reports it.
			e.preventDefault();
			this.term.focus();
		});
	}

	private start(container: HTMLElement): void {
		try {
			this.webgl = new WebglAddon();
			// A disposed addon fires nothing, so a loss is always the current one's.
			this.webgl.onContextLoss(() => this.dropWebgl());
			this.term.loadAddon(this.webgl);
		} catch (e) {
			// Without WebGL2 xterm keeps drawing with its DOM renderer.
			this.dropWebgl();
			console.warn('WebGL renderer unavailable:', e);
		}
		this.peek?.start();
		this.refit();
		this.observer = new ResizeObserver(() => this.refit());
		this.observer.observe(container);
		if (this.mayFocus()) this.term.focus();
	}

	private stop(): void {
		this.peek?.stop();
		this.dropWebgl();
		this.observer?.disconnect();
		this.observer = undefined;
	}

	private dropWebgl(): void {
		this.webgl?.dispose();
		this.webgl = undefined;
	}
}
