# The launcher

The launcher replaces LG's Home. It is a web page of the project that the TV's browser runs, so it starts fast and works the
same on every supported webOS version. This page describes it, and says so where something is only in the native Home.

## Two Homes

**Calm (native)**, *Calm Native* below, is a second Home: a program of its own in place of a web page, with the same designs, dock, menus
and languages. **It is not released.** It is written in Rust. It was built and tested on a computer with made-up data and has been opened by hand on one TV, where its first
picture came 268 to 300 ms after its start. It has not been in daily use. What you can install is the web page, called **Classic** where both are meant.

| | Classic | Calm (native) |
|---|---|---|
| To have it | [Installing](install.md) | Built from the sources, for trials only |
| Where it runs | webOS 5 and newer | Tried on one TV with webOS 25 |
| How it becomes Home | The manager's switch, or [Home Chooser](home-chooser.md) | Home Chooser only |
| Settings | In the service | A copy of its own, in Home and in the service. It starts from Classic's and leaves them alone |
| Theme from the manager | Yes | Only until a first setting is changed on it, then **Customise > Style** ([Themes](themes.md)) |
| Live TV | Part of Home | A separate app, because only a web page gets the TV's video player |
| Updates | In the manager | By hand, with its own package |
| [Easier to see](#easier-to-see), [Dashboard](#dashboard), [Named actions](#named-actions) | No | Yes, off or empty at first |
| A button of the remote [pressed twice, held, or in one app](#remote-buttons) | No | Yes |
| Own pictures, guest Wi-Fi code, copies of earlier settings | No | Yes, set up from a [paired device](security.md#phone-remote) |
| Reset customisation | At once | Asks first |

![Home screen](screenshots/calm-home.jpg)

## The screen

With the default style, **Paysage**:

- **A lake at dusk** fills the screen, with a thin clock and the date resting on the water (Manrope, shipped with the launcher).
- **Dock.** One line of five white logos along the bottom, with no tiles around them (other styles [hold more or fewer](#customise)). The focused one sits in a white pill (its logo
  turns dark) with its name under it. Until you change it, the dock holds the **HDMI card**, your TV provider's app, **YouTube** and a
  playlist player, found by their names, then the usual streaming apps.
- **White logos.** Each is made once from the app's own icon: its plain background is taken away and the rest turns white. An icon
  that is a picture, or nothing but background, shows the app's name instead.
- **All apps.** One press down: the line of logos moves up, the clock steps aside and every other app appears, sorted by how often
  you use each one (or A to Z). The focused app's name shows under it.
- **Top buttons.** The default row includes Switch, Find, Inputs, Quick settings, Settings and Customise. Existing custom rows stay as saved. There is room for twelve besides Customise; one more
  asks which button it replaces. **At home** opens the panel of your [Home Assistant](home-assistant.md); the new Home offers it once you chose
  something for it.

## Switch and Find

**Switch** opens only on request. Choose the top button, use the paired phone, or assign a spare app button in **Customise → Remote buttons**. OK goes back to the previous destination. Left and Right choose among up to three earlier apps and connected HDMI devices. Down opens access to Find. Back dismisses the overlay. History lives in service memory and clears when the service restarts. webOS may need to reload an app.

**Find** looks up installed apps and connected, named inputs locally. Choose the layout key to swap QWERTZ and QWERTY. Only the layout is saved. Type with the on-screen keys or a [paired phone](security.md#phone-remote). The selection opens only on confirmation. Back from a search started in Switch returns to the overlay.

For a saved row, add either control under **Customise → Top buttons → Add a button**. Switch requires the matching service and picker.

**Shortcuts on Switch.** Switch them on in the manager under **Input key** and three more buttons appear beside Find: Inputs, Quick settings and Network, and a fourth, **At home**, once something was chosen for that [panel](home-assistant.md#the-at-home-panel). They are off by default, and the previous app keeps the first focus either way. **Network** says how the TV is connected, turns the VPN on or off when a server was added, and opens LG's settings. The paired phone moves around on Switch itself; the panels opened from it answer to the TV remote only.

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
| Original | The first look: the large name of the focused app, four wide tiles and ten columns. |

The manager app's **Theme** lists the same styles and the downloadable themes. With Calm (native) chosen as Home, the page says that this
Home has its own designs: it follows the theme chosen in the manager only until a first setting is changed on it. Themes with the large name of the focused app at the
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

Hold OK on an app and choose **Icon and name...** to draw it as YouTube, Spotify, a playlist player, TV, Films, Music or Sport instead of its own
icon, or to go back to **The app's own icon**. Three are automatic: the **YouTube** app from the Homebrew Channel shows as YouTube, **Spotify** as
its mark alone (its own icon carries the wordmark) named Spotify, and an app that plays M3U
playlists as a screen with a live signal. The Input key's picker shows the
same icons.

## Uninstalling an app

Hold OK on an app and choose **Uninstall...**, then **Yes, uninstall** (Cancel is first). It is LG's own uninstall, the one LG's Home
uses, and it is offered only for apps the TV lets you remove: never LG's built-in apps, `safeupdate` and `appupdateblocker` (they keep
firmware updates away, and an update can remove root), the Homebrew Channel (removing it would lose
root) or Calm TV's own apps.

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
Suggested and first built by ibexes for the upstream project.

## Power off

**Customise** > **Top buttons** > **Add a button...** > **Power off** adds a button that switches the TV off completely, unlike the
remote's power key, which keeps Quick Start+ standby. It asks first. The next start is a cold boot, so it takes longer, and Wake-on-LAN
does not wake the TV.

## LG's Home for a moment

Some things are only in LG's Home. **Customise** > **LG Home** shows LG's Home for now, without a restart: about a minute with a
black screen. For a button on Home itself: **Customise** > **Top buttons** > **Add a button...** > **LG Home**. The launcher stays the Home the TV starts with. To come
back, open **Calm TV** from LG's app list and choose **Back to Calm TV**, or restart the TV. While LG's Home shows, the
[debloat](debloat.md) is lifted, because LG's Home does not start without the services it stops.

## Remote buttons

**Customise** > **Remote buttons** gives a button of the remote to an app or an HDMI input, for example the Netflix or Prime Video
button to your TV provider's app, or another one straight to the set-top box. It works from anywhere, not only on Home. The screen shows the taught
buttons as cards beside a drawing of the remote.

1. **Teach a button...**, then choose what it should open: Switch and [Quick settings](#quick-settings) come first, then your [named actions](#named-actions), the dock's apps, the HDMI
   inputs by their device and every app.
2. Press the button: the remote's app buttons pulse on the drawing while it waits. The first time, the button still does what LG made it
   do (Netflix opens): come back to Home, it is saved and the screen says so. From then on it opens your choice.

OK on a taught button changes its app or gives it back to LG; Back leaves the screen. Up to twelve buttons; teaching another button to the same app moves it.
The arrows, OK, Back, volume, mute, power and the buttons Calm TV already uses (Input, and the voice and Guide keys when set) are
never taken, nor one that another program has bound.

**Pressed twice, held, and in one app.** On the native Home, OK on a taught button also offers **Pressed twice** and **Held**: another app or
input, Switch, Quick settings, Inputs, Network, the screen off, or the pointer on Home on and off. With a second press set, one press
waits about a third of a second. The last card takes the last change back (ten steps, until the service restarts). A
[paired device](security.md#phone-remote) with the permission for settings can also choose something else for the time one app, any HDMI
device or Live TV is open, or leave the button to it. Colour, digit, channel and play buttons get that rule for HDMI devices and Live TV by
themselves when they are given a second use, because a bound button never reaches a device over HDMI-CEC. The rule takes effect up to four
seconds after the app comes to the front. A button cannot keep LG's use for one press and have another for a long one.

**Try the buttons.** On the native Home, **Try the buttons** under the taught ones shows what a press would do without doing it. Press a taught
button of the remote once, twice or longer: the screen says which press it was, where it leads, and which rule decided (everywhere, one app,
any HDMI device or Live TV). Without the remote, OK on a button offers the three presses, and **As if this were open** pretends that an app or
device with its own rule is open. Nothing is started, sent, saved or logged. The paired device's page has the same test under **Remote
buttons**, also for changes that are not saved yet. It only predicts what is set: it cannot check a device on HDMI, or whether an app will
open. While it runs, taught buttons do nothing else; buttons that were not taught, and Calm TV's own keys, work as always. Back ends it,
as do leaving the screen, a phone that loses its connection (after about four seconds) and a minute without a press. The buttons are heard
after a second or two, when the input hook has read the change.

It needs the input hook in LG's input service, like the Input key; without it the menu says so.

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

## Easier to see

In the native Home, **Customise > Easier to see** has three choices that work with every design. All are normal until you choose them.

| Choice | What it does |
|---|---|
| **Stronger contrast** | Fainter text gets stronger and what is behind it darker (in a light design, lighter). |
| **Clearer selection** | A thick ring between a light and a dark line around what is selected, so it shows by its shape too, not only by its colour. |
| **Larger text** | Text is up to 18 % larger. Where that does not fit, it is only as large as there is room, and what is large already stays. |

Moving through the list shows each choice on Home behind it; OK keeps it, Back does not. **Set all back to normal** ends all three. The
design itself is not changed, and another design keeps the choices. They apply to Home, its menus, Find, the remote buttons and the dashboard, not to
the panels that open over other apps. The quiet screen and night mode stay as dim as they are. A settings file has the choices too, and a
[paired device](security.md#phone-remote) can set them.

## Idle screen, night mode, city, weather

- **Idle screen.** After 3 minutes without a key on Home (or 10, or never: Customise > **Idle screen**), everything but the background
  and a dim clock fades away and the clock moves a little each minute, so no picture stays lit on an OLED. The first key only wakes it.
- **Night mode.** From 22:00 Home is a little darker and warmer, until 6:00, or until sunrise when a city is chosen and the sun rises
  later (Customise > **Night mode** switches it off).
- **City.** Customise > **City** chooses where you are, from ten European cities. The row shows today's sunrise and sunset there. The times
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
- **The HDMI card's name.** Hold OK on it > **Name...**: Set-top box, Box TV, Apple TV, PlayStation and others, or the device's own name.

## Checking a save in Calm Native

After editing settings on the TV, scroll to the last line in **Customise**. **Saving settings…** means confirmation is pending.
**Settings saved** means both Home and the service confirmed a copy. **Saved in Home only** means a reinstall could lose this edit.
**Saved by service only** means Home needs the service to load the change on the next start. If neither confirms, a warning appears.
The line updates when a copy catches up. A change can still be visible on screen while saving has failed.

## Status and copies in Calm Native

**Customise > Status and copies** says in a few lines how things are. It only reads: looking there changes nothing.

- **Service**: whether the service on the TV answers and how long it has been running, when it last answered, or that it has not answered
  since Home started.
- **Your changes** and **Last synced**: whether your changes are saved by the service too, and when both last had the same settings.
- **Saved copies**, with the age of the **newest** and the **oldest**. Before a paired device changes settings (once an hour is
  enough), and before you go back to earlier ones, the TV keeps a copy of the present settings, five at most. Copies that cannot be read are
  counted apart.

**Unknown** means that nobody could say it. **Not up to date** means that it is what the service said before it stopped answering.

**Compare a copy** lists the copies. One made before the TV had the time from the network says *unknown* instead of a day. OK on one shows what going back to it would change, by name and number, for example *Dock: 2 changes*.
The last line, **Earlier settings**, leads to the list of copies: OK on one asks first, then goes back to it. An older service shows its copies here, but
cannot compare them.

## When Home stays empty

The native Home shows the apps it kept from last time before the service answers. Only one that has none yet, such as the very first start,
can stay empty. After a minute and a half without apps, and one more failed try, it says in the middle of the screen what it waits for:
**Waiting for your apps** when the service does not answer, **No apps found yet** when it answers without any. Home keeps trying by itself,
and the words go when the apps arrive. Nothing opens and no button is chosen by itself.

While the service has not answered, **Customise** (the pencil) opens the list **Home** at once: LG Home, Luma and Home Chooser, and
**Status and copies**. A visit does not change which Home the
TV starts with; only Home Chooser does that, when you choose there. One that cannot be opened says so and you stay on this Home.

## Sharing shortcuts

App launch arguments stay on the TV. A paired phone can reorder existing shortcuts without seeing those arguments.
A settings file moved to another TV carries the buttons without those arguments.

## Named actions

One name for several steps, for example *Movie night*: a scene of Home Assistant, a picture mode, the sleep timer and an app. Make them on a
paired device, under **Actions**. A step is a scene or script of [Home Assistant](home-assistant.md), a picture or sound mode, the sleep timer,
the screen off, or an app; an action has up to six, carried out in their order until one does not work.

Start one with

- a **button of the remote**: [Remote buttons](#remote-buttons), then its name. It works over whatever is playing,
- a **button at the top of Home**: Customise > Top buttons > Add a button, then its name, or **Top buttons** on the paired device,
- the list: the top button **Actions**.

**Run at once** or **Ask on the TV** is your choice for each action. A new one runs at once, but one with a script asks until you choose
otherwise, because a script can do anything in your home. One that asks shows its steps first: on Home with **Cancel** in front, from a button of
the remote in a panel where OK runs it and Back leaves. When somebody changes an action while its steps are on the screen, the yes does nothing:
the new steps are shown and it asks again. Holding OK on any action of the list shows the same page as a preview: it sends nothing, neither to
Home Assistant nor to the TV.

A button keeps the action when it is renamed or changed. After it was removed, its button at the top is hidden, and one on the remote says so. When
a step does not work, a panel or a line says which. Actions are kept on the TV, not in the settings file or its copies.

## Dashboard

A page of widgets in the native Home, off by default. **Customise > Dashboard** turns it on and adds a **Dashboard** button above the dock.
With twelve buttons there already, Home asks which one it replaces and changes nothing until you choose.
Nothing else on Home changes, and Up and Down do what they always did. The arrows go from widget to widget, OK opens what belongs to one,
and holding OK offers **Move**, **Another size** and **Remove**. While a widget is moved, the others make room and go back when it passes on.
**Widgets** below them lists what there is to add. Back or Home returns to Home; so does opening an app, and the idle screen. A
[paired device](security.md#phone-remote) can turn it on and choose the widgets too.

| Widget | Shows |
|---|---|
| Clock | The time and the date |
| Weather | The weather now, as beside the clock |
| Sunrise and sunset | For the chosen city |
| Forecast | The days ahead for the weather's city, from Open-Meteo |
| World clocks | The time in up to nine cities. OK chooses them |
| Calendar | What is on and comes in the next two weeks, from the secret address (ICS) of a calendar. Enter it on a paired device, under Calendar; there you also choose whether titles show |
| Network | How the TV is connected and whether there is internet |
| VPN | Its state and server. OK opens the VPN menu |
| TV health | Memory, processor, temperature, storage and how long the TV has been on. OK opens System |
| Favourite channels | What is on and what follows on the favourites of Live TV, from its guide. OK opens Live TV |

A widget with data from elsewhere shows when it was read, and **not up to date** when it is older than it should be. Data is asked for only
while the dashboard is open, never at the start of the TV, within a time limit, a size limit and a number of requests a day for each widget.
Offline, the last data stays for a while with its time. The sources are a fixed list in the service; none can be added by an address or a
script.

**Customise > Dashboard > Hide private details from phones** covers the titles in the calendar while a paired device
looks at the screen. It is off by default and is there with a service that knows it. [What it hides](security.md#phone-remote).

## Running apps

Back on the home screen lists the apps that are open, as LG's Home does with its Recents on a second Back. OK closes an app,
**Close all** closes every app in the list, and Back leaves it. Closing an app also removes it from LG's recent apps.

It lists the apps the launcher knows, including the ones you hid from the grid; Home itself, Calm TV's own apps and the TV's
system apps are never in it. The list is read when it opens and closes when you leave Home. Suggested and first built by
Steefzar for the upstream project.

![Running apps](screenshots/running.jpg)

## Customise

![Customise menu](screenshots/customise.jpg)

**Customise** holds:

- the **style** (Paysage, Verre, Éditorial, Lin, Aurore, Calm, Original, and in Calm Native the downloaded ones),
- the **remote buttons** given to apps, inputs or Quick settings,
- **LG Home**, or **Home** when Home Chooser starts this one: LG Home, Luma and Home Chooser,
- **Inputs on Home**,
- the **VPN**: on or off, the server, the kill switch and the apps that pause it ([VPN](vpn.md)),
- the **idle screen**, **night mode**, the **city** and the **weather**,
- **Dock**: how to change it (hold OK on an app),
- the **top buttons** (add Switch, Find, Inputs, Quick settings, Settings, Live TV, LG Home, Power off, VPN or any app, or remove one),
- **hidden apps** (show them again),
- the **app order** (most used first, or A to Z),
- the **clock** format (automatic, 12 or 24 hour),
- **Reset customisation**: the dock, hidden apps, names, order, top buttons, the chosen input, the clock, idle screen, night mode, weather and
  city. The style and the remote buttons stay.

Calm Native also has:

- [Easier to see](#easier-to-see) and [Status and copies](#status-and-copies-in-calm-native),
- [Dashboard](#dashboard), with a service that knows it,
- **Own pictures**, **Guest Wi-Fi** and **Earlier settings**, once a [paired device](security.md#phone-remote) sent or changed something,
- **Pointer on Home**, only while it is off,
- a question before **Reset customisation**, with **Cancel** first. It says what is reset and what stays.

How many apps the dock holds comes from the style: five in Paysage, Verre and Aurore, four in Éditorial, Lin, Calm and Original. Of the
downloadable themes Bloom has six, Horizon seven and the others four. Hold OK on an app and choose **Add to dock**, **Move left**, **Move right** or **Remove from dock**.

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

Menus follow the TV's language: English, Dutch, German, French and Spanish. The manager app and the page on a paired phone are in English only.

## Themes

The look of the home screen (colours, tile and text size, columns, clock, glow, animation speed, wallpaper) is a [theme](themes.md),
chosen in the manager app. Calm Native [keeps its own](#two-homes).

## Settings file

Settings are stored on the TV in `/media/developer/calmtv/config.json`:

| Key | Meaning |
|---|---|
| `dock` | App ids in the dock (as many as the [style has places](#customise)). |
| `topbar` | The buttons at the top. |
| `hidden` | App ids you hid. |
| `pinnedInputs` | The inputs on Home: `{id, label, port}`, `id` being the input's app (`com.webos.app.hdmi2`). |
| `sort` | `usage` or `alpha`. |
| `clock` | `auto`, `12` or `24`. |
| `tiles` | How apps look: `{"<app id>": {"label": "IPTV", "icon": "iptv"}}`. Icons: `youtube`, `spotify`, `iptv`, `tv`, `film`, `music`, `sport`, or `""` for the app's own. |
| `hdmi` | The HDMI card: `auto` or a port, `"1"` to `"8"`. |
| `idle`, `night`, `weather` | The idle screen (`3`, `10` or `off`), night mode (`on` or `off`), the weather's city (`brussels`, ...) or `off`. |
| `place` | The city for the sun's times (`brussels`, ...) or `none`. When it is missing, the weather's city is used. |
| `remap` | Remote buttons given to apps: `{"<button code>": "<app id>"}` (an input is `com.webos.app.hdmi1`, Quick settings is `__quick`, a named action `__act.<id>`). Set in Customise > Remote buttons. |

See [`config.example.json`](https://github.com/vincentnicod/calm-tv/blob/main/config.example.json). Change settings in
the launcher; the file is read and written by the service.
