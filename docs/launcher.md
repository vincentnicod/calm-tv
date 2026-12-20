# The launcher

The launcher replaces LG's Home. It is a web page of the project that the TV's browser runs, so it starts fast and works the
same on every supported webOS version.

![Home screen](screenshots/calm-home.jpg)

## The screen

With the default style, **Paysage**:

- **A lake at dusk** fills the screen, with a thin clock and the date resting on the water (Manrope, shipped with the launcher).
- **Dock.** One line of five white logos along the bottom, with no tiles around them. The focused one sits in a white pill (its logo
  turns dark) with its name under it. Until you change it, the dock holds the **HDMI card**, your TV app (Sunrise TV, Zattoo,
  blue TV, ...), **YouTube** and your **IPTV** player, found by their names, then the usual streaming apps.
- **White logos.** Each is made once from the app's own icon: its plain background is taken away and the rest turns white. An icon
  that is a picture, or nothing but background, shows the app's name instead.
- **All apps.** One press down: the line of logos moves up, the clock steps aside and every other app appears, sorted by how often
  you use each one (or A to Z). The focused app's name shows under it.
- **Top buttons.** The default row includes Switch, Find, Inputs, Quick settings, Settings and Customise. Existing custom rows stay as saved.

## Switch and Find

**Switch** opens only on request. Choose the top button, use the paired phone, or assign a spare app button in **Customise → Remote buttons**. OK goes back to the previous destination. Left and Right choose among up to three earlier apps and connected HDMI devices. Down opens access to Find. Back dismisses the overlay. History lives in service memory and clears when the service restarts. webOS may need to reload an app.

**Find** looks up installed apps and connected, named inputs locally. Choose the layout key to swap QWERTZ and QWERTY. Only the layout is saved. Type with the on-screen keys or a [paired phone](security.md#phone-remote). The selection opens only on confirmation. Back from a search started in Switch returns to the overlay.

For a saved row, add either control under **Customise → Top buttons → Add a button**. Switch requires the matching service and picker.

## Styles

**Customise** > **Style** switches the whole look at once, with nothing to download:

| Style | What it is |
|---|---|
| Paysage | The lake, the clock on the water and one line of white logos. The default. |
| Verre | Alpine peaks at blue hour and frosted-glass tiles with white logos; the focused tile grows and brightens. |
| Éditorial | Warm slate, a large serif clock and the apps set as words, with no icons; the focused name in italic over a hairline. |
| Lin | Warm linen, black type and paper-white cards with logos in ink; the focused card turns black. Bright in a dark room. |
| Aurore | A soft aurora that takes on the focused app's colour, a thin clock in the centre and glass pills. |
| Calm | Near-black, a large light clock and four dark cards; the focused card lights up in its app's colour. |
| Original | The original CleanYourTV look: the large name of the focused app, four wide tiles and ten columns. |

The manager app's **Theme** lists the same styles and the downloadable themes. Themes with the large name of the focused app at the
top (for example **Original**) show no names under the dock.

![All apps](screenshots/calm-all-apps.jpg)

## Keys

| Action | How |
|---|---|
| Open an app | OK |
| Open the first, second, ... card of the dock | **1** to **9**, or the **red**, **green**, **yellow** and **blue** keys |
| App options (dock, hide, uninstall) | Hold OK on an app |
| Remove a top button | Hold OK on it |
| Customise | The **Customise** button |
| Live TV | The **Live TV** button or tile |
| Switch input | The **Inputs** button |
| Put an input on Home | Hold OK on it in the Inputs list |
| Close running apps | Back on the home screen |

The Magic Remote pointer works too: pointing and clicking, and holding the button on an app for its options.

![App options](screenshots/options.jpg)

## The HDMI card

OK on the HDMI card goes straight to the device that is on, without a list:

1. the input chosen in its options (hold OK: **Always HDMI 2**), else
2. the only input with a device that is on, else
3. of the inputs with a device on, the one you opened last from here, then the one the TV marks active.

When that still leaves a choice, the inputs are listed (devices that are on first) and your choice is remembered. The card is named
after the device (its HDMI-CEC name, or the name you gave the input in LG's settings) and shows its port, with a green dot while the
device is on. Hold OK on the card for **Automatic**, **Always HDMI 1** ... **4** and **All inputs**.

![The HDMI card's options](screenshots/calm-hdmi.jpg)

## Icon and name

Hold OK on an app and choose **Icon and name...** to draw it as YouTube, Spotify, IPTV, TV, Films, Music or Sport instead of its own
icon, or to go back to **The app's own icon**. Three are automatic: **YouTube AdFree** (webosbrew) shows as YouTube, **Spotify** as
its mark alone (its own icon carries the wordmark) named Spotify, and an IPTV player (Smart IPTV, SS IPTV, IPTV Smarters, OTT Navigator,
Televizo, TiviMate, ibo Player, STZ Player, STB Emulator, ...) as IPTV, a screen with a live signal. The Input key's picker shows the
same icons.

## Uninstalling an app

Hold OK on an app and choose **Uninstall...**, then **Yes, uninstall** (Cancel is first). It is LG's own uninstall, the one LG's Home
uses, and it is offered only for apps the TV lets you remove: never LG's built-in apps, `safeupdate` and `appupdateblocker` (they keep
firmware updates away, and an update can remove root), the Homebrew Channel (removing it would lose
root) or CleanYourTV's own apps.

## System (hidden)

Press **0** three times quickly on Home to open the **System** panel. It is listed nowhere on screen. It shows the memory used and what is
still free for apps, the swap, the processor's use (all cores together) and its load, how long the TV has been on, and the ten processes
that use the most memory, with their share of the processor; processes of one name are counted together (LG runs several input apps).
It reads again every 2 seconds while open and nothing once it is closed. Back closes it.

Where the TV gives them, it also shows the chip's temperature, the Wi-Fi signal and the network speed, the free storage with the
flash chip's wear, and on an OLED the **panel**: its hours of use, the hours left before the next Pixel Refresher (LG's long
compensation, about every 2,000 hours) and any failed run. These are read only; nothing about the panel's care is changed.

## Inputs on Home

Hold OK on an input in the **Inputs** list and choose **Add to Home**, or use **Customise** > **Inputs on Home**. The input becomes a tile
in All apps, with the HDMI symbol and the name the TV gives it, dimmed while nothing is connected. It is a tile like an app: OK switches
to the input, and holding OK offers **Add to dock** and **Remove from Home**. An input in the dock also shows in the Input key's picker.
Suggested and first built by ibexes for the original CleanYourTV.

## Power off

**Customise** > **Top buttons** > **Add a button...** > **Power off** adds a button that switches the TV off completely, unlike the
remote's power key, which keeps Quick Start+ standby. It asks first. The next start is a cold boot, so it takes longer, and Wake-on-LAN
does not wake the TV.

## LG's Home for a moment

Some things are only in LG's Home. **Customise** > **LG Home** shows LG's Home for now, without a restart: about a minute with a
black screen. For a button on Home itself: **Customise** > **Top buttons** > **Add a button...** > **LG Home**. The launcher stays the Home the TV starts with. To come
back, open **CleanYourTV** from LG's app list and choose **Back to CleanYourTV**, or restart the TV. While LG's Home shows, the
[debloat](debloat.md) is lifted, because LG's Home does not start without the services it stops.

## Remote buttons

**Customise** > **Remote buttons** gives a button of the remote to an app or an HDMI input, for example the Netflix or Prime Video
button to Sunrise TV, or another one straight to the set-top box. It works from anywhere, not only on Home. The screen shows the taught
buttons as cards beside a drawing of the remote.

1. **Teach a button...**, then choose what it should open: Switch and [Quick settings](#quick-settings) come first, then the dock's apps, the HDMI
   inputs by their device and every app.
2. Press the button: the remote's app buttons pulse on the drawing while it waits. The first time, the button still does what LG made it
   do (Netflix opens): come back to Home, it is saved and the screen says so. From then on it opens your choice.

OK on a taught button changes its app or gives it back to LG; Back leaves the screen. Up to twelve buttons; teaching another button to the same app moves it.
The arrows, OK, Back, volume, mute, power and the buttons CleanYourTV already uses (Input, and the voice and Guide keys when set) are
never taken. It needs the input hook in LG's input service, like the Input key; without it the menu says so.

## Quick settings

**Quick settings**, at the top of Home between Inputs and Settings, opens a panel on the right of the screen. Give it a remote button
(Customise > **Remote buttons** > **Quick settings**) and it opens over whatever is playing, like the Inputs list on the Input key.

![Quick settings](screenshots/quick-settings.jpg)

| Row | What it does |
|---|---|
| **Picture** | LG's picture modes for what is on screen: during HDR or Dolby Vision, their own modes (the heading then says HDR or Dolby Vision). |
| **Sound** | LG's sound modes: AI Sound Pro, Standard, Cinema, Clear voice, Sports, Music, Game. |
| **Sleep timer** | LG's own sleep timer, 10 minutes to 4 hours. The heading says when the TV turns off. |
| **Screen** | Turns the screen off while the sound plays on. The next button turns it on again; volume and mute leave it off. |

Left and right change a row, OK too; the panel shows the change at once and sends it to the TV when the arrows rest. Back closes the
panel (a change on its way is still sent), and it closes itself after 20 seconds. These are LG's own settings, the same as in LG's menus,
and the panel offers only the values the TV lists for them; if the TV refuses one, the panel says so and shows what the TV kept.

**The sleep timer's warning.** A minute before a timer set here ends, a card at the bottom of the screen offers **20 more minutes**.
Otherwise the TV turns itself off as it would with LG's menu, and with SIMPLINK on the set-top box goes off with it. The timer is
LG's, so it runs even if the service stops; a timer set in LG's own menu gets no card.

![The sleep timer's warning](screenshots/sleep-warning.jpg)

Sound output (speakers, soundbar, headphones) is not in the panel: the TV does not say which outputs are connected, and choosing one
that is not would leave the TV silent.

## Idle screen, night mode, city, weather

- **Idle screen.** After 3 minutes without a key on Home (or 10, or never: Customise > **Idle screen**), everything but the background
  and a dim clock fades away and the clock moves a little each minute, so no picture stays lit on an OLED. The first key only wakes it.
- **Night mode.** From 22:00 Home is a little darker and warmer, until 6:00, or until sunrise when a city is chosen and the sun rises
  later (Customise > **Night mode** switches it off).
- **City.** Customise > **City** chooses where you are, from ten Swiss cities. The row shows today's sunrise and sunset there. The times
  are worked out on the TV from the date and the city's coordinates (the sunrise equation, within three minutes): nothing is asked of
  the network. **None** keeps the fixed hours.
- **The weather on the scene.** With the weather on, the lake (Paysage) and the peaks (Verre) show it: flat cloud banks when it is partly
  cloudy, a grey covered sky when overcast, falling rain or snow, a mist band over the water in fog, and a heavier rain with a rare soft
  flash in a thunderstorm. Clear weather leaves the picture as it is; at night everything is dimmer. It is drawn in the page and only
  moves and fades, so older TVs keep up.
- **Weather.** Customise > **Weather** turns on the temperature and the sky beside the date, for the city, from Open-Meteo
  ([Security](security.md#weather)). Without a city it first asks for one; a new city moves the weather with it. Off until turned on.
- **The time of day.** Paysage's lake and Verre's peaks follow the sun: dawn from 40 minutes before sunrise, day from 80 minutes after,
  dusk from 90 minutes before sunset to 40 minutes after, then night. With no city: dawn from 6:00, day from 9:00, dusk from 17:00, night
  from 21:00.
- **The HDMI card's name.** Hold OK on it > **Name...**: Décodeur, Box TV, Apple TV, PlayStation and others, or the device's own name.

## Running apps

Back on the home screen lists the apps that are open, as LG's Home does with its Recents on a second Back. OK closes an app,
**Close all** closes every app in the list, and Back leaves it. Closing an app also removes it from LG's recent apps.

It lists the apps the launcher knows, including the ones you hid from the grid; Home itself, CleanYourTV's own apps and the TV's
system apps are never in it. The list is read when it opens and closes when you leave Home. Suggested and first built by
Steefzar for the original CleanYourTV.

![Running apps](screenshots/running.jpg)

## Customise

![Customise menu](screenshots/customise.jpg)

**Customise** holds:

- the **style** (Paysage, Verre, Éditorial, Lin, Aurore, Calm, Original),
- the **remote buttons** given to apps or to Quick settings,
- **LG Home** and **Inputs on Home**,
- the **VPN**: on or off, the server, the kill switch and the apps that pause it ([VPN](vpn.md)),
- the **idle screen**, **night mode**, the **city** and the **weather**,
- the **top buttons** (add Switch, Find, Inputs, Quick settings, Settings, Live TV, LG Home, Power off, VPN or any app, or remove one),
- **hidden apps** (show them again),
- the **app order** (most used first, or A to Z),
- the **clock** format (automatic, 12 or 24 hour),
- **Reset customisation**.

The dock holds up to four apps. Hold OK on an app and choose **Add to dock**, **Move left**, **Move right** or **Remove from dock**.

## Inputs

The **Inputs** button lists HDMI inputs by the names LG shows, with what is connected and a marker on the active one. OK
switches to the input.

![Inputs menu](screenshots/inputs.jpg)

## Icons

Each tile uses the app's own icon. The tile colour is taken from the icon's edge colour, so an icon that reaches its edges blends
into the tile, and the ambient glow comes from the icon's most vivid colour. Colours are worked out once per app and remembered.

!!! note "Icons with a transparent margin"
    An icon that is an opaque square with a transparent margin around it (many LG icons) can look boxed in on its tile. A fix
    that fills the tile is available as a test build; see [Test builds](managing.md#test-builds).

## Language

Menus follow the TV's language: English, Dutch, German, French and Spanish.

## Themes

The look of the home screen (colours, tile and text size, columns, clock, glow, animation speed, wallpaper) is a [theme](themes.md),
chosen in the manager app.

## Settings file

Settings are stored on the TV in `/media/developer/cleanyourtv/config.json`:

| Key | Meaning |
|---|---|
| `dock` | App ids in the dock (up to four). |
| `topbar` | The buttons at the top. |
| `hidden` | App ids you hid. |
| `pinnedInputs` | The inputs on Home: `{id, label, port}`, `id` being the input's app (`com.webos.app.hdmi2`). |
| `sort` | `usage` or `alpha`. |
| `clock` | `auto`, `12` or `24`. |
| `tiles` | How apps look: `{"<app id>": {"label": "IPTV", "icon": "iptv"}}`. Icons: `youtube`, `spotify`, `iptv`, `tv`, `film`, `music`, `sport`, or `""` for the app's own. |
| `hdmi` | The HDMI card: `auto` or a port, `"1"` to `"8"`. |
| `idle`, `night`, `weather` | The idle screen (`3`, `10` or `off`), night mode (`on` or `off`), the weather's city (`lausanne`, ...) or `off`. |
| `place` | The city for the sun's times (`lausanne`, ...) or `none`. When it is missing, the weather's city is used. |
| `remap` | Remote buttons given to apps: `{"<button code>": "<app id>"}` (an input is `com.webos.app.hdmi1`, Quick settings is `__quick`). Set in Customise > Remote buttons. |

See [`config.example.json`](https://github.com/vincentnicod/calm-tv/blob/main/config.example.json). Change settings in
the launcher; the file is read and written by the service.
