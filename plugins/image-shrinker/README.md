# image-shrinker

A Claude Code mod that shrinks big image files before Claude opens them, and tells Claude how much it shrank them. It only affects image files Claude opens with its Read tool. Screenshots that a browser tool hands straight to Claude are not changed, and neither is anything from a tool whose name has `computer`, `cua` or `browser_batch` in it, because those tools click by the pixels of the image they return.

## What it does

Every image Claude reads stays in the conversation and is sent again with every later message. A few full-size screenshots can fill Claude's memory for the rest of the session. Shrinking them keeps long sessions going longer.

Example: Claude saves a screenshot of your app to a file after every step and reads each file back. Without this mod, each 2400 pixel wide frame piles up. With it, Claude sees a 1200 pixel wide copy and is told "multiply positions by 2.00" to get back to the original image's pixels. ("Coordinates" are the two numbers, across and down, that say where something is in a picture.) Turning those into clicks on a page depends on the screen: on a Retina screen the image has two pixels for every page pixel, so the number is not a click position by itself.

## Install

Paste these two lines into a terminal (not into Claude):

```
claude plugin marketplace add varunmoka28/moka-harness
claude plugin install image-shrinker@moka-harness
```

## How to use

There are no commands. It works on its own whenever Claude reads an image file (png, jpg, gif, tiff, bmp, webp, heic):

- Images up to 1200 pixels wide, 1568 pixels tall and about 1.15 million pixels in total are read as they are. Those are the sizes Claude's image reader takes without shrinking again itself, so the number Claude is told stays correct.
- Larger images are read from a smaller copy, and Claude is told the original size, the new size and the number to multiply by to get back to the original image's pixels.
- heic and heif photos are always converted to png, because Claude cannot show them otherwise.
- A file whose name contains `.full.` (for example `shot.full.png`) is always read as it is. To get full size, copy the file to such a name and read the copy.
- To skip this mod for one image, tell Claude: "read the original image at full size" (it does this by reading with `offset: 1`). Claude may still shrink very large images itself.

## What it needs

To resize it uses `sips` (ships with macOS) if there is one, otherwise ImageMagick (`magick`, or `identify` and `convert`), plus `mkdir`, `chmod` and `rm`. On Linux, install ImageMagick yourself, for example `sudo apt install imagemagick`. With none of these, and on Windows, it does nothing: Claude reads your images as usual, with no errors. Needs Claude Code 2.1.287 or newer with mods enabled. No key.

## Hook events it uses

`tool.call` on Read.

## What it deletes or stops

It deletes only its own temporary copies. Each read gets one downscaled copy in `/tmp/claude-shrunk` (folder mode 0700, file mode 0600), removed with `rm -f` as soon as Claude has read it. Your original image is never changed. The mod never blocks a read: if the resize fails, or your permission settings would block or prompt for either path, Claude reads the original.

## What it sends off the machine

Nothing. No network and no model calls. Claude itself costs what it normally does.

## Turn it off / uninstall

```
claude plugin uninstall image-shrinker@moka-harness
```

You can delete `/tmp/claude-shrunk` at any time.

## Known limits

- Needs `sips` or ImageMagick (see What it needs).
- svg and pdf files are not shrunk.
- If the resize fails for any reason, Claude reads the original.
- The mod respects your permission settings. It shrinks an image only when your settings let Claude read both the original file and the smaller copy in `/tmp/claude-shrunk` without asking you. If either would be blocked or would ask you first, the mod steps aside and Claude reads the original in the usual way, so you keep your protection but get no saving.
- If you find it never shrinks anything, Claude is probably not allowed to read `/tmp/claude-shrunk` on its own. To allow it, add this line to the `permissions.allow` list in your Claude Code settings file (`~/.claude/settings.json`): `"Read(//tmp/claude-shrunk/**)"`.

## License

MIT. Copyright (c) 2026 Varun Moka; the ImageMagick fallback, the `.full.` marker and the screen-control skip are adapted from image-diet in [sergical/claude-plugins](https://github.com/sergical/claude-plugins), MIT, copyright (c) 2026 Sergiy Dybskiy. See `LICENSE`.
