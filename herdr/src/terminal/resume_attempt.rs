//! Tracks a restored chat until its agent stays up.
//!
//! An agent can quit during startup, for example when its account check needs a
//! network that is down. The pane then falls back to its shell. This record
//! keeps the chat's identity so Herdr can save it and resume it again.

use std::time::{Duration, Instant};

use crate::agent_resume::PersistedAgentSession;
use crate::detect::Agent;

/// An agent that stays up this long has opened its chat.
const OPENED_AFTER: Duration = Duration::from_secs(60);
const FIRST_RETRY_DELAY: Duration = Duration::from_secs(5);
const MAX_RETRY_DELAY: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResumeAttempt {
    pub session: PersistedAgentSession,
    /// The agent's name when it quit, which the exit clears from the terminal.
    pub managed_agent: Option<(String, Agent)>,
    pub cwd: std::path::PathBuf,
    /// The pane's write count just after the resume command. A later change
    /// means that someone typed, and the shell may hold their unfinished line.
    pub writes: u64,
    pub launches: u32,
    /// The pane where `agent start` was opening this chat. Its claim can time
    /// out while the agent is still starting.
    pub starting_in: Option<super::TerminalId>,
    pub phase: ResumePhase,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResumePhase {
    /// The resume command was typed. An accepted report ends the attempt.
    Launched { opened_at: Instant },
    /// The agent quit, and Herdr will resume it again.
    Waiting { retry_at: Instant },
    /// Someone used the pane, so Herdr no longer types into it.
    Paused,
}

impl ResumeAttempt {
    pub fn launched(&mut self, now: Instant, writes: u64) {
        self.launches = self.launches.saturating_add(1);
        self.writes = writes;
        self.starting_in = None;
        self.phase = ResumePhase::Launched {
            opened_at: now + OPENED_AFTER,
        };
    }

    pub fn failed(&mut self, now: Instant) {
        self.phase = ResumePhase::Waiting {
            retry_at: now + retry_delay(self.launches),
        };
    }

    /// When this record next needs attention.
    pub fn deadline(&self) -> Option<Instant> {
        match self.phase {
            ResumePhase::Launched { opened_at } => Some(opened_at),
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

    #[test]
    fn retry_delay_doubles_to_five_minutes() {
        let seconds = [1, 2, 3, 4, 5, 6, 7, 8, u32::MAX].map(|n| retry_delay(n).as_secs());
        assert_eq!(seconds, [5, 10, 20, 40, 80, 160, 300, 300, 300]);
    }
}
