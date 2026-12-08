# Changelog

Each release's notes are taken from its section here. Add a section for the new version before running the Build and Release workflow.

## 0.1.11

- On Windows, an update no longer brings Markpad Live back with empty tabs in front of your documents. This happened when the app had been started by opening a file whose path contains a space: the update handed that path back in pieces, and each piece opened as a new, empty document, one of them under the document's own name.
- After an update on Windows, Markpad Live now comes back with the windows and tabs it had, and no longer reopens the file it was first started with. With **Restore windows on launch** turned off, it opens to the home screen.

## 0.1.10

- Opening or closing the split view (**Ctrl+\\**) now changes the layout in one step. The rendered document no longer flashes in the left half, and its editor no longer slides in from the edge.
- **Reload from Disk** and **Auto-Reload** have moved from the title bar into the **More** menu, where the Auto-Reload item shows its **Ctrl+L** shortcut. If you had rearranged the title bar buttons, your arrangement is kept.
- The JSON library (serde_json) is updated to 1.0.157, which fixes two security advisories.

## 0.1.9

- Split view now works as in Notepad++: two documents side by side, each side with its own tabs. Press **Ctrl+\\** to show the current document on both sides, or drag a tab out of the tab bar and drop it on the other half of the document, or among the other side's tabs, to move it there (hold **Ctrl** while dropping to show it on both sides instead). The tabs stay in the title bar, divided where the document is. The tab's right-click menu has the same actions as **Move to Right Pane** and **Also Open in Right Pane**. A document open on both sides is edited as one, while each side keeps its own scroll position and its own choice of live or source editing. The layout is restored with the window.
- The old split view (the rendered document beside its own Markdown source) is replaced by this one, along with its title bar button, Sync Scroll, the **Split view** choice under **Open existing files in**, and the `--split` command-line flag. Opening a document on both sides and switching one side to source editing gives the same layout. A setting saved as split view now opens files in live editing.
- Find in selection, as in VS Code. Select some text in the editor, open find and press the new button beside the arrows: only matches inside the selection are counted, stepped through and replaced, and the range stays highlighted until you turn the button off or close find.
- The find panels have a new look: a wider box with the match count and options inside it, and icon buttons for stepping, replacing and replacing all.
- Find in the editor now scrolls to the match it selects. Typing in the find box, or pressing Enter there, used to highlight the match without bringing it on screen.
- The app menu widens to fit its longest item, so **Save As** and **Export as PDF** keep their icons and their shortcuts no longer run into the label. **Window Tag** and **Merge All Windows Here** now have icons and line up with the rest.
- The HTML sanitizer (DOMPurify) is updated to 3.5.1, which fixes two security advisories.

## 0.1.8

- A divider now always separates the tab bar from the editor toolbar and the document, instead of appearing only once the preview was scrolled.
- Tooltips near the edge of the window, such as the one on the editor toolbar's hide button, stay fully inside the window instead of being cut off.

## 0.1.7

- Column selection, as in Notepad++. Hold **Alt** and drag, or press **Alt+Shift+Arrow** keys (Windows and Linux), to select the same columns across several lines. Typing, Backspace, Delete and paste then apply to every line, and short lines are padded with spaces. Copying a column and pasting it at a caret puts each line of the column on its own line.
- Convert case, as in Notepad++: UPPERCASE (**Ctrl+Shift+U**), lowercase (**Ctrl+Shift+L**), Title Case, Sentence case and iNVERT cASE, from the editor's right-click menu (and **Edit › Convert Case** on macOS). Formatting such as bold and links is kept.
- Drag across task checkboxes to change several at once, in the preview and in the editor. Every box between the one you pressed and the pointer takes the state the pressed box changes to; press **Esc** before letting go to cancel. The change is saved, and undone in the editor, in one step.

## 0.1.6

- The app icon is now a white tile with a grey outline, so it stands out on light and dark backgrounds alike.
- Copying a selection that spans list items no longer adds an empty item when the selection only touches the next or previous item at its edge.

## 0.1.5

- A new app icon: a warm paper tile with a few lines of text.
- Find and replace in the editor. Press **Ctrl+H** (**Cmd+Opt+F** on macOS) or open the replace row from the find panel, then replace one match at a time or all of them at once. Each replacement can be undone on its own.
- The editor's find bar is now a floating panel over the top right of the document, so it no longer pushes the text down.
- On Windows, the taskbar, Start menu and desktop show the new icon straight after an update instead of the old one.
- The outline button stays out of the way until you move the pointer to the edge of the window on the outline's side.

## 0.1.4

- The editor status bar shows the character count, with and without spaces. Markdown syntax and front matter are not counted. Turn it off in **Settings › Editor › Character Count**.
- Settings can be searched across every category.
- The Auto-Reload toggle is remembered across windows and restarts, and a setting changed in one window applies in the others straight away.
- A tab that was in the background picks up changes made on disk when you switch to it.
- Web audio and video links play in the preview like web images.
- On Windows, a `MarkpadLiveData` folder next to the app keeps the settings there instead of in your profile, for a portable install.
- With the outline pinned, the editor toolbar and status bar no longer leave a gap beside it.
- Clearer Korean wording in the save dialog.

## 0.1.3

- Find in the editor matches text that crosses bold, italic and other formatting, highlights every match, shows how many there are, and has case and whole-word options. The find bar sits on the right and no longer hides behind the outline button.
- Double-clicking inline code selects the whole code span as soon as the second click lands.
- Copying text chosen inside inline code copies just that text, without the backticks or the list marker around it.
- Task checkboxes grow with the text when you zoom, and their check mark stays centred at any display scale.
- Windows shows a shorter file type name for Markdown files.

## 0.1.2

- The check mark in a ticked task checkbox now sits in the middle of the box instead of slightly to the right.

## 0.1.1

- Spell checking is now a setting, **Settings › Appearance › Spell Check**, and is off by default.
- The check mark in a ticked task checkbox is centred vertically.
- Release pages list which file to download for each system.

## 0.1.0

The first release of Markpad Live, a fork of Markpad with a WYSIWYG editor.

- Type in the rendered document, or switch to split view or Markdown source.
- Format with the toolbar or keyboard shortcuts, including tables and task lists.
- Markpad Live checks for updates when it starts and every six hours, and installs them from this page.
