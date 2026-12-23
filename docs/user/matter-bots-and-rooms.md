# Bots and rooms

A bot is an agent you keep. It has its own chat, instructions and memory, and it can work on a schedule. You can let it use a browser, email or chat apps. A room is a group chat with two to six bots.

## Make a bot

1. Turn on **Matter Bots** in **Settings → Bots and add-ons**.
2. In the sidebar's **Bots** section, click **+** and choose **New bot**.
3. Give it a name, pick a job and choose the computer it runs on. Pick **Custom** to write your own instructions.
4. Everything else is under **More options** and can stay as it is: its face, instructions, model and project, whether it checks in on unfinished work once a day, and starting from a template or a backup. A bot's project can't change later, so set it here if you want one.
5. Say hello. A new bot waits for your first message.

Right-click a bot for its overview, memory, automations and settings.

## Give it a schedule

Ask the bot, for example "every weekday at 8, tell me which pull requests are waiting on me". It posts a card and saves the automation only when you confirm. You can also add one yourself under **Automations** in the bot's menu. Automations can start on a schedule, when a web page or inbox changes, or from a webhook.

The bot's computer has to be on, with Matter running. For overnight work use a machine that stays awake, such as a [Linux server](../../matter/bot-computer/README.md).

## Give it access

A new bot can't reach your other apps. In **Bot settings**, turn on only what it needs. **Bot Email**, **Bot Slack**, **Bot Telegram** and **Bot Discord** are separate add-ons.

To connect an app, a Google account, an MCP server or an API, choose **Connections** from the bot's menu. Gmail and Google Calendar use your own Google key, and [this guide](./matter-connect-google.md) shows how to make one.

When a bot wants to send an email or message, you get a draft to edit and send. If you tick the box on a draft to always allow that recipient, later ones go out without asking. **Sends without asking** in the bot's settings lists those permissions and lets you take them back.

## Start a room

Click **+** in the **Bots** section and choose **New room**, then pick the members and who replies. In the room, `@handle` asks one bot and `@all` asks every active one. All members can read the whole conversation.

## Good to know

- Bot chats stay out of the thread list. The bot's own row shows when it is working or needs you.
- Click **Bots** in the sidebar to see every bot, what is due today and anything that needs fixing, such as a failed run or a reached turn limit. You can also bring back a retired bot there.
- **…** in the **Bots** section has **Needs you**, which lists every card, approval and question waiting on you beside your waiting chats, and your rooms.
- A quiet room leaves the sidebar. You can find it under **…**.
- A room pauses after a set number of replies, so bots can't talk to each other forever. Click **Continue** to let them carry on.
