# Connect Gmail and Google Calendar

Matter has no Google key of its own. To let a bot use Gmail or Google Calendar, you make a key in Google Cloud and save it on the computer the bot runs on. It is free and you do it once. The same key works for both apps and for every bot on that computer.

If a bot only has to see your events, you can skip all of this. Open the bot's settings, go to **Calendar**, click **Add subscription** and paste the calendar's private `.ics` address.

## 1. Make a project

1. Open [Google Cloud](https://console.cloud.google.com/) and sign in.
2. Open the project menu at the top, click **New project**, name it (for example "My Matter key") and create it.
3. Check that the new project is selected in the menu at the top. Every step below happens in this project.

## 2. Turn on the two APIs

1. Open the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) page and click **Enable**.
2. Open the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) page and click **Enable**.

You can leave out the one you don't want.

## 3. Fill in the sign-in screen

1. Open the menu, then **Google Auth platform**, and click **Get started**.
2. Enter an app name and your email address.
3. For the audience, choose **External**. If your account belongs to a company or school that uses Google Workspace and the bot only uses accounts from there, choose **Internal**.
4. Finish the form.
5. If you chose **External**, open **Audience** and add your own address under **Test users**. Add every Google account you want to connect.

## 4. Make the key

1. In **Google Auth platform**, open **Clients** and click **Create client**.
2. For the application type, choose **Web application**.
3. Under **Authorized redirect URIs**, click **Add URI** and paste this address exactly:

   ```text
   http://127.0.0.1:3773/api/mattr/bots/google/oauth/callback
   ```

4. Click **Create**, then download the JSON file. Google shows the secret only this once. If you lose the file, add a new secret to the client and download that.

Treat this file like a password. Don't send it to anyone or put it in a project folder.

## 5. Save the key on the bot's computer

On a Mac, open Terminal and run this command. Change the first path to the file you downloaded.

```sh
install -m 600 ~/Downloads/client_secret.json ~/.antimatter/userdata/secrets/matter-google-oauth.json
```

On a Linux machine set up with the [Linux host guide](../../matter/bot-computer/README.md), copy the file there first and save it as `~/.local/share/matter-bot-host/userdata/secrets/matter-google-oauth.json`. On any other Linux machine the folder is `~/.matter/userdata/secrets`, or `~/.t3/userdata/secrets` if Matter already ran from there.

`-m 600` makes the file readable only by you. Matter ignores the file without it.

Then restart Matter on that computer, because it reads the key when it starts. Restarting stops agents that are working, so wait until they are done. Delete the downloaded copy.

## 6. Sign in

1. Open the bot and choose **Connections** from its menu.
2. Click **Add** next to Gmail or Google Calendar. If it still says **Set up**, see [below](#if-something-goes-wrong).
3. Sign in with Google. Google may warn that it hasn't verified the app. The app is the one you just made, so click **Advanced** and continue.
4. Go back to Matter. The account shows as connected.

The bot can only read at first. To let it draft mail or add events, click the connected app in **Connections**, choose **Read and write**, click **Add another account** and sign in with the same account. Matter still asks you before a bot changes anything, unless you allow a tool yourself.

If you sign in from your phone or another computer, the last page can't load, because its address points to the bot's computer. Copy the full address of that page and paste it where Matter asks for the callback.

## The 7-day limit

A new External app is in **Testing**. Google ends every sign-in to a testing app after 7 days, so the bot loses access each week and Matter asks you to connect again.

To stop that:

1. In **Google Auth platform**, open **Audience** and click **Publish app**. The status changes to **In production**.
2. Connect the account in Matter once more. Sign-ins from before you published still end after 7 days.

Publishing doesn't list your app anywhere and doesn't give anyone access to your mail. Google may offer to verify the app. You don't need that for your own use, but Google keeps showing the warning at sign-in and lets at most 100 accounts use the app.

An **Internal** app has no testing status to publish.

## If something goes wrong

- **Matter still says Set up.** Check that the file has exactly the name above, is in the right folder on the bot's computer and was saved with `install -m 600`. Then restart Matter.
- **Google says redirect_uri_mismatch.** The address in step 4 must match exactly, with `http`, `127.0.0.1` and no slash at the end. If you change it, download the file again and repeat step 5.
- **Google says access is blocked or the app is being tested.** Add the account under **Test users** in step 3.
- **The page after signing in doesn't load on the bot's own computer.** Another app may be using port 3773, and Matter then moves to the next free one. Paste the address of that page into Matter to finish.
- **Matter connects but can't read anything.** Check that the API is enabled in step 2, in the same project as the key.

To remove access, disconnect the account in **Connections**. You can also remove the app in your [Google Account](https://myaccount.google.com/connections).
