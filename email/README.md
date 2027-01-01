# Email

Tooling for Gmail filters and labels, used with Superhuman as the mail
client. This directory is public. The real filter configs are private and
live outside this repo.

## Where Filters Live

| What | Where | Why |
|---|---|---|
| Gmail filters and labels | gmailctl config written in TypeScript, private | Filters run on Gmail's servers, so every client, the Gmail connector, and agents see the same labels. |
| Superhuman splits | Superhuman app settings | Splits are saved searches that only Superhuman reads. The Superhuman MCP can list them but not edit them, so each split stays a thin `label:<name>` query. |
| Tooling and an example config | This directory | Install and link steps can be public. |
| The real filter lists | A private repo | Publishing which senders and addresses get priority would invite people to game them. |

## Install gmailctl

[gmailctl](https://github.com/mbrt/gmailctl) is a third-party Go tool
(MIT) that manages filters through the Gmail API. `just sync` installs the
release pinned in [mise/config.toml](../mise/config.toml).

## Configs in TypeScript

Each config is a TypeScript module that default-exports a `GmailctlConfig`,
typed in [gmailctl.ts](./gmailctl.ts) after gmailctl's v1alpha3 schema.
Helpers such as `anyTo`, `anyFrom`, `anyOf`, and `labelRule` build filters
from plain arrays, so lists can carry JSDoc and be computed. The renderer
checks for undeclared labels, empty `or`/`and` nodes, and duplicate labels,
then writes JSON, which gmailctl reads as Jsonnet.

[gmailctl-example.ts](./gmailctl-example.ts) shows the shape.
`bun test email/` covers the helpers.

## Run gmailctl

```bash
just gmailctl work test      # offline tests in the config
just gmailctl work diff      # compare with live Gmail filters
just gmailctl work apply     # replace live filters with the config
```

| Mailbox | Private source |
|---|---|
| `work` | `$BOKU/priv-skills/ud/email/gmailctl-nibi.ts` |
| `personal` | `$BOKU/priv-skills/ud/email/gmailctl-ud.ts` |

`$BOKU` defaults to `~/boku`. gmailctl only reads plain files, so
[gmailctl-run.ts](./gmailctl-run.ts) writes the rendered config and the
decrypted secrets to a private folder in `$XDG_RUNTIME_DIR`, which is in
memory, and deletes it when gmailctl exits. The next run deletes anything a
crash left behind.

## Secrets

[encrypt-secrets](https://github.com/Unique-Divine/jiyuu/tree/main/encrypt-secrets)
keeps the OAuth client and every sign-in in `$BOKU_HOME/gmail/secrets`, which
defaults to `~/.boku/gmail/secrets`. Its key is in the same folder, so this
prevents reading a secret by accident. It does not stop another program that
runs as the same user.

## Authorize a Mailbox

1. In Google Cloud Console, enable the Gmail API in a project.
2. Set the OAuth consent screen to Internal for a Workspace account. Add
   the scopes `gmail.settings.basic` and `gmail.labels`. The archive bridge
   also needs `gmail.modify`.
3. Create an OAuth client ID of type Desktop app and download its JSON.
4. Run `just gmail-import-client FILE`, then delete the file.
5. Run `just gmailctl work init`, or `personal`.

## Everyday Use

The launcher refuses `edit`, whose changes would be lost. `apply` replaces the
whole filter set. On a mailbox with existing filters, run
`just gmailctl work download` first and port its rules into the TypeScript. Filters
only act on new mail; label existing mail with a search in Gmail or
Superhuman.

## Superhuman Notes

- Marking a thread Done in Superhuman archives it in Gmail.
- Superhuman writes its own AI labels as `[Superhuman]/AI/*`, searchable in
  Gmail as `label:[superhuman]-ai-news` and similar.
- Splits only show inbox threads, so archived mail drops out of a split even
  when it still has the label.

The agent workflow (label convention, bulk actions, triage rules) is in the
private `ud` agent skill, branch `email.md`.

## Gmail Archive Bridge

`just gmail-bridge` runs [gmail-bridge.ts](./gmail-bridge.ts), a persistent
JSONL transport for the private local archive. Send one request per line:

```json
{"version":1,"request_id":"connect-1","account":"reader@example.org","op":"connect","args":{"interactive":false}}
```

Responses echo `version` and `request_id`, with `ok` and either `data` or
`error: {code, message, retryable}`. Stdout contains JSONL only. Interactive
OAuth browser instructions go to stderr. Each account must authorize
`gmail.modify`; noninteractive calls return `auth_required` when necessary.
Tokens are encrypted, as described in [Secrets](#secrets). The bridge
checks the signed-in identity against the requested account.

Operations are `connect`, `profile`, `list`, `fetch`, `threads`, `history`,
`labels`, `create_labels`, `modify`, and `unsubscribe`. Provider responses
retain their original fields. `fetch` and `threads` use HTTP multipart batches
of at most 50 and report individual failures. Separate text MIME bodies
appear in `text_parts`, with per-message `completeness`; binary attachments
are never downloaded. `threads` refreshes conversation membership before
applying a conversation decision. `modify` accepts at most 1000 message IDs.
Missing labels are created without replacing the existing catalog.

The bridge weighs requests using the current Gmail quota costs, including
60 units for full messages, 20 for minimal messages, and the sum of multipart
children. Defaults are 6000 units per minute per account and 1200000 per
project. These limits govern a single bridge process; callers should share
one process rather than launch competing collectors. Quota 403s, 429s,
Retry-After, transient reads, and expired access tokens receive bounded
retries. Uncertain writes return `uncertain_result` for reconciliation.

One-click unsubscribe requires declared RFC 8058 HTTPS headers. It rejects
recognized group relays and local/private destinations, makes a separate POST
without Gmail authorization, follows no redirects, and never sends email.
Network failures return `outcome: "uncertain"` and are never blindly retried.
Callers own approval, protected-mail checks, and durable cleanup records.

| Environment | Meaning |
|---|---|
| `BOKU_HOME` | Parent of `gmail/secrets`. Defaults to `~/.boku`. |
| `UD_MAIL_ACCOUNT_QUOTA` | Per-account quota units per minute. |
| `UD_MAIL_PROJECT_QUOTA` | Shared project quota units per minute. |

Run `just email-test` for transport and existing filter/sync tests, and
`just email-check` for native Bun type checking. Tests use local HTTP servers
and synthetic mail. They do not contact live mailboxes.

Every JSONL response, including errors, includes a per-request `metrics`
delta. `http_requests` counts Gmail HTTP attempts plus external one-click
POST attempts; `logical_requests` counts individual Gmail API children plus
external POSTs. OAuth exchange traffic is outside these counters.
`quota_units_reserved` sums reserved method costs, including retries.
`retries` counts retry rounds, `retry_wait_ms` counts their waits, and
`quota_wait_ms` includes quota pacing plus quota-error waits. `bytes_received`
counts decoded response-body bytes read by the Gmail client, including
multipart wrappers. `external_http_requests` distinguishes one-click calls.
Counters include failed attempts and never contain credentials or URLs.
