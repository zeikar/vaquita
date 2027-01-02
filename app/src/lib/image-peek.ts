import { gateTarget } from './file-links';
import { peekImage } from './files';

// The URL of the image a path names, or nothing when it is no image to show.
export type PeekLoader = (path: string, host: string) => Promise<string | undefined>;

// ⌘ also begins a ⌘-click and every shortcut, so it is held a moment first.
const HOLD_MS = 200;
// xterm leaves a link and hovers it again each time its row is drawn, which an
// agent at work does all the time, so a link is left only once it stays left.
const LEAVE_MS = 50;
// Between the pointer and the preview: more than a row, so the link stays in view.
const GAP = 20;

// ImagePeek is what hovering a link in a terminal shows: its target, as the
// container's tooltip, and while ⌘ is held on one that names an image, the
// image beside the pointer with its path, in the tooltip's place. It takes no
// mouse events, so the link under it is still hovered and clicked.
export class ImagePeek {
	private link?: string;
	// xterm has left the link, and may yet hover it again.
	private left = false;
	private pointer = { x: 0, y: 0 };
	private meta = false;
	// The link being asked about or shown, and its preview once it is up, with
	// the pointer's height it was placed by.
	private peeked?: string;
	private shown?: { box: HTMLElement; y: number };
	private holding?: ReturnType<typeof setTimeout>;
	private leaving?: ReturnType<typeof setTimeout>;

	constructor(
		private readonly container: HTMLElement,
		private readonly load: PeekLoader = peekImage,
	) {}

	// Only while the terminal shows. ⌘ is read from the keys, as it is pressed
	// with the pointer at rest, and from the pointer's moves, as it may have gone
	// down before the terminal showed or the app had the focus; without the focus
	// its release is not seen, so it does not count then. The pointer is read
	// from its moves too: xterm tells of a link once, where the pointer came onto
	// it, and again with that old event when its row is drawn.
	start(): void {
		this.container.addEventListener('mousemove', this.onMove, true);
		window.addEventListener('keydown', this.onKey, true);
		window.addEventListener('keyup', this.onKey, true);
		window.addEventListener('blur', this.onBlur);
	}

	stop(): void {
		this.container.removeEventListener('mousemove', this.onMove, true);
		window.removeEventListener('keydown', this.onKey, true);
		window.removeEventListener('keyup', this.onKey, true);
		window.removeEventListener('blur', this.onBlur);
		this.hold(false);
	}

	hover(text: string): void {
		clearTimeout(this.leaving);
		this.link = text;
		this.left = false;
		if (this.peeked !== text) this.close();
		// The same path on another row, its own next one when it wraps; on its own
		// row, drawn again, it follows a pointer that drifted.
		if (this.shown && this.shown.y !== this.pointer.y) this.place(this.shown.box);
		this.update();
	}

	leave(): void {
		clearTimeout(this.leaving);
		this.left = true;
		this.update();
		this.leaving = setTimeout(() => {
			this.link = undefined;
			this.close();
		}, LEAVE_MS);
	}

	private readonly onMove = (e: MouseEvent) => {
		this.pointer = { x: e.clientX, y: e.clientY };
		this.hold(e.metaKey && document.hasFocus());
	};
	private readonly onKey = (e: KeyboardEvent) => this.hold(e.metaKey);
	private readonly onBlur = () => this.hold(false);

	private hold(meta: boolean): void {
		if (meta === this.meta) return;
		this.meta = meta;
		if (meta) this.update();
		else this.close();
	}

	private update(): void {
		// The preview has the path, so no tooltip comes up over it.
		this.container.title = this.link === undefined || this.left || this.shown ? '' : this.link;
		if (this.link === undefined || this.left || !this.meta || this.peeked !== undefined) return;
		const target = gateTarget(this.link);
		if (!target) return;
		this.peeked = this.link;
		this.holding = setTimeout(() => void this.open(target.path, target.host), HOLD_MS);
	}

	private async open(path: string, host: string): Promise<void> {
		const holding = this.holding;
		let src: string | undefined;
		try {
			src = await this.load(path, host);
		} catch (e) {
			// A click on the link says so in the status line; a hover does not.
			console.warn(`no preview of ${path}:`, e);
		}
		// Closed meanwhile, or closed and held again.
		if (src === undefined || holding !== this.holding) return;
		const box = document.createElement('div');
		box.className = 'image-peek';
		const img = document.createElement('img');
		img.alt = '';
		const caption = document.createElement('p');
		caption.textContent = path;
		box.append(img, caption);
		// Shown once it has its size; an image that does not load never is.
		img.addEventListener('load', () => {
			if (holding !== this.holding) return;
			this.container.append(box);
			this.place(box);
			this.update();
		});
		img.src = src;
	}

	// Below the pointer, or above it when only that side has the room; with
	// room on neither, the larger side, where the image shrinks (app.css).
	private place(box: HTMLElement): void {
		const area = this.container.getBoundingClientRect();
		const x = this.pointer.x - area.left;
		const y = this.pointer.y - area.top;
		const below = area.height - y - GAP;
		const above = y - GAP;
		box.style.maxHeight = '';
		const under = box.offsetHeight <= below || below >= above;
		box.style.maxHeight = `${under ? below : above}px`;
		box.style.top = `${under ? y + GAP : y - GAP - box.offsetHeight}px`;
		box.style.left = `${Math.max(0, Math.min(x, area.width - box.offsetWidth))}px`;
		this.shown = { box, y: this.pointer.y };
	}

	private close(): void {
		clearTimeout(this.holding);
		this.holding = undefined;
		this.peeked = undefined;
		this.shown?.box.remove();
		this.shown = undefined;
		this.update();
	}
}
