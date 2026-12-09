# Mission control for Claude Code

A dashboard that shows every Claude Code thread on your computer at a glance:
which ones need you, what each one needs, how long it has waited. You can
reply, approve tools and answer Claude's questions right there, without
switching windows.

![Mission control in demo mode](docs/mission-control.png)

## What you see

- **Lamp panel.** One backlit lamp per status (Approval, Reply, Error,
  Working), showing how many threads are in it. Click a lit lamp to filter
  the board to those threads.
- **Front wall.** A timeline of the last 24 hours (or 7 days) for every
  project: your messages, Claude's replies, tool use and errors. The right
  edge is "now", with each project's status and how long it has waited.
- **Consoles.** One per project (a git repository, with its worktrees and
  subfolders folded in), most urgent first. Each says in one sentence what it
  needs, quotes the question or command, and counts how long it has waited on
  you. Every thread in the project has its own row.
- **Thread panel.** Click any console or row and the thread opens beside the
  board, which stays live. You get the conversation, Claude's tool use folded
  into chips you can expand (diffs, commands, output), approval cards, and a
  reply box.

Every thread has exactly one status, the most urgent that applies:

| Status | Means |
|---|---|
| Needs approval | Claude wants to use a tool and is waiting for Allow or Deny |
| Needs your reply | Claude finished its turn, asked you something, or you stopped it |
| Error | The API failed, a reply failed, or the session ended before Claude answered |
| Working | Claude is busy, in the dashboard or in a terminal |
| Resting | Finished and quiet for 3 days or more, so it stops nagging |
| Done | You marked it done (it lights up again if anything new happens) |

When a thread starts needing you, the tab title shows a count, a soft chime
plays (mute it in the top bar), and you can turn on desktop notifications.

## Requirements

- [Node.js](https://nodejs.org) 20 or newer
- [Claude Code](https://code.claude.com), installed and signed in, for real
  sessions and replies. The demo needs neither.
- Windows, macOS or Linux

## Start it

```bash
npm install
```

See it with made-up projects first. Nothing real runs:

```bash
npm run demo
```

Then use it with your real Claude Code sessions:

```bash
npm start
```

Both print the address to open, `http://localhost:4280` by default. To use
another port, add `-- --port 4281` to the command.

### The demo as a standalone page

```bash
npm run build:artifact
```

This builds the demo into `dist-artifact/` as a self-contained page, with the
made-up projects running inside the page and no server. You can host it
anywhere static, for example as a Claude artifact. It can't show real sessions
or run Claude: that needs the local server.

## Replying, approvals and questions

Replies go through Anthropic's Agent SDK, which runs Claude Code itself and
continues the same session, so your reply lands in the thread just as if you
had typed it in a terminal. Your usual settings, `CLAUDE.md` files and
permission rules apply.

- **Login.** With no `ANTHROPIC_API_KEY` set, Claude Code uses the login you
  already have, and replies count against your plan like any other Claude Code
  use. Set `ANTHROPIC_API_KEY` before starting to bill an API key instead.
  Anthropic's terms say products built on the Agent SDK should use API keys,
  and that plan limits assume "ordinary, individual usage of Claude Code and
  the Agent SDK". They don't directly address a personal tool only you use.
- **File edits** are accepted automatically. **Everything else** (shell
  commands, web requests, MCP tools) shows an approval card with the exact
  command or change:
  - **Allow once**
  - **Always allow** saves the rule Claude Code itself suggests (the same one
    the terminal offers as "don't ask again", e.g. `Bash(npm test *)`) to the
    project's `.claude/settings.local.json`. That file is personal and not
    committed. With no suggestion, only that exact command is allowed.
  - **Deny**, with an optional note telling Claude what to do instead.
- **Questions.** When Claude asks multiple-choice questions, they appear as
  buttons. Pick one or type your own answer.
- **New threads.** Each console has a **New thread** button, and **Start a
  project** starts Claude in any folder. Claude Code leaves sessions started
  this way out of the terminal's `/resume` list. The panel shows the
  `claude --resume <id>` command that opens them anyway.
- **Threads open in a terminal** update live, but their reply box is locked,
  because two programs writing one session at once would tangle its
  transcript. Reply in the terminal, or close it there to reply here. The
  dashboard finds open sessions with `claude agents --json`. If that command
  is missing or too old, it says so and everything else still works.

## Network mode (phone, home server)

By default the dashboard only answers on your own computer. To open it from
other devices on your network:

```bash
npm run setup-network
```

This asks for a passcode (10 characters or more) and turns on network mode.
The next `npm start` then:

- serves HTTPS with a certificate it makes for itself. Your browser warns
  once per device that it doesn't recognise it; accept it.
- asks every device for the passcode once, then keeps it signed in for 30
  days. Wrong guesses are slowed down.
- gives signed-in devices full use: reading, replying, approvals, new threads.

Windows asks whether to let Node.js through the firewall the first time.
Allow it on private networks. Running `npm run setup-network` again changes
the passcode and signs every device out. To turn network mode off:

```bash
npm run setup-network -- --off
```

The dashboard can only see Claude Code sessions on the machine it runs on. On
a home server, it shows the sessions running on that server.

## Where things are kept

- Claude Code's sessions in `~/.claude/projects` are only read. The one
  exception is **Always allow**, where Claude Code itself writes the rule into
  the project's `.claude/settings.local.json`.
- The dashboard's own files live in `~/.claude-mission-control` (`MC_DATA_DIR`
  moves it): `config.json`, `state.json` for Done and Archived, `logins.json`
  for network-mode logins (hashed) and `tls/` for the certificate.

Done and Archived are kept by the dashboard alone. An archived thread comes
back by itself when it gets new activity.

## Good to know

- **Statuses partly read Claude Code's own session files.** The SDK provides
  each conversation but not when each message happened, so the timeline and
  timers read timestamps from the transcript files. Claude Code's docs call
  that format internal. If an update changes it, the timeline may go quiet
  until the reader in `server/sources/local/scan.ts` is updated. Everything
  else keeps working.
- **Approvals in a terminal are a best guess.** A terminal session that has
  sat on a shell command or web request for 20 seconds without a result is
  shown as probably waiting for approval. A long-running build looks the
  same.
- **Cloud sessions** (Claude Code on the web) aren't shown. Nothing documented
  lists them. `server/sources/source.ts` is the interface a cloud source
  would implement.
- All animations turn off when your system's "reduce motion" setting is on.

## Development

```bash
npm run dev        # page with live reload on :5173, server on :4280
npm run dev:demo   # the same, with the demo
npm test           # unit tests
npm run typecheck
```

| Path | What's there |
|---|---|
| `shared/types.ts` | The shapes the server and page share |
| `server/index.ts` | HTTP(S) server, API routes, live updates (server-sent events), security checks |
| `server/sources/local/` | Real sessions: listing (Agent SDK), status rules, transcript reading, reply runner, git grouping |
| `server/sources/demo/` | The demo |
| `server/auth.ts`, `server/tls.ts` | Network mode's passcode, logins and certificate |
| `src/` | The page (React): lamps, front wall, consoles, thread panel |
| `src/lib/fx.ts` | The celebration effects: GO stamp, confetti, rocket |
| `src/standalone/` | The in-page demo for `npm run build:artifact`, with small stand-ins for the Node modules it uses |
