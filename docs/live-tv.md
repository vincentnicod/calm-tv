# Live TV

Plays an M3U playlist of your own, for example from a tuner or a media server at home, or from a provider you subscribe to. It does not use LG's tuner, and the project provides no channels
and no playlist.

![Live TV guide](screenshots/live.jpg)

## Setting it up

On first use the screen shows an address and a 6-digit code.

1. Open the address on a phone or computer on the same network as the TV.
2. Enter the code.
3. Paste your M3U playlist address (and the XMLTV guide address if the playlist does not carry one).

The page closes by itself: once the address is saved, after ten minutes, or after five wrong codes.

From a shell on the TV instead:

```sh
curl -X POST localhost:8765/api/live/settings -d '{"playlistUrl":"http://...","epgUrl":"http://..."}'
```

## Turning it off

Live TV is optional. In the manager app, **Live TV** > **Show Live TV** switches it on and off. Off hides it everywhere: the Live TV button and tile in
the launcher, **Live TV** in the Inputs list, and the Guide key takeover (below). LG's own player and guide are used as before.
The playlist and your favourites are kept, so switching it on again brings them back.

## Keys

| Key | Watching | In the guide (OK) |
|---|---|---|
| Up / Down, CH+ / CH- | Next / previous channel | Move; CH+ / CH- page |
| Left / Right | Channel banner (now and next) | Previous / next tab |
| Digits | Jump to a channel number (playlist order) | Same |
| OK | Open the guide | Play the channel |
| Guide | Open the guide | Close the guide |
| Green | Add / remove favourite | Add / remove favourite |
| Yellow | Player menu (favourite, stream, statistics) | Filters |
| Blue | Statistics | |
| Red | | Search (the TV's keyboard) |
| Back | Return to the launcher | Clear filters and search, then close the guide |

The tabs are **All channels**, **Favourites**, **Recent** and one per category of your playlist. Channels show badges for country,
language and quality when the playlist names them (for example `NL`, `EN`, `HD`). Filters narrow the list by country, language and
quality; search matches names across all channels.

### The Guide button

By default the remote's Guide button belongs to LG. In the manager app, **Live TV** > **Learn the Guide key** records the
button's code; afterwards it opens the Live TV channel guide over whatever is running, and closes it again when Live TV is open.
**Clear** gives LG's guide back. The button is only taken over while Live TV is on and a code is learned. It uses the same hook as
the [Input key](input-key.md).

## How it plays

- The TV's own player plays **HLS** (`.m3u8`).
- Stepping through channels with Up/Down starts the new channel only when the keys have paused for 180 ms. Channels you skip
  are never requested from your provider, which matters for accounts that allow one connection.
- The player uses one video element for the whole session instead of creating one per channel.
- The guide (XMLTV) is refreshed twice a day and keeps 36 hours.
- A playlist can have up to 48 MB (about 170,000 channels) and must be there within three minutes. A guide can have up to 512 MB unpacked,
  within ten minutes, and 300,000 programmes in those 36 hours are kept. An address that gives something else, such as a video stream, is
  given up at once. In the manager app the last error, also of the guide, is under **Live TV** >
  **Refresh playlist and guide**. When there are no channels, the Live TV app of the native Home shows the reason after a few seconds.
- The guide address can be an `.xml` or `.xml.gz` file. When the field is empty, the address in the playlist (`url-tvg` or
  `x-tvg-url`) is used; for an Xtream playlist (`…/get.php?username=…&password=…`) it is the provider's `xmltv.php` on the same server.
- A playlist channel gets its programmes from the guide channel with the same `tvg-id`. When there is none, the channel's name is
  compared with the guide channel's names, ignoring case, accents, a leading country code (`PL:`, `NL|`), quality words (`HD`, `FHD`, `4K`)
  and punctuation, so `PL: TVP 1 HD` matches `TVP 1`.
- An Xtream link ending in `.ts` (`…/live/<user>/<password>/<id>.ts`) is played as it is first. The provider's HLS (`.m3u8`) and a
  `.ts` marked as HLS are tried after it, because on webOS 5 and 6 they can stall for 15 seconds before the next try starts.
- When a playlist lists the same channel in several qualities (for example `HD` and `SD`), they are merged into one channel with
  several streams. If one does not start, the next is tried; a stream that stalls is reloaded once.
- When a channel does not play, the screen says why: the server refused it, the stream is gone, it needs DRM, it is not video, or
  it is too slow.
- **Statistics** (Blue) show the resolution, buffer, dropped frames and which stream is playing.

There is no recording and no pause.

## Where it is stored

The playlist address, which usually contains an access key, is stored only on the TV, in
`/media/developer/calmtv/live/`, readable by root only. To clear it:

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

The channel list and the guide are kept with a mark of the address they came from (a checksum, not the address): after a restart they are
only used for that address, otherwise they are loaded again.

Favourites, recent channels and the failed-channel list are stored in `state.json` in the same folder.
