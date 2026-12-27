# Lens design

Shared parts for the popup lenses in this folder (`containers`, `session-history`). The side lenses (`inbox`, `simulators`) follow nikol's panel instead, whose body lines up with the lens's name in the title row, 16dp from the edge, and are not written to these parts. nikol loads a module only from inside the lens's own folder, so the lenses cannot import a common file. This document is the common file: write each part below exactly as shown, and change a part here and in every lens that uses it in the same commit.

## Rules

- Colors are nikol's names only (`fg`, `dim`, `status.*`). Never write a color value.
- Every value of space is a multiple of 4dp, as nikol's own are, except the sizes of what is drawn (a dot, an icon).
- Every line's text starts and ends 20dp from the edge of the popup: 4dp of the surface and 16dp of the line itself. A selected row's highlight reaches 4dp from the edge, past its text, so that it reads as the row's own. A part that needs another inset on one side sets that side alone (`paddingLeft`, `paddingRight`) rather than a new `paddingX`.
- A list keeps one cursor on an item, and group headings are never selected.
- What the user does to a part runs the function written on that part (`onClick`, `onChange`) and never reaches the lens's `event`, which hears only keys, timers and the results of programs. The function takes the item it acts on from where it is written (`() => perform(container.id)`), never from the part's id, and every part the user can click has one: Nikol logs a click on a part drawn without it.
- A lens builds its view in `render` and keeps no tree of its own: Nikol calls `render` after `start`, after every `event` and after every function of a part, so a part's function is written directly (`onClick: reload`). It gives `register` a `key` of what its `render` reads of the windows' state, so that a new state alone draws again only when that changed: `key: () => null` for the lists a program printed (`containers`, `session-history`), which read none. A function that needs the windows' state (`session-history`, to resume a session) takes it as its second argument, which is the state at the click, and does not keep a copy.
- Keys mean the same in every list: `up` / `down` move the cursor, `enter` runs the main action of the row, `r` reloads, and nikol closes a popup on `escape`. In a popup with a text field the field has the letters, so `r` does not reload there; reload with the button.

## Surface

```js
ui.column([header, ui.divider(), ...field, ui.spacer(4), ...messages, list, ui.spacer(4), ui.divider(), hints], { padding: 4 })
```

`field` is the search field below, in a popup that has one, and `messages` the error and empty texts. The list stands directly in this column, never inside another: nikol shrinks a `ui.scroll` only where it is a child of the popup's own column, and a list wrapped in a column would push the hints out of the popup once it is longer than the popup is tall.

## Header

```js
ui.row(
  [
    ui.text(title, { style: "heading", maxLines: 1 }),
    ui.text(status, { style: "dim", grow: false }),
    reloadButton,
  ],
  { height: 36, gap: 8, paddingX: 16, paddingRight: 12 },
)
```

The right side is 4dp less, since the reload button keeps 4dp around its icon for the mouse, and the icon then ends on the line every text ends on.

## Reload button

```js
ui.button("reload", [ui.row([loading ? ui.spinner({ size: 14, color: "dim" }) : ui.icon("reload", { size: 14, color: "dim" })], { padding: 4 })], { tooltip: "Reload", onClick: reload })
```

`reload` is the lens's own function that reads its list again, the one `r` calls from `event` where that key reloads.

## Search field

```js
ui.row([ui.textField("query", "", { placeholder, onChange: typed })], { paddingX: 16, paddingY: 8 })
```

`typed` gets `{ text }` after each change. The field has no `onSubmit`: in a popup Return comes to `event` as the key `enter`, like the other keys.

## List

```js
ui.scroll(rows, { gap: 1, reveal })
```

`reveal` is the id of the row under the cursor. Leave the list out while it has no rows, so that an empty text stands in its place.

## Group heading

```js
ui.row([ui.text(group.title, { style: "label", maxLines: 1 }), ui.text(count, { style: "dim", grow: false })], { height: 28, gap: 8, paddingX: 16 })
```

A heading that folds is wrapped in `ui.button(id, [heading], { onClick: toggle })`, with a first child `ui.text(open ? "▾" : "▸", { style: "dim", grow: false })`.

## Row

```js
ui.button(
  `row:${item.key}`,
  [ui.row([statusDot, ui.text(item.name, { maxLines: 1 }), ...columns, trailing], { height: 30, gap: 8, paddingX: 16 })],
  { selected: item.key === cursor, onClick: () => select(item) },
)
```

`select` stands for what a click on the row does in that lens: it moves the cursor to the row, and where a row has no button of its own for its main action (`session-history`) it runs that action too, there with the state of the click: `(_, state) => select(item, state)`.

A row is not set in from its group heading: its dot stands on the line every text starts on, so that the highlight leaves 16dp on each side. Do not put a `ui.spacer` at a row's start to set it in, since the row's `gap` follows the spacer and adds to it. `columns` are `ui.text(value, { width, maxLines: 1, style: "dim" })`, with `align: "end"` for numbers and ages. Every column after the name has a width, so that the columns line up from row to row: an age is such a text 36dp wide, not `ui.age`, which is as wide as its text.

## Status dot

```js
ui.dot(color, { size: 7 })
```

## Empty and error text

```js
ui.row([ui.text(text, { maxLines: 1, style: "dim" })], { paddingX: 16 })
```

An error uses `color: "status.blocked"` in place of `style: "dim"`.

## Key hints

```js
ui.row(hints.map((hint) => ui.text(hint, { style: "dim", grow: false })), { height: 28, gap: 16, paddingX: 16 })
```

Each hint is the key, two spaces and what it does: `"↑↓  select"`, `"esc  close"`.
