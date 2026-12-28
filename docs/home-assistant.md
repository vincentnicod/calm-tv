# Home Assistant

What Calm TV and [Home Assistant](https://www.home-assistant.io) can do for each other. Everything here is off until you connect it, and
the TV works the same without it.

| | |
|---|---|
| **See and switch your home from the sofa** | The **At home** panel over the picture: lights, switches, fans, heating, blinds, speakers, scenes, scripts and sensors you chose. |
| **One button for several steps** | A [named action](launcher.md#named-actions): a scene, a picture mode, the sleep timer and an app, from a button of the remote or the top of Home. |
| **Talk to it** | [Voice](voice.md#home-assistant-assist) sends what you said to Assist and shows its answer. |
| **Messages on the TV** | A [picture notification](notifications.md#home-assistant), such as the camera when somebody rings. |
| **Turn the TV on or off, change its volume, input or app** | Home Assistant's own [LG webOS TV](https://www.home-assistant.io/integrations/webostv/) integration does this. Nothing of ours is needed for it. |

All of this has been tested with a made-up Home Assistant on a computer. It has not been tried with a real one or on a TV yet.

## Connect it

1. In Home Assistant, open your profile, then **Security**, and make a **long-lived access token**. A user of its own for the TV, without
   administrator rights, keeps what the token can do small.
2. On the TV, open the manager app: **Home Assistant** > **Set up from your phone**. Scan the code, and type the address, for example
   `http://homeassistant.local:8123`, and the token. If the TV does not find that name, use the address in numbers.
3. **Connection** tests it and shows the name of your home.

Voice need not be installed. **Disconnect** forgets the address and the token; also delete the token in Home Assistant, then nobody can use it.

## The At home panel

Choose what it shows on a [paired phone or computer](security.md#phone-remote) that may change Home's settings: **Edit Home** > **At home**,
then search by name. There is room for eight. This page belongs to the native Home, so the native Home has to be installed.

Open the panel with

- a button on Home: Customise > Top buttons > Add a button, or **Top buttons** on the paired device, then **At home**. It is offered once
  something was chosen,
- a button of the remote: Home > Customise > Remote buttons, or **Remote buttons** on the paired device, then **At home**,
- **Switch**, when its [shortcuts](launcher.md) are on,
- the manager, to try it.

| Button | What it does |
|---|---|
| Up, down | From one to the next |
| OK | Turns a light, switch or fan on or off. A blind opens or closes, and stops while it moves. A speaker plays or pauses, or is switched on. A scene runs. A script asks for a second OK. |
| Left, right | Brightness and how far a blind is open, in steps of ten percent; the volume in steps of five; the temperature in the steps of your heating. With a lower and an upper temperature, both move together. |
| Back | Closes it. It also closes by itself after 20 seconds, but not while a blind moves (two minutes at most), so that OK can still stop it. |

A change shows at once. If Home Assistant does not report the same within ten seconds (45 for a blind), the panel says
**It did not change** and shows what is true. Without an answer it says so and shows no old values. While Home Assistant is slow, the names are there
at once and their state follows.

Some radio blinds and sockets never say how they are. The panel then says **Unknown**: Left closes or switches off, Right opens or switches on, and
OK stops a blind. A held arrow is one command for them.

**What cannot be chosen:** locks, alarms, garage doors, gates, doors and windows that open by themselves, cameras and people. Home Assistant
keeps blinds and garage doors in one group, so a blind counts only when its type there is awning, blind, curtain, shade or shutter. The TV asks
for that type again before every move. If your blind is not in the list, change
its [type in Home Assistant](https://www.home-assistant.io/integrations/cover/) first.

Anyone who holds the remote can use the panel, without a password. The same is true for a script or a switch that opens a door: do not put one there.

## What goes where

The TV asks your Home Assistant, at the address you typed, and nobody else. The panel asks only while it is open, about the things on it; the
list of everything is read only while you choose. The address and the token stay on the TV, in a file only root can read. With an `http://`
address the token can be read on your home network. See [Security](security.md#home-assistant).

## When it does not work

| It says | Try |
|---|---|
| Home Assistant does not answer | Is it running, and on the same network? Try the address in numbers. With `https://` and a certificate of your own, switch on **Accept a self-signed certificate**. |
| Home Assistant refused the access token | Make a new token and enter it again. |
| Not available | Home Assistant itself cannot reach that device, or it has another name now: remove it and add it again. |
