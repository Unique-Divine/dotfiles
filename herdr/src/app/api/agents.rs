use std::time::Duration;

use bytes::Bytes;

use crate::api::schema::{
    AgentKeysGuard, AgentKeysTarget, AgentPromptGuard, AgentPromptTarget, AgentRenameParams,
    AgentSendKeysParams, AgentStartParams, AgentTarget, PaneReadResult, ResponseResult,
};
use crate::app::App;

use super::responses::{encode_error, encode_error_body, encode_success};

const AGENT_PROMPT_SUBMIT_DELAY: Duration = Duration::from_millis(300);

// Codex's Windows input reader does not surface bracketed paste. It detects the prompt as a
// "paste burst" and, while that burst is buffered, rewrites a following Enter into a newline
// instead of submitting. The burst only flushes after an idle timeout, so any size-based delay is
// a timing guess that fails when ConPTY delivery lags it. Codex flushes a buffered burst
// synchronously when it receives a non-character key, so appending one after the paste gives the
// submission a deterministic paste boundary regardless of prompt size or delivery speed.
#[cfg(windows)]
fn append_codex_paste_boundary(runtime: &crate::terminal::TerminalRuntime, text: &mut Vec<u8>) {
    let keys = match crate::app::api_helpers::encode_api_keys(runtime, &["right".to_string()]) {
        Ok(keys) => keys,
        Err(key) => {
            tracing::warn!(key = %key, "failed to encode Codex paste boundary key");
            return;
        }
    };
    if let Some(key) = keys.into_iter().find(|bytes| !bytes.is_empty()) {
        text.extend_from_slice(&key);
    }
}

impl App {
    pub(super) fn handle_agent_list(&mut self, id: String) -> String {
        encode_success(
            id,
            ResponseResult::AgentList {
                agents: self.collect_agent_infos(),
            },
        )
    }

    pub(super) fn handle_agent_get(&mut self, id: String, target: AgentTarget) -> String {
        self.reconcile_managed_agent_target(&target.target);
        let agent = match self.agent_info_for_target(&target.target) {
            Ok(agent) => agent,
            Err(err) => return encode_error_body(id, self.agent_target_error_body(err)),
        };

        encode_success(id, ResponseResult::AgentInfo { agent })
    }

    pub(super) fn handle_agent_focus(&mut self, id: String, target: AgentTarget) -> String {
        let agent = match self.focus_agent_target(&target.target) {
            Ok(agent) => agent,
            Err(err) => return encode_error_body(id, self.agent_target_error_body(err)),
        };

        encode_success(id, ResponseResult::AgentInfo { agent })
    }

    pub(super) fn handle_agent_rename(&mut self, id: String, params: AgentRenameParams) -> String {
        let agent = match self.rename_agent_target(&params.target, params.name) {
            Ok(agent) => agent,
            Err(err) => return encode_error_body(id, self.agent_rename_error_body(err)),
        };

        encode_success(id, ResponseResult::AgentInfo { agent })
    }

    pub(super) fn handle_agent_start(&mut self, id: String, params: AgentStartParams) -> String {
        let (agent, argv) = match self.start_agent(params) {
            Ok(started) => started,
            Err(err) => return encode_error_body(id, self.agent_start_error_body(err)),
        };

        encode_success(id, ResponseResult::AgentStarted { agent, argv })
    }

    pub(crate) fn handle_deferred_agent_api_request(
        &mut self,
        request: crate::api::schema::Request,
        respond_to: std::sync::mpsc::Sender<String>,
    ) -> bool {
        let crate::api::schema::Method::AgentPrompt(params) = request.method else {
            return false;
        };
        let target = match &params.target {
            AgentPromptTarget::Regular(target) => target,
            AgentPromptTarget::Guarded(guard) => {
                let id = request.id;
                let response = if params.wait.is_some() {
                    encode_error(
                        id,
                        "agent_prompt_guard_mismatch",
                        "guarded prompt cannot wait for activity",
                    )
                } else {
                    self.guarded_prompt(id, guard, &params.text)
                };
                let _ = respond_to.send(response);
                return true;
            }
        };
        let validated = match self.validate_agent_prompt(request.id, target, &params.text) {
            Ok(validated) => validated,
            Err(response) => {
                let _ = respond_to.send(response);
                return true;
            }
        };
        // Start the completion waiter before submitting, so a refused thread
        // fails the request while nothing has been sent yet.
        let (handoff_tx, handoff_rx) = std::sync::mpsc::channel::<(
            String,
            crate::api::schema::AgentInfo,
            std::sync::mpsc::Receiver<std::io::Result<()>>,
        )>();
        let waiter_respond_to = respond_to.clone();
        let spawned = crate::thread_spawn::spawn_named("herdr-agent-prompt", move || {
            let Ok((id, agent, completion)) = handoff_rx.recv() else {
                return;
            };
            let response = match completion.recv() {
                Ok(Ok(())) => encode_success(id, ResponseResult::AgentPrompted { agent }),
                Ok(Err(err)) if err.kind() == std::io::ErrorKind::TimedOut => {
                    encode_error(id, "timeout", err.to_string())
                }
                Ok(Err(err)) => encode_error(id, "agent_prompt_failed", err.to_string()),
                Err(_) => encode_error(id, "agent_prompt_failed", "pty actor closed"),
            };
            let _ = waiter_respond_to.send(response);
        });
        if let Err(err) = spawned {
            tracing::warn!(err = %err, "failed to spawn agent prompt thread");
            let _ = respond_to.send(encode_error(
                validated.id,
                "agent_prompt_failed",
                format!("could not start prompt completion waiter: {err}"),
            ));
            return true;
        }
        match self.submit_agent_prompt(validated, target, &params.text, params.wait.as_ref()) {
            Ok(submission) => {
                let _ = handoff_tx.send(submission);
            }
            Err(response) => {
                let _ = respond_to.send(response);
            }
        }
        true
    }

    /// Runs every check that can reject a prompt without touching the pane.
    fn validate_agent_prompt(
        &self,
        id: String,
        target: &str,
        text: &str,
    ) -> Result<ValidatedAgentPrompt, String> {
        if text.is_empty() {
            return Err(encode_error(
                id,
                "empty_agent_prompt",
                "agent prompt must not be empty",
            ));
        }
        let resolved = match self.resolve_agent_target(target) {
            Ok(resolved) => resolved,
            Err(err) => return Err(encode_error_body(id, self.agent_target_error_body(err))),
        };
        let Some(terminal_id) = self
            .state
            .workspaces
            .get(resolved.ws_idx)
            .and_then(|workspace| workspace.terminal_id(resolved.pane_id))
            .cloned()
        else {
            return Err(agent_not_found(id, target));
        };
        let Some(terminal) = self.state.terminals.get(&terminal_id) else {
            return Err(agent_not_found(id, target));
        };
        if terminal.state == crate::detect::AgentState::Blocked {
            return Err(encode_error(
                id,
                "agent_blocked",
                format!("agent {target} is blocked and requires interactive input"),
            ));
        }
        let Some(expected_agent) = terminal.effective_known_agent() else {
            return Err(agent_not_ready(id, target));
        };
        if terminal.managed_agent_launch_pending() {
            return Err(agent_not_ready(id, target));
        }
        let Some(runtime) = self.lookup_runtime_sender(resolved.ws_idx, resolved.pane_id) else {
            return Err(agent_not_found(id, target));
        };
        if !super::super::agents::runtime_hosts_agent(runtime, expected_agent) {
            return Err(encode_error(
                id,
                "agent_not_ready",
                format!("agent {target} is no longer the pane foreground process"),
            ));
        }
        let Some(agent) = self.agent_info(resolved.ws_idx, resolved.pane_id) else {
            return Err(agent_not_found(id, target));
        };
        Ok(ValidatedAgentPrompt {
            id,
            ws_idx: resolved.ws_idx,
            pane_id: resolved.pane_id,
            expected_agent,
            agent,
        })
    }

    fn submit_agent_prompt(
        &mut self,
        validated: ValidatedAgentPrompt,
        target: &str,
        text: &str,
        wait: Option<&crate::api::schema::AgentPromptWaitOptions>,
    ) -> Result<
        (
            String,
            crate::api::schema::AgentInfo,
            std::sync::mpsc::Receiver<std::io::Result<()>>,
        ),
        String,
    > {
        let ValidatedAgentPrompt {
            id,
            ws_idx,
            pane_id,
            expected_agent,
            agent,
        } = validated;
        let Some(runtime) = self.lookup_runtime_sender(ws_idx, pane_id) else {
            return Err(agent_not_found(id, target));
        };
        #[cfg(windows)]
        let submit_deadline = wait.and_then(|wait| wait.submission_deadline);
        #[cfg(not(windows))]
        let submit_deadline = {
            let _ = wait;
            None
        };
        if expected_agent == crate::detect::Agent::GithubCopilot {
            // Copilot ignores synthetic Enter after focus loss until it receives focus gained.
            let focus = match crate::ghostty::encode_focus(crate::ghostty::FocusEvent::Gained) {
                Ok(focus) => focus,
                Err(err) => {
                    return Err(encode_error(id, "agent_prompt_failed", err.to_string()));
                }
            };
            if let Err(err) = runtime.try_send_bytes(Bytes::from(focus)) {
                return Err(encode_error(id, "agent_prompt_failed", err.to_string()));
            }
        }
        let (text, enter) = crate::app::api_helpers::encode_api_submission_parts(runtime, text);
        #[cfg(windows)]
        let text = if expected_agent == crate::detect::Agent::Codex {
            let mut text = text;
            append_codex_paste_boundary(runtime, &mut text);
            text
        } else {
            text
        };
        let completion = runtime
            .queue_user_input_submission(
                Bytes::from(text),
                Bytes::from(enter),
                AGENT_PROMPT_SUBMIT_DELAY,
                submit_deadline,
            )
            .map_err(|err| encode_error(id.clone(), "agent_prompt_failed", err.to_string()))?;
        Ok((id, agent, completion))
    }

    fn guarded_agent(
        &self,
        guard: &AgentPromptGuard,
    ) -> Option<(usize, crate::layout::PaneId, crate::api::schema::AgentInfo)> {
        self.parse_current_public_pane_id(&guard.pane_id)
            .and_then(|(workspace, pane)| {
                self.agent_info(workspace, pane)
                    .map(|agent| (workspace, pane, agent))
            })
            .filter(|(_, _, agent)| {
                agent.pane_id == guard.pane_id
                    && agent.terminal_id == guard.terminal_id
                    && agent.agent.as_deref() == Some(guard.agent.as_str())
                    && agent.agent_session.as_ref().is_some_and(|session| {
                        session.kind == crate::agent_resume::AgentSessionRefKind::Id
                            && session.agent == guard.agent
                            && session.source == format!("herdr:{}", guard.agent)
                            && session.value == guard.chat_id
                    })
            })
    }

    fn guarded_prompt(&self, id: String, guard: &AgentPromptGuard, text: &str) -> String {
        let Some((workspace, pane, agent)) = self.guarded_agent(guard) else {
            return encode_error(
                id,
                "agent_prompt_guard_mismatch",
                "the pane, terminal, or native chat no longer matches the guarded target",
            );
        };
        if guard.agent != "codex" {
            return encode_error(
                id,
                "agent_prompt_guard_unsupported",
                "guarded prompts require an observed Codex composer on Linux",
            );
        }
        #[cfg(target_os = "linux")]
        {
            let Some(runtime) = self.lookup_runtime_sender(workspace, pane) else {
                return encode_error(
                    id,
                    "agent_prompt_guard_mismatch",
                    "guarded terminal is unavailable",
                );
            };
            if agent.launch_pending
                || !matches!(
                    agent.agent_status,
                    crate::api::schema::AgentStatus::Idle | crate::api::schema::AgentStatus::Done
                )
                || text.is_empty()
                || text
                    .chars()
                    .any(|value| value.is_control() && !matches!(value, '\n' | '\t'))
            {
                return encode_error(
                    id,
                    "agent_prompt_guard_mismatch",
                    "guarded Codex composer is unavailable",
                );
            }
            // Application state stays fixed while the writer checks the same terminal revision.
            match runtime.write_guarded_codex_input(|| {
                check_codex_composer(
                    &runtime.detection_text(),
                    &runtime.recent_unwrapped_ansi_snapshot(8).text,
                    &guard.chat_id,
                )?;
                if !runtime.bracketed_paste_enabled() {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "guarded Codex composer has no bracketed paste",
                    ));
                }
                Ok(Bytes::from(crate::app::api_helpers::encode_api_submission(
                    runtime, text,
                )))
            }) {
                Ok(()) => encode_success(id, ResponseResult::AgentPrompted { agent }),
                Err(err) => guard_error(id, err),
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (workspace, pane, agent, text);
            encode_error(
                id,
                "agent_prompt_guard_unsupported",
                "guarded prompts are unavailable on this platform",
            )
        }
    }

    pub(super) fn handle_agent_read(
        &mut self,
        id: String,
        params: crate::api::schema::AgentReadParams,
    ) -> String {
        let resolved = match self.resolve_agent_target(&params.target) {
            Ok(resolved) => resolved,
            Err(err) => return encode_error_body(id, self.agent_target_error_body(err)),
        };
        let Some((pane, workspace_id)) = self.lookup_runtime(resolved.ws_idx, resolved.pane_id)
        else {
            return agent_not_found(id, &params.target);
        };
        // Read before the snapshot: a change during the read makes the revision stale, not wrong.
        let revision = pane.content_seq();
        let snapshot = crate::app::api_helpers::read_terminal_snapshot(
            pane,
            params.source,
            params.format,
            params.lines,
        );

        encode_success(
            id,
            ResponseResult::PaneRead {
                read: PaneReadResult {
                    pane_id: self
                        .public_pane_id(resolved.ws_idx, resolved.pane_id)
                        .unwrap_or_else(|| params.target.clone()),
                    workspace_id,
                    tab_id: self
                        .public_tab_id(resolved.ws_idx, resolved.tab_idx)
                        .unwrap(),
                    source: params.source,
                    format: params.format,
                    text: snapshot.text,
                    revision,
                    truncated: snapshot.truncated,
                },
            },
        )
    }

    pub(super) fn handle_agent_explain(&mut self, id: String, target: AgentTarget) -> String {
        let resolved = match self.resolve_agent_target(&target.target) {
            Ok(resolved) => resolved,
            Err(err) => return encode_error_body(id, self.agent_target_error_body(err)),
        };
        let Some((pane, _workspace_id)) = self.lookup_runtime(resolved.ws_idx, resolved.pane_id)
        else {
            return agent_not_found(id, &target.target);
        };
        let Some(terminal_id) = self
            .state
            .workspaces
            .get(resolved.ws_idx)
            .and_then(|workspace| workspace.terminal_id(resolved.pane_id))
        else {
            return agent_not_found(id, &target.target);
        };
        let Some(terminal) = self.state.terminals.get(terminal_id) else {
            return agent_not_found(id, &target.target);
        };
        if terminal.full_lifecycle_hook_authority_active() {
            let explain = serde_json::json!({
                "agent": terminal.effective_agent_label().unwrap_or("unknown"),
                "state": crate::detect::manifest::agent_state_label(terminal.state),
                "manifest_source": null,
                "manifest_version": null,
                "cached_remote_version": null,
                "local_override_shadowing_remote": false,
                "remote_update_status": null,
                "remote_update_error": null,
                "matched_rule": null,
                "visible_idle": false,
                "visible_blocker": false,
                "visible_working": false,
                "screen_detection_skipped": true,
                "screen_detection_skip_reason": "full_lifecycle_hook_authority",
                "skip_state_update": false,
                "skipped_update_reason": null,
                "fallback_reason": null,
                "warning": null,
                "evaluated_rules": [],
            });
            return encode_success(id, ResponseResult::AgentExplain { explain });
        }
        let Some(agent) = terminal.effective_known_agent().or(terminal.detected_agent) else {
            return encode_error(
                id,
                "agent_explain_unavailable",
                format!(
                    "agent target {} does not have a detected agent label",
                    target.target
                ),
            );
        };

        let screen = pane.detection_text();
        let osc_title = pane.agent_osc_title();
        let osc_progress = pane.agent_osc_progress();
        let explain = crate::detect::manifest::explain_with_input(
            agent,
            crate::detect::manifest::DetectionInput {
                screen: &screen,
                osc_title: &osc_title,
                osc_progress: &osc_progress,
            },
        );
        let value = crate::detect::manifest::explain_to_json_value(&explain);

        encode_success(id, ResponseResult::AgentExplain { explain: value })
    }

    pub(super) fn handle_agent_send_keys(
        &mut self,
        id: String,
        params: AgentSendKeysParams,
    ) -> String {
        let target = match &params.target {
            AgentKeysTarget::Regular(target) => target,
            AgentKeysTarget::Guarded(guard) => return self.guarded_keys(id, guard, &params.keys),
        };
        let resolved = match self.resolve_agent_target(target) {
            Ok(resolved) => resolved,
            Err(err) => return encode_error_body(id, self.agent_target_error_body(err)),
        };
        let Some(terminal_id) = self
            .state
            .workspaces
            .get(resolved.ws_idx)
            .and_then(|workspace| workspace.terminal_id(resolved.pane_id))
        else {
            return agent_not_found(id, target);
        };
        let Some(expected_agent) = self
            .state
            .terminals
            .get(terminal_id)
            .and_then(|terminal| terminal.effective_known_agent())
        else {
            return agent_not_ready(id, target);
        };
        let Some(runtime) = self.lookup_runtime_sender(resolved.ws_idx, resolved.pane_id) else {
            return agent_not_found(id, target);
        };
        if !super::super::agents::runtime_hosts_agent(runtime, expected_agent) {
            return agent_not_ready(id, target);
        }
        let encoded = match super::super::api_helpers::encode_api_keys(runtime, &params.keys) {
            Ok(encoded) => encoded,
            Err(key) => {
                return encode_error(id, "invalid_key", format!("unsupported key {key}"));
            }
        };
        let bytes: Vec<u8> = encoded.into_iter().flatten().collect();
        if let Err(err) = runtime.try_send_bytes(Bytes::from(bytes)) {
            return encode_error(id, "agent_send_keys_failed", err.to_string());
        }

        encode_success(id, ResponseResult::Ok {})
    }

    /// Writes keys only if the pane still shows the revision the caller read.
    fn guarded_keys(&self, id: String, guard: &AgentKeysGuard, keys: &[String]) -> String {
        let mismatch = |id| {
            encode_error(
                id,
                "agent_prompt_guard_mismatch",
                "the pane, terminal, native chat, or content revision no longer matches",
            )
        };
        let Some((workspace, pane, _)) = self.guarded_agent(&guard.guard) else {
            return mismatch(id);
        };
        if guard.guard.agent != "codex" {
            return encode_error(
                id,
                "agent_prompt_guard_unsupported",
                "guarded keys require a Codex pane on Linux",
            );
        }
        let Some(runtime) = self.lookup_runtime_sender(workspace, pane) else {
            return mismatch(id);
        };
        #[cfg(target_os = "linux")]
        {
            let mut invalid = None;
            let written = runtime.write_guarded_codex_input(|| {
                // The writer fences this revision, so the keys land on the screen the caller read.
                if runtime.content_seq() != guard.revision {
                    return Err(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        "pane content changed since the guarded read",
                    ));
                }
                let encoded =
                    super::super::api_helpers::encode_api_keys(runtime, keys).map_err(|key| {
                        invalid = Some(key);
                        std::io::Error::from(std::io::ErrorKind::InvalidInput)
                    })?;
                // A dropped chord could leave a trailing Enter to submit the wrong action.
                if let Some(index) = encoded.iter().position(Vec::is_empty) {
                    invalid = Some(keys[index].clone());
                    return Err(std::io::ErrorKind::InvalidInput.into());
                }
                Ok(Bytes::from(encoded.concat()))
            });
            match (written, invalid) {
                (_, Some(key)) => encode_error(id, "invalid_key", format!("unsupported key {key}")),
                (Ok(()), None) => encode_success(id, ResponseResult::Ok {}),
                (Err(err), None) => guard_error(id, err),
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (runtime, keys);
            encode_error(
                id,
                "agent_prompt_guard_unsupported",
                "guarded keys are unavailable on this platform",
            )
        }
    }
}

#[cfg(target_os = "linux")]
fn guard_error(id: String, err: std::io::Error) -> String {
    use std::io::ErrorKind;
    let code = match err.kind() {
        ErrorKind::PermissionDenied | ErrorKind::WouldBlock => "agent_prompt_guard_mismatch",
        ErrorKind::Unsupported => "agent_prompt_guard_unsupported",
        ErrorKind::NotFound => "agent_prompt_guard_footer_missing",
        _ => "agent_prompt_guard_unconfirmed",
    };
    encode_error(id, code, err.to_string())
}

struct ValidatedAgentPrompt {
    id: String,
    ws_idx: usize,
    pane_id: crate::layout::PaneId,
    expected_agent: crate::detect::Agent,
    agent: crate::api::schema::AgentInfo,
}

fn agent_not_ready(id: String, target: &str) -> String {
    encode_error(
        id,
        "agent_not_ready",
        format!("agent {target} is not an active named agent"),
    )
}

fn agent_not_found(id: String, target: &str) -> String {
    encode_error(
        id,
        "agent_not_found",
        format!("agent target {target} not found"),
    )
}

#[cfg(target_os = "linux")]
const CODEX_EMPTY_COMPOSER: &str =
    "\x1b[0m\x1b[1m›\x1b[0m \x1b[0m\x1b[2mAsk Codex to do anything\x1b[0m";

#[cfg(target_os = "linux")]
fn check_codex_composer(screen: &str, styled: &str, chat_id: &str) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind};
    let mismatch = || {
        Error::new(
            ErrorKind::PermissionDenied,
            "guarded Codex composer unavailable or changed",
        )
    };
    let placeholder = "› Ask Codex to do anything";
    let mut bottom = screen
        .lines()
        .rev()
        .map(str::trim)
        .filter(|line| !line.is_empty());
    if !bottom.next().is_some_and(|line| {
        line.starts_with("← for agents · ? for shortcuts")
            && line
                .split_once("Vim: ")
                .is_none_or(|(_, mode)| mode.split_whitespace().next() == Some("Insert"))
    }) {
        return Err(mismatch());
    }
    let (status, offset) = match bottom.next() {
        Some(line) if line == placeholder => ("", 1),
        Some(line) if bottom.next() == Some(placeholder) => (line, 2),
        _ => return Err(mismatch()),
    };
    // A real draft can have the same text as the dim placeholder.
    if styled
        .lines()
        .rev()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .nth(offset)
        != Some(CODEX_EMPTY_COMPOSER)
    {
        return Err(mismatch());
    }
    let shown_chat = status.split_once(" · ").map_or(status, |(id, _)| id);
    if shown_chat.len() != 36
        || !shown_chat.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
    {
        return Err(Error::new(
            ErrorKind::NotFound,
            "Codex status line does not show a full native chat ID",
        ));
    }
    // A SessionStart report may still name the old chat after /new paints a fresh composer.
    if status
        .strip_prefix(chat_id)
        .and_then(|line| line.strip_prefix(" · Context "))
        .and_then(|line| line.strip_suffix("% used"))
        .is_some_and(|value| value.parse::<u8>().is_ok_and(|percent| percent <= 100))
    {
        Ok(())
    } else {
        Err(mismatch())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        api::schema::{AgentPromptParams, AgentStatus, SuccessResponse},
        app::Mode,
        config::Config,
        detect::{Agent, AgentState},
        workspace::Workspace,
    };

    fn app_with_agent() -> App {
        let (_api_tx, api_rx) = tokio::sync::mpsc::unbounded_channel();
        let mut app = App::new(
            &Config::default(),
            crate::app::AppPolicy::TEST,
            None,
            api_rx,
            crate::api::EventHub::default(),
        );
        app.state.workspaces = vec![Workspace::test_new("agent")];
        app.state.ensure_test_terminals();
        app.state.active = Some(0);
        app.state.selected = 0;
        app.state.mode = Mode::Terminal;
        app
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn guarded_codex_composer_requires_empty_prompt_and_live_footer() {
        let chat = "01a23845-9ab8-7430-b567-5be73672a070";
        let placeholder = "› Ask Codex to do anything";
        let composer = format!("{placeholder}\n\n  {chat} · Context 2% used\n  ← for agents · ? for shortcuts   Vim: Insert\n");
        let styled = composer.replace(placeholder, CODEX_EMPTY_COMPOSER);
        use std::io::ErrorKind::{NotFound, PermissionDenied};
        assert!(check_codex_composer(&composer, &styled, chat).is_ok());
        assert_eq!(
            check_codex_composer(&composer, &composer, chat)
                .unwrap_err()
                .kind(),
            PermissionDenied
        );
        assert_eq!(
            check_codex_composer(&composer, &styled, "01a23845-9ab8-7430-b567-5be73672a071")
                .unwrap_err()
                .kind(),
            PermissionDenied
        );
        for changed in [
            format!("{composer}\nSelect Model and Effort\n"),
            composer.replace(placeholder, "› /model"),
            composer.replace("← for agents", "← for picker"),
            composer.replace("Vim: Insert", "Vim: Normal"),
        ] {
            assert_eq!(
                check_codex_composer(&changed, &styled, chat)
                    .unwrap_err()
                    .kind(),
                PermissionDenied
            );
        }
        for missing in [
            composer.replace(&format!("{chat} · "), ""),
            composer.replace(&format!("  {chat} · Context 2% used\n"), ""),
            composer.replace(chat, "01a23845-9ab8…"),
        ] {
            let styled_missing = missing.replace(placeholder, CODEX_EMPTY_COMPOSER);
            assert_eq!(
                check_codex_composer(&missing, &styled_missing, chat)
                    .unwrap_err()
                    .kind(),
                NotFound
            );
            assert_eq!(
                check_codex_composer(&missing, &missing, chat)
                    .unwrap_err()
                    .kind(),
                PermissionDenied
            );
        }
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn guarded_prompt_rejects_chat_replacement_in_the_same_terminal() {
        let mut app = app_with_agent();
        let pane = app.state.workspaces[0].tabs[0].root_pane;
        let terminal = app.state.workspaces[0].tabs[0].panes[&pane]
            .attached_terminal_id
            .clone();
        let pane_id = app.public_pane_id(0, pane).unwrap();
        let set_chat = |app: &mut App, id, seq| {
            let terminal = app.state.terminals.get_mut(&terminal).unwrap();
            terminal.set_detected_state(Some(Agent::Codex), AgentState::Idle);
            terminal
                .set_agent_session_ref_for_session_start(
                    "herdr:codex".into(),
                    "codex".into(),
                    crate::agent_resume::AgentSessionRef::id(id),
                    Some(seq),
                    Some("startup".into()),
                )
                .unwrap();
        };
        set_chat(&mut app, "old-chat", 1);
        let (runtime, mut raw_input) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        app.state.insert_test_runtime(pane, runtime);
        let guard = AgentPromptGuard {
            pane_id,
            terminal_id: terminal.to_string(),
            agent: "codex".into(),
            chat_id: "old-chat".into(),
        };
        let unsupported = app.guarded_prompt("req".into(), &guard, "example");
        let response: crate::api::schema::ErrorResponse =
            serde_json::from_str(&unsupported).unwrap();
        assert_eq!(response.error.code, "agent_prompt_guard_unsupported");

        set_chat(&mut app, "new-chat", 2);
        let rejected = app.guarded_prompt("req".into(), &guard, "example");
        let response: crate::api::schema::ErrorResponse = serde_json::from_str(&rejected).unwrap();
        assert_eq!(response.error.code, "agent_prompt_guard_mismatch");
        assert!(raw_input.try_recv().is_err());
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn guarded_keys_require_the_read_revision_and_matching_chat() {
        let mut app = app_with_agent();
        let pane = app.state.workspaces[0].tabs[0].root_pane;
        let terminal = app.state.workspaces[0].tabs[0].panes[&pane]
            .attached_terminal_id
            .clone();
        let state = app.state.terminals.get_mut(&terminal).unwrap();
        state.set_detected_state(Some(Agent::Codex), AgentState::Blocked);
        state
            .set_agent_session_ref_for_session_start(
                "herdr:codex".into(),
                "codex".into(),
                crate::agent_resume::AgentSessionRef::id("chat"),
                Some(1),
                Some("startup".into()),
            )
            .unwrap();
        let (runtime, mut raw_input) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        runtime.test_process_pty_bytes(b"picker");
        app.state.insert_test_runtime(pane, runtime);
        let pane_id = app.public_pane_id(0, pane).unwrap();

        let read = app.handle_agent_read(
            "read".into(),
            crate::api::schema::AgentReadParams {
                target: pane_id.clone(),
                source: crate::api::schema::ReadSource::Visible,
                lines: None,
                format: Default::default(),
                strip_ansi: true,
            },
        );
        let read: SuccessResponse = serde_json::from_str(&read).unwrap();
        let ResponseResult::PaneRead { read } = read.result else {
            panic!("expected pane read");
        };
        let revision = app.lookup_runtime_sender(0, pane).unwrap().content_seq();
        assert_eq!(read.revision, revision);
        assert_ne!(revision, 0);

        let send = |app: &mut App, chat_id: &str| {
            let response = app.handle_agent_send_keys(
                "keys".into(),
                AgentSendKeysParams {
                    target: AgentKeysTarget::Guarded(AgentKeysGuard {
                        guard: AgentPromptGuard {
                            pane_id: pane_id.clone(),
                            terminal_id: terminal.to_string(),
                            agent: "codex".into(),
                            chat_id: chat_id.into(),
                        },
                        revision,
                    }),
                    keys: vec!["down".into()],
                },
            );
            serde_json::from_str::<crate::api::schema::ErrorResponse>(&response)
                .unwrap()
                .error
                .code
        };
        assert_eq!(send(&mut app, "other-chat"), "agent_prompt_guard_mismatch");
        // The test runtime has no PTY writer to fence, so a matching guard cannot write either.
        assert_eq!(send(&mut app, "chat"), "agent_prompt_guard_unsupported");
        assert!(raw_input.try_recv().is_err());
    }

    fn start_deferred_agent_prompt(
        app: &mut App,
        id: &str,
        params: AgentPromptParams,
    ) -> std::sync::mpsc::Receiver<String> {
        let (respond_to, response_rx) = std::sync::mpsc::channel();
        assert!(app.handle_deferred_agent_api_request(
            crate::api::schema::Request {
                id: id.into(),
                method: crate::api::schema::Method::AgentPrompt(params),
            },
            respond_to,
        ));
        response_rx
    }

    fn run_deferred_agent_prompt(app: &mut App, id: &str, params: AgentPromptParams) -> String {
        start_deferred_agent_prompt(app, id, params)
            .recv_timeout(Duration::from_secs(1))
            .expect("agent prompt responds after submission")
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn windows_codex_prompt_flushes_paste_burst_before_enter() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_agent_name("reviewer".into());
        terminal.set_detected_state(Some(Agent::Codex), AgentState::Idle);
        let (runtime, mut rx) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        app.state.insert_test_runtime(pane_id, runtime);

        let response = run_deferred_agent_prompt(
            &mut app,
            "req",
            AgentPromptParams {
                target: "reviewer".into(),
                text: "A != B".into(),
                wait: None,
            },
        );
        let success: SuccessResponse = serde_json::from_str(&response).unwrap();
        assert!(matches!(
            success.result,
            ResponseResult::AgentPrompted { .. }
        ));
        // The non-character key must precede Enter so Codex commits the paste burst first.
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"A != B\x1b[C"));
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"\r"));
    }

    #[tokio::test]
    async fn a_false_process_exit_makes_a_named_live_agent_unreachable_by_name() {
        // Reproduces the registration loss reported on #3225 by rszrszrsz:
        // a live agent pane with an assigned name stops resolving by that name
        // while its process keeps running, and renaming is the only recovery.
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let observed_at = std::time::Instant::now();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_detected_state(Some(Agent::Pi), AgentState::Working);
        terminal.set_agent_name("reviewer".into());

        let found = app.handle_agent_get(
            "req:before".into(),
            AgentTarget {
                target: "reviewer".into(),
            },
        );
        assert!(
            serde_json::from_str::<SuccessResponse>(&found).is_ok(),
            "the assigned name must resolve while the agent is running: {found}"
        );

        // One process-exit observation, then the same agent is observed alive
        // again on the next probe - the process never actually went away.
        app.handle_internal_event(crate::events::AppEvent::StateChanged {
            pane_id,
            agent: Some(Agent::Pi),
            state: AgentState::Idle,
            visible_blocker: false,
            visible_working: false,
            process_exited: true,
            observed_at,
        });
        app.handle_internal_event(crate::events::AppEvent::AgentProcessDetected {
            pane_id,
            agent: Agent::Pi,
            observed_at: observed_at + std::time::Duration::from_secs(1),
        });

        let terminal = &app.state.terminals[&terminal_id];
        assert_eq!(
            terminal.detected_agent,
            Some(Agent::Pi),
            "the agent process is still there"
        );

        let after = app.handle_agent_get(
            "req:after".into(),
            AgentTarget {
                target: "reviewer".into(),
            },
        );
        assert!(
            serde_json::from_str::<SuccessResponse>(&after).is_ok(),
            "a live agent must stay reachable by its assigned name: {after}"
        );
    }

    #[tokio::test]
    async fn agent_prompt_sends_text_then_delays_enter() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_agent_name("reviewer".into());
        terminal.set_detected_state(Some(Agent::OpenCode), AgentState::Working);
        let (runtime, mut rx) =
            crate::terminal::TerminalRuntime::test_with_channel_and_scrollback_bytes(
                80, 24, 0, b"", 2,
            );
        runtime.test_process_pty_bytes(b"\x1b[?2004h");
        app.state.insert_test_runtime(pane_id, runtime);

        let public_pane_id = app.public_pane_id(0, pane_id).unwrap();
        let bracketed_started = std::time::Instant::now();
        let response_rx = start_deferred_agent_prompt(
            &mut app,
            "req",
            AgentPromptParams {
                target: public_pane_id.into(),
                text: "A != B".into(),
                wait: None,
            },
        );
        assert!(response_rx.try_recv().is_err());
        let response = response_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("agent prompt responds after submission");
        let success: SuccessResponse = serde_json::from_str(&response).unwrap();
        let ResponseResult::AgentPrompted { agent, .. } = success.result else {
            panic!("expected prompted response");
        };
        assert_eq!(agent.name.as_deref(), Some("reviewer"));
        assert_eq!(
            rx.try_recv().unwrap(),
            Bytes::from_static(b"\x1b[200~A != B\x1b[201~")
        );
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"\r"));
        assert!(bracketed_started.elapsed() >= AGENT_PROMPT_SUBMIT_DELAY);

        app.lookup_runtime_sender(0, pane_id)
            .unwrap()
            .test_process_pty_bytes(b"\x1b[?2004l");
        let raw_started = std::time::Instant::now();
        let raw = run_deferred_agent_prompt(
            &mut app,
            "req-raw",
            AgentPromptParams {
                target: "reviewer".into(),
                text: "A != B".into(),
                wait: None,
            },
        );
        let raw: SuccessResponse = serde_json::from_str(&raw).unwrap();
        assert!(matches!(raw.result, ResponseResult::AgentPrompted { .. }));
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"A != B"));
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"\r"));
        assert!(raw_started.elapsed() >= AGENT_PROMPT_SUBMIT_DELAY);

        let rejected = run_deferred_agent_prompt(
            &mut app,
            "req-label",
            AgentPromptParams {
                target: "opencode".into(),
                text: "wrong target".into(),
                wait: None,
            },
        );
        let error: crate::api::schema::ErrorResponse = serde_json::from_str(&rejected).unwrap();
        assert_eq!(error.error.code, "agent_not_found");
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn agent_prompt_waiter_spawn_failure_fails_before_submitting() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_agent_name("reviewer".into());
        terminal.set_detected_state(Some(Agent::OpenCode), AgentState::Idle);
        let (runtime, mut rx) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        app.state.insert_test_runtime(pane_id, runtime);

        crate::thread_spawn::test_hook::fail_next_spawns(1);
        let response = run_deferred_agent_prompt(
            &mut app,
            "req",
            AgentPromptParams {
                target: "reviewer".into(),
                text: "hello".into(),
                wait: None,
            },
        );

        let error: crate::api::schema::ErrorResponse = serde_json::from_str(&response).unwrap();
        assert_eq!(error.error.code, "agent_prompt_failed");
        std::thread::sleep(AGENT_PROMPT_SUBMIT_DELAY * 2);
        assert!(rx.try_recv().is_err(), "a failed prompt must not be sent");
    }

    #[tokio::test]
    async fn agent_prompt_validation_errors_win_over_waiter_spawn_failure() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_agent_name("reviewer".into());
        terminal.set_detected_state(Some(Agent::OpenCode), AgentState::Idle);
        let (runtime, mut rx) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        app.state.insert_test_runtime(pane_id, runtime);

        for (target, text, code) in [
            ("reviewer", "", "empty_agent_prompt"),
            ("missing", "hello", "agent_not_found"),
        ] {
            crate::thread_spawn::test_hook::fail_next_spawns(1);
            let response = run_deferred_agent_prompt(
                &mut app,
                "req",
                AgentPromptParams {
                    target: target.into(),
                    text: text.into(),
                    wait: None,
                },
            );

            let error: crate::api::schema::ErrorResponse = serde_json::from_str(&response).unwrap();
            assert_eq!(error.error.code, code);
            assert!(
                crate::thread_spawn::spawn_named("probe", || {}).is_err(),
                "a rejected prompt must not start a waiter thread"
            );
        }
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn agent_prompt_rejects_blocked_agent_without_writing() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_agent_name("reviewer".into());
        terminal.set_detected_state(Some(Agent::GithubCopilot), AgentState::Blocked);
        let (runtime, mut rx) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        app.state.insert_test_runtime(pane_id, runtime);

        let response = run_deferred_agent_prompt(
            &mut app,
            "req",
            AgentPromptParams {
                target: "reviewer".into(),
                text: "unrelated prompt".into(),
                wait: None,
            },
        );

        let error: crate::api::schema::ErrorResponse = serde_json::from_str(&response).unwrap();
        assert_eq!(error.error.code, "agent_blocked");
        assert!(
            tokio::time::timeout(
                AGENT_PROMPT_SUBMIT_DELAY + Duration::from_millis(100),
                rx.recv()
            )
            .await
            .is_err(),
            "blocked prompt wrote or scheduled terminal input"
        );
    }

    #[tokio::test]
    async fn agent_prompt_focuses_copilot_before_submitting() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_agent_name("reviewer".into());
        terminal.set_detected_state(Some(Agent::GithubCopilot), AgentState::Idle);
        let (runtime, mut rx) =
            crate::terminal::TerminalRuntime::test_with_channel_and_scrollback_bytes(
                80, 24, 0, b"", 3,
            );
        runtime.test_process_pty_bytes(b"\x1b[?2004h");
        app.state.insert_test_runtime(pane_id, runtime);

        let response = run_deferred_agent_prompt(
            &mut app,
            "req",
            AgentPromptParams {
                target: "reviewer".into(),
                text: "A != B".into(),
                wait: None,
            },
        );
        let success: SuccessResponse = serde_json::from_str(&response).unwrap();
        assert!(matches!(
            success.result,
            ResponseResult::AgentPrompted { .. }
        ));
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"\x1b[I"));
        assert_eq!(
            rx.try_recv().unwrap(),
            Bytes::from_static(b"\x1b[200~A != B\x1b[201~")
        );
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"\r"));
    }

    #[tokio::test]
    async fn agent_send_keys_validates_every_key_before_writing() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_agent_name("reviewer".into());
        terminal.set_detected_state(Some(Agent::Pi), AgentState::Idle);
        let (runtime, mut rx) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        app.state.insert_test_runtime(pane_id, runtime);

        let rejected = app.handle_agent_send_keys(
            "req-invalid".into(),
            AgentSendKeysParams {
                target: "reviewer".into(),
                keys: vec!["enter".into(), "not-a-key".into()],
            },
        );
        let error: crate::api::schema::ErrorResponse = serde_json::from_str(&rejected).unwrap();
        assert_eq!(error.error.code, "invalid_key");
        assert!(rx.try_recv().is_err());

        let sent = app.handle_agent_send_keys(
            "req-valid".into(),
            AgentSendKeysParams {
                target: "reviewer".into(),
                keys: vec!["up".into(), "enter".into()],
            },
        );
        let success: SuccessResponse = serde_json::from_str(&sent).unwrap();
        assert!(matches!(success.result, ResponseResult::Ok {}));
        assert_eq!(rx.try_recv().unwrap(), Bytes::from_static(b"\x1b[A\r"));
        assert!(rx.try_recv().is_err());
    }

    #[tokio::test]
    async fn agent_prompt_rejects_managed_agent_while_startup_is_pending() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        let now = std::time::Instant::now();
        terminal.begin_managed_agent(
            "reviewer".into(),
            Agent::OpenCode,
            now,
            std::time::Duration::from_secs(3),
            std::time::Duration::from_secs(10),
        );
        terminal.set_detected_state(Some(Agent::OpenCode), AgentState::Idle);
        let (runtime, mut rx) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
        app.state.insert_test_runtime(pane_id, runtime);

        let response = run_deferred_agent_prompt(
            &mut app,
            "req-pending",
            AgentPromptParams {
                target: "reviewer".into(),
                text: "A != B".into(),
                wait: None,
            },
        );
        let error: crate::api::schema::ErrorResponse = serde_json::from_str(&response).unwrap();
        assert_eq!(error.error.code, "agent_not_ready");
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn agent_focus_marks_already_focused_done_agent_seen() {
        let mut app = app_with_agent();
        app.state.outer_terminal_focus = Some(false);

        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        app.state
            .terminals
            .get_mut(&terminal_id)
            .unwrap()
            .set_detected_state(Some(Agent::Pi), AgentState::Idle);
        app.state.workspaces[0].tabs[0]
            .panes
            .get_mut(&pane_id)
            .unwrap()
            .seen = false;
        app.state.workspaces[0].tabs[0].layout.focus_pane(pane_id);

        let response = app.handle_agent_focus(
            "req".into(),
            AgentTarget {
                target: app.public_pane_id(0, pane_id).unwrap(),
            },
        );

        let success: SuccessResponse = serde_json::from_str(&response).unwrap();
        let ResponseResult::AgentInfo { agent } = success.result else {
            panic!("expected agent info response");
        };
        assert_eq!(agent.agent_status, AgentStatus::Idle);
    }

    #[test]
    fn agent_rename_does_not_replace_the_pane_label() {
        let mut app = app_with_agent();
        let pane_id = app.state.workspaces[0].tabs[0].root_pane;
        let terminal_id = app.state.workspaces[0].tabs[0].panes[&pane_id]
            .attached_terminal_id
            .clone();
        let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
        terminal.set_manual_label("shell-pane".into());
        terminal.set_detected_state(Some(Agent::Pi), AgentState::Idle);
        let target = app.public_pane_id(0, pane_id).unwrap();

        for name in [Some("reviewer".to_string()), None] {
            let response = app.handle_agent_rename(
                "req".into(),
                AgentRenameParams {
                    target: target.clone(),
                    name,
                },
            );
            let success: SuccessResponse = serde_json::from_str(&response).unwrap();
            assert!(matches!(success.result, ResponseResult::AgentInfo { .. }));
            assert_eq!(
                app.state.terminals[&terminal_id].manual_label.as_deref(),
                Some("shell-pane")
            );
        }
    }
}
