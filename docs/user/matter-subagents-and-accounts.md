# Subagents across accounts

## What it does

When you ask an agent for parallel work or subagents, Matter spreads child agents across every enabled provider subscription you have signed in to, weighted by how much usage each account has left. If one account hits a rate limit, Matter can also move work onto another account with remaining usage.

## How to start

1. Sign in to two or more provider accounts under **Settings → Providers & models** (you can add multiple accounts for the same provider or mix providers).
2. Open **Settings → Threads** and check **Multi-provider delegation** (enabled by default).
3. Under **Delegation pool**, leave checked the accounts agents are allowed to delegate to, and uncheck any account you want to reserve.
4. Optionally adjust the two controls beneath the pool:
   - **Balance by usage pace**: prefers accounts that can spend the most usage per hour before their limits reset.
   - **Subagents per account**: sets how many delegated children can run at once on each account (defaults to **No limit**). Extra children wait in a queue until a slot frees up.
5. To allow automatic failover when an account runs out of usage, turn on **Switch to an account with usage left** in **Settings → Threads** and choose which accounts are checked under **Can be switched to**.
6. Ask an agent in any thread to split work across subagents or run tasks in parallel.

## What is not obvious

- **Manual picks always work**: Unchecking an account under **Delegation pool** or **Can be switched to** only stops automatic delegation or failover from choosing it. You can still select that account yourself in the model picker.
- **Watching running subagents**: Active subagents, background commands, and servers appear in the pill above the composer, each with its own stop control. To also nest running subagents under their parent thread in the sidebar, turn on **Show active subagents** in **Settings → Appearance** (where you can also choose **Subagent status alignment**).
- **Usage at a glance**: The tightest limit for each provider appears at the bottom of the sidebar (or in the **Status bar**). Click any meter to inspect every enabled account's usage windows and reset times. You can hide specific providers from the meters in **Settings → Appearance** under **Show in the sidebar** (at least one provider stays visible).
- **Orchestrate mode**: Choosing Orchestrate in the mode menu (or typing `/orchestrate`) instructs the main agent to plan and delegate to subagents rather than editing files directly.
