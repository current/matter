# Agents and accounts

You can sign in to several accounts, of the same provider or different ones. When you ask an agent for subagents or parallel work, Matter spreads them over those accounts. You can also let work move to another account when one runs out of usage.

## Set it up

1. Add accounts in **Settings → Agents and accounts**.
2. Open **Settings → Chat → Threads**. **Multi-provider delegation** is on by default. Under **Delegation pool**, uncheck the accounts that agents shouldn't hand work to. An account marked **Pay-per-use** starts unchecked, because work on it costs extra. A subscription that has used up its included usage and would go on at extra cost is unchecked too, until you check it or its limit resets.
3. **Balance by usage pace** is on by default. It picks the account with the most usage to spend per hour before its limit resets.
4. **Subagents per account** is 3. Extra subagents wait until one finishes. Choose **No limit** if you'd rather they all start at once.
5. Turn on **Switch to an account with usage left** if you want Matter to change accounts by itself at a usage limit. Until then it asks. Under **Can be switched to**, uncheck the accounts you want left alone.

Then ask an agent to split a job up, for example "use three subagents to review these modules".

## Good to know

- An install from before December 23, 2026 keeps the earlier defaults: no limit per account, automatic switching on and accounts that bill for every request included. Going past a subscription's included usage still needs your check.
- Unchecking an account only stops Matter from picking it. You can still choose it in the model picker.
- While subagents run, a pill above the composer lists them with their current step. Open it to stop one or all of them. It also lists background commands and dev servers.
- To see running subagents under their thread in the sidebar, turn on **Show active subagents** in **Settings → Appearance → Sidebar**.
- The status bar shows how close each provider is to its tightest limit. Click one to see every account's limits and when they reset.
- **Orchestrate**, in the mode menu or with `/orchestrate`, makes the thread's agent plan and delegate instead of editing files itself. The messages you send are listed under **Your asks** until the agent has dealt with them.

[Subagents and delegation](./subagents.md) explains how to follow a subagent and where its approvals go.
