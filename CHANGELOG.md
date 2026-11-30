# Changelog

Each release's notes are taken from its section here. Add a section for the new version before running the Build and Release workflow.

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
