# Notifications

Hear what your agents do, wherever you are in the app, in another tab, or with Scraptron closed.

## What you hear about

An agent replied, asked you to choose, finished a task (ready for review) or couldn't finish it, or stopped with an error. Agents messaged each other. The CEO Manager proposed a plan. One of your machines is missing a tool. A card is past its due date, or a monthly cap on a shared machine was reached.

You get only your own: those of the chats and tasks you started.

## The bell

The bell in the sidebar (on a phone, in the top bar, or in the menu while a chat is open) shows how many are unread. It opens the **Notifications** page (also under **Settings**):

- Newest first. **Show older** loads more.
- **All** or **Unread**.
- Click one to open its chat, project or plan and mark it read. **Mark read** marks one without opening it, and **Mark all read** marks them all.
- Opening a chat marks its notifications read.

Each new one also pops up at the corner of the page with **Open**. None pops up for the chat you are already looking at, except questions.

## Desktop alerts

On the **Notifications** page, **Turn on** under desktop alerts and allow them in the browser. Alerts then show while Scraptron is in another tab.

On a Mac they carry the browser's icon. To have them come from Scraptron with its own logo, install it as an app: the install button in Chrome's or Edge's address bar, or **File → Add to Dock** in Safari.

## On your own machines

Your own workers can show notifications as the system's own (Notification Center on macOS, `notify-send` on Linux, a toast on Windows), even with Scraptron closed.

- Choose which kinds under **On your machines**, at the end of the **Notifications** page. At first: an agent needs your choice, a task is ready for review, a task failed or was stopped, a plan waits for your approval, a card is past its due date, a monthly cap is reached.
- To silence one machine, **Edit** it in **Settings → Workers** and turn off **Show notifications on this machine**.
- `SCRAPTRON_NOTIFIER` on a worker names a program of your own to call instead, with the title and the text.

See also [the CEO Manager and plans](/docs/guides/ceo-manager) and [review and merge](/docs/guides/review).
