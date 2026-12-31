//! Tracks a restored agent until its chat has really opened.
//!
//! An agent can quit during startup, for example when its account check needs a
//! network that is down. The pane then falls back to its shell. This record
//! keeps the chat's identity so Herdr can save it and try again.

use std::time::{Duration, Instant};

use crate::agent_resume::{AgentResumePlan, PersistedAgentSession, ReportedAgentResume};
use crate::detect::Agent;

/// An agent that stays up this long has opened its chat.
const OPENED_AFTER: Duration = Duration::from_secs(60);
/// An agent can quit before detection sees it. A shell that is free this long
/// after launch means the command already ended.
const UNSEEN_CHECK_AFTER: Duration = Duration::from_secs(30);
const FIRST_RETRY_DELAY: Duration = Duration::from_secs(5);
const MAX_RETRY_DELAY: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResumeAttempt {
    pub plan: AgentResumePlan,
    pub session: Option<PersistedAgentSession>,
    pub reported_resume: Option<ReportedAgentResume>,
    pub managed_agent: Option<(String, Agent)>,
    /// Where the agent runs. A chat or command can depend on its directory.
    pub cwd: std::path::PathBuf,
    /// The pane's write count just after the resume command. A later change
    /// means that someone typed, and the shell may hold their unfinished line.
    pub writes: u64,
    pub launches: u32,
    /// Another pane has opened the chat since this launch, so a failure here
    /// ends the attempt.
    pub superseded: bool,
    pub phase: ResumePhase,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResumePhase {
    Launched {
        at: Instant,
        unseen_checked: bool,
    },
    /// The agent reported its chat.
    Opened,
    Waiting {
        retry_at: Instant,
    },
    /// Someone used the shell, so Herdr no longer types into it.
    Paused,
}

impl ResumeAttempt {
    pub fn launched(&mut self, now: Instant, writes: u64) {
        self.launches = self.launches.saturating_add(1);
        self.phase = ResumePhase::Launched {
            at: now,
            unseen_checked: false,
        };
        self.writes = writes;
    }

    pub fn failed(&mut self, now: Instant) {
        tracing::warn!(agent = %self.plan.agent, launches = self.launches, "resumed agent quit before its chat opened");
        self.phase = ResumePhase::Waiting {
            retry_at: now + retry_delay(self.launches),
        };
    }

    /// Records the agent's exit. Returns false once the chat had opened, when
    /// an exit is an ordinary one.
    pub fn survives_agent_exit(&mut self, now: Instant) -> bool {
        match self.phase {
            ResumePhase::Opened => false,
            ResumePhase::Launched { at, .. }
                if now.saturating_duration_since(at) >= OPENED_AFTER =>
            {
                false
            }
            ResumePhase::Launched { .. } if self.superseded => false,
            ResumePhase::Launched { .. } => {
                self.failed(now);
                true
            }
            ResumePhase::Waiting { .. } | ResumePhase::Paused => true,
        }
    }

    /// Another chat runs under the same command, such as `codex resume --last`,
    /// so resume this one by its ID.
    pub fn resume_by_id(&mut self) {
        let plan = self.session.as_ref().and_then(|session| {
            crate::agent_resume::plan(&session.source, &session.agent, &session.session_ref)
        });
        if let Some(plan) = plan {
            self.plan = plan;
            self.reported_resume = None;
        }
    }

    pub fn has_stayed_up(&self, now: Instant) -> bool {
        matches!(self.phase, ResumePhase::Launched { at, .. }
            if now.saturating_duration_since(at) >= OPENED_AFTER)
    }

    /// When this record next needs attention.
    pub fn deadline(&self, now: Instant) -> Option<Instant> {
        match self.phase {
            ResumePhase::Launched {
                at,
                unseen_checked: false,
            } => Some(at + UNSEEN_CHECK_AFTER),
            ResumePhase::Launched { at, .. } => Some(at + OPENED_AFTER),
            ResumePhase::Opened => Some(now),
            ResumePhase::Waiting { retry_at } => Some(retry_at),
            ResumePhase::Paused => None,
        }
    }
}

fn retry_delay(launches: u32) -> Duration {
    let doublings = launches.saturating_sub(1).min(16);
    FIRST_RETRY_DELAY
        .saturating_mul(1 << doublings)
        .min(MAX_RETRY_DELAY)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attempt(now: Instant) -> ResumeAttempt {
        let mut attempt = ResumeAttempt {
            plan: AgentResumePlan {
                agent: "codex".into(),
                argv: vec!["codex".into()],
                dedupe_key: "chat".into(),
            },
            session: None,
            reported_resume: None,
            managed_agent: None,
            cwd: "/tmp".into(),
            writes: 0,
            launches: 0,
            superseded: false,
            phase: ResumePhase::Paused,
        };
        attempt.launched(now, 0);
        attempt
    }

    #[test]
    fn retry_delay_doubles_to_five_minutes() {
        let seconds: Vec<_> = [1, 2, 3, 4, 5, 6, 7, 8, u32::MAX]
            .map(|launches| retry_delay(launches).as_secs())
            .into();
        assert_eq!(seconds, [5, 10, 20, 40, 80, 160, 300, 300, 300]);
    }

    #[test]
    fn only_an_exit_before_the_chat_opened_is_a_failure() {
        let now = Instant::now();
        let mut early = attempt(now);
        assert!(early.survives_agent_exit(now + Duration::from_secs(59)));
        assert!(matches!(early.phase, ResumePhase::Waiting { .. }));

        assert!(!attempt(now).survives_agent_exit(now + Duration::from_secs(60)));

        let mut reported = attempt(now);
        reported.phase = ResumePhase::Opened;
        assert!(!reported.survives_agent_exit(now));
    }
}
