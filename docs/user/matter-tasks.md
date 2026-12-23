# Tasks

## What it does

**Tasks** is a shared list and Kanban board across desktop, web, and mobile. You can track work, attach notes, due dates, priorities, and projects, and hand any task directly to a coding agent thread whose live status stays linked to the card.

## How to start

1. Click **Tasks** in the sidebar (or open `/tasks` from the command palette).
2. Switch between **List** and **Kanban** using the segmented control in the top-right header.
3. Add a task title, then click the task to open **Task details**.
4. In **Task details**, add a **Note**, pick a **Due date** (**Today**, **Tomorrow**, **Next week**, or a custom date) and **Priority**, and select a **Project**.
5. Under **Hand it to an agent**, choose an **Agent and model**. Expand **More options** to set **Effort**, **Workspace** (**Local** or **Worktree**), and **Mode**.
6. Click **Start** to launch a thread for that task (or **Start new run** if the task already has a linked thread), then click **Open thread** to jump into it.

## What is not obvious

- **A project is required to start an agent**: You can capture tasks with **No project**, but clicking **Start** requires picking a **Project** and having at least one signed-in provider ready.
- **Live attention tracking**: Once a task is handed to a thread, the card follows the thread live. Tasks whose thread is waiting on your input collect under **Awaiting you**.
- **Agent-filed follow-ups**: Coding agents can create follow-up tasks on your board for things left for you to do or decide later. Those tasks display a **Filed by** button that jumps back to the thread that created them.
- **More task actions**: Use the `…` button (**More task actions**) in **Task details** to **Move to** another status column, **Duplicate**, or **Delete** a task.
- **Saving with Escape**: Pressing `Esc` while editing a task title or note blurs and commits your change before closing **Task details**.
- **View is per device**: Your **List** vs. **Kanban** selection is saved per device, while the tasks themselves stay synced through your host server.
