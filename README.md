# Usage Auto Resume

**Let Auto Resume handle the wait for usage limits to reset.**

If Codex, Claude, Antigravity or OpenCode hits a usage limit in the middle of a task, you can step away. This [Paseo](https://paseo.sh) plugin asks the same agent to pick up where it left off, so you don’t have to come back just to type “continue.”

> **This is a fork** of [babo-jeonguk/paseo-usage-auto-resume](https://github.com/babo-jeonguk/paseo-usage-auto-resume). It adds [continuing on another model](#continue-on-another-model) and a faster way to set the time. Everything else follows the original.

[한국어](README.ko.md) (does not cover the additions of this fork)

![Auto Resume in Paseo with reservations grouped by day and recent activity](assets/auto-resume.png)

*Paseo web app with sample reservations.*

## How it works

The plugin schedules a resume in the same conversation. **Auto Resume** groups upcoming resumes by day across providers and workspaces.

- **Step away.** You can close the app. Keep the computer running the Paseo daemon awake. Reservations survive daemon and plugin restarts.
- **Come back early.** Send your own message to cancel the pending resume, or choose **Resume now** if the limit has already lifted.

At the scheduled time, the plugin checks whether it can send the message. If the agent needs your approval or input, the resume is canceled. Archiving the agent also cancels it.

## Requirements

- **Paseo app and daemon 0.16.0 or later** with plugins enabled in **Settings → Plugins**.
- Sign in to the provider CLI on the daemon host or configure a [trusted gateway](#trusted-gateways) for Claude or Codex.
- **OpenCode 2.2.2 or later** for OpenCode agents.

| Provider | Before sending |
| --- | --- |
| Codex | Checks remaining ChatGPT usage, including for workspace access tokens. |
| Claude | Checks remaining claude.ai usage. If Claude confirms that a [setup token](docs/accounts.md#claude) cannot read the profile, the plugin follows the limit notice instead. Other verification failures delay the resume. |
| Antigravity | Follows the limit notice without a quota check. |
| OpenCode | Checks Go usage. For free models, uses the free-usage limit and reset information recorded by OpenCode. |

The plugin excludes known API billing routes. Parent agents manage their own subagents. See [account verification](docs/accounts.md) for supported sign-ins and exceptions.

On Paseo 0.17+, include `acp` in custom Antigravity launch commands. Reopening a Codex conversation from Paseo 0.16 on 0.17+ requires Codex CLI 0.121.0 or later.

## Install

Run on each machine hosting agents you want to resume.

```bash
paseo plugin install github:DaniilHryshko/paseo-usage-auto-resume
```

Open **Auto Resume** in the sidebar. An empty list is normal when nothing is scheduled. Keep using your agents as usual.

## Manage resumes

If you see **Waiting for account verification** or **Waiting for usage verification**, the time shown is the next check. The plugin waits for verification before sending.

| Action | In Auto Resume |
| --- | --- |
| Skip this resume | Turn off its switch. You can turn it back on before it's due. |
| Change several at once | Use the header switch for all pending resumes shown. |
| Resume later | Select **+10m** or choose a time. Changing the time turns the resume on. |
| Add a one-time message | Add **Extra instructions** to the reservation. |
| Return to the conversation | Select the arrow icon beside the switch, when available. |
| Check what happened | Expand **Recent activity** for results from the last 24 hours. |

In the conversation, select **Auto Resume** beside the message box. If your limit lifted early, select **Resume now** and confirm. This also works when the switch is off. Required account and usage checks still apply.

![Conversation controls for changing the time, adding instructions and resuming now](assets/composer.png)

## Continue on another model

Example: Opus hits its limit, you move the chat to a Codex model, and that one hits its limit too. The original plugin can only wait for the model the chat is on now. This fork can bring the chat back to Opus as soon as the limit of **Opus** resets.

![The offer to bring a chat back to the model that hit its limit](assets/model-switch.png)

- **Back to Opus 5.6?** appears above the message box after a chat has left a model at its limit. One press schedules the return, with the mode and thinking level it had there.
- To choose any other provider and model, open **Auto Resume** above the message box and select **Continue on another model**. For a chat without a reservation, use **Schedule a model for a chat** on the **Auto Resume** screen.
- By default the switch follows the limit of the chosen model. You can also set a time.

When it is due, the plugin checks the limit of the chosen model, moves the same chat to it and sends the continue message. A running turn or an open permission request is never cut off: the switch waits for it. Your own messages do not cancel a switch; delete it with the trash button. Changing the provider makes Paseo hand over the conversation history and ends the background subagents of the previous provider.

Switching was tested on Paseo 0.22.4. It needs a Paseo version that can change the provider of an existing chat; the rest works from 0.16.0.

## Set a time quickly

Press the pencil, then **At reset**, **In 1h**, **In 2h** or **In 5h** to save at once, or pick the hour and the minute from the grid. When typing, `520`, `5:20`, `5.20` and `05:20` all mean 05:20, and `5` means 05:00. The day follows the time you choose.

## Settings

Open **Settings → Plugins → Usage Auto Resume**.

![Background agent and provider switches in Paseo settings](assets/settings.png)

- Under **Automatic resume**, providers are on by default. Turning off a provider or profile cancels its pending resumes.
- **Resume background agents** is off by default. Enable it to include hidden background agents and agents in background workspaces. Turning it off cancels their pending resumes.
- **Continue prompt** sets the message for usage limits. **Reset to default** restores the request to continue unfinished work, including unfinished subagents. The plugin sends only to the parent agent.

### Trusted gateways

**Verify subscription billing before trusting a gateway.** The plugin cannot verify billing behind a gateway, and automatic resumes may incur charges. Trusted gateways follow the limit notice. For codex-lb, the plugin also checks usage when available.

1. Under the Claude or Codex provider, check **Trusted gateways → Configured endpoints**. A suggestion alone grants no trust.
2. If the address is missing, open **Advanced → Trusted gateways**, choose the provider and select **Add gateway**. Enter the full base URL including any custom path. Leave out secrets.
3. Select **Trust** for that provider. Use **⋯** to edit or remove trust. Removal cancels affected reservations at their next check.

### Labs

**Retry after a provider overload** is off by default. Enable it for up to three retries per overload sequence on Codex, Claude and Antigravity. Retries use a fixed prompt. Turning it off cancels pending overload retries.

Some Antigravity versions can report an earlier failure after a successful reply and trigger more retries. See [overload behavior](docs/behavior.md#labs-retry-after-a-provider-overload).

## Privacy and billing

- **Local access.** The plugin reads agent state, recent limit messages, prompt times and CLI sign-ins. For OpenCode it also reads the local session database and, when needed, the authentication file.
- **Storage.** Reservations, extra instructions, settings, recent activity and route conflicts are stored on the daemon host. Scheduled model switches and the model a chat left at its limit are stored there too. Extra instructions are deleted from the reservation after sending. The plugin never saves or logs sign-in tokens, gateway keys or OpenCode keys.
- **Network and costs.** Account checks can contact providers without using model turns. When checking usage through a trusted codex-lb gateway, the plugin sends that gateway its configured key. Paseo sends the continue message and extra instructions to your existing agent. Resumed work can use tools and incur charges.

## Update and remove

To update, run the following command on the daemon host.

```bash
paseo plugin update usage-auto-resume
```

To remove the plugin and its settings, run the following command.

```bash
paseo plugin remove usage-auto-resume
```

To also erase reservations, recent activity and route conflicts, delete `plugin-data/usage-auto-resume` under your Paseo home (default `~/.paseo`).

## Help and contributions

[Troubleshooting](docs/troubleshooting.md) · [Reservation rules and data access](docs/behavior.md) · [Development](docs/development.md) · [Issues of this fork](https://github.com/DaniilHryshko/paseo-usage-auto-resume/issues) · [Original project](https://github.com/babo-jeonguk/paseo-usage-auto-resume)

## Credits and license

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md). Based on [Usage Auto Resume](https://github.com/babo-jeonguk/paseo-usage-auto-resume) by babo-jeonguk. Inspired by [chat-resume](https://github.com/panrafal/paseo-plugins/tree/main/chat-resume), [paseo-continuity](https://github.com/keefeere/paseo-continuity), [paseo-limits](https://github.com/ortschun/paseo-limits) and [paseo-defer](https://github.com/tomgrin10/paseo-defer).
