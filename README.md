<h1><img src="docs/images/icon.png" width="44" align="top" alt=""> Respray</h1>

Give any website a new paint job in [Ardia](https://github.com/ardia-browser/ardia). Change its colours, fonts and size, and zap the parts you never want to see again. They're still gone the next time you visit.

It's for anyone who moved to Ardia and misses Arc's Boosts.

![Recolouring a news site, changing its font, then zapping a banner and a newsletter box](docs/images/respray.gif)

| Before | After |
| --- | --- |
| ![A bright news site with a yellow sale banner and a red newsletter box](docs/images/before.png) | ![The same site in dark blue, without the banner and the box](docs/images/after.png) |

## What it does

- **Colours.** Drag two dots: the big one sets the background, the small one the highlights (links, buttons, icons). Photos and videos keep their own colours.
- **Dark or light.** The light bulb flips a site. Sliders set contrast, brightness and saturation.
- **Fonts, size and case.** 20 fonts, text from 90% to 150%, and lower, UPPER or Title Case.
- **Zap.** Click something to hide it for good, or hide everything like it. Every zap can be undone.
- **Code.** Add your own CSS and JavaScript to a site.
- **Several per site.** Keep more than one respray for a site, name them, and switch each on or off.

<p align="center">
  <img src="docs/images/panel-colour.png" width="200" alt="The panel with the colour wheel showing">
  &nbsp;&nbsp;
  <img src="docs/images/panel-sliders.png" width="200" alt="The panel with the contrast, brightness and saturation sliders open">
  &nbsp;&nbsp;
  <img src="docs/images/panel-zapping.png" width="200" alt="The panel with Zap switched on">
</p>

## Install

You need Ardia 0.2.51 or later on a Mac. Respray hasn't been tried on Windows or Linux.

1. Download the latest `respray` zip from [Releases](../../releases/latest) and unzip it. You get a folder called `respray`.
2. In Ardia, open **Settings › Plugins**, click **Show in Finder**, and put the `respray` folder there.
3. Back in **Settings › Plugins**, switch Respray on and approve what it asks for.

Or from a terminal, with the `ardia` command installed:

```bash
git clone https://github.com/ody553y/ardia-respray.git
ardia plugins install ./ardia-respray/plugin
```

To update, do the same with the newer version. With the command, add `--force`. Your resprays are kept.

## Use it

Open a website, then do any of these:

- click the brush in the address bar
- right-click the page and choose **Respray this site**
- run **New Respray** from the command bar
- press <kbd>Cmd</kbd> <kbd>Option</kbd> <kbd>Z</kbd>

Everything saves as you go, except JavaScript: press **Save**, then reload the page to run it.

### Zapping

Click **Zap**, then click something on the page. **Zap This** hides that one thing. **Zap All Related** hides everything like it: move across the bar to catch more or less, and the number shows how many. The up and down arrow keys pick a bigger or smaller part of the page. The arrows at the bottom left bring things back.

![Choosing what to zap on the demo site](docs/images/zap.png)

## Privacy

Your resprays are saved on your Mac, and there are no accounts or analytics. Respray asks to read and change every website because you can use it on any of them.

To recolour a page, it sometimes has to download a stylesheet or image that page already uses. It does that without your cookies.

## Good to know

- A respray covers one address, with or without `www.`. Subdomains count as separate sites.
- Some parts of a page have nothing lasting to recognise them by. If a site is redesigned, a zapped part can come back, and you'd zap it again.
- Logos that are image files keep their own colours.
- It works in Ardia's normal (Chromium) tabs, not in WebKit tabs.
- A page that is loading at the very moment you switch Respray on or update it can get stuck. Reload it.
- With two windows side by side, one in a dark space and one in a light space, the brush is only the right colour in the window you're using.
- A website can tell that Respray has changed its page. It can't see your other resprays or use the panel.

## For developers

[docs/developing.md](docs/developing.md) explains how it's built. To check that it still works, for example after an Ardia update:

```bash
node test/smoke.mjs          # a few minutes
node test/smoke.mjs --all    # about ten minutes
```

The tests run in a hidden, throwaway Ardia, so the one you browse with isn't touched. They need Node 22.

## Credits

- The colour engine is built from [Dark Reader](https://github.com/darkreader/darkreader) (MIT).
- The rule that matches the brush to Ardia's sidebar icons comes from [Ardia](https://github.com/ardia-browser/ardia) (Apache 2.0).
- The idea is from Arc's Boosts. Respray contains none of Arc's code or artwork.

Respray is under the [MIT licence](LICENSE); the notices for the parts above are in [plugin/licenses](plugin/licenses/NOTICE.txt). It's a personal project, not connected to Ardia, The Browser Company or Dark Reader.
