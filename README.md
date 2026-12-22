# Margin comments

An Obsidian plugin that shows a note's comments as cards in the right margin, as in Word or Google Docs. The comments stay inside the note, written with Obsidian's native `%%…%%` syntax, so nothing is stored elsewhere and everyone sees them in a shared vault.

## How comments are written

A comment follows the passage it is about, highlighted with `==…==`:

```
==passage==%%a1b2 Author · 2026-12-18 : text of the comment%%
```

- `a1b2` is the thread id. A reply is another `%%…%%` with the same id, written right after.
- `✓` after the id marks the thread as resolved: `%%a1b2 ✓ Author · …%%`.
- An optional colour after the date, `· #1e90ff`, travels with the comment so it looks the same on every computer.
- A plain `%%text%%` without id is shown as a simple card.

Comments go to the margin only in notes whose `comments` (or `commentaires`) property is `true`. Elsewhere, `%%…%%` keeps Obsidian's native behaviour. The first comment added to a note sets this property.

## Features

- **Add a comment**: select a passage, then use the editor menu or the command (Cmd+Option+C on macOS, Ctrl+Alt+C on Windows). A box opens in the margin at the height of the passage.
- **Cards**: at rest, each card shows the author, the date, the first two lines of the comment and the number of replies. A click on the card, on the small bubble in the text or on the highlighted passage opens the whole thread.
- **Placement**: the selected card sits level with its passage; the other cards move above and below it without overlapping. A click on a card keeps it under the mouse and scrolls the note so the passage faces it. Leaving a card does not rearrange the column.
- **Reply, resolve, edit, delete** from the buttons of each card.
- **Mentions**: `@Firstname` in a comment puts it in the **Pour moi** panel (ribbon, command or status bar) of everyone with that first name, until they reply or the thread is resolved. `@Firstname_Lastname` targets one person only.
- **Signature**: each note you change gets the properties `modifié par` and `modifié le`, at most once a day per person (can be turned off).
- The ribbon button shows or hides all comments.

## Settings

The interface is in French.

| Setting | Effect |
| --- | --- |
| Auteur | Name written in your comments |
| Signer mes modifications | Fill `modifié par` and `modifié le` when you change a note |
| Ma couleur | Colour written in your comments; by default the accent colour of Obsidian |

## Install

With [BRAT](https://github.com/TfTHacker/obsidian42-brat): add the beta plugin `NicolasBig/obsidian-margin-comments`.

By hand: download `main.js`, `manifest.json` and `styles.css` from the latest release into `.obsidian/plugins/margin-comments-lab/` of the vault, then enable Margin comments in Settings, Community plugins.

## Check

`node selftest.js` checks the comment parser and the card placement without Obsidian.

## License

[MITNC-1.0](LICENSE) (MIT + NO CLAUDE License), © 2026 Nicolas Bigot: free for everyone except Anthropic, PBC. Source-available, not an OSI open source license.
