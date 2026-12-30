# Streams

## Streams allowed, sharing and who is watching

- **Streams allowed**: set per saved profile (✎ on the login in Settings → TV service). Counted across every screen using this proxy; when all are in use, a new channel says so instead of stalling. A channel asked for just as another screen stops waits up to 3 seconds for the freed stream, first come first served: a screen that started waiting earlier gets it first. Set 0 for no limit.
- **Sharing a channel**: when two screens, or a screen and a recording, are on the same channel, the proxy opens it once and both read it, so it counts as one stream and a second screen on that channel gets in even when every stream is in use. A screen that joins starts at the newest keyframe, so it shows a picture at once. Rewind and Stop stay per screen. Who's watching marks such screens "shares a stream with N more". The second picture of Two channels, and channels the provider sends as HLS, are not shared. `SHARE_STREAMS=off` turns it off.
- **Who's watching** (admins only; listed in **Settings → Admin**, and in a window from its button): every stream playing through the proxy right now, with the channel, the device ("Chrome on Android phone", "Samsung Internet on TV"), its home network address and how long it has been playing; your own screen is marked. It refreshes every 5 seconds. **Stop** (click twice: Stop, then Sure?) ends a stream and frees its slot at once; that screen shows "Stopped by an admin" and doesn't reconnect until someone picks a channel again. No links or logins are shown. To become an admin, open **Settings → Admin** and enter `ADMIN_PIN`; **Leave admin** is at the bottom of the list.

## Channel health

After you watch a channel, the player tells the proxy how it went: how long the picture took, stalls, reconnects,
whether it failed, the picture size and bitrate, and how long it played. Only the channel's id goes with it (the
provider's host and stream number, or a scrambled form of any other link), never a link or a login. Nothing is
tested in the background: only what people actually watch counts. A full stream limit, a screen waiting for a free
stream, an admin Stop or a kid profile's refusal don't count against a channel. Leaving while a channel is still loading
counts as a slow start after 8 seconds and as "didn't load" after 20; sooner than that says nothing. These figures also
give the load times in the channel list (see [Channels and guide](channels-and-guide.md)).

- **Settings → Channel health** lists the channels that have been watched, worst first: *Good*, *Some trouble* or
  *Unreliable* with a score out of 100, how many times it was watched and failed, and the usual time to picture.
  When trouble was seen on several screens it says it's likely the provider; on one screen only, maybe that screen
  or its network. **Reset** forgets one channel; an admin can reset every channel.
- **Pick copies by** (same place, for this screen): *Best picture* (as before), *Most reliable* (the copy that has
  played best here first) or *Balanced* (best picture, unless that copy keeps failing). A copy you picked yourself
  still wins. A copy that failed gets tried again as time passes, because older sittings count for less.
- The copies dialog marks each copy Good, Some trouble or Unreliable, and the statistics overlay (D) shows the
  playing copy's health.
- Shared by everyone in the household and kept on the server (`channel-health.json` in the data folder), at most
  2,000 channels × 20 sittings, each forgotten after 30 days.
