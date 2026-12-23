# Use Matter from your phone

Your phone is a remote control. The agents keep running on your Mac or server, so that machine has to stay awake.

There are two ways to use Matter on a phone. The web app works on any phone and takes a minute. The iPhone and iPad app is a preview that you build yourself with a Mac and Xcode. There is no Android app yet.

## The web app

1. On the machine that runs your agents, open **Settings → Machines → Sharing & access** and turn on **Matter Connect** or **Tailscale HTTPS**. **Network access** also works on the same Wi-Fi.
2. Under **Authorized clients**, click **Create link**.
3. Scan the QR code with your phone, or open the link there.
4. To get an icon on your Home Screen, use your browser's Add to Home Screen.

## The iPhone and iPad app

You need a Mac with Xcode, an Apple ID (a free one works) and a cable. You also need your Apple team ID and a bundle ID of your own. [Building from source](../build-from-source.md#iphone-and-ipad) shows how to find the team ID and prepare the phone.

From `apps/mobile` in a checkout, run:

```bash
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_APPLE_TEAM_ID=YOUR_TEAM_ID \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.yourname.matter \
vp run ios:release --device
```

Then open the app and scan a pairing code from **Settings → Machines → Sharing & access** on your Mac, or sign in to Matter Connect.

## Good to know

- With a free Apple ID the app stops opening after seven days. Run the command again to renew it.
- An app you build this way can't get push notifications. Home Screen widgets and Live Activities work, but they can fall behind while the app is in the background.
- If Apple says you have too many App IDs, add `T3CODE_IOS_VOICE_ACTIVITY=0` to the command. That leaves out the widgets and Live Activities.
- Lost your phone? Revoke it under **Settings → Machines → Sharing & access → Authorized clients** on the machine it was paired with.
