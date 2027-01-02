# Changelog

Each release's notes open with its section here.

## 0.1.43

- Holding ⌘ with the pointer on an image's path in a terminal shows the image beside it, until you let go or move away. A ⌘-click still opens it in a tab.

## 0.1.42

- On macOS 27, the app no longer quits now and then while text is selected; an error inside macOS ended it.

## 0.1.41

- The agent icon in a session's tab keeps its size when the title is long; it shrank.
- A program run in a session, such as a recording script, can ask for the microphone; macOS ended it without showing the question. This applies once the daemon has restarted: by itself after the update when no session is running, else when you choose.

## 0.1.40

- A Korean syllable still being typed in a terminal is sent when you switch to another app or click elsewhere; it disappeared.

## 0.1.39

- Selecting text in a terminal with the mouse copies it, as Claude Code already does in its own screen, and the status line says so; ⌘C is no longer needed.

## 0.1.38

- In a terminal, ⌘⌫ deletes back to the start of the line you are typing, as in a text field.
- Reopening a Claude Code session after a restart starts a new conversation when nothing was typed in it before, instead of failing with "No conversation found".

## 0.1.37

- A session title that starts with a bracket or other ASCII mark, such as `[repo] topic`, keeps it; the daemon dropped everything before the first letter or digit.

## 0.1.36

- ⌘-clicking a web address Claude Code wrote in parentheses, such as `(https://example.com/)`, opens the address alone; the `)` and any word right after it were part of the link.

## 0.1.35

- Repos with no sessions shown, empty or folded, sit closer together in the sidebar, so a long list of them takes less room.

## 0.1.34

- ⌘-clicking a file in Claude Code's output opens it once, in the app; Claude Code 2.1.335 and later opened it beside the chat as well. A plain click is still Claude Code's.

## 0.1.33

- After an update the app reliably opens again; it sometimes quit without coming back. This takes effect from the next update on, since the version being replaced is the one that relaunches.

## 0.1.32

- ⌥⌘↑ and ⌥⌘↓ go to the previous and the next repo, showing the tab you viewed last there, else the repo's welcome; in the editor they take the place of adding a cursor above and below, which ⌥-click still does.
- ⌘⇧C and ⌘⇧X start Claude Code or Codex in the shown repo, as its welcome's buttons do; with no repo shown they open New session on that kind.
- Help ▸ Keyboard Shortcuts, and a row on the app's welcome, list the app's shortcuts.

## 0.1.31

- A path in terminal output is a link only when the file exists, so text that merely looks like one, such as a misspelt path, is no longer underlined.
- A path an agent wrapped over two lines links as a whole only when that file exists; otherwise each line's own path does.
- A path that starts with a shell variable, such as `"$DIR/shot.png"`, links when the same command sets the variable, as in an agent's expanded Bash call, and the file exists.
- A file's name alone in terminal output, such as `term-view.ts` or `a.ts:12`, links when exactly one file of that name is in the session's repo or its starting folder.
- ⌘-clicking a path that ends in a line number, such as `a.ts:40` or `a.ts:40:5`, opens the file in the editor at that line and column.

## 0.1.30

- A file double-clicked in the files tree is kept in its tab every time; now and then it used to open as a second tab beside the preview.
- Playing a video in a tab no longer crashes the app now and then.
- `app-panic.log` names the app's version; it used to say 0.1.0.

## 0.1.29

- With Codex 0.167 and later, a finished turn shows Codex's reply again in the sidebar and its notification, the "Implement this plan?" prompt shows as waiting for your input rather than done, and so does a question Codex asks in the middle of a turn.

## 0.1.28

- An update no longer cuts running sessions off from protected folders such as Documents, Desktop, Downloads and Full Disk Access: the daemon now runs from its own copy, outside the app, so sessions keep running through updates with their access intact.
- A daemon started by an earlier version and already cut off by an update is restarted once, by itself when no session runs and otherwise from a notice that says why.

## 0.1.27

- Pressing ⌘ while a Korean syllable is being composed in a terminal, alone or for a shortcut such as ⌘←, no longer types the syllable twice.

## 0.1.26

- The Markdown preview shows the images that are files in the repo, such as a README's screenshots. An image from the web, or from outside the repo, shows as its alt text; hover it for the reason.
- In a terminal, ⌘← and ⌘→ go to the start and the end of the line you are typing.
- ⌥⌘← and ⌥⌘→ go to the previous and the next tab, as in Chrome.

## 0.1.25

- The spinner of a working session no longer stops turning after you go back and forth between a file's tab and the session's.

## 0.1.24

- Coming back to a file's tab finds the place you left, in the editor and in the Markdown preview, instead of the top of the file.
- A code block in the Markdown preview has a copy button, shown when you hover the block.

## 0.1.23

- A shell, Claude Code or Codex session closes its tab and leaves the sidebar by itself when you exit its shell (`exit` or ⌃D) and nothing is left running. One that fails, leaves processes behind, or was started with another command keeps its tab, dimmed, so you can read how it ended.

## 0.1.22

- Sessions are tabs. Every session of a repo has a tab in the repo's tab bar, with its agent's mark, its title and its state, beside the files you opened. Drag any tab to reorder them; the order is kept across restarts. ⌘1 to ⌘9 go to the tab at that position.
- Closing a session's tab ends the session. If its agent is working or waiting for your answer, you are asked first.
- The `+` at the end of the tab bar, like ⌘T, opens the new-session dialog for the repo you are in, and the new session's tab opens at the end.
- Clicking a session in the sidebar shows its tab. The sidebar still lists every repo's sessions and their state.
- ⌘W no longer closes the window from a session; it closes the session's tab. With the new-session dialog open, ⌘W closes the dialog.
- Show Terminal (⌘1) is gone from the View menu; ⌘1 now goes to the first tab.

## 0.1.21

- Shell scripts and other text files that are executable, or that a click would otherwise only reveal in Finder (such as `.command` files or a `.py` file Python Launcher owns), open in a tab of the app as text. Nothing is run; files that are not text are still only revealed in Finder.

## 0.1.20

- With nothing selected, the app shows a welcome: Add a repo, New session, and a hint that you can drop a folder on the sidebar.
- A repo has a welcome page with its path, current branch, number of changed files and running sessions, buttons to start Claude Code, Codex or a shell there, and its 5 latest past conversations to continue.
- Clicking a repo's name in the sidebar opens that welcome; only the arrow, or a double-click on the name, collapses it. Clicking the selected session's row brings its terminal back over any tab or the welcome.
- A repo you add, by any route, opens its welcome.

## 0.1.19

- The files panel has a Past view beside Files and Changes. It lists the repo's earlier Claude Code and Codex conversations, including ones started in another terminal, by title and time, newest first. Filter them by title; click one to continue it in a new session, or to jump to the session that already has it open.
- The files panel's minimum width is a little wider, so the Changes count fits beside the third button.
- Updating to this release restarts the daemon once (on its own when no session is running, otherwise when you choose), because the daemon now tells the app which conversation each session holds.

## 0.1.18

- The files panel has a Changes view beside the tree. It lists what changed in the repo since the last commit, staged or not, new files included, with a letter for each kind of change and how many lines each file gained and lost, and the number of changes shows on its button. The list follows the disk while it shows, and catches up when an agent in the repo ends a turn or you save a file, without polling; Refresh reads it again.
- Click a change to see its diff in a tab: the last commit on the left, the file on disk on the right, read-only. The buttons above it switch between side by side and inline, and open the file itself.
- The Markdown preview shows a leading YAML front matter block as a code block instead of a rule and a heading.

## 0.1.17

- If the app crashes, it first writes what failed and where to `app-panic.log` in its folder (`~/Library/Application Support/vaquita`), so the cause can be found. A crash report alone shows only addresses.

## 0.1.16

- A file you open with a click in the tree or a ⌘-click in the terminal opens in a preview tab, in italics, and the next file you open takes its place, so looking through what an agent touched no longer piles up tabs. Editing the file, or double-clicking its tab or its row in the tree, keeps the tab.
- Closing the tab you are looking at brings back the one you looked at before it, the terminal included.
- Right-click a file tab to close it, the others, those to its right, or all of them, or to copy its path or reveal it in Finder. Unsaved edits among the tabs being closed are asked about once; the terminal tab always stays.
- Drag file tabs to reorder them. The terminal tab stays first, and the order is kept across restarts.

## 0.1.15

- A slim bar over every file tab shows the file's path in its repo, so two files with the same name are easy to tell apart. On a Markdown tab, its two icons at the right switch between the preview and the source; the row that held that switch is gone.
- With many tabs open, the tab bar no longer shows a scrollbar: scroll it with the mouse wheel, and the tab you pick stays in view.
- Scrollbars inside the app, such as the Markdown preview's, are dark like the rest of it.

## 0.1.14

- The file tree shows an icon for each kind of file, with lines that mark each level, and what git ignores, such as `node_modules` or `.env`, is dimmed.
- The editor wraps long lines, and it no longer flickers its scrollbars while you drag the edge of the sidebar or the files panel; it lays out once when you let go, as the terminal does.

## 0.1.13

- The repo's files beside the terminal. A panel on the right shows the selected session's repo as a tree: folders open with a click, and what you see follows the disk as agents add and remove files, while only the folders you opened are watched. Click a file to open it, as ⌘-click does in the terminal: in a tab, else in its default app. Right-click a row to reveal it in Finder or copy its path. A folder with more than 2000 entries shows the first 2000.
- ⌥⌘B, or the button at the right of the status line, hides the panel and brings it back, and its left edge drags to set its width (double-click to reset it). Both are kept across restarts.
- A session outside your repos shows a button that adds its folder as a repo, in place of the tree.

## 0.1.12

- Files open in tabs inside the app. ⌘-click a text or code file, a Markdown file, an image, or an audio or video file in a session, and it opens in a tab next to the terminal, which is always the first tab. Tabs are kept per repo and come back after a restart. ⌘1 shows the terminal, ⌘⇧[ and ⌘⇧] (or ⌃⇧Tab and ⌃Tab) move between tabs, and ⌘W closes the shown one. PDFs and other files still open in their default app.
- Text and code open in an editor, for quick edits: ⌘S saves. If the file changed on disk since you opened it, as when an agent wrote to it, saving asks before overwriting it. Closing a tab or the window, or updating the app, asks first while edits are unsaved; quitting with ⌘Q does not. A tab you have not edited shows the file as it is now each time you come back to it.
- Markdown opens as a preview, with its source a click away. Links open in your browser; images do not show.
- The editor loads the first time you open a text file, so the app stays as light as before until then; from then on it uses about 100 MB more.

## 0.1.11

- ⌘B, or the button at the left of the status line, hides the sidebar and brings it back. Drag the sidebar's right edge to make it wider or narrower, and double-click the edge to set it back. Both are kept across restarts. The terminal takes its new width once you let go, so an agent in it redraws once rather than all through the drag.
- The download is smaller again. The daemon's helper app, new in 0.1.10, carried the app icon at every size; it now keeps only the small ones it is shown at.

## 0.1.10

- macOS lists vaquita once in Privacy & Security, as "vaquita" with its icon, instead of a second "vaquitad" row with a blank terminal icon. The daemon now ships as a helper inside the app that macOS counts as vaquita itself. Updating to this release restarts the daemon once (on its own when no session is running, otherwise when you choose), and macOS may ask again, now for vaquita, about a folder only the daemon had been allowed into. The old "vaquitad" row stays until you remove it in System Settings.
- The window no longer rubber-bands when you scroll past its edges; it used to slide away from a gap and spring back like a web page.

## 0.1.9

- A folder path Claude Code writes in backticks, which ends in a `/`, links only as far as its colour goes too, so a word written right after it, or plain text on the next line, is no longer taken into the link.
- After an update the app comes back in the tile you keep in the Dock, not in a second one beside it. This takes effect from the next update on, since the version being replaced is the one that relaunches.

## 0.1.8

- A message in the status line no longer stays until the next one. A failure shows in red for a minute; anything else, such as a path revealed in Finder or "vaquita is up to date", shows in grey for eight seconds. A click takes a message away, and hovering shows all of a long one.
- A second long path on a line Claude Code wraps, as in a before-and-after summary of two files, is one ⌘-clickable link too. It used to be split in two, the second half pointing at a file that does not exist.

## 0.1.7

- A file path Claude Code writes in backticks links only as far as its colour goes, also when Claude Code wraps it onto the next line, so text written right onto it, as Korean and Japanese often do, is no longer taken into the link and ⌘-click opens the file.

## 0.1.6

- An update no longer asks to restart the daemon unless the daemon itself changed. A daemon's build now names its code, and releases that leave the daemon alone ship the same one. Updating to this release still asks once, as the running daemon's build is from before.
- The update and daemon-restart notices are cards in the bottom right, over the terminal, so one coming or going no longer resizes the terminal. The daemon notice can be closed for the rest of the run, and the update notice says your sessions keep running through the relaunch.
- Buttons, focus rings and unread marks take the icon's cyan instead of the editor blue.

## 0.1.5

- Check for Updates… in the vaquita menu, under About, looks for a newer release at once. It brings back the update bar for a version you closed it for, and the status line says when vaquita is up to date or the check failed.
- Clicking a session from an earlier run, such as one that ended when the daemon restarted, reopens it. It used to only select the row; Reopen on hover and in the row's menu still work, and Rename is in that menu.

## 0.1.4

- vaquita updates itself. It checks for a newer release shortly after launch and every six hours, and a bar at the bottom offers it; one click downloads it, checks its signature, installs it in place and relaunches the app, while your sessions keep running in the daemon. There is no quarantine flag to clear afterwards. This is the first release that can do it, so install this one by hand; the ones after it arrive in the app.

## 0.1.3

- After the daemon restarts, a session that ran Claude Code can be reopened right away. The `caffeinate` Claude Code leaves running for up to five minutes, to keep the Mac awake, no longer counts as a process the session left behind.
- On macOS 26 and later, the Dock on a non-Retina display no longer shows the app icon small on a gray plate.
- A file path that Claude Code breaks onto the next line itself is one ⌘-clickable link again, as long as its first part reaches the right edge. If the joined path does not exist, ⌘-click opens the part under the pointer and the status line says so.
