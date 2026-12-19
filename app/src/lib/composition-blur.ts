// xterm empties its hidden textarea when the terminal loses focus, and in
// WKWebView that cancels a composition in progress, which then ends with no
// text: leaving the window mid-syllable lost the syllable (recorded on
// 2026-12-19). On blur the composed text is sent first: the element's capture
// listener runs before xterm's on the textarea. The textarea must still end in
// the composed text, as xterm also fills it with selected output (on a right
// click), which is not to be typed.
export function sendCompositionOnBlur(element: HTMLElement, textarea: HTMLTextAreaElement, send: (text: string) => void): () => void {
	// Where the composition in progress starts in the textarea.
	let start: number | undefined;
	let composed = '';
	const onStart = () => {
		start = textarea.value.length;
		composed = '';
	};
	const onUpdate = (e: CompositionEvent) => {
		composed = e.data;
	};
	const onEnd = () => {
		start = undefined;
	};
	const onBlur = (e: FocusEvent) => {
		if (e.target !== textarea || start === undefined) return;
		const text = textarea.value.slice(start) === composed ? composed : '';
		start = undefined;
		if (text) send(text);
	};
	textarea.addEventListener('compositionstart', onStart);
	textarea.addEventListener('compositionupdate', onUpdate);
	textarea.addEventListener('compositionend', onEnd);
	element.addEventListener('blur', onBlur, true);
	return () => {
		textarea.removeEventListener('compositionstart', onStart);
		textarea.removeEventListener('compositionupdate', onUpdate);
		textarea.removeEventListener('compositionend', onEnd);
		element.removeEventListener('blur', onBlur, true);
	};
}
