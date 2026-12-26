//! Offline Prefix A fixtures. Never dispatch the actions returned by the client.
use super::*;

fn sample(count: usize) -> ClientShellState {
    use AgentStatus::*;
    let pattern = [
        Idle, Working, Blocked, Unknown, Done, Idle, Idle, Working, Done, Idle,
    ];
    let statuses: Vec<_> = pattern.into_iter().cycle().take(count).map(Some).collect();
    let mut snapshot = projection(&statuses);
    let names = [
        "nibi-web-571-review",
        "Implement approved plan | boku",
        "release-herdr-jiyuu",
        "rpc-storage",
        "Automate Eris admin calls",
        "nibi-recipient-review",
        "review58",
        "rpc-production",
        "rpc-cpu",
        "rpc-review",
    ];
    snapshot.workspaces[0].label = "human".into();
    snapshot.workspaces[0].branch = Some("ud/userbox".into());
    let tab = snapshot.tabs[0].clone();
    snapshot.tabs.clear();
    for (i, (pane, agent)) in snapshot
        .panes
        .iter_mut()
        .zip(&mut snapshot.agents)
        .enumerate()
    {
        let group = i / 2;
        let tab_id = format!("tab_{}", group + 1);
        if i % 2 == 0 {
            snapshot.tabs.push(ClientShellTab {
                tab_id: tab_id.clone(),
                label: format!(
                    "{group}-{}",
                    ["nibiru", "linux", "sai", "deals", "rpc"][group % 5]
                ),
                custom_label: true,
                focused: i == 0,
                ..tab.clone()
            });
        }
        pane.tab_id = tab_id.clone();
        agent.tab_id = tab_id;
        pane.label = Some(names[i % names.len()].into());
        if i % 3 == 2 {
            agent.agent = Some("claude".into());
        }
    }
    let mut state = state_with_agents(&statuses);
    state.pr_view.fixture(
        snapshot
            .agents
            .iter()
            .enumerate()
            .filter(|(i, _)| i % 5 != 3)
            .map(|(i, a)| {
                (
                    a.pane_id.clone(),
                    pr_view::Binding {
                        seq: a.state_change_seq,
                        provider: a.agent.clone().unwrap(),
                        name: a.name.clone(),
                        counts: pr_view::Summary {
                            open: if i % 5 == 4 { 0 } else { 1 },
                            merged: if i % 5 == 2 { 8 } else { (i % 5) as u32 },
                            attention: i % 5 == 2,
                            stale: i % 10 == 5,
                        },
                    },
                )
            })
            .collect(),
    );
    state.set_snapshot(Box::new(snapshot));
    state.open_agent_navigator_overlay();
    state
}

#[test]
#[ignore = "compare native navigator input through frame composition"]
fn navigator_preview_profile() {
    for count in [1, 15, 53, 100] {
        let mut state = sample(count);
        for mode in ["open", "step"] {
            let mut times = Vec::new();
            for i in 0..120 {
                let start = std::time::Instant::now();
                if mode == "open" {
                    state.open_agent_navigator_overlay();
                } else {
                    state.handle_input_bytes(if i % 2 == 0 { b"j" } else { b"k" });
                }
                std::hint::black_box(state.compose(106, 30).unwrap());
                if i >= 20 {
                    times.push(start.elapsed().as_micros());
                }
            }
            times.sort_unstable();
            eprintln!(
                "agents={count} {mode} median={} p95={} us",
                (times[49] + times[50]) / 2,
                times[94]
            );
        }
    }
}

fn frame(state: &mut ClientShellState, width: u16) -> String {
    let f = state.compose(width, 30).unwrap();
    f.cells
        .chunks(f.width as usize)
        .map(|row| {
            row.iter()
                .map(|cell| cell.symbol.as_str())
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn responsive_agent_rows_and_footer() {
    let mut state = sample(53);
    for theme in ["catppuccin", "catppuccin-latte", "terminal"] {
        state.config.palette = Palette::from_name(theme).unwrap();
        for (width, provider, counts) in [
            (106, true, true),
            (59, false, true),
            (46, false, false),
            (26, false, false),
        ] {
            let text = frame(&mut state, width);
            let blocked = text
                .lines()
                .find(|s| s.contains("! blocked"))
                .unwrap_or_else(|| panic!("{text}"));
            assert_eq!(blocked.contains("claude"), provider, "{blocked}");
            assert_eq!(blocked.contains("1!"), counts, "{blocked}");
            assert_eq!(blocked.contains("8✓"), counts, "{blocked}");
            assert!(!blocked.contains("pane_"));
            assert!(text.contains("pane=pane_0"), "{text}");
            if width >= 106 {
                assert!(
                    text.contains("human (Local) / tab=1-nibiru / pane=pane_0"),
                    "{text}"
                );
                assert!(text.contains("↻ working"));
            }
        }
    }
}

#[test]
fn refresh_preserves_selection_digits_and_state_position() {
    let mut state = sample(100);
    state.handle_input_bytes(b"jj");
    let before = rows(&state);
    let initial = frame(&mut state, 106);
    let Some(ClientShellOverlay::Navigator(n)) = &mut state.overlay else {
        panic!()
    };
    let selected = n.selected.clone();
    n.prs = Some(Default::default());
    let after = frame(&mut state, 106);
    let Some(ClientShellOverlay::Navigator(n)) = &state.overlay else {
        panic!()
    };
    assert_eq!(selected, n.selected);
    for (a, b) in before.iter().zip(rows(&state)) {
        assert_eq!(a.target, b.target);
        assert_eq!(a.quick_digit, b.quick_digit);
        assert!(b.pr.is_none());
    }
    assert!(initial.contains("8✓") && !after.contains("8✓"));
    for (a, b) in initial.lines().zip(after.lines()) {
        assert_eq!(
            a.chars().position(|c| c == '↻'),
            b.chars().position(|c| c == '↻')
        );
    }
}

#[test]
fn bound_counts_reject_replacement_and_remote_collisions() {
    let mut state = sample(15);
    let profile = SavedSshEndpoint::new("Homebox", "dev@example.invalid", "agents").unwrap();
    let remote = ClientEndpointId::Ssh(profile.id.clone());
    state.set_endpoint_catalog(&[profile]);
    state.set_endpoint_status(&remote, ClientEndpointStatus::Online);
    state.set_endpoint_snapshot(&remote, Box::new(projection(&[Some(AgentStatus::Idle)])));
    state.open_agent_navigator_overlay();
    assert_eq!(rows(&state).iter().filter(|r| r.pr.is_some()).count(), 12);
    let mut next = projection(&[Some(AgentStatus::Idle)]);
    next.agents[0].state_change_seq += 1;
    state.set_snapshot(Box::new(next));
    assert!(rows(&state).iter().all(|r| r.pr.is_none()));
}

#[test]
fn wide_titles_and_large_counts() {
    let mut state = sample(1);
    let mut next = projection(&[Some(AgentStatus::Idle)]);
    next.panes[0].label = Some("レビュー".repeat(30));
    state.set_snapshot(Box::new(next));
    state.pr_view.fixture(HashMap::from([(
        "pane_0".into(),
        pr_view::Binding {
            seq: 1,
            provider: "codex".into(),
            name: None,
            counts: pr_view::Summary {
                open: 102,
                merged: 100,
                attention: true,
                stale: false,
            },
        },
    )]));
    state.open_agent_navigator_overlay();
    let text = frame(&mut state, 106);
    assert!(
        text.contains("99+!") && text.contains("99+✓") && text.contains('…'),
        "{text}"
    );
}

#[test]
#[ignore = "export sample navigator frames for visual review"]
fn navigator_preview_capture() {
    let dir = std::path::PathBuf::from(std::env::var("HERDR_NAVIGATOR_CAPTURE_DIR").unwrap());
    std::fs::create_dir_all(&dir).unwrap();
    let mut state = sample(53);
    state.handle_input_bytes(b"jj");
    for theme in ["catppuccin", "catppuccin-latte"] {
        state.config.palette = Palette::from_name(theme).unwrap();
        for width in [106, 59, 46, 26] {
            let f = state.compose(width, 24).unwrap();
            let encoded = crate::protocol::render_ansi::BlitEncoder::new().encode(&f.frame, true);
            std::fs::write(dir.join(format!("{theme}-{width}.ansi")), encoded.bytes).unwrap();
            std::fs::write(
                dir.join(format!("{theme}-{width}.json")),
                serde_json::to_vec(&f.frame).unwrap(),
            )
            .unwrap();
        }
    }
}
