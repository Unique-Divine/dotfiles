use std::time::{Duration, Instant};

use bytes::Bytes;
use ratatui::layout::Rect;

use super::App;
use crate::terminal::ResumePhase;

/// Wait before looking again when a retry is due but cannot run yet.
const RECHECK: Duration = Duration::from_secs(5);

struct PendingAgentResumeCandidate {
    pane_id: crate::layout::PaneId,
    terminal_id: crate::terminal::TerminalId,
    cwd: std::path::PathBuf,
    plan: crate::agent_resume::AgentResumePlan,
    rows: u16,
    cols: u16,
}

impl App {
    pub(crate) fn has_pending_agent_resumes(&self) -> bool {
        self.state
            .terminals
            .values()
            .any(|terminal| terminal.pending_agent_resume_plan.is_some())
    }

    pub(crate) fn sync_pending_agent_resume_deadline(&mut self, now: Instant) {
        if !self.has_pending_agent_resumes() {
            self.pending_agent_resume_deadline = None;
            self.next_agent_resume_at = None;
            return;
        }
        if self.pending_agent_resume_candidates().is_empty() {
            self.pending_agent_resume_deadline = None;
            return;
        }
        if let Some(next) = self.next_agent_resume_at {
            self.pending_agent_resume_deadline = Some(next);
        } else {
            self.pending_agent_resume_deadline
                .get_or_insert(now + super::PENDING_AGENT_RESUME_THEME_WAIT);
        }
    }

    pub(crate) fn pending_agent_resume_due(&self, now: Instant) -> bool {
        self.pending_agent_resume_deadline
            .is_some_and(|deadline| now >= deadline)
    }

    pub(crate) fn start_pending_agent_resumes(
        &mut self,
        now: Instant,
        allow_empty_theme: bool,
    ) -> bool {
        // Geometry/theme events can also enter here; they must not bypass spacing.
        if self.next_agent_resume_at.is_some_and(|next| now < next) {
            return false;
        }
        if self.has_pending_agent_resumes() {
            self.release_chats_open_elsewhere(now);
        }
        let pending = self.pending_agent_resume_candidates();
        let mut changed = false;
        let mut deferred = false;
        for PendingAgentResumeCandidate {
            pane_id,
            terminal_id,
            cwd,
            plan,
            rows,
            cols,
        } in pending
        {
            if self.terminal_runtimes.get(&terminal_id).is_some() {
                continue;
            }
            if self.chat_is_starting_elsewhere(&terminal_id) {
                deferred = true;
                continue;
            }
            changed |= self.start_pending_agent_resume(
                pane_id,
                terminal_id,
                cwd,
                plan,
                rows,
                cols,
                allow_empty_theme,
            );
            if changed && self.space_next_launch(now) {
                self.pending_agent_resume_deadline = self.next_agent_resume_at;
                break;
            }
        }
        let theme_ready = allow_empty_theme || !self.state.host_terminal_theme.is_empty();
        if deferred && theme_ready && self.next_agent_resume_at.is_none_or(|next| next <= now) {
            self.next_agent_resume_at = Some(now + RECHECK);
            self.pending_agent_resume_deadline = self.next_agent_resume_at;
        }

        if changed {
            self.schedule_session_save();
        }
        if !self.has_pending_agent_resumes() || self.pending_agent_resume_candidates().is_empty() {
            self.pending_agent_resume_deadline = None;
        }
        if !self.has_pending_agent_resumes() {
            self.next_agent_resume_at = None;
        }
        changed
    }

    /// Records a launch, so that the next one keeps its distance. Returns false
    /// when launches are not spaced.
    fn space_next_launch(&mut self, now: Instant) -> bool {
        if self.startup_per_agent_delay.is_zero() {
            return false;
        }
        self.last_agent_resume_at = Some(now);
        self.next_agent_resume_at = self
            .has_pending_agent_resumes()
            .then(|| now + self.startup_per_agent_delay);
        true
    }

    fn pending_agent_resume_candidates(&self) -> Vec<PendingAgentResumeCandidate> {
        let terminal_area = self.state.view.terminal_area;
        if terminal_area.width == 0 || terminal_area.height == 0 {
            return Vec::new();
        };

        let mut pending = Vec::new();
        for (ws_idx, ws) in self.state.workspaces.iter().enumerate() {
            for (tab_idx, tab) in ws.tabs.iter().enumerate() {
                for info in
                    self.pending_agent_resume_pane_infos(ws_idx, tab_idx, tab, terminal_area)
                {
                    let Some(pane) = tab.panes.get(&info.id) else {
                        continue;
                    };
                    if self
                        .terminal_runtimes
                        .get(&pane.attached_terminal_id)
                        .is_some()
                    {
                        continue;
                    }
                    let Some(terminal) = self.state.terminals.get(&pane.attached_terminal_id)
                    else {
                        continue;
                    };
                    let Some(plan) = terminal.pending_agent_resume_plan.clone() else {
                        continue;
                    };
                    pending.push(PendingAgentResumeCandidate {
                        pane_id: info.id,
                        terminal_id: pane.attached_terminal_id.clone(),
                        cwd: terminal.cwd.clone(),
                        plan,
                        rows: info.inner_rect.height,
                        cols: info.inner_rect.width,
                    });
                }
            }
        }
        pending
    }

    fn pending_agent_resume_pane_infos(
        &self,
        ws_idx: usize,
        tab_idx: usize,
        tab: &crate::workspace::Tab,
        terminal_area: Rect,
    ) -> Vec<crate::layout::PaneInfo> {
        let mut pane_infos = derived_pending_agent_resume_pane_infos(
            tab,
            terminal_area,
            self.state.pane_borders,
            self.state.pane_gaps,
            self.state.pane_outer_borders,
        );

        if self.state.active == Some(ws_idx)
            && self
                .state
                .workspaces
                .get(ws_idx)
                .is_some_and(|ws| tab_idx == ws.active_tab_index())
        {
            for visible_info in &self.state.view.pane_infos {
                if let Some(info) = pane_infos
                    .iter_mut()
                    .find(|info| info.id == visible_info.id)
                {
                    *info = visible_info.clone();
                } else {
                    pane_infos.push(visible_info.clone());
                }
            }
        }

        pane_infos
    }

    /// Whether a restored terminal cannot launch yet, because another pane is
    /// still starting its chat.
    pub(crate) fn first_launch_must_wait(
        &mut self,
        terminal_id: &crate::terminal::TerminalId,
    ) -> bool {
        if self.terminal_runtimes.get(terminal_id).is_some() {
            return false;
        }
        self.release_chats_open_elsewhere(Instant::now());
        self.chat_is_starting_elsewhere(terminal_id)
    }

    pub(crate) fn start_pending_agent_resume_for_terminal(
        &mut self,
        terminal_id: &crate::terminal::TerminalId,
        rows: u16,
        cols: u16,
        allow_empty_theme: bool,
    ) -> bool {
        if self.terminal_runtimes.get(terminal_id).is_some() {
            return false;
        }
        let now = Instant::now();
        if self.first_launch_must_wait(terminal_id) {
            return false;
        }
        let Some((pane_id, cwd, plan)) = self.state.workspaces.iter().find_map(|ws| {
            ws.tabs.iter().find_map(|tab| {
                tab.layout.pane_ids().into_iter().find_map(|pane_id| {
                    let pane = tab.panes.get(&pane_id)?;
                    if &pane.attached_terminal_id != terminal_id {
                        return None;
                    }
                    let terminal = self.state.terminals.get(terminal_id)?;
                    Some((
                        pane_id,
                        terminal.cwd.clone(),
                        terminal.pending_agent_resume_plan.clone()?,
                    ))
                })
            })
        }) else {
            return false;
        };

        let changed = self.start_pending_agent_resume(
            pane_id,
            terminal_id.clone(),
            cwd,
            plan,
            rows,
            cols,
            allow_empty_theme,
        );
        if changed {
            self.space_next_launch(now);
            self.schedule_session_save();
        }
        if !self.has_pending_agent_resumes() {
            self.pending_agent_resume_deadline = None;
        }
        changed
    }

    fn start_pending_agent_resume(
        &mut self,
        pane_id: crate::layout::PaneId,
        terminal_id: crate::terminal::TerminalId,
        cwd: std::path::PathBuf,
        plan: crate::agent_resume::AgentResumePlan,
        rows: u16,
        cols: u16,
        allow_empty_theme: bool,
    ) -> bool {
        let host_terminal_theme = self.state.host_terminal_theme;
        if host_terminal_theme.is_empty() && !allow_empty_theme {
            return false;
        }

        // Without a command, the chat is open in another pane and this one only
        // gets its shell.
        let input = resume_input(&plan);
        let Some(launch_env) = self
            .find_pane(pane_id)
            .and_then(|(ws_idx, _)| self.pane_launch_env(ws_idx, pane_id, Vec::new()))
        else {
            return false;
        };

        if !cwd.is_dir() {
            if let Some(terminal) = self.state.terminals.get_mut(&terminal_id) {
                terminal.pending_agent_resume_plan = None;
                terminal.restore_error = Some("Saved directory is unavailable. Restore the directory and restart this session.".into());
                terminal.revision = terminal.revision.saturating_add(1);
            }
            return true;
        }

        let runtime = match crate::terminal::TerminalRuntime::spawn(
            pane_id,
            rows,
            cols,
            cwd,
            self.state.pane_scrollback_limit_bytes,
            host_terminal_theme,
            self.pane_host_terminal_appearance(),
            crate::pane::PaneShellConfig::new(&self.state.default_shell, self.state.shell_mode),
            &launch_env,
            self.event_tx.clone(),
            self.render_notify.clone(),
            self.render_dirty.clone(),
        ) {
            Ok(runtime) => runtime,
            Err(err) => {
                tracing::warn!(
                    pane = pane_id.raw(),
                    terminal = %terminal_id,
                    agent = %plan.agent,
                    err = %err,
                    "failed to start shell for deferred agent resume"
                );
                if let Some(terminal) = self.state.terminals.get_mut(&terminal_id) {
                    terminal.pending_agent_resume_plan = None;
                    terminal.restore_error = Some(format!("Could not start the saved shell: {err}. Fix the shell configuration and restart this session."));
                    terminal.revision = terminal.revision.saturating_add(1);
                }
                return true;
            }
        };

        let resumes = input.is_some();
        if let Some(Err(err)) = input.map(|input| runtime.try_send_bytes(input)) {
            tracing::warn!(
                pane = pane_id.raw(),
                terminal = %terminal_id,
                agent = %plan.agent,
                err = %err,
                "failed to send deferred agent resume command to shell"
            );
            runtime.shutdown();
            return false;
        }

        let writes = runtime.input_writes();
        self.terminal_runtimes.insert(terminal_id.clone(), runtime);
        if let Some(terminal) = self.state.terminals.get_mut(&terminal_id) {
            if resumes {
                terminal.begin_resume_attempt(Instant::now(), writes);
            } else {
                terminal.pending_agent_resume_plan = None;
            }
            terminal.respawn_shell_on_exit = false;
        }
        true
    }

    pub(crate) fn next_resume_attempt_deadline(&self, now: Instant) -> Option<Instant> {
        self.state
            .terminals
            .values()
            .filter_map(|terminal| self.resume_deadline(terminal.resume_attempt.as_ref()?, now))
            .min()
    }

    /// Keeps retries behind the latest launch of any restored agent. Their own
    /// due times stay as they are, so the one that has waited longest is next.
    fn resume_deadline(
        &self,
        attempt: &crate::terminal::ResumeAttempt,
        now: Instant,
    ) -> Option<Instant> {
        let deadline = attempt.deadline(now)?;
        let slot = self
            .last_agent_resume_at
            .filter(|_| matches!(attempt.phase, ResumePhase::Waiting { .. }))
            .map(|last| last + self.startup_per_agent_delay);
        Some(slot.map_or(deadline, |slot| deadline.max(slot)))
    }

    /// Follows restored agents until their chats open, and types the resume
    /// command again for those that quit first.
    pub(crate) fn advance_resume_attempts(&mut self, now: Instant) -> bool {
        let released = self.release_chats_open_elsewhere(now);
        let mut due: Vec<_> = self
            .state
            .terminals
            .iter()
            .filter_map(|(id, terminal)| {
                let attempt = terminal.resume_attempt.as_ref()?;
                (now >= self.resume_deadline(attempt, now)?)
                    .then(|| (attempt.deadline(now), id.clone()))
            })
            .collect();
        due.sort_by_key(|(deadline, _)| *deadline);
        if due.is_empty() {
            return released;
        }

        let mut reconnected = false;
        for (_, terminal_id) in due {
            match self.advance_resume_attempt(&terminal_id, now) {
                ResumeStep::Relaunched => {
                    if self.space_next_launch(now) {
                        break;
                    }
                }
                ResumeStep::Reconnected => reconnected = true,
                ResumeStep::Other => {}
            }
        }

        if reconnected {
            // The network is probably back, so the others need not wait.
            for terminal in self.state.terminals.values_mut() {
                if let Some(ResumePhase::Waiting { retry_at }) = terminal
                    .resume_attempt
                    .as_mut()
                    .map(|attempt| &mut attempt.phase)
                {
                    *retry_at = (*retry_at).min(now);
                }
            }
        }
        self.schedule_session_save();
        true
    }

    /// Leaves each chat to the pane that has it open. While another pane is
    /// only starting the chat, a launch waits to see whether that succeeds.
    fn release_chats_open_elsewhere(&mut self, now: Instant) -> bool {
        for (id, terminal) in &mut self.state.terminals {
            let shell_is_free = || {
                self.terminal_runtimes
                    .get(id)
                    .is_none_or(|runtime| super::agents::available_shell_name(runtime).is_some())
            };
            if terminal.start_timed_out_unseen() && shell_is_free() {
                terminal.forget_requested_chat();
            }
        }
        let held: Vec<_> = self
            .state
            .terminals
            .iter()
            .filter_map(|(id, terminal)| {
                let holders = self.chat_holders(id, &ChatClaim::of(terminal)?);
                (holders != ChatHolders::default()).then(|| (id.clone(), holders))
            })
            .collect();
        let mut released = false;
        for (id, holders) in held {
            let Some(terminal) = self.state.terminals.get_mut(&id) else {
                continue;
            };
            if holders.ambiguous_command {
                released |= terminal.resume_by_id();
            }
            if terminal.pending_agent_resume_plan.is_some() {
                if holders.open {
                    terminal.give_up_pending_resume();
                    released = true;
                }
                continue;
            }
            let Some(attempt) = terminal.resume_attempt.as_mut() else {
                continue;
            };
            match &mut attempt.phase {
                ResumePhase::Launched { .. } if holders.open && !attempt.superseded => {
                    terminal.supersede_resume();
                    released = true;
                }
                ResumePhase::Waiting { .. } | ResumePhase::Paused if holders.open => {
                    terminal.resume_attempt = None;
                    released = true;
                    tracing::info!(terminal = %id, "stopped resuming the agent because its chat is open in another pane");
                }
                ResumePhase::Waiting { retry_at } if holders.starting && now >= *retry_at => {
                    *retry_at = now + RECHECK;
                }
                _ => {}
            }
        }
        if released {
            self.schedule_session_save();
        }
        released
    }

    fn chat_is_starting_elsewhere(&self, id: &crate::terminal::TerminalId) -> bool {
        self.state
            .terminals
            .get(id)
            .and_then(ChatClaim::of)
            .is_some_and(|claim| self.chat_holders(id, &claim).starting)
    }

    /// What the other panes have to do with a chat that is not open yet.
    fn chat_holders(&self, id: &crate::terminal::TerminalId, claim: &ChatClaim) -> ChatHolders {
        let mut holders = ChatHolders::default();
        for (other, terminal) in &self.state.terminals {
            // A restored pane without a process holds nothing: it has not
            // launched yet or its directory is unavailable.
            if other == id || self.terminal_runtimes.get(other).is_none() {
                continue;
            }
            // This needs a system call, so compare everything else first.
            let directory = || {
                self.terminal_runtimes
                    .get(other)
                    .and_then(|runtime| runtime.cwd_for_persistence())
                    .unwrap_or_else(|| terminal.cwd.clone())
            };
            let same_command = || {
                terminal
                    .reported_resume()
                    .zip(claim.reported_resume)
                    .is_some_and(|(resume, claimed)| {
                        resume.same_request(claimed) && directory() == *claim.cwd
                    })
            };
            let same_chat = match (terminal.current_session(), claim.session) {
                (Some(_), Some(session)) => terminal.holds_session(session),
                (None, Some(session)) if terminal.requested_chat() == Some(session) => true,
                // Only one side knows its chat, but the other's command may name it.
                (None, Some(session)) => {
                    terminal
                        .reported_resume()
                        .is_some_and(|resume| resume.opens(&session.agent, &session.session_ref))
                        || same_command()
                }
                (Some((_, agent, chat)), None) => {
                    claim
                        .reported_resume
                        .is_some_and(|resume| resume.opens(agent, chat))
                        || same_command()
                }
                (None, None) => same_command(),
            };
            let may_open_it =
                !same_chat && claim.command_can_open_chat_of(terminal) && directory() == *claim.cwd;
            if may_open_it && claim.session.is_some() {
                holders.ambiguous_command = true;
            } else if !same_chat && !may_open_it {
                continue;
            } else if terminal.chat_is_provisional() {
                holders.starting = true;
            } else {
                holders.open = true;
            }
        }
        holders
    }

    fn advance_resume_attempt(
        &mut self,
        terminal_id: &crate::terminal::TerminalId,
        now: Instant,
    ) -> ResumeStep {
        let name_available = self
            .state
            .terminals
            .get(terminal_id)
            .and_then(|terminal| terminal.resume_attempt.as_ref()?.managed_agent.as_ref())
            .is_none_or(|(name, _)| {
                self.agent_name_conflicts(name, &terminal_id.to_string())
                    .is_empty()
            });
        let Some(terminal) = self.state.terminals.get_mut(terminal_id) else {
            return ResumeStep::Other;
        };
        let Some(runtime) = self.terminal_runtimes.get(terminal_id) else {
            terminal.resume_attempt = None;
            return ResumeStep::Other;
        };
        let Some(attempt) = terminal.resume_attempt.as_mut() else {
            return ResumeStep::Other;
        };
        let shell_is_free = || super::agents::available_shell_name(runtime).is_some();
        let agent = attempt.plan.agent.clone();
        let launches = attempt.launches;

        let typed_since_launch = attempt.writes != runtime.input_writes();

        let opened = match &mut attempt.phase {
            ResumePhase::Opened => true,
            ResumePhase::Paused => false,
            ResumePhase::Launched { unseen_checked, .. } => {
                *unseen_checked = true;
                if shell_is_free() {
                    terminal.resume_quit_unseen(now);
                    false
                } else {
                    let agent_was_seen = terminal.detected_agent.is_some();
                    attempt.settle_busy_shell(now, agent_was_seen || !typed_since_launch)
                }
            }
            ResumePhase::Waiting { .. } if typed_since_launch => {
                attempt.phase = ResumePhase::Paused;
                tracing::info!(terminal = %terminal_id, %agent, "stopped resuming the agent because its pane is in use");
                false
            }
            ResumePhase::Waiting { retry_at } => {
                let sent = shell_is_free()
                    && resume_input(&attempt.plan)
                        .is_some_and(|input| runtime.try_send_bytes(input).is_ok());
                if !sent {
                    *retry_at = now + RECHECK;
                    return ResumeStep::Other;
                }
                terminal.relaunch_resume_attempt(now, runtime.input_writes(), name_available);
                tracing::info!(terminal = %terminal_id, %agent, launches = launches + 1, "resuming the agent again");
                return ResumeStep::Relaunched;
            }
        };
        if !opened {
            return ResumeStep::Other;
        }
        terminal.resume_attempt = None;
        if launches > 1 {
            tracing::info!(terminal = %terminal_id, %agent, launches, "agent reconnected");
            ResumeStep::Reconnected
        } else {
            ResumeStep::Other
        }
    }
}

/// The chat of a restored agent that has not opened it yet.
struct ChatClaim<'a> {
    session: Option<&'a crate::agent_resume::PersistedAgentSession>,
    reported_resume: Option<&'a crate::agent_resume::ReportedAgentResume>,
    cwd: &'a std::path::PathBuf,
}

impl<'a> ChatClaim<'a> {
    fn of(terminal: &'a crate::terminal::TerminalState) -> Option<Self> {
        if terminal.pending_agent_resume_plan.is_some() {
            return Some(Self {
                session: terminal.persisted_agent_session.as_ref(),
                reported_resume: terminal.reported_resume(),
                cwd: &terminal.cwd,
            });
        }
        let attempt = terminal.resume_attempt.as_ref()?;
        (attempt.phase != ResumePhase::Opened).then_some(Self {
            session: attempt.session.as_ref(),
            reported_resume: attempt.reported_resume.as_ref(),
            cwd: &attempt.cwd,
        })
    }

    /// Whether the command could open the chat of the other terminal, which has
    /// one of the same agent. Without an ID to compare, only a command for the
    /// latest chat counts, because any other may name its own.
    fn command_can_open_chat_of(&self, other: &crate::terminal::TerminalState) -> bool {
        let Some(resume) = self.reported_resume else {
            return false;
        };
        self.session.map_or_else(
            || resume.continues_latest(),
            |session| !resume.names(&session.session_ref),
        ) && (other
            .current_session()
            .is_some_and(|(_, agent, _)| resume.agent == agent)
            || other
                .requested_chat()
                .is_some_and(|chat| resume.agent == chat.agent)
            || other
                .reported_resume()
                .is_some_and(|other| resume.agent == other.agent))
    }
}

#[derive(Default, PartialEq, Eq)]
struct ChatHolders {
    open: bool,
    starting: bool,
    /// The command could open another pane's chat, but this one has an ID.
    ambiguous_command: bool,
}

enum ResumeStep {
    Relaunched,
    Reconnected,
    Other,
}

fn resume_input(plan: &crate::agent_resume::AgentResumePlan) -> Option<Bytes> {
    let mut command = shell_command_from_argv(&plan.argv)?;
    command.push('\r');
    Some(Bytes::from(command))
}

fn derived_pending_agent_resume_pane_infos(
    tab: &crate::workspace::Tab,
    terminal_area: Rect,
    pane_borders: crate::config::PaneBordersConfig,
    pane_gaps: bool,
    pane_outer_borders: bool,
) -> Vec<crate::layout::PaneInfo> {
    crate::ui::apply_pane_chrome(
        tab.layout.panes(terminal_area),
        pane_borders,
        pane_gaps,
        pane_outer_borders,
    )
    .into_iter()
    .map(|mut info| {
        let pane_inner = crate::ui::pane_inner_rect(info.rect, info.borders);
        info.inner_rect = stable_terminal_inner_rect(pane_inner);
        info
    })
    .collect()
}

fn stable_terminal_inner_rect(pane_inner: Rect) -> Rect {
    if pane_inner.width <= 4 {
        return pane_inner;
    }

    Rect::new(
        pane_inner.x,
        pane_inner.y,
        pane_inner.width.saturating_sub(1),
        pane_inner.height,
    )
}

fn shell_command_from_argv(argv: &[String]) -> Option<String> {
    let mut parts = argv.iter();
    let first = shell_quote(parts.next()?);
    let mut command = first;
    for part in parts {
        command.push(' ');
        command.push_str(&shell_quote(part));
    }
    Some(command)
}

fn shell_quote(value: &str) -> String {
    if value.is_empty() {
        return "''".to_string();
    }
    if value.bytes().all(|byte| {
        byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'_' | b'-' | b'.' | b'/' | b':' | b'@' | b'%' | b'+' | b'='
            )
    }) {
        return value.to_string();
    }
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_app() -> App {
        let (_api_tx, api_rx) = tokio::sync::mpsc::unbounded_channel();
        App::new(
            &crate::config::Config::default(),
            crate::app::AppPolicy::TEST,
            None,
            api_rx,
            crate::api::EventHub::default(),
        )
    }

    #[tokio::test]
    async fn pending_agent_resume_spacing_survives_events_and_failed_restores() {
        for delay_ms in [100, 250, 0] {
            let config: crate::config::Config = toml::from_str(&format!(
                "[session]\nstartup_per_agent_delay_ms = {delay_ms}"
            ))
            .unwrap();
            let (_api_tx, api_rx) = tokio::sync::mpsc::unbounded_channel();
            let mut app = App::new(
                &config,
                crate::app::AppPolicy::TEST,
                None,
                api_rx,
                crate::api::EventHub::default(),
            );
            app.state.workspaces = (0..4)
                .map(|_| crate::workspace::Workspace::test_new("restore"))
                .collect();
            app.state.active = Some(0);
            app.state.view.terminal_area = Rect::new(0, 0, 100, 30);
            app.state.ensure_test_terminals();
            let missing = std::env::current_dir()
                .unwrap()
                .join("__missing_resume_cwd__");
            assert!(!missing.exists());
            for terminal in app.state.terminals.values_mut() {
                terminal.cwd = missing.clone();
                terminal.pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
                    agent: "codex".into(),
                    argv: vec!["codex".into()],
                    dedupe_key: terminal.id.to_string(),
                });
            }
            let now = Instant::now();
            app.sync_pending_agent_resume_deadline(now);
            assert!(!app.start_pending_agent_resumes(now, false));
            assert!(app.start_pending_agent_resumes(now, true));
            if delay_ms != 0 {
                let next = now + std::time::Duration::from_millis(delay_ms);
                assert_eq!(
                    app.state
                        .terminals
                        .values()
                        .filter(|t| t.restore_error.is_some())
                        .count(),
                    1
                );
                // Geometry changes clear the wakeup, but must preserve the launch gap.
                app.pending_agent_resume_deadline = None;
                app.sync_pending_agent_resume_deadline(now);
                assert_eq!(app.pending_agent_resume_deadline, Some(next));
                assert!(!app
                    .start_pending_agent_resumes(next - std::time::Duration::from_millis(1), true));
                // A late wakeup must not release every overdue agent in a burst.
                for processed in 2..=4 {
                    let late = now + std::time::Duration::from_secs(processed * 10);
                    assert!(app.start_pending_agent_resumes(late, true));
                    assert_eq!(
                        app.state
                            .terminals
                            .values()
                            .filter(|t| t.restore_error.is_some())
                            .count(),
                        processed as usize
                    );
                }
            }
            assert!(!app.has_pending_agent_resumes());
            assert!(app.pending_agent_resume_deadline.is_none());
            assert!(app.next_agent_resume_at.is_none());
            assert_eq!(
                app.state
                    .terminals
                    .values()
                    .filter(|t| t.restore_error.is_some())
                    .count(),
                4
            );
        }
    }

    #[cfg(unix)]
    fn long_running_test_argv() -> Vec<String> {
        vec!["/bin/sh".into(), "-c".into(), "sleep 5".into()]
    }

    #[cfg(unix)]
    fn marker_resume_test_argv() -> Vec<String> {
        vec![
            "/bin/sh".into(),
            "-c".into(),
            "printf '%s' 'restored agent: shell quoted | marker'; sleep 5".into(),
        ]
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn failed_deferred_restore_keeps_session_reference_without_retrying_elsewhere() {
        for missing_shell in [false, true] {
            let mut app = test_app();
            let workspace = crate::workspace::Workspace::test_new("unavailable");
            let pane_id = workspace.tabs[0].root_pane;
            let terminal_id = workspace.terminal_id(pane_id).unwrap().clone();
            app.state.workspaces = vec![workspace];
            app.state.active = Some(0);
            app.state.ensure_test_terminals();
            if missing_shell {
                app.state.default_shell = "__herdr_missing_resume_shell__".into();
            }
            let terminal = app.state.terminals.get_mut(&terminal_id).unwrap();
            if !missing_shell {
                terminal.cwd = std::env::current_dir()
                    .unwrap()
                    .join("__herdr_missing_resume_cwd__");
                assert!(!terminal.cwd.exists());
            }
            let session = crate::agent_resume::PersistedAgentSession {
                source: "herdr:codex".into(),
                agent: "codex".into(),
                session_ref: crate::agent_resume::AgentSessionRef::id("resume-test").unwrap(),
            };
            terminal.persisted_agent_session = Some(session.clone());
            terminal.pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
                agent: "codex".into(),
                argv: long_running_test_argv(),
                dedupe_key: "resume-test".into(),
            });
            app.start_pending_agent_resume_for_terminal(&terminal_id, 24, 80, true);
            assert!(app.terminal_runtimes.get(&terminal_id).is_none());
            let terminal = &app.state.terminals[&terminal_id];
            assert!(terminal.pending_agent_resume_plan.is_none());
            assert_eq!(terminal.persisted_agent_session.as_ref(), Some(&session));
            assert!(terminal.restore_error.is_some());
            assert!(!app.has_pending_agent_resumes());
            assert!(!app.start_pending_agent_resume_for_terminal(&terminal_id, 24, 80, true));
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn pending_agent_resume_waits_for_host_theme_before_launch() {
        let mut app = test_app();
        let workspace = crate::workspace::Workspace::test_new("restored");
        let pane_id = workspace.tabs[0].root_pane;
        let terminal_id = workspace.terminal_id(pane_id).cloned().unwrap();
        let pane_infos = workspace.tabs[0]
            .layout
            .panes(ratatui::layout::Rect::new(0, 0, 100, 30));
        app.state.workspaces = vec![workspace];
        app.state.active = Some(0);
        app.state.ensure_test_terminals();
        app.state.view.terminal_area = ratatui::layout::Rect::new(0, 0, 100, 30);
        app.state.view.pane_infos = pane_infos;
        let terminal = app
            .state
            .terminals
            .get_mut(&terminal_id)
            .expect("test terminal should exist");
        terminal.pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
            agent: "codex".into(),
            argv: marker_resume_test_argv(),
            dedupe_key: "herdr:codex\0codex\0Id\0codex-session".into(),
        });

        assert!(!app.start_pending_agent_resumes(Instant::now(), false));
        assert!(app.terminal_runtimes.get(&terminal_id).is_none());

        app.state.host_terminal_theme = crate::terminal_theme::TerminalTheme {
            foreground: Some(crate::terminal_theme::RgbColor {
                r: 220,
                g: 220,
                b: 220,
            }),
            background: Some(crate::terminal_theme::RgbColor {
                r: 20,
                g: 20,
                b: 20,
            }),
            ..Default::default()
        };

        assert!(app.start_pending_agent_resumes(Instant::now(), false));
        assert!(app.terminal_runtimes.get(&terminal_id).is_some());
        let terminal = app
            .state
            .terminals
            .get(&terminal_id)
            .expect("terminal should survive launch");
        assert!(terminal.pending_agent_resume_plan.is_none());
        assert!(!terminal.respawn_shell_on_exit);

        let runtime = app
            .terminal_runtimes
            .get(&terminal_id)
            .expect("pending resume should leave a shell runtime");
        let marker = "restored agent: shell quoted | marker";
        for _ in 0..20 {
            if runtime
                .snapshot_history()
                .is_some_and(|text| text.contains(marker))
            {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        assert!(
            runtime
                .snapshot_history()
                .expect("runtime should expose terminal history")
                .contains(marker),
            "deferred restore should inject the resume argv into the restored shell"
        );

        for (_, runtime) in app.terminal_runtimes.drain() {
            runtime.shutdown();
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn pending_agent_resume_can_launch_after_theme_wait_expires() {
        let mut app = test_app();
        let workspace = crate::workspace::Workspace::test_new("restored");
        let pane_id = workspace.tabs[0].root_pane;
        let terminal_id = workspace.terminal_id(pane_id).cloned().unwrap();
        app.state.view.pane_infos = workspace.tabs[0]
            .layout
            .panes(ratatui::layout::Rect::new(0, 0, 100, 30));
        app.state.view.terminal_area = ratatui::layout::Rect::new(0, 0, 100, 30);
        app.state.workspaces = vec![workspace];
        app.state.active = Some(0);
        app.state.ensure_test_terminals();
        app.state
            .terminals
            .get_mut(&terminal_id)
            .expect("test terminal should exist")
            .pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
            agent: "codex".into(),
            argv: long_running_test_argv(),
            dedupe_key: "herdr:codex\0codex\0Id\0codex-session".into(),
        });

        app.sync_pending_agent_resume_deadline(std::time::Instant::now());
        assert!(!app.start_pending_agent_resumes(Instant::now(), false));
        assert!(app.start_pending_agent_resumes(Instant::now(), true));
        assert!(app.terminal_runtimes.get(&terminal_id).is_some());

        for (_, runtime) in app.terminal_runtimes.drain() {
            runtime.shutdown();
        }
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn pending_agent_resume_launches_hidden_panes_with_current_terminal_area() {
        let mut app = test_app();
        let active_workspace = crate::workspace::Workspace::test_new("active");
        let active_pane = active_workspace.tabs[0].root_pane;
        let active_terminal = active_workspace.terminal_id(active_pane).cloned().unwrap();
        let hidden_workspace = crate::workspace::Workspace::test_new("hidden");
        let hidden_pane = hidden_workspace.tabs[0].root_pane;
        let hidden_terminal = hidden_workspace.terminal_id(hidden_pane).cloned().unwrap();
        app.state.view.pane_infos = active_workspace.tabs[0]
            .layout
            .panes(ratatui::layout::Rect::new(0, 0, 100, 30));
        app.state.view.terminal_area = ratatui::layout::Rect::new(0, 0, 100, 30);
        app.state.workspaces = vec![active_workspace, hidden_workspace];
        app.state.active = Some(0);
        app.state.ensure_test_terminals();
        app.state.host_terminal_theme = crate::terminal_theme::TerminalTheme {
            foreground: Some(crate::terminal_theme::RgbColor {
                r: 220,
                g: 220,
                b: 220,
            }),
            background: Some(crate::terminal_theme::RgbColor {
                r: 20,
                g: 20,
                b: 20,
            }),
            ..Default::default()
        };
        for terminal_id in [&active_terminal, &hidden_terminal] {
            app.state
                .terminals
                .get_mut(terminal_id)
                .expect("test terminal should exist")
                .pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
                agent: "codex".into(),
                argv: long_running_test_argv(),
                dedupe_key: format!("herdr:codex\0codex\0Id\0{terminal_id}"),
            });
        }
        app.pending_agent_resume_deadline =
            Some(std::time::Instant::now() - std::time::Duration::from_millis(1));

        let now = Instant::now();
        assert!(app.start_pending_agent_resumes(now, false));
        assert!(app.terminal_runtimes.get(&active_terminal).is_some());
        assert!(app.terminal_runtimes.get(&hidden_terminal).is_none());
        assert!(!app.start_pending_agent_resumes(now, true));
        assert!(
            app.start_pending_agent_resumes(now + std::time::Duration::from_millis(100), false,)
        );
        assert!(app.terminal_runtimes.get(&hidden_terminal).is_some());
        assert!(
            app.pending_agent_resume_deadline.is_none(),
            "launched pending resumes should clear the wakeup deadline"
        );

        for (_, runtime) in app.terminal_runtimes.drain() {
            runtime.shutdown();
        }
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn pending_agent_resume_launches_inactive_tab_panes_with_current_terminal_area() {
        let mut app = test_app();
        let mut workspace = crate::workspace::Workspace::test_new("tabs");
        let active_pane = workspace.tabs[0].root_pane;
        let inactive_tab = workspace.test_add_tab(Some("agents"));
        let inactive_pane = workspace.tabs[inactive_tab].root_pane;
        let inactive_terminal = workspace.tabs[inactive_tab]
            .terminal_id(inactive_pane)
            .cloned()
            .unwrap();
        app.state.view.pane_infos = workspace.tabs[0]
            .layout
            .panes(ratatui::layout::Rect::new(0, 0, 100, 30));
        app.state.view.terminal_area = ratatui::layout::Rect::new(0, 0, 100, 30);
        app.state.workspaces = vec![workspace];
        app.state.active = Some(0);
        app.state.ensure_test_terminals();
        assert!(app
            .state
            .workspaces
            .first()
            .and_then(|ws| ws.tabs[0].terminal_id(active_pane))
            .is_some());
        app.state.host_terminal_theme = crate::terminal_theme::TerminalTheme {
            foreground: Some(crate::terminal_theme::RgbColor {
                r: 220,
                g: 220,
                b: 220,
            }),
            background: Some(crate::terminal_theme::RgbColor {
                r: 20,
                g: 20,
                b: 20,
            }),
            ..Default::default()
        };
        app.state
            .terminals
            .get_mut(&inactive_terminal)
            .expect("inactive tab terminal should exist")
            .pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
            agent: "codex".into(),
            argv: long_running_test_argv(),
            dedupe_key: "herdr:codex\0codex\0Id\0inactive-tab-session".into(),
        });

        assert!(app.start_pending_agent_resumes(Instant::now(), false));
        assert!(app.terminal_runtimes.get(&inactive_terminal).is_some());
        assert!(
            app.state
                .terminals
                .get(&inactive_terminal)
                .expect("inactive tab terminal should still exist")
                .pending_agent_resume_plan
                .is_none(),
            "inactive tab restored panes should not wait for tab focus"
        );

        for (_, runtime) in app.terminal_runtimes.drain() {
            runtime.shutdown();
        }
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn pending_agent_resume_launches_zoom_hidden_active_tab_panes() {
        let mut app = test_app();
        let mut workspace = crate::workspace::Workspace::test_new("zoomed");
        let hidden_pane = workspace.tabs[0].root_pane;
        let visible_pane = workspace.test_split(ratatui::layout::Direction::Horizontal);
        workspace.tabs[0].zoomed = true;
        let hidden_terminal = workspace.terminal_id(hidden_pane).cloned().unwrap();
        app.state.view.pane_infos = vec![crate::layout::PaneInfo {
            id: visible_pane,
            rect: ratatui::layout::Rect::new(0, 0, 100, 30),
            inner_rect: ratatui::layout::Rect::new(1, 1, 98, 28),
            scrollbar_rect: None,
            borders: ratatui::widgets::Borders::ALL,
            is_focused: true,
        }];
        app.state.view.terminal_area = ratatui::layout::Rect::new(0, 0, 100, 30);
        app.state.workspaces = vec![workspace];
        app.state.active = Some(0);
        app.state.ensure_test_terminals();
        app.state.host_terminal_theme = crate::terminal_theme::TerminalTheme {
            foreground: Some(crate::terminal_theme::RgbColor {
                r: 220,
                g: 220,
                b: 220,
            }),
            background: Some(crate::terminal_theme::RgbColor {
                r: 20,
                g: 20,
                b: 20,
            }),
            ..Default::default()
        };
        app.state
            .terminals
            .get_mut(&hidden_terminal)
            .expect("hidden zoom pane terminal should exist")
            .pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
            agent: "codex".into(),
            argv: long_running_test_argv(),
            dedupe_key: "herdr:codex\0codex\0Id\0zoom-hidden-session".into(),
        });

        assert!(app.start_pending_agent_resumes(Instant::now(), false));
        assert!(app.terminal_runtimes.get(&hidden_terminal).is_some());
        assert!(
            app.state
                .terminals
                .get(&hidden_terminal)
                .expect("hidden zoom pane terminal should still exist")
                .pending_agent_resume_plan
                .is_none(),
            "zoom-hidden restored panes should not wait for pane focus"
        );

        for (_, runtime) in app.terminal_runtimes.drain() {
            runtime.shutdown();
        }
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn pending_agent_resume_uses_current_terminal_area_for_background_panes() {
        let mut app = test_app();
        let previous_workspace = crate::workspace::Workspace::test_new("previous");
        let previous_pane = previous_workspace.tabs[0].root_pane;
        let previous_terminal = previous_workspace
            .terminal_id(previous_pane)
            .cloned()
            .unwrap();
        let current_workspace = crate::workspace::Workspace::test_new("current");
        app.state.view.pane_infos = previous_workspace.tabs[0]
            .layout
            .panes(ratatui::layout::Rect::new(0, 0, 100, 30));
        app.state.view.terminal_area = ratatui::layout::Rect::new(0, 0, 80, 24);
        app.state.workspaces = vec![previous_workspace, current_workspace];
        app.state.active = Some(1);
        app.state.ensure_test_terminals();
        app.state.host_terminal_theme = crate::terminal_theme::TerminalTheme {
            foreground: Some(crate::terminal_theme::RgbColor {
                r: 220,
                g: 220,
                b: 220,
            }),
            background: Some(crate::terminal_theme::RgbColor {
                r: 20,
                g: 20,
                b: 20,
            }),
            ..Default::default()
        };
        app.state
            .terminals
            .get_mut(&previous_terminal)
            .expect("test terminal should exist")
            .pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
            agent: "codex".into(),
            argv: long_running_test_argv(),
            dedupe_key: "herdr:codex\0codex\0Id\0codex-session".into(),
        });

        app.sync_pending_agent_resume_deadline(std::time::Instant::now());
        assert!(app.pending_agent_resume_deadline.is_some());
        assert!(app.start_pending_agent_resumes(Instant::now(), false));
        assert!(app.terminal_runtimes.get(&previous_terminal).is_some());
        assert!(
            app.state
                .terminals
                .get(&previous_terminal)
                .expect("previous terminal should still exist")
                .pending_agent_resume_plan
                .is_none(),
            "background restored panes should not wait for focus once terminal area is known"
        );

        for (_, runtime) in app.terminal_runtimes.drain() {
            runtime.shutdown();
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn pending_agent_resume_launches_with_inner_rect_size() {
        let mut app = test_app();
        let mut workspace = crate::workspace::Workspace::test_new("split");
        let pane_id = workspace.test_split(ratatui::layout::Direction::Horizontal);
        let terminal_id = workspace.terminal_id(pane_id).cloned().unwrap();
        app.state.view.pane_infos = vec![crate::layout::PaneInfo {
            id: pane_id,
            rect: ratatui::layout::Rect::new(0, 0, 100, 30),
            inner_rect: ratatui::layout::Rect::new(1, 1, 98, 28),
            scrollbar_rect: None,
            borders: ratatui::widgets::Borders::ALL,
            is_focused: true,
        }];
        app.state.view.terminal_area = ratatui::layout::Rect::new(0, 0, 100, 30);
        app.state.workspaces = vec![workspace];
        app.state.active = Some(0);
        app.state.ensure_test_terminals();
        app.state.host_terminal_theme = crate::terminal_theme::TerminalTheme {
            foreground: Some(crate::terminal_theme::RgbColor {
                r: 220,
                g: 220,
                b: 220,
            }),
            background: Some(crate::terminal_theme::RgbColor {
                r: 20,
                g: 20,
                b: 20,
            }),
            ..Default::default()
        };
        app.state
            .terminals
            .get_mut(&terminal_id)
            .expect("test terminal should exist")
            .pending_agent_resume_plan = Some(crate::agent_resume::AgentResumePlan {
            agent: "codex".into(),
            argv: long_running_test_argv(),
            dedupe_key: "herdr:codex\0codex\0Id\0codex-session".into(),
        });

        assert!(app.start_pending_agent_resumes(Instant::now(), false));
        assert_eq!(
            app.terminal_runtimes
                .get(&terminal_id)
                .expect("pending resume should launch")
                .current_size(),
            (28, 98)
        );

        for (_, runtime) in app.terminal_runtimes.drain() {
            runtime.shutdown();
        }
    }

    #[test]
    fn shell_command_from_argv_quotes_resume_arguments() {
        let argv = vec![
            "claude".to_string(),
            "--resume".to_string(),
            "session with ' quote".to_string(),
        ];

        assert_eq!(
            shell_command_from_argv(&argv).as_deref(),
            Some("claude --resume 'session with '\\'' quote'")
        );
        assert_eq!(shell_command_from_argv(&[]), None);
    }

    struct ResumeFixture {
        app: App,
        ids: Vec<crate::terminal::TerminalId>,
        inputs: Vec<tokio::sync::mpsc::Receiver<Bytes>>,
        start: Instant,
    }

    /// Panes whose resume command has just been typed. A runtime without a
    /// child process counts as a free shell.
    fn resume_fixture(panes: usize) -> ResumeFixture {
        let mut app = test_app();
        app.state.workspaces = (0..panes)
            .map(|_| crate::workspace::Workspace::test_new("resume"))
            .collect();
        app.state.ensure_test_terminals();
        let start = Instant::now();
        let mut ids = Vec::new();
        let mut inputs = Vec::new();
        for index in 0..panes {
            let workspace = &app.state.workspaces[index];
            let id = workspace
                .terminal_id(workspace.tabs[0].root_pane)
                .unwrap()
                .clone();
            let (runtime, input) = crate::terminal::TerminalRuntime::test_with_channel(80, 24);
            app.terminal_runtimes.insert(id.clone(), runtime);
            let terminal = app.state.terminals.get_mut(&id).unwrap();
            let chat = format!("chat-{index}");
            let session_ref = crate::agent_resume::AgentSessionRef::id(chat.as_str()).unwrap();
            terminal.pending_agent_resume_plan =
                crate::agent_resume::plan("herdr:codex", "codex", &session_ref);
            terminal.set_persisted_agent_session(crate::agent_resume::PersistedAgentSession {
                source: "herdr:codex".into(),
                agent: "codex".into(),
                session_ref,
            });
            terminal.restore_managed_agent(format!("agent-{index}"), crate::detect::Agent::Codex);
            terminal.begin_resume_attempt(start, 0);
            ids.push(id);
            inputs.push(input);
        }
        ResumeFixture {
            app,
            ids,
            inputs,
            start,
        }
    }

    impl ResumeFixture {
        fn at(&self, seconds: u64) -> Instant {
            self.start + Duration::from_secs(seconds)
        }

        fn detect(&mut self, pane: usize, agent: crate::detect::Agent, exited: bool, at: u64) {
            let now = self.at(at);
            self.app
                .state
                .terminals
                .get_mut(&self.ids[pane])
                .unwrap()
                .set_detected_state_with_screen_signals_at(
                    Some(agent),
                    crate::detect::AgentState::Idle,
                    false,
                    false,
                    false,
                    exited,
                    now,
                );
        }

        fn quit(&mut self, pane: usize, at: u64) {
            self.detect(pane, crate::detect::Agent::Codex, false, at);
            self.detect(pane, crate::detect::Agent::Codex, true, at);
        }

        fn advance(&mut self, at: u64) {
            let now = self.at(at);
            self.app.advance_resume_attempts(now);
        }

        fn phase(&self, pane: usize) -> Option<ResumePhase> {
            let terminal = &self.app.state.terminals[&self.ids[pane]];
            Some(terminal.resume_attempt.as_ref()?.phase)
        }

        fn typed(&mut self, pane: usize) -> Option<String> {
            let bytes = self.inputs[pane].try_recv().ok()?;
            Some(String::from_utf8(bytes.to_vec()).unwrap())
        }

        fn terminal(&mut self, pane: usize) -> &mut crate::terminal::TerminalState {
            self.app.state.terminals.get_mut(&self.ids[pane]).unwrap()
        }

        fn type_text(&mut self, pane: usize, text: &'static str) {
            self.app
                .terminal_runtimes
                .get(&self.ids[pane])
                .unwrap()
                .try_send_bytes(Bytes::from_static(text.as_bytes()))
                .unwrap();
            assert_eq!(self.typed(pane).as_deref(), Some(text));
        }

        fn report_chat(&mut self, pane: usize, chat: &str, seq: u64, start: Option<&str>) {
            self.terminal(pane).set_agent_session_ref_for_session_start(
                "herdr:codex".into(),
                "codex".into(),
                crate::agent_resume::AgentSessionRef::id(chat),
                Some(seq),
                start.map(str::to_string),
            );
        }

        fn saved_pane(&self, pane: usize) -> crate::persist::PaneSnapshot {
            let mut snapshot = crate::persist::capture(
                &self.app.state.workspaces,
                &self.app.state.terminals,
                &self.app.terminal_runtimes,
                None,
                0,
            );
            let tab = snapshot.workspaces.remove(pane).tabs.remove(0);
            tab.panes.into_values().next().unwrap()
        }

        fn saved(&self, pane: usize) -> (Option<String>, Option<String>) {
            let saved = self.saved_pane(pane);
            (
                saved.agent_session.as_ref().map(|s| s.value.clone()),
                saved.agent_name.clone(),
            )
        }
    }

    #[tokio::test]
    async fn agent_that_quits_early_stays_saved_and_is_resumed_again() {
        let mut fixture = resume_fixture(1);
        let identity = (Some("chat-0".into()), Some("agent-0".into()));
        fixture.quit(0, 14);
        let terminal = &fixture.app.state.terminals[&fixture.ids[0]];
        assert!(terminal.persisted_agent_session.is_none());
        assert_eq!(fixture.saved(0), identity);

        fixture.advance(14);
        fixture.advance(18);
        assert_eq!(fixture.typed(0), None);
        fixture.advance(19);
        assert_eq!(
            fixture.typed(0).as_deref(),
            Some("codex --no-daemon resume chat-0\r")
        );
        assert_eq!(fixture.saved(0), identity);

        // The second failure waits twice as long.
        fixture.quit(0, 30);
        fixture.advance(30);
        fixture.advance(39);
        assert_eq!(fixture.typed(0), None);
        fixture.advance(40);
        assert!(fixture.typed(0).is_some());
    }

    #[tokio::test]
    async fn agent_that_was_never_detected_is_resumed_again() {
        let mut fixture = resume_fixture(1);
        fixture.advance(29);
        assert!(matches!(
            fixture.phase(0),
            Some(ResumePhase::Launched { .. })
        ));
        fixture.advance(30);
        fixture.advance(30);
        fixture.advance(35);
        assert!(fixture.typed(0).is_some());
    }

    #[tokio::test]
    async fn quitting_an_opened_chat_forgets_it() {
        let mut stayed_up = resume_fixture(1);
        stayed_up.quit(0, 60);
        assert_eq!(stayed_up.phase(0), None);
        assert_eq!(stayed_up.saved(0).0, None);

        // A chat that the agent reported is open, however recent.
        let mut reported = resume_fixture(1);
        reported.detect(0, crate::detect::Agent::Codex, false, 1);
        reported
            .app
            .state
            .terminals
            .get_mut(&reported.ids[0])
            .unwrap()
            .set_agent_session_ref(
                "herdr:codex".into(),
                "codex".into(),
                crate::agent_resume::AgentSessionRef::id("chat-0"),
                Some(1),
            );
        reported.detect(0, crate::detect::Agent::Codex, true, 2);
        assert_eq!(reported.phase(0), None);
        assert_eq!(reported.saved(0).0, None);
    }

    #[tokio::test]
    async fn using_the_shell_stops_retries_but_keeps_the_chat() {
        let mut fixture = resume_fixture(1);
        fixture.quit(0, 10);
        fixture.advance(10);
        fixture
            .app
            .terminal_runtimes
            .get(&fixture.ids[0])
            .unwrap()
            .try_send_bytes(Bytes::from_static(b"l"))
            .unwrap();
        assert_eq!(fixture.typed(0).as_deref(), Some("l"));
        fixture.advance(15);
        fixture.advance(1000);
        assert_eq!(fixture.phase(0), Some(ResumePhase::Paused));
        assert_eq!(fixture.typed(0), None);
        assert_eq!(fixture.saved(0).0.as_deref(), Some("chat-0"));

        // Another agent takes over the pane.
        fixture.detect(0, crate::detect::Agent::Claude, false, 1001);
        assert_eq!(fixture.phase(0), None);
        assert_eq!(fixture.saved(0).0, None);
    }

    #[tokio::test]
    async fn running_the_same_agent_by_hand_keeps_the_chat_until_it_reports() {
        use crate::detect::Agent;

        let mut fixture = resume_fixture(1);
        fixture.quit(0, 10);
        fixture.advance(10);
        // Something like `codex login`, which opens no chat.
        fixture.quit(0, 12);
        fixture.advance(1000);
        assert_eq!(fixture.phase(0), Some(ResumePhase::Paused));
        assert_eq!(fixture.typed(0), None);
        assert_eq!(fixture.saved(0).0.as_deref(), Some("chat-0"));

        // A new chat replaces the saved one.
        fixture.detect(0, Agent::Codex, false, 1001);
        fixture
            .app
            .state
            .terminals
            .get_mut(&fixture.ids[0])
            .unwrap()
            .set_agent_session_ref_for_session_start(
                "herdr:codex".into(),
                "codex".into(),
                crate::agent_resume::AgentSessionRef::id("new-chat"),
                Some(1),
                Some("startup".into()),
            );
        fixture.advance(1002);
        assert_eq!(fixture.phase(0), None);
        assert_eq!(fixture.saved(0).0.as_deref(), Some("new-chat"));
    }

    #[test]
    fn a_new_claude_chat_replaces_the_one_that_failed_to_resume() {
        use crate::detect::{Agent, AgentState};

        let start = Instant::now();
        let session_ref = crate::agent_resume::AgentSessionRef::id("old-chat").unwrap();
        let mut terminal = crate::terminal::TerminalState::new(
            crate::terminal::TerminalId::alloc(),
            "/tmp".into(),
        );
        terminal.pending_agent_resume_plan =
            crate::agent_resume::plan("herdr:claude", "claude", &session_ref);
        terminal.set_persisted_agent_session(crate::agent_resume::PersistedAgentSession {
            source: "herdr:claude".into(),
            agent: "claude".into(),
            session_ref,
        });
        terminal.begin_resume_attempt(start, 0);
        for (exited, at) in [(false, 1), (true, 2), (false, 5)] {
            terminal.set_detected_state_with_screen_signals_at(
                Some(Agent::Claude),
                AgentState::Idle,
                false,
                false,
                false,
                exited,
                start + Duration::from_secs(at),
            );
        }
        terminal.set_agent_session_ref_for_session_start(
            "herdr:claude".into(),
            "claude".into(),
            crate::agent_resume::AgentSessionRef::id("new-chat"),
            Some(1),
            Some("startup".into()),
        );
        let session = terminal.current_session_identity_for_persistence().unwrap();
        assert_eq!(session.3, "new-chat");
        assert_eq!(terminal.resume_attempt.unwrap().phase, ResumePhase::Opened);
    }

    #[tokio::test]
    async fn typing_before_an_unseen_failure_stops_retries() {
        let mut fixture = resume_fixture(1);
        fixture
            .app
            .terminal_runtimes
            .get(&fixture.ids[0])
            .unwrap()
            .try_send_bytes(Bytes::from_static(b"git commit -m "))
            .unwrap();
        fixture.typed(0);
        fixture.advance(30);
        fixture.advance(1000);
        assert_eq!(fixture.phase(0), Some(ResumePhase::Paused));
        assert_eq!(fixture.typed(0), None);
        assert_eq!(fixture.saved(0).0.as_deref(), Some("chat-0"));
    }

    #[tokio::test]
    async fn text_typed_before_the_exit_is_noticed_is_not_submitted() {
        let mut fixture = resume_fixture(1);
        fixture.detect(0, crate::detect::Agent::Codex, false, 1);
        fixture.type_text(0, "echo > proof ");
        fixture.detect(0, crate::detect::Agent::Codex, true, 2);
        fixture.advance(1000);
        assert_eq!(fixture.phase(0), Some(ResumePhase::Paused));
        assert_eq!(fixture.typed(0), None);
        assert_eq!(fixture.saved(0).0.as_deref(), Some("chat-0"));
    }

    #[tokio::test]
    async fn only_an_accepted_report_opens_the_chat() {
        use crate::detect::Agent;

        // A rejected report leaves the saved chat in place.
        let mut rejected = resume_fixture(1);
        rejected.detect(0, Agent::Codex, false, 1);
        rejected.report_chat(0, "other-chat", 1, None);
        rejected.detect(0, Agent::Codex, true, 2);
        assert_eq!(rejected.saved(0).0.as_deref(), Some("chat-0"));
        assert!(matches!(
            rejected.phase(0),
            Some(ResumePhase::Waiting { .. })
        ));

        // An accepted report counts even before detection sees the agent.
        let mut early = resume_fixture(1);
        early.quit(0, 10);
        early.type_text(0, "codex");
        early.advance(15);
        assert_eq!(early.phase(0), Some(ResumePhase::Paused));
        early.report_chat(0, "new-chat", 1, Some("startup"));
        early.detect(0, Agent::Codex, false, 20);
        assert_eq!(early.saved(0).0.as_deref(), Some("new-chat"));
        early.advance(20);
        early.detect(0, Agent::Codex, true, 21);
        assert_eq!(early.saved(0).0, None);
    }

    #[tokio::test]
    async fn a_waiting_chat_is_saved_with_its_own_directory() {
        let mut fixture = resume_fixture(1);
        let home = fixture.terminal(0).cwd.clone();
        fixture.quit(0, 10);
        fixture.terminal(0).cwd = "/somewhere/else".into();
        assert_eq!(fixture.saved_pane(0).cwd, home);

        fixture.terminal(0).resume_attempt = None;
        assert_eq!(
            fixture.saved_pane(0).cwd,
            std::path::PathBuf::from("/somewhere/else")
        );
    }

    #[tokio::test]
    async fn a_chat_open_in_another_pane_belongs_to_that_pane() {
        let mut fixture = resume_fixture(2);
        fixture.quit(0, 10);
        let session = fixture
            .terminal(0)
            .resume_attempt
            .as_ref()
            .unwrap()
            .session
            .clone()
            .unwrap();
        fixture.terminal(1).resume_attempt = None;
        fixture.terminal(1).set_persisted_agent_session(session);
        // Restore gives a chat to the first pane that saved it, so the pane
        // that lost the chat must not save it, even before its retry is due.
        fixture.advance(11);
        assert_eq!(fixture.saved(0).0, None);
        assert_eq!(fixture.saved(1).0.as_deref(), Some("chat-0"));
        // It stays given up after the other pane quits.
        fixture.quit(1, 12);
        fixture.advance(15);
        assert_eq!(fixture.saved(0).0, None);
        assert_eq!(fixture.phase(0), None);
        assert_eq!(fixture.typed(0), None);
    }

    #[tokio::test]
    async fn a_chat_that_another_pane_fails_to_open_stays_with_the_first() {
        let mut fixture = resume_fixture(2);
        fixture.quit(0, 10);
        let session = fixture.terminal(0).resume_attempt.clone().unwrap().session;
        // `agent start` records the requested chat before the agent opens it.
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.set_managed_agent_launch_session(session.unwrap());
        fixture.advance(15);
        assert_eq!(fixture.typed(0), None);
        fixture.quit(1, 16);
        fixture.terminal(1).clear_agent_name();
        assert_eq!(fixture.saved(0).0.as_deref(), Some("chat-0"));
        fixture.advance(20);
        assert!(fixture.typed(0).is_some());
    }

    #[tokio::test]
    async fn a_takeover_before_an_unseen_failure_is_remembered() {
        let mut fixture = resume_fixture(2);
        let session = fixture.terminal(0).resume_attempt.clone().unwrap().session;
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.set_persisted_agent_session(session.unwrap());
        fixture.advance(5);
        assert_eq!(fixture.saved(0).0, None);
        fixture.quit(1, 6);
        // A restart before the failure is noticed must not bring it back.
        assert_eq!(fixture.saved(0).0, None);
        fixture.advance(30);
        fixture.advance(1000);
        assert_eq!(fixture.typed(0), None);
        assert_eq!(fixture.phase(0), None);
        assert_eq!(fixture.saved(0).0, None);
    }

    #[tokio::test]
    async fn a_chat_that_two_panes_try_to_open_is_saved_once() {
        let mut fixture = resume_fixture(2);
        fixture.quit(0, 10);
        let session = fixture.terminal(0).resume_attempt.clone().unwrap().session;
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.set_managed_agent_launch_session(session.unwrap());
        fixture.advance(11);
        assert_eq!(fixture.saved(0).0.as_deref(), Some("chat-0"));
        assert_eq!(fixture.saved(1).0, None);

        // The report settles who owns it.
        fixture.report_chat(1, "chat-0", 1, Some("resume"));
        fixture.advance(12);
        assert_eq!(fixture.saved(0).0, None);
        assert_eq!(fixture.saved(1).0.as_deref(), Some("chat-0"));
    }

    #[tokio::test]
    async fn another_chat_with_the_same_command_does_not_replace_this_one() {
        let mut fixture = resume_fixture(2);
        let last = crate::agent_resume::ReportedAgentResume {
            source: "herdr:codex".into(),
            agent: "codex".into(),
            argv: vec!["codex".into(), "resume".into(), "--last".into()],
        };
        let start = fixture.start;
        let terminal = fixture.terminal(0);
        terminal.restore_reported_resume(last.clone());
        terminal.pending_agent_resume_plan = Some(last.plan(&terminal.cwd));
        terminal.begin_resume_attempt(start, 0);
        let cwd = terminal.cwd.clone();
        fixture.quit(0, 10);
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.cwd = cwd;
        other.restore_reported_resume(last);

        fixture.advance(11);
        let saved = fixture.saved_pane(0);
        assert_eq!(saved.agent_session.unwrap().value, "chat-0");
        assert!(saved.agent_resume.is_none());
        fixture.advance(15);
        assert_eq!(
            fixture.typed(0).as_deref(),
            Some("codex --no-daemon resume chat-0\r")
        );
    }

    fn last_command() -> crate::agent_resume::ReportedAgentResume {
        crate::agent_resume::ReportedAgentResume {
            source: "herdr:codex".into(),
            agent: "codex".into(),
            argv: vec!["codex".into(), "resume".into(), "--last".into()],
        }
    }

    impl ResumeFixture {
        /// Starts the pane's attempt over with a reported command.
        fn launch_with_command(&mut self, pane: usize) {
            let start = self.start;
            let terminal = self.terminal(pane);
            terminal.restore_reported_resume(last_command());
            terminal.pending_agent_resume_plan = Some(last_command().plan(&terminal.cwd));
            terminal.begin_resume_attempt(start, 0);
        }

        /// Returns the pane to the state before its first launch.
        fn unlaunch(&mut self, pane: usize) -> crate::agent_resume::PersistedAgentSession {
            self.app.state.view.terminal_area = Rect::new(0, 0, 100, 30);
            self.app.state.default_shell = "/bin/sh".into();
            self.app.terminal_runtimes.remove(&self.ids[pane]);
            let terminal = self.terminal(pane);
            terminal.cwd = std::env::temp_dir();
            let attempt = terminal.resume_attempt.take().unwrap();
            terminal.pending_agent_resume_plan = Some(attempt.plan);
            attempt.session.unwrap()
        }

        fn has_shell(&self, pane: usize) -> bool {
            self.app.terminal_runtimes.get(&self.ids[pane]).is_some()
        }
    }

    #[tokio::test]
    async fn a_different_chat_does_not_inherit_the_command() {
        let mut fixture = resume_fixture(1);
        fixture.launch_with_command(0);
        fixture.quit(0, 10);
        fixture.advance(15);
        assert!(fixture.typed(0).is_some());
        fixture.detect(0, crate::detect::Agent::Codex, false, 16);
        fixture.report_chat(0, "chat-0", 1, Some("resume"));
        assert!(fixture.saved_pane(0).agent_resume.is_some());
        fixture.report_chat(0, "chat-b", 2, Some("startup"));
        let saved = fixture.saved_pane(0);
        assert_eq!(saved.agent_session.unwrap().value, "chat-b");
        assert!(saved.agent_resume.is_none());
    }

    #[tokio::test]
    async fn a_short_command_collision_during_launch_is_remembered() {
        let mut fixture = resume_fixture(2);
        fixture.launch_with_command(0);
        let cwd = fixture.terminal(0).cwd.clone();
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.cwd = cwd;
        other.restore_reported_resume(last_command());
        fixture.advance(5);
        fixture.quit(1, 6);

        let saved = fixture.saved_pane(0);
        assert_eq!(saved.agent_session.unwrap().value, "chat-0");
        assert!(saved.agent_resume.is_none());
        fixture.quit(0, 10);
        fixture.advance(15);
        assert_eq!(
            fixture.typed(0).as_deref(),
            Some("codex --no-daemon resume chat-0\r")
        );
    }

    #[tokio::test]
    async fn repeated_reports_of_a_shared_command_do_not_bring_it_back() {
        let mut fixture = resume_fixture(2);
        fixture.launch_with_command(0);
        let cwd = fixture.terminal(0).cwd.clone();
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.cwd = cwd;
        other.restore_reported_resume(last_command());
        fixture.advance(5);
        fixture.quit(0, 10);
        fixture.advance(15);
        fixture.detect(0, crate::detect::Agent::Codex, false, 16);
        fixture.report_chat(0, "chat-0", 1, Some("resume"));
        fixture.advance(17);
        // The other chat reports the shared command once more.
        fixture.detect(1, crate::detect::Agent::Codex, false, 18);
        fixture.report_chat(1, "chat-1", 2, Some("resume"));
        fixture.terminal(1).record_reported_resume(
            "herdr:codex",
            "codex",
            Some(2),
            last_command().argv,
        );
        let saved = [fixture.saved_pane(0), fixture.saved_pane(1)];
        assert_eq!(
            crate::persist::restored_commands(&saved),
            [0, 1].map(|chat| Some(format!("codex --no-daemon resume chat-{chat}")))
        );
    }

    #[tokio::test]
    async fn a_command_is_saved_with_its_chat_after_a_state_report_without_an_id() {
        let mut fixture = resume_fixture(2);
        for (pane, chat) in [(0, "chat-a"), (1, "chat-b")] {
            let terminal = fixture.terminal(pane);
            terminal.resume_attempt = None;
            terminal.cwd = "/project".into();
            terminal.set_persisted_agent_session(crate::agent_resume::PersistedAgentSession {
                source: "herdr:pi".into(),
                agent: "pi".into(),
                session_ref: crate::agent_resume::AgentSessionRef::id(chat).unwrap(),
            });
        }
        let terminal = fixture.terminal(0);
        terminal.restore_reported_resume(crate::agent_resume::ReportedAgentResume {
            source: "herdr:pi".into(),
            agent: "pi".into(),
            argv: vec!["pi".into(), "--continue".into()],
        });
        terminal.set_detected_state(
            Some(crate::detect::Agent::Pi),
            crate::detect::AgentState::Idle,
        );
        terminal.set_hook_authority(
            "herdr:pi".into(),
            "pi".into(),
            crate::detect::AgentState::Working,
            None,
            Some(2),
        );
        assert!(terminal.current_session().is_none());

        let restarted = |panes: &[crate::persist::PaneSnapshot]| {
            crate::persist::restored_commands(panes)
                .into_iter()
                .map(Option::unwrap)
                .collect::<Vec<_>>()
        };
        let (first, second) = (fixture.saved_pane(0), fixture.saved_pane(1));
        assert_eq!(first.agent_session.as_ref().unwrap().value, "chat-a");
        assert_eq!(restarted(std::slice::from_ref(&first)), ["pi --continue"]);
        assert_eq!(
            restarted(&[second, first]),
            ["pi --session chat-b", "pi --session chat-a"]
        );

        // Reporting the same command again changes nothing. A different one may
        // open another chat, so it is not saved with this ID.
        for (argv, chat) in [(["pi", "--continue"], Some("chat-a")), (["pi", "-r"], None)] {
            fixture.terminal(0).record_reported_resume(
                "herdr:pi",
                "pi",
                None,
                argv.map(String::from).into(),
            );
            let saved = fixture.saved_pane(0);
            assert_eq!(saved.agent_session.map(|chat| chat.value).as_deref(), chat);
            assert_eq!(saved.agent_resume.unwrap().argv, argv);
        }
    }

    #[tokio::test]
    async fn a_retry_without_an_id_yields_to_the_pane_that_opened_the_chat() {
        let mut fixture = resume_fixture(2);
        let named = crate::agent_resume::ReportedAgentResume {
            argv: vec!["codex".into(), "resume".into(), "chat-1".into()],
            ..last_command()
        };
        let start = fixture.start;
        let terminal = fixture.terminal(0);
        terminal.persisted_agent_session = None;
        terminal.restore_reported_resume(named.clone());
        terminal.pending_agent_resume_plan = Some(named.plan(&terminal.cwd));
        terminal.begin_resume_attempt(start, 0);
        fixture.quit(0, 2);
        fixture.report_chat(1, "chat-1", 1, Some("resume"));
        fixture.advance(3);
        fixture.advance(1000);
        assert_eq!(fixture.typed(0), None);
        assert_eq!(fixture.phase(0), None);
        assert!(fixture.saved_pane(0).agent_resume.is_none());

        // The other way around, the open pane is known only by its command.
        let mut fixture = resume_fixture(2);
        fixture.quit(0, 2);
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.persisted_agent_session = None;
        other.restore_reported_resume(crate::agent_resume::ReportedAgentResume {
            argv: vec!["codex".into(), "resume".into(), "chat-0".into()],
            ..last_command()
        });
        fixture.advance(1000);
        assert_eq!(fixture.typed(0), None);
    }

    #[tokio::test]
    async fn a_retry_of_the_latest_chat_yields_to_a_chat_opened_in_the_same_directory() {
        for (same_directory, retried) in [(true, false), (false, true)] {
            let mut fixture = resume_fixture(2);
            let start = fixture.start;
            let terminal = fixture.terminal(0);
            terminal.persisted_agent_session = None;
            terminal.restore_reported_resume(last_command());
            terminal.pending_agent_resume_plan = Some(last_command().plan(&terminal.cwd));
            terminal.begin_resume_attempt(start, 0);
            let cwd = terminal.cwd.clone();
            fixture.quit(0, 2);
            // The other chat opens while this one waits to try again.
            fixture.terminal(1).cwd = if same_directory {
                cwd
            } else {
                cwd.join("other")
            };
            fixture.report_chat(1, "chat-1", 1, Some("resume"));
            fixture.advance(3);
            fixture.advance(1000);
            assert_eq!(fixture.typed(0).is_some(), retried);
            assert_eq!(fixture.saved_pane(0).agent_resume.is_some(), retried);
        }
    }

    #[tokio::test]
    async fn a_retry_compares_its_command_with_a_pane_that_has_no_id() {
        let command = |argv: &[&str]| crate::agent_resume::ReportedAgentResume {
            source: "herdr:pi".into(),
            agent: "pi".into(),
            argv: argv.iter().map(|arg| arg.to_string()).collect(),
        };
        let latest = command(&["pi", "--continue"]);
        let retry = |known: bool, other: &[&str], same_directory: bool| {
            let mut fixture = resume_fixture(2);
            let start = fixture.start;
            let terminal = fixture.terminal(0);
            terminal.persisted_agent_session =
                known.then(|| crate::agent_resume::PersistedAgentSession {
                    source: "herdr:pi".into(),
                    agent: "pi".into(),
                    session_ref: crate::agent_resume::AgentSessionRef::id("chat-a").unwrap(),
                });
            terminal.restore_reported_resume(latest.clone());
            terminal.pending_agent_resume_plan = Some(latest.plan(&terminal.cwd));
            terminal.begin_resume_attempt(start, 0);
            let cwd = terminal.cwd.clone();
            for exited in [false, true] {
                fixture.detect(0, crate::detect::Agent::Pi, exited, 2);
            }
            let terminal = fixture.terminal(1);
            terminal.resume_attempt = None;
            terminal.persisted_agent_session = None;
            terminal.cwd = if same_directory {
                cwd
            } else {
                cwd.join("other")
            };
            // Another reporter does not make it another chat.
            terminal.restore_reported_resume(crate::agent_resume::ReportedAgentResume {
                source: "local-pi".into(),
                ..command(other)
            });
            fixture.advance(3);
            fixture.advance(1000);
            let saved = fixture.saved_pane(0);
            (
                fixture.typed(0),
                saved.agent_session.map(|chat| chat.value),
                saved.agent_resume.is_some(),
            )
        };
        let typed = |plan: crate::agent_resume::AgentResumePlan| {
            resume_input(&plan).map(|input| String::from_utf8(input.to_vec()).unwrap())
        };
        let by_id = crate::agent_resume::plan(
            "herdr:pi",
            "pi",
            &crate::agent_resume::AgentSessionRef::id("chat-a").unwrap(),
        )
        .unwrap();
        let by_command = typed(latest.plan("/".as_ref()));
        let chat_a = Some("chat-a".to_string());

        // Another chat is open, so the known one goes by its ID.
        let named = ["pi", "--session", "chat-b"];
        assert_eq!(
            retry(true, &named, true),
            (typed(by_id), chat_a.clone(), false)
        );
        assert_eq!(
            retry(true, &named, false),
            (by_command.clone(), chat_a, true)
        );
        // Another spelling of the same request has the chat open.
        assert_eq!(retry(false, &["pi", "-c"], true), (None, None, false));
        assert_eq!(
            retry(false, &["pi", "-c", "summarize"], true),
            (None, None, false)
        );
        assert_eq!(retry(false, &named, true), (None, None, false));
        assert_eq!(retry(false, &["pi", "-c"], false), (by_command, None, true));
    }

    #[tokio::test]
    async fn a_shell_job_after_an_unseen_failure_does_not_open_the_chat() {
        let mut fixture = resume_fixture(1);
        let launched_in = fixture.terminal(0).cwd.clone();
        // The shell is busy with a job that the user started elsewhere.
        fixture.terminal(0).cwd = launched_in.join("other");
        let (early, late) = (fixture.at(30), fixture.at(61));
        let attempt = fixture.terminal(0).resume_attempt.as_mut().unwrap();
        assert!(!attempt.settle_busy_shell(early, false));
        assert!(matches!(attempt.phase, ResumePhase::Launched { .. }));
        assert!(attempt.clone().settle_busy_shell(late, true));
        assert!(!attempt.settle_busy_shell(late, false));
        assert_eq!(attempt.phase, ResumePhase::Paused);

        fixture.advance(1000);
        assert_eq!(fixture.typed(0), None);
        let saved = fixture.saved_pane(0);
        assert_eq!(saved.agent_session.unwrap().value, "chat-0");
        assert_eq!(saved.cwd, launched_in);
    }

    #[test]
    fn a_state_report_without_an_id_does_not_free_the_command() {
        use crate::agent_resume::AgentSessionRef;
        use crate::detect::{Agent, AgentState};

        let mut terminal = crate::terminal::TerminalState::new(
            crate::terminal::TerminalId::alloc(),
            "/project".into(),
        );
        let report =
            |terminal: &mut crate::terminal::TerminalState, chat: &str, seq, start: &str| {
                terminal.set_agent_session_ref_for_session_start(
                    "herdr:pi".into(),
                    "pi".into(),
                    AgentSessionRef::id(chat),
                    Some(seq),
                    Some(start.into()),
                );
            };
        terminal.set_detected_state(Some(Agent::Pi), AgentState::Idle);
        report(&mut terminal, "chat-a", 1, "resume");
        let argv = vec!["pi".into(), "--session".into(), "chat-a".into()];
        assert!(terminal.record_reported_resume("herdr:pi", "pi", Some(1), argv));
        terminal.set_hook_authority(
            "herdr:pi".into(),
            "pi".into(),
            AgentState::Working,
            None,
            Some(2),
        );
        assert!(terminal.current_session().is_none());
        assert!(terminal.reported_resume().is_some());
        report(&mut terminal, "chat-b", 3, "startup");
        assert_eq!(terminal.current_session().unwrap().2.value, "chat-b");
        assert!(terminal.reported_resume().is_none());

        // A new command without an ID does not pass to the next chat either,
        // unless it names that chat.
        for (next, kept, seq) in [("chat-d", false, 4), ("chat-c", true, 6)] {
            terminal.set_hook_authority(
                "herdr:pi".into(),
                "pi".into(),
                AgentState::Working,
                None,
                Some(seq),
            );
            let argv = vec!["pi".into(), "--session".into(), "chat-c".into()];
            assert!(terminal.record_reported_resume("herdr:pi", "pi", Some(seq), argv));
            report(&mut terminal, next, seq + 1, "new");
            assert_eq!(terminal.current_session().unwrap().2.value, next);
            assert_eq!(terminal.reported_resume().is_some(), kept);
        }
    }

    #[tokio::test]
    async fn a_pending_chat_keeps_its_pane_while_another_pane_starts_it() {
        let mut fixture = resume_fixture(2);
        let session = fixture.unlaunch(1);
        let other = fixture.terminal(0);
        other.resume_attempt = None;
        other.set_managed_agent_launch_session(session);
        assert_eq!(fixture.saved(0).0, None);
        assert_eq!(fixture.saved(1).0.as_deref(), Some("chat-1"));
    }

    #[tokio::test]
    async fn an_unavailable_pane_does_not_hold_the_chat_it_saved() {
        let mut fixture = resume_fixture(2);
        let session = fixture.unlaunch(0);
        let id = fixture.ids[1].clone();
        fixture.app.terminal_runtimes.remove(&id);
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.set_persisted_agent_session(session);
        other.restore_error = Some("Saved directory is unavailable.".into());
        let now = fixture.at(1);
        assert!(fixture.app.start_pending_agent_resumes(now, true));
        assert!(matches!(
            fixture.phase(0),
            Some(ResumePhase::Launched { .. })
        ));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_retry_waits_for_a_slow_launcher_that_outlives_its_timeout() {
        let mut fixture = resume_fixture(2);
        // A real shell, because only its foreground job shows the launcher.
        let session = fixture.unlaunch(1);
        let id = fixture.ids[1].clone();
        fixture.terminal(1).persisted_agent_session = None;
        fixture
            .terminal(1)
            .pending_agent_resume_plan
            .as_mut()
            .unwrap()
            .argv
            .clear();
        assert!(fixture
            .app
            .start_pending_agent_resume_for_terminal(&id, 24, 80, true));
        let shell_is_free = |fixture: &ResumeFixture| {
            super::super::agents::available_shell_name(
                fixture.app.terminal_runtimes.get(&id).unwrap(),
            )
            .is_some()
        };
        async fn wait_until(mut done: impl FnMut() -> bool) {
            for _ in 0..200 {
                if done() {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            panic!("the shell did not change state");
        }
        wait_until(|| shell_is_free(&fixture)).await;
        let runtime = fixture.app.terminal_runtimes.get(&id).unwrap();
        runtime
            .try_send_bytes(Bytes::from_static(b"sleep 60\r"))
            .unwrap();
        wait_until(|| !shell_is_free(&fixture)).await;

        let start = fixture.start;
        let session = crate::agent_resume::PersistedAgentSession {
            session_ref: crate::agent_resume::AgentSessionRef::id("chat-0").unwrap(),
            ..session
        };
        let other = fixture.terminal(1);
        other.begin_managed_agent(
            "slow".into(),
            crate::detect::Agent::Codex,
            start,
            Duration::ZERO,
            Duration::from_secs(3),
        );
        other.set_managed_agent_launch_session(session);
        assert!(other.reconcile_managed_agent_at(start + Duration::from_secs(3), false));
        assert_eq!(other.agent_name, None);

        fixture.quit(0, 4);
        fixture.advance(9);
        assert_eq!(fixture.typed(0), None);
        let runtime = fixture.app.terminal_runtimes.get(&id).unwrap();
        runtime.try_send_bytes(Bytes::from_static(b"\x03")).unwrap();
        wait_until(|| shell_is_free(&fixture)).await;
        fixture.advance(14);
        assert!(fixture.typed(0).is_some());
    }

    #[tokio::test]
    async fn a_chat_opened_elsewhere_before_its_first_launch_is_not_launched() {
        let mut fixture = resume_fixture(2);
        let session = fixture.unlaunch(0);
        fixture.terminal(1).resume_attempt = None;
        fixture.terminal(1).set_persisted_agent_session(session);
        fixture.advance(1);
        // The other pane may quit again before this one's turn.
        fixture.quit(1, 2);
        assert_eq!(fixture.saved(0), (None, None));
        let now = fixture.at(3);
        assert!(fixture.app.start_pending_agent_resumes(now, true));
        assert!(fixture.has_shell(0));
        assert_eq!(fixture.phase(0), None);
        assert!(!fixture.app.has_pending_agent_resumes());
    }

    #[tokio::test]
    async fn a_first_launch_waits_for_another_pane_that_is_starting_the_chat() {
        let mut fixture = resume_fixture(2);
        let session = fixture.unlaunch(0);
        let other = fixture.terminal(1);
        other.resume_attempt = None;
        other.set_managed_agent_launch_session(session);
        let id = fixture.ids[0].clone();
        assert!(!fixture
            .app
            .start_pending_agent_resume_for_terminal(&id, 24, 80, true));
        let now = fixture.at(1);
        assert!(!fixture.app.start_pending_agent_resumes(now, true));
        fixture.app.sync_pending_agent_resume_deadline(now);
        // The next look is later, not on every pass of the loop.
        assert_eq!(
            fixture.app.pending_agent_resume_deadline,
            Some(now + RECHECK)
        );

        fixture.quit(1, 2);
        let now = fixture.at(6);
        assert!(fixture.app.start_pending_agent_resumes(now, true));
        assert!(matches!(
            fixture.phase(0),
            Some(ResumePhase::Launched { .. })
        ));
    }

    #[tokio::test]
    async fn attaching_to_a_pending_terminal_takes_a_launch_slot() {
        let mut fixture = resume_fixture(2);
        fixture.app.startup_per_agent_delay = Duration::from_secs(9);
        fixture.unlaunch(1);
        fixture.quit(0, 2);
        let id = fixture.ids[1].clone();
        assert!(fixture
            .app
            .start_pending_agent_resume_for_terminal(&id, 24, 80, true));
        let attached = fixture.app.last_agent_resume_at.unwrap();
        let slot = attached + Duration::from_secs(9);
        fixture
            .app
            .advance_resume_attempts(slot - Duration::from_millis(1));
        assert_eq!(fixture.typed(0), None);
        fixture.app.advance_resume_attempts(slot);
        assert!(fixture.typed(0).is_some());
    }

    #[tokio::test]
    async fn retries_that_share_slots_take_turns() {
        let mut fixture = resume_fixture(2);
        fixture.app.startup_per_agent_delay = Duration::from_secs(310);
        let mut order = Vec::new();
        let mut at = 10;
        fixture.quit(0, at);
        fixture.quit(1, at);
        for _ in 0..6 {
            at += 310;
            fixture.advance(at);
            for pane in 0..2 {
                if fixture.typed(pane).is_some() {
                    order.push(pane);
                    fixture.quit(pane, at + 2);
                }
            }
        }
        assert_eq!(order.len(), 6);
        assert!(order.windows(2).all(|pair| pair[0] != pair[1]), "{order:?}");
    }

    #[tokio::test]
    async fn renaming_an_unmanaged_agent_does_not_make_it_managed() {
        let mut fixture = resume_fixture(1);
        let start = fixture.start;
        let terminal = fixture.terminal(0);
        terminal.pending_agent_resume_plan = Some(terminal.resume_attempt.take().unwrap().plan);
        terminal.clear_agent_name();
        terminal.begin_resume_attempt(start, 0);
        terminal.rename_agent(Some("renamed".into()));
        fixture.quit(0, 10);
        fixture.advance(15);
        assert!(fixture.typed(0).is_some());
        assert_eq!(fixture.terminal(0).managed_agent_kind(), None);
        assert_eq!(fixture.saved_pane(0).managed_agent_kind, None);
    }

    #[tokio::test]
    async fn a_full_input_queue_does_not_stop_retries() {
        let mut fixture = resume_fixture(1);
        let (runtime, mut input) =
            crate::terminal::TerminalRuntime::test_with_channel_capacity(80, 24, 1);
        // Fill the queue without counting it as someone's typing.
        runtime.try_send_bytes(Bytes::from_static(b"x")).unwrap();
        fixture.terminal(0).resume_attempt.as_mut().unwrap().writes = runtime.input_writes();
        fixture
            .app
            .terminal_runtimes
            .insert(fixture.ids[0].clone(), runtime);
        fixture.quit(0, 10);
        fixture.advance(15);
        assert_eq!(&input.try_recv().unwrap()[..], b"x");
        fixture.advance(20);
        assert!(input.try_recv().is_ok());
        assert!(matches!(
            fixture.phase(0),
            Some(ResumePhase::Launched { .. })
        ));
    }

    #[tokio::test]
    async fn a_reported_command_running_in_another_pane_is_not_run_twice() {
        for same_directory in [true, false] {
            let mut fixture = resume_fixture(2);
            let resume = crate::agent_resume::ReportedAgentResume {
                source: "custom:my-agent".into(),
                agent: "my-agent".into(),
                argv: vec!["my-agent".into(), "--continue".into()],
            };
            let project = std::path::PathBuf::from("/project");
            let terminal = fixture.terminal(0);
            terminal.cwd = project.clone();
            terminal.persisted_agent_session = None;
            terminal.clear_agent_name();
            terminal.restore_reported_resume(resume.clone());
            terminal.pending_agent_resume_plan = Some(resume.plan(&project));
            let start = fixture.start;
            fixture.terminal(0).begin_resume_attempt(start, 0);

            let other = fixture.terminal(1);
            other.resume_attempt = None;
            other.persisted_agent_session = None;
            other.cwd = if same_directory {
                project
            } else {
                "/other".into()
            };
            other.restore_reported_resume(resume);
            fixture.advance(30);
            fixture.advance(35);
            assert_eq!(fixture.typed(0).is_none(), same_directory);
        }
    }

    #[tokio::test]
    async fn a_replacement_chat_is_not_saved_with_the_old_command() {
        let mut fixture = resume_fixture(1);
        let start = fixture.start;
        let terminal = fixture.terminal(0);
        let resume = crate::agent_resume::ReportedAgentResume {
            source: "herdr:codex".into(),
            agent: "codex".into(),
            argv: vec!["codex".into(), "resume".into(), "chat-0".into()],
        };
        terminal.restore_reported_resume(resume.clone());
        terminal.pending_agent_resume_plan = Some(resume.plan(&terminal.cwd));
        terminal.begin_resume_attempt(start, 0);
        fixture.quit(0, 10);
        assert!(fixture.saved_pane(0).agent_resume.is_some());

        fixture.terminal(0).set_managed_agent_launch_session(
            crate::agent_resume::PersistedAgentSession {
                source: "herdr:codex".into(),
                agent: "codex".into(),
                session_ref: crate::agent_resume::AgentSessionRef::id("chat-b").unwrap(),
            },
        );
        let saved = fixture.saved_pane(0);
        assert_eq!(saved.agent_session.unwrap().value, "chat-b");
        assert!(saved.agent_resume.is_none());
    }

    #[tokio::test]
    async fn renaming_a_starting_agent_survives_its_exit() {
        let mut fixture = resume_fixture(1);
        fixture.detect(0, crate::detect::Agent::Codex, false, 1);
        fixture.terminal(0).rename_agent(Some("renamed".into()));
        fixture.detect(0, crate::detect::Agent::Codex, true, 2);
        fixture.terminal(0).clear_agent_name();
        assert_eq!(fixture.saved(0).1.as_deref(), Some("renamed"));
        fixture.advance(7);
        assert_eq!(fixture.terminal(0).agent_name.as_deref(), Some("renamed"));
    }

    #[tokio::test]
    async fn retries_wait_behind_every_other_launch() {
        let mut fixture = resume_fixture(2);
        fixture.app.startup_per_agent_delay = Duration::from_secs(9);
        fixture.app.last_agent_resume_at = Some(fixture.start + Duration::from_secs(4));
        fixture.quit(0, 1);
        fixture.advance(1);
        fixture.advance(12);
        assert_eq!(fixture.typed(0), None);

        // A chat that reconnects does not lift the limit either.
        let opened = fixture.terminal(1).resume_attempt.as_mut().unwrap();
        opened.launches = 2;
        opened.phase = ResumePhase::Opened;
        fixture.advance(12);
        fixture.advance(12);
        assert_eq!(fixture.typed(0), None);
        fixture.advance(13);
        assert!(fixture.typed(0).is_some());
        assert_eq!(fixture.app.last_agent_resume_at, Some(fixture.at(13)));
    }

    #[tokio::test]
    async fn another_agent_known_only_by_its_reports_takes_the_pane() {
        let mut fixture = resume_fixture(1);
        fixture.quit(0, 10);
        fixture
            .terminal(0)
            .set_hook_authority(
                "custom:my-agent".into(),
                "my-agent".into(),
                crate::detect::AgentState::Idle,
                None,
                Some(1),
            )
            .unwrap();
        assert_eq!(fixture.phase(0), None);
        assert_eq!(fixture.saved(0).0, None);
    }

    #[tokio::test]
    async fn an_agent_that_reports_only_its_state_counts_as_opened() {
        let mut fixture = resume_fixture(1);
        let terminal = fixture
            .app
            .state
            .terminals
            .get_mut(&fixture.ids[0])
            .unwrap();
        terminal.resume_attempt.as_mut().unwrap().plan.agent = "my-agent".into();
        terminal.persisted_agent_session = None;
        terminal
            .set_hook_authority(
                "custom:my-agent".into(),
                "my-agent".into(),
                crate::detect::AgentState::Idle,
                None,
                Some(1),
            )
            .unwrap();
        fixture.advance(1);
        assert_eq!(fixture.phase(0), None);
    }

    #[tokio::test]
    async fn one_reconnected_chat_brings_the_others_forward_one_at_a_time() {
        let mut fixture = resume_fixture(3);
        for pane in 0..3 {
            fixture.quit(pane, 10);
        }
        fixture.advance(10);
        for pane in 1..3 {
            let terminal = fixture
                .app
                .state
                .terminals
                .get_mut(&fixture.ids[pane])
                .unwrap();
            let attempt = terminal.resume_attempt.as_mut().unwrap();
            attempt.launches = 7;
            attempt.failed(fixture.start + Duration::from_secs(10));
        }
        fixture.advance(10);
        fixture.advance(15);
        assert!(fixture.typed(0).is_some());

        let first = fixture
            .app
            .state
            .terminals
            .get_mut(&fixture.ids[0])
            .unwrap();
        first.resume_attempt.as_mut().unwrap().phase = ResumePhase::Opened;
        fixture.advance(20);
        assert_eq!(fixture.phase(0), None);
        fixture.advance(20);
        let typed = [1, 2].map(|pane| fixture.typed(pane).is_some());
        assert_eq!(typed.iter().filter(|typed| **typed).count(), 1);
        fixture.advance(21);
        let typed_later = [1, 2].map(|pane| fixture.typed(pane).is_some());
        assert_eq!(typed_later, typed.map(|typed| !typed));
    }
}
