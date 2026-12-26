# Usage Auto Resume

[한국어](README.ko.md)

When a usage limit stops your agent, this [Paseo](https://paseo.sh) plugin schedules a message asking it to continue unfinished work in the same conversation. You can step away without coming back just to type “continue.”

![Auto Resume in Paseo with sample reservations grouped by day and recent activity](assets/auto-resume.png)

## Requirements

Use **Paseo app and daemon 0.16.0 or later**. Enable plugins in **Settings → Plugins**. Keep the daemon host awake and sign in to the provider CLI there.

| Provider | Supported use |
| --- | --- |
| Codex | ChatGPT subscriptions, including workspace access tokens. Reopening Paseo 0.16 conversations on 0.17+ requires Codex CLI 0.121.0 or later. |
| Claude | claude.ai subscriptions, including setup tokens |
| Antigravity | Non-API sessions. On Paseo 0.17+, include `acp` in custom launch commands. |
| OpenCode | Go and models with a recorded free-usage limit. Requires OpenCode 2.2.2 or later. |

Known API billing routes are excluded. Claude and Codex can also use a [trusted gateway](#trusted-gateways). See [account verification](docs/accounts.md) for supported sign-ins and usage checks.

## Install

Run on each host where you want agents to resume.

```bash
paseo plugin install github:babo-jeonguk/paseo-usage-auto-resume
```

## How it works

Open **Auto Resume** in the sidebar. A reservation appears when an eligible agent stops at a usage limit. Reservations survive daemon and plugin restarts. You can close the app while the daemon keeps running.

At the scheduled time, the plugin checks whether it can send the message. If account or usage verification is pending, the time shown is the next check. If you send a message yourself or archive the agent, the pending resume is canceled. It also cancels if the agent needs permission or input when the resume is due.

## Manage resumes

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

## Settings

Open **Settings → Plugins → Usage Auto Resume**.

![Background agent and provider switches in Paseo settings](assets/settings.png)

- Under **Automatic resume**, providers are on by default. Turning off a provider or profile cancels its pending resumes.
- **Resume background agents** is off by default. Enable it to include hidden background agents and agents in background workspaces. Turning it off cancels their pending resumes.
- **Continue prompt** sets the message for usage limits. **Reset to default** restores the request to continue unfinished work, including unfinished subagents. The plugin sends only to the parent agent.

### Trusted gateways

**Verify subscription billing before trusting a gateway.** The plugin cannot verify billing behind a gateway, and automatic resumes may incur charges.

1. Under the Claude or Codex provider, check **Trusted gateways → Configured endpoints**. A suggestion alone grants no trust.
2. If the address is missing, open **Advanced → Trusted gateways**, choose the provider and select **Add gateway**. Enter the full base URL including any custom path. Leave out secrets.
3. Select **Trust** for that provider. Use **⋯** to edit or remove trust. Removal cancels affected reservations at their next check.

### Labs

**Retry after a provider overload** is off by default. Enable it for up to three retries per overload sequence on Codex, Claude and Antigravity. Retries use a fixed prompt. Turning it off cancels pending overload retries.

Some Antigravity versions can report an earlier failure after a successful reply and trigger more retries. See [overload behavior](docs/behavior.md#labs-retry-after-a-provider-overload).

## Privacy and billing

- **Local access.** The plugin reads agent state, recent limit messages, prompt times and CLI sign-ins. For OpenCode it also reads the local session database and, when needed, the authentication file.
- **Storage.** Reservations, extra instructions, settings, recent activity and route conflicts stay on the daemon host. Extra instructions are deleted from the reservation after sending. The plugin never saves or logs sign-in tokens, gateway keys or OpenCode keys.
- **Network and costs.** Account checks can contact providers or a trusted codex-lb gateway without using model turns. Paseo sends the continue message and extra instructions to your existing agent. Resumed work can use tools and incur charges.

## Update and remove

Update the plugin with

```bash
paseo plugin update usage-auto-resume
```

Remove the plugin and its settings with

```bash
paseo plugin remove usage-auto-resume
```

To also erase reservations, recent activity and route conflicts, delete `plugin-data/usage-auto-resume` under your Paseo home (default `~/.paseo`).

## Help and contributions

[Troubleshooting](docs/troubleshooting.md) · [Reservation rules and data access](docs/behavior.md) · [Development](docs/development.md) · [Issues](https://github.com/babo-jeonguk/paseo-usage-auto-resume/issues)

## Credits and license

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md). Inspired by [chat-resume](https://github.com/panrafal/paseo-plugins/tree/main/chat-resume), [paseo-continuity](https://github.com/keefeere/paseo-continuity), [paseo-limits](https://github.com/ortschun/paseo-limits) and [paseo-defer](https://github.com/tomgrin10/paseo-defer).
