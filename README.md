# Landlord's Gambit

A property-trading board game for 2 to 4 players in the browser. Humans share
one screen and take turns. Computer opponents play themselves.

## Sharing it as a single file

`dist/landlords-gambit.html` is the whole game in one file (about 300 KB):
code, styles, fonts and icon included. It needs no internet connection and no
other files. Send it as an email attachment, put it on a shared drive, or open
it by double-clicking.

Phones: an emailed HTML file often does not run when opened from a phone's
mail app (iPhone Mail shows a preview with scripts turned off). For someone on
a phone, a link to a hosted copy works better than an attachment.

After changing anything in `index.html`, `css/`, `js/` or `fonts/`, rebuild it:

```bash
node tools/build-single-file.js
```

## Running the full version

Open `index.html` in a browser. Served from a website, this version can also be
installed as an app and works offline (`manifest.json`, `sw.js`). If you change
a file that `sw.js` lists, raise `CACHE_VERSION` in `sw.js` so installed copies
pick up the change.

## Screen sizes

The layout adapts on its own, so there is no mobile/desktop switch.

- `css/style.css`: the base design, for desktop screens.
- `css/chromebook.css`: self-hosted fonts, laptop-sized screens, touch screens.
- `css/phone.css`: phone layouts. In portrait the board sits on top with the
  action buttons right under it. In landscape the board sits on the left with
  a scrolling panel on the right. Square names on the board are too small to
  read at phone size, so tap a square to see its title deed.
