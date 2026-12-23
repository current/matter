# Privacy

Last updated December 23, 2026

Matter runs on your own computer and keeps your chats and projects there. This policy covers what leaves it when you use a Matter account: Matter Connect, which links your computers and phones, and shared pages on share.matter.pm. If you never sign in, neither service gets anything from you.

## Your account

Sign-in is handled by Clerk. It holds your email address, how you sign in and your sessions. Our own services know your account by its ID, and hold your email address only while an account is being deleted.

When a new computer asks to join by email address, we compare it with the verified addresses of your account. For that we keep a scrambled form of those addresses for about ten minutes.

## Computers you link

For each linked computer we store:

- its ID, its name and its public key
- the web address it can be reached at, and whether that is a tunnel we set up
- your choices for notifications and for holding webhooks
- when it was linked, changed or unlinked, and which phone linked it

If a computer asks to join your account and waits for your approval, we also store its name, system and Matter version, a scrambled form of the email address it asked for and of the network it asked from, and, where our host reports it, the country, city and network owner. These requests are deleted about a week after they expire.

## Tunnels

If you turn on remote access, we set up a tunnel at Cloudflare and store its name, its address and the encrypted key that opens it. What you do through the tunnel passes through Cloudflare. We don't store it.

If you ask us to hold webhooks while your computer is off, we store each request, with its contents, until your computer takes it or for up to 24 hours.

## Notifications

If you turn on notifications or activity on a phone, we store the phone's name, system version and app version, its push address at Apple or Google, and what you want to hear about.

While your computer shares its activity, we store for each chat its title, the project's name, the model, whether it runs, waits or has ended, and a short line about that. It is replaced as the chat moves on, and deleted about half an hour after the chat ends or within about a day. The newest summary sent to your phone is cleared about an hour after the activity ends, and at the latest about a day after its last update. The text reaches your phone through Apple or Google.

We keep a record of each notification we sent, without its text, for about a day. A phone that has no push address any more is deleted after about 30 days.

## Pages you share

Nothing is stored on share.matter.pm until you choose Create link for a page there. Then we store:

- the page itself: its title, its text and any pictures or sound in it
- the name you gave the link, when the page was last saved and when the link ends
- the ID of your account and of the computer you shared from

If the page changes in Matter while the link is on, the newer version replaces the stored one.

A page is deleted when its link ends: on the date you picked, or when you stop sharing it, put it in the trash or delete its chat or bot. If your computer is off or can't reach us at that moment, the page goes when it next can. Until then you can also end it from another computer signed in to the same account. In Matter, open Settings, then Sharing & access, to see every page you share and stop it.

Of a page that ended we keep only its address, so that nobody can put another page there. With the ID of your account we keep when you first shared a page, how many pages ended and how much space you use, until you delete your account.

If we turn your account off for breaking the terms, your pages stop opening at once. We delete them 30 days later.

Our host for these pages, Cloudflare, can keep recovery copies for up to 30 days after a page is deleted. They are used only to repair the service.

## When you open a shared page

We set no cookies there, use no analytics and keep no list of visitors. What you type or pick in a page stays in your browser and is gone when you close it. Cloudflare handles your request and sees your IP address, which is also used for a moment to stop floods of requests. Its traffic statistics count the web addresses that were opened, shared pages included.

Anyone who has a link can open its page. Search engines are asked to leave these pages out.

## When you report a page

We store what you write, the page's title and your email address if you give one, until the report is dealt with or the page ends. The person who shared the page doesn't see it.

## Who else handles this

Clerk for accounts, Google Cloud for the server and database behind Matter Connect, Cloudflare for tunnels, shared pages and the email that says your account is deleted, and Apple and Google for notifications. We don't sell what we store or use it for advertising.

## Deleting it

Deleting your Matter account deletes your linked computers, tunnels, phones, notification settings and shared pages from our services. We keep the account's ID with the date it was deleted, so that the deletion can be repeated if an older copy of the data is ever restored. We keep your email address until the deletion is done, so that we can write to you that it is, and remove it at most about a day later. Cloudflare sends that email and keeps a record of it, with your address, for about 31 days. If the email can't be delivered, your address can stay on Cloudflare's list of failed addresses for up to 7 days. Our logs and backups can hold parts of what was deleted for up to 30 days more. If an account was turned off for breaking the terms, we keep its ID so that it stays off.

Unlinking a computer closes its tunnel. An entry that it was once linked goes after about 30 days.

What Matter keeps on your own computers and phones stays there until you delete it.

## Contact

To ask what we store about you, to have it corrected or deleted, or for anything else, write to support@matter.pm. To report a page, write to abuse@matter.pm.
