# Quiver artwork

The two arrow feathers form the tail of the Q. All lettering is drawn as SVG
paths, so the logos work without a font download.

| Use | Light background | Dark background |
| --- | --- | --- |
| Header or README | [quiver.svg](quiver.svg) | [quiver-dark.svg](quiver-dark.svg) |
| Compact logo | [mark.svg](mark.svg) | [mark-dark.svg](mark-dark.svg) |

Use [mark-mono.svg](mark-mono.svg) for a single color. The [feature icons](icons/)
share a 24 × 24 grid. Inline them to inherit the text color through `currentColor`;
the accent is teal (`#009FAE`). Use `aria-hidden="true"` beside a visible label.

## Website icons

Copy the contents of [web/](web/) to the site's public root and add these
links to the page head:

```html
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">
```

The favicon uses wider gaps for small tabs. For app icons, [icon.svg](web/icon.svg)
adds a solid background and room for a circular crop. The
[192 px](web/icon-192.png) and [512 px](web/icon-512.png) exports are ready
for a web app manifest.
