# minimalin reborn

[![banner](design/store/marketing-banner.png)](https://apps.rebble.io/en_US/application/63792649c6c24a000a815e70)

Updated fork based on the original minimalin watchface from [GringerApps](https://github.com/GringerApps/minimalin).

Minimalin is a fully customizable watchface that blends analog and digital for a modern and elegant look.

Minimalin uses Nupe, a custom font with numbers and icons, optimized with bitmap mapping to perfectly fit the pixel grid of the Pebble watch.

Some key features of Minimalin:

* Fully configurable colors
* Weather conditions and temperature
* Date display
* Steps from Pebble Health
* Low battery icon
* Bluetooth disconnected icon (pick your favorite)
* Rainbow hand :rainbow:

Go and grab it from [Rebble](https://apps.rebble.io/en_US/application/63792649c6c24a000a815e70) or [RePebble](https://apps.repebble.com/en_US/application/63792649c6c24a000a815e70).

[Test releases here](https://github.com/lanrat/minimalin-reborn/releases)

![Preview](design/minimalin_preview.png)

## License

[MIT](LICENSE.md) for the code.
[OFL](design/font/LICENSE.md) for the Nupe font.

## Dependencies

* [Ractive](https://github.com/ractivejs/ractive/blob/dev/LICENSE.md)
* [Slate](https://github.com/pebble/slate/blob/master/LICENSE)

## Contributing

If you would like a new feature, please [open an issue here](https://github.com/lanrat/minimalin-reborn/issues) and we'll see what we can do.

If you would like to contribute, that's awesome! But we would like you to follow these rules:

Check if an issue is already created for the issue/feature that you'd like to work on. If you'd like to work on a feature, please create an issue first and describe what you'd like to do. If your changes impact the design of the watchface or the configuration page, please provide designs and/or screenshots of your idea.
This way we'll be able to discuss the idea and see if it matches our vision before working on a PR.

## Development

### Building

```bash
make build   # release build
make debug   # same, with JS debug logging
```

`package.json` is **generated**, not tracked: `make` writes it from
`package.template.json` and fills in the version from the latest git tag. Edit
`package.template.json` for anything else (message keys, resources, capabilities).
Running `pebble build` on a fresh clone fails until `make build` (or `make
set-version`) has created `package.json` at least once.

`make test` runs the host-side unit tests (needs `libcmocka-dev`).

### Weather diagnostics build

`make diag` builds a version for tracking down weather that goes missing. It's
for our own testing; never release it. The watch logs each weather request
and its outcome, Bluetooth drops, and when the shown reading goes dimmed or
hidden; the phone logs location, the weather fetch and delivery, and every
message it sends to or receives from the watch. Opening the watchface's
Settings in the Pebble app then shows a report of both instead of the settings
page, with a button to copy it and a link on to the settings. Two quick flicks of
the wrist show the watch's own recent events on the watch; one more flick, or
8 seconds, hides them. This works even when nothing gets through to the phone; the same events go to
`pebble logs`.
Normal builds compile none of the watch side (`DIAGNOSTICS` is unset), and
the phone side is switched off in them.

### Settings page

The settings page lives in `docs/` and is served by GitHub Pages straight from
`main`, so a change there reaches everyone as soon as it merges, ahead of any
watchface release. To keep it working for older watchfaces, the watchface's JS
tells the page which settings it understands (`SETTINGS` in `src/pkjs/app.js`),
and the page shows only those options. To add a setting:

1. Add it to `SETTINGS` in `src/pkjs/app.js` (and `package.template.json`'s
   `messageKeys`, and the watch's C code).
2. Wrap its option in `docs/template/ConfigView.html` in
   `{{#if supports.your_setting }}`, so watchfaces without it don't offer it.

Watchfaces up to 2.12 don't send the list; the page treats them as supporting
the settings in `LEGACY_SUPPORTED` in `docs/index.html`. From 2.13 the JS also
sends the watchface version (`version`), which the page doesn't use yet.

### Store screenshots and banner

`scripts/screenshots.sh` captures the appstore screenshots: it makes a
`SCREENSHOT` build (mock weather, steps and status icons), photographs five
times of day on each platform's emulator, and replaces the images in
`design/store/`. Pass a prefix (and optionally platforms) to capture a variant
into `screenshots/` instead.

- It runs on Linux only: it needs bash 4 or newer, `md5sum` and `timeout`.
  macOS ships bash 3.2 and neither command, so run it in the devcontainer
  there. ImageMagick is optional; without it the animated GIFs are skipped.
- It stops every running Pebble emulator, not just the ones it started.

`scripts/banner.py` rebuilds `design/store/marketing-banner.png` from those
screenshots, using the watch frames that ship with the pinned SDK. It needs
Python 3 with Pillow (`pip install pillow`).

### SDK version

Every build uses the pebble-tool and Pebble SDK versions pinned in
`scripts/pebble-versions.env`: both GitHub workflows and the devcontainer
install them with `scripts/install-pebble.sh`, which also works locally. To move
to newer versions, check `pebble sdk list`, build and test locally with them,
then bump that file. You don't have to remember to check: the weekly
`check-versions` workflow opens an issue when either has a newer release, and
Dependabot opens a PR when the GitHub Actions the workflows use do.

### CI

`.github/workflows/ci.yml` builds and tests every pull request and every push
to `main`, and attaches the PBW to the run for trying on a watch. It uses no
secrets and only a read-only token, so it is safe to run on pull requests from
forks.

### Creating a Release

**Important**: Pebble apps require versions in `X.Y` format (patch must be 0). Use minor version bumps only.

There is no version to bump by hand: the tag is the version, and the build reads
it from `git describe`, so the released .pbw carries `X.Y.0`. Pushing a `vX.Y`
tag runs the release workflow, which builds, creates the GitHub release and
publishes to both appstores.

The appstores get one short paragraph of release notes. Write it as plain text
(Markdown isn't rendered there); a blank line ends it. Create the release either way:

- **With git:** an annotated tag, whose message's first paragraph is the store
  text. The rest of the message stays in the tag.

  ```bash
  git tag -a vX.Y -F notes.txt   # or -m "..."
  git push origin vX.Y
  ```

  Git drops lines starting with `#` from tag messages; add
  `--cleanup=verbatim` to keep them.

  The GitHub release gets notes generated from the merged pull requests.

- **On GitHub's website:** Releases → Draft a new release, type a new tag
  `vX.Y` on `main`, write the description, and publish. The description's
  first paragraph is the store text, and the description is kept as written.

### Appstore publishing secrets

On a tag push the release workflow also publishes the new release to the Pebble
(repebble) and Rebble appstores. Each store's step is skipped when its secret is
missing, so the build and GitHub release still work without them.

| Secret | Store | How to get it |
| --- | --- | --- |
| `PEBBLE_FIREBASE_REFRESH_TOKEN` | apps.repebble.com | Run `pebble login`, then copy `refresh_token` from `~/.pebble-sdk/oauth_firebase/firebase_oauth_storage.json` |
| `REBBLE_ACCESS_TOKEN` | apps.rebble.io | Log in to [dev-portal.rebble.io](https://dev-portal.rebble.io/) and copy the bearer token the portal sends in its `Authorization` header |

Both stores reject a release whose version is not greater than the latest
published one, so the tag has to bump the version.

## Credits

Weather data provided by [Open-Meteo](https://open-meteo.com/).
