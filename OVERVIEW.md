When a usage limit interrupts your work, Usage Auto Resume schedules a message asking the same agent to pick up where it left off. You can close the app and leave the Paseo daemon running on an awake host.

## Stay in control

- See upcoming resumes across workspaces and check how earlier attempts ended.
- Skip a resume, move it, add one-time instructions or resume early from the conversation.
- Choose which providers to include and customize the message. Background agents and experimental overload retries are off by default.

Sending your own message or archiving the agent cancels its pending resume. If the agent needs your approval or input when the resume is due, the plugin cancels it.

## Compatibility

Requires Paseo app and daemon 0.16.0 or later with plugins enabled. Sign in to the provider CLI on the daemon host. Supports Codex with ChatGPT, Claude with claude.ai, Antigravity, and OpenCode Go or eligible free models on OpenCode 2.2.2 or later. Parent agents manage their own subagents.

## Privacy and billing

The plugin reads agent activity and local sign-in data, including OpenCode's session database when applicable. It stores reservations, instructions, settings and recent activity on the daemon host. Account checks can contact providers or a trusted codex-lb gateway. The plugin never saves or logs sign-in tokens or gateway and OpenCode keys.

Resumed work can use tools and incur charges. The plugin excludes known API billing routes. If you explicitly trust a Claude or Codex gateway, verify its billing yourself. The plugin cannot verify the subscription behind it.
