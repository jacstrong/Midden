# Kiosks

A kiosk is a shared screen for the team space, such as a TV on the ops room wall or a spare monitor on your desk. It cycles through a list of screens, such as the branch graph or an attack replay, and you can steer it from your own computer while it runs.

Kiosks need a server. The standalone `.html` file has no kiosks, though its branch graph still has the **▶ Replay** button.

## Screens

| Screen            | Shows                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Branch graph      | One case's graph, zoomed to fill the width and panning slowly from the first events to the latest, with the latest events beside it. |
| Network map       | One case's network map. It needs at least one uploaded scan.                                                                         |
| Attack replay     | One case's events drawn onto the graph in order, a step at a time. See [Attack replay](#attack-replay).                              |
| World clock       | Large clocks for the zones you choose. With no zones it shows UTC and the kiosk computer's own zone.                                 |
| Day and night map | A world map with the night side shaded, the point where the sun is overhead, and clocks for your zones.                              |
| Latest activity   | The most recent changes to one case and who made them.                                                                               |
| Task summary      | One team's task counts (to do, in progress, blocked, unclaimed, overdue, done this week) and the tasks that moved most recently.     |
| Idle screen       | A decorative scene with the time, for when nothing needs watching: sunset grid, sun and hills, neon rain or lava lamp.               |

Each screen has its own display time, from 5 seconds to an hour. A kiosk can hold up to 24 screens.

## Making a kiosk

1. Open **Kiosks** in the top bar and choose **+ New kiosk**.
2. Add screens with **+ Add a screen…**, pick a case or team for each one that needs it, and set how long each shows.
3. Choose **Save**.

Anyone except viewers can make kiosks. A kiosk can be changed or controlled only by the person who made it and by admins.

A kiosk only shows what its maker can read. You can add a restricted case only if you're a member of it, and if you lose access later, the kiosk stops showing that case.

## Showing a kiosk

There are two ways to put a kiosk on a screen.

**On a computer you're signed in to,** such as your second monitor: choose **Open on this computer**, drag the new window onto that screen and press **F** for full screen. It runs under your own sign-in.

**On a screen nobody is signed in to,** such as a wall TV: pair it.

1. An admin turns pairing on, at the bottom of the Kiosks page. It's off by default.
2. On the kiosk computer, open Midden's sign-in page and choose **Use this screen as a kiosk**. The screen shows a six-character code, valid for 10 minutes.
3. On your own computer, open the kiosk, enter the code and a name for the screen under **Paired screens**, and choose **Pair a screen**.

The kiosk computer then keeps a read-only key in a cookie. With it the screen can read only its own kiosk and that kiosk's cases. It can't open the rest of Midden, change anything, or see who is online. To unpair a screen, choose **Unpair** next to it; it goes back to the pairing screen straight away. Turning pairing off stops every paired screen until it's turned on again.

## Controlling a kiosk

The **Live** panel on the kiosk's page shows what every copy of the kiosk is showing and how many screens are showing it. From there you can go to the previous or next screen, hold the current one, jump to any screen with **Show**, or pin one with **Pin** (show it and hold it there). Every screen showing the kiosk follows along.

On the kiosk itself:

| Key   | Does                                          |
| ----- | --------------------------------------------- |
| ← →   | Previous or next screen                       |
| ↑ ↓   | On a replay: back one event or on to the next |
| Space | Hold or resume                                |
| 1–9   | Jump to that screen                           |
| F     | Full screen                                   |

Using the kiosk's own keyboard holds off remote control for 30 seconds, so someone standing at the screen isn't overruled from across the room.

## Attack replay

An attack replay draws a case's events onto the branch graph one at a time, in the order they happened, with a caption for each. On a kiosk the view zooms in and follows each new event, with the host names kept at the top.

By default each event gets 8 seconds, so a long attack chain can still be read from across the room. You can pick 3 to 20 seconds per event instead, or fit the whole replay into a set time (30 seconds to 5 minutes). When it fits a set time, long quiet gaps are shortened and bursts of activity are spread out.

Each replay screen plays one of:

- **The whole case**
- **One branch:** the path to one host, meaning every event on the way to it
- **Auto:** the whole case, then each branch in turn, one each time the screen comes round

The kiosk editor shows how long one playthrough takes. If the screen's time is shorter, it offers a button to show the screen for that long; otherwise the kiosk moves on before the replay ends.

On a replay, ↓ jumps to the next event and ↑ goes back one, and it plays on from there. That works on the kiosk's own keyboard and in the app.

You can also play a replay in the app: choose **▶ Replay** on the branch graph. It uses the graph's current filters, and has play, pause and a scrubber.

## Banner and motion

- **Classification banner:** a kiosk shows the app's banner if you tick **Show the classification banner**. A banner that the server sets with an environment variable always shows, whatever the kiosk's setting.
- **Reduce motion:** stops the idle screens' animation and the transitions between screens, for slow display hardware. Kiosks also follow the computer's own reduced-motion setting.
