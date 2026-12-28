# Live TV

Plays the channels of your own IPTV provider (television sent over the internet). It does not use LG's tuner, and the project provides
no channels, no playlist and no provider.

![The channels of Live TV, over the picture](screenshots/live.jpg)

## What to ask your provider for

One of these is enough. Providers usually send it by e-mail or show it on their site when you subscribe.

| What you have                                         | What it looks like                                                    |
| ----------------------------------------------------- | --------------------------------------------------------------------- |
| A **login** (often called _Xtream_ or _Xtream Codes_) | A server (`http://provider.example:8080`), a user name and a password |
| One **whole link**                                    | `http://provider.example:8080/get.php?username=…&password=…`          |
| An **M3U playlist**                                   | An address, often ending in `.m3u` or `.m3u8`                         |

Take the login or the whole link when you can choose: only the categories you keep are then asked for. An M3U playlist is read as a
whole each time, and the rest is thrown away.

Ask two more things: **how many screens may watch at the same time** ([why](#one-screen-at-a-time)), and, for an M3U playlist, the address
of the **programme guide** (_EPG_ or _XMLTV_). With a login or a whole link the guide's address is found by itself.

## Setting it up

You need a phone on the same home network as the TV.

1. Open **Live TV** on the TV. On first use it shows a QR code, an address and a 6-digit code.
2. Point the phone's camera at the QR code and open the page. Without a camera, open the address in a browser and type the code.
3. On the phone, fill in the **Login** tab (server, user name, password), or choose **Link** and paste the whole link or the M3U address
   there. The guide address below it is optional.
4. Press **Connect**. If something is wrong, the page says what: the address does not answer, the login is refused, the subscription has
   ended. With a login it shows until when the subscription runs and how many screens it allows, when the provider tells.
5. Switch on the categories you want and press **Send to the TV**. When there are more than twelve, those whose names carry the phone's
   language or country start switched on; with twelve or fewer, all do. Categories named as being for adults always start switched off.
6. The TV loads the channels and starts one. The guide follows and can take longer.

The page works for ten minutes, longer while you use it (half an hour at most), only with the code. It closes after your choice is sent, and
after five wrong codes: the phone then says so, and the TV shows a new code when you open the page again.

Films and series in a playlist are skipped, and so are categories that hold nothing else: Live TV is for channels.

### Changing it later

While a channel plays: **OK** > **More** > **Channels and login**. At any time, also when no channel loads: **Live TV** > **Playlist** in the
manager app. The page then opens on your categories; **Change the login** below them goes back to the first step. For the same server and user
name, the password can stay empty: the TV uses the saved one, and the guide address you gave stays. For the same server, your categories stay
switched on.

When you change the login, the playlist or the categories, the old channels and guide are removed at once and the new ones are loaded.
Favourites, recent and hidden channels are kept when only the password, the guide address or the categories change. With another server or
user name, or when you go from a playlist to a login or back, they are emptied: a provider's channels are remembered by their number there,
which stands for another channel at the next one. From one playlist to another they are kept: those channels are remembered by their id or name.

From a shell on the TV, for a playlist (this keeps all its categories):

```sh
curl -X POST localhost:8765/api/live/settings -d '{"playlistUrl":"http://...","epgUrl":"http://..."}'
```

## Keys

While a channel plays:

| Key                  | What it does                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| Up / Down, CH+ / CH- | Next / previous channel: within the favourites or the category it was picked from, else through all channels |
| OK                   | The actions: pause, programme, audio and subtitles (when the channel has a choice), favourite, more          |
| Hold OK              | The channels watched last                                                                                    |
| Left                 | The channels                                                                                                 |
| Right                | The programme of this channel                                                                                |
| Back                 | Home                                                                                                         |
| Digits               | A channel number; it opens sooner when no longer number starts with what was typed                           |
| Play / Pause         | Pause and resume                                                                                             |
| Red                  | The programme                                                                                                |
| Green                | Add to the favourites, or remove                                                                             |
| Yellow               | Audio and subtitles                                                                                          |
| Blue                 | Search                                                                                                       |
| Guide                | The channels, once [the button is learned](#the-guide-button)                                                |

The colour keys, digits and Guide do the same in the lists; in a menu and in the filters they do nothing. In a list, red and green are
for the channel in focus. Back closes what is open, one thing at a time; in a searched or filtered list it first clears the search and filters.

In the list of channels:

| Key       | What it does                                                                         |
| --------- | ------------------------------------------------------------------------------------ |
| Up / Down | Move; the channel that plays does not change                                         |
| CH+ / CH- | A page up / down                                                                     |
| Left      | The groups                                                                           |
| Right     | From the groups to the channels; from a channel to its programme                     |
| OK        | Play the channel                                                                     |
| Hold OK   | Add to the favourites, hide the channel, and among the favourites move it up or down |

The groups are **Favourites**, **Recent**, one per category, **All channels**, **Hidden** (when there are any; show a channel again
there), **Search** and **Filters** (country, language, quality; when the channels differ in them). Country codes in front of a name and
quality words behind it are left out (`FR| News FHD` reads `News`).

With the pointer of the Magic Remote, moving over the picture brings the actions, and what can take the focus can be clicked. The wheel
scrolls lists and never changes the channel.

### On Home

While the **IPTV** card has the focus, your first four favourites show over the dock with what is on. **Up** goes to them, OK opens
one directly. The guide is read from the TV: no stream is opened for this.

### The Guide button

By default the remote's Guide button belongs to LG. In the manager app, **Live TV** > **Learn the Guide key** records the
button's code; afterwards it opens the Live TV channels over whatever is running, and closes them again when they are open.
**Clear** gives LG's guide back. The button is only taken over while Live TV is on and a code is learned. It uses the same hook as
the [Input key](input-key.md).

## When a channel does not play

The screen says why, and offers **Try again**, **Previous channel**, **Channels** and, when there is more to tell, **Details**.

| The TV says                                                                       | What it means and what to do                                                                                                                              |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The server refused the stream                                                     | Often too many screens at once, or a channel blocked in your country. Stop the other screen and try again; if every channel is refused, ask your provider |
| The stream was not found                                                          | The channel is off the air or has moved. **Live TV** > **Refresh playlist and guide** in the manager app reads the channels again                         |
| The stream server reported an error, cannot be reached, or the stream is too slow | The provider's side or the internet connection. Wait: it is tried again by itself                                                                         |
| The address answers with a web page                                               | Not a video: ask your provider                                                                                                                            |
| Protected by DRM                                                                  | It cannot be played here                                                                                                                                  |
| The stream answers, but the TV could not play it                                  | Probably a format the TV cannot decode. Try another stream under **More**, or another channel                                                             |
| The TV has no network connection                                                  | Check the TV's network; it goes on by itself when the network is back                                                                                     |

Where waiting can help, the channel is tried again after 5, 15, 30 and 60 seconds. If it has several streams, they are all tried before the
screen appears. A channel that failed is marked **Not playing lately** in the list for a week, or until it plays.

When the channels themselves cannot be loaded (the login is refused, the playlist's address does not answer), the TV says why instead of
opening a channel. **OK** then opens the setup page, and the TV looks again by itself now and then.

If **no** channel plays, open the setup page again (manager app, **Live TV** > **Playlist**), choose **Change the login** and press
**Connect**: it says whether the login still works. If it does, press **Send to the TV** to load the channels again.

## One screen at a time

Many subscriptions allow one connection: one TV, phone or computer watching at a time. The setup page shows it as _one screen at a
time_. While somebody watches on another device with the same login, the provider can refuse the TV, or stop the other one. Stop watching
there first; it can take a moment before the provider notices. More screens are something only the provider can give.

Live TV itself plays one stream at a time. When you step through channels quickly, the ones you pass are not asked for: a channel
starts when the keys rest for a moment.

## How it plays

- The TV's own player plays the stream. An address ending in `.m3u8` (HLS) is given to it as it is; a provider's `.ts` address is tried as it
  is first, then the same channel as HLS. Other addresses are tried as HLS first.
- With a provider's login, channels of one category whose names differ only by the quality (`News HD`, `News FHD`) are one channel, the
  best picture first and the others as further streams. In an M3U playlist this happens only for channels whose `tvg-id` says so
  (`News.fr@HD`, `News.fr@SD`), in the order of the playlist. **More** lets you choose a stream.
- When the picture stands still for eight seconds, the stream is loaded again once; after that the next stream is tried.
- **Pause** keeps what the TV's own player holds. Playing on continues from there, and the banner says how far behind live it is; when
  the picture does not move within five seconds, or the stream ended meanwhile, the channel is loaded again, live.
- The audio track and the subtitles are remembered per channel.
- A paused picture or an open list dims after five minutes without a key, to spare an OLED panel; a picture paused for fifteen minutes
  turns the screen off. The next key only brings the picture back.
- **More** > **Stream details** shows the resolution, buffer, dropped frames and which stream is playing.
- In the last three days of a subscription, the TV says so once a day when Live TV opens (with a provider's login).
- There is no recording.

### The programme guide

- The channels and the guide are read again when they are more than twelve hours old, and the guide also when its last programme is over. The
  guide keeps the next 36 hours. **Refresh playlist and guide** in the manager app does it now.
- When the provider does not answer, the channels and the guide you have stay, and it is asked again after a minute, then less and less often.
  A guide that arrives empty, or that is a web page, does not replace a good one.
- The guide address can be an `.xml` or `.xml.gz` file. When the field is empty, the address in the playlist (`url-tvg` or
  `x-tvg-url`) is used; for a login or a whole link it is the provider's `xmltv.php` on the same server.
- A channel gets its programmes from the guide channel with the same id (`tvg-id` in a playlist). When there is none, the names are
  compared, ignoring case, accents, a leading country code (`PL:`, `NL|`), quality words (`HD`, `FHD`, `4K`) and punctuation, so
  `PL: TVP 1 HD` matches `TVP 1`.

## Privacy

- **On the TV:** the login or playlist address, the channels, the guide, and your favourites, recent and hidden channels are files in
  `/media/developer/calmtv/live/`, readable by root only. Nothing of it is sent to this project.
- **What goes out:** the TV talks to your provider (login, channels, guide, streams), to the guide's address if you gave another one, and to the
  servers the channel logos are on. Your provider can see what you watch, as with any IPTV player.
- **The setup page is not encrypted.** It is plain `http://` on your home network. Somebody on the same network who listens at that moment can
  read the login you type, so set it up at home and not on a shared or public network. The page never shows a saved password.
- Many providers use plain `http://` too; the login then also travels unencrypted to them. If yours offers an `https://` address, use it.

**Live TV** > **Remove the playlist** in the manager app deletes these files, **favourites
included**. The launcher itself still remembers the last channel's number and the audio and subtitle choices. The same from a shell:

```sh
curl -X POST localhost:8765/api/live/reset
```

This also deletes the channels, the guide and the favourites. When the TV's disk refuses it, the answer is an `error` that says so, the
playlist and the favourites stay as they were, also after a restart, and you can try again. The same goes for a new address. When the
playlist was removed but an old file could not be deleted yet, the `error` says that: nothing of it is used any more, the TV tries again
by itself and at the next start, and a new address is taken once it is gone. What a page that was still open sends about the removed playlist is
refused (409), so its favourites and recent channels do not come back.

When the TV cannot read the saved address for a moment, nothing is deleted and you are not asked to set it up again: `error` says so, no
channels, favourites or recent channels are given out (`/api/live/state` answers 503), and it tries again. A new address is taken once the old one could be
read, because it may have been removed; removing the playlist always works. The Live TV app of the new Home opens the setup by itself when it turns out that there is no
playlist, waits as long as the channels take to load, and asks again when the service was away for a moment. A file that is damaged has to be set up again; the favourites stay.

The channel list and the guide are kept with a mark of the login or address they came from (a checksum, not the login): after a restart they are
only used for that one, otherwise they are loaded again. The favourites of a provider's login carry such a mark too.

Favourites, recent channels and the failed-channel list are stored in `state.json` in the same folder.

## Turning it off

Live TV is optional. In the manager app, **Live TV** > **Show Live TV** switches it on and off. Off hides it everywhere: the Live TV button
and tile in the launcher, **Live TV** in the Inputs list, and the Guide key takeover. LG's own player and guide are used as before.
The playlist and your favourites are kept, so switching it on again brings them back.
