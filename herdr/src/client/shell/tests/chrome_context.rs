use super::*;
use crate::api::schema::Method;

#[test]
fn tab_overflow_controls_scroll_the_client_owned_tab_bar() {
    let mut snapshot = snapshot();
    snapshot.tabs.extend((2..=8).map(|number| ClientShellTab {
        tab_id: format!("tab_{number}"),
        workspace_id: "ws_1".into(),
        number,
        label: number.to_string(),
        custom_label: false,
        zoomed: false,
        focused: false,
        agent_status: AgentStatus::Idle,
    }));
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    state.set_snapshot(Box::new(snapshot));
    state.set_pane_surface(surface());
    state.compose(80, 20).expect("overflow tab bar");

    assert!(state.hits.tab_scroll_right.width > 0);
    let scroll_right = state.hits.tab_scroll_right;
    let outcome =
        state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
            kind: MouseEventKind::Down(MouseButton::Left),
            column: scroll_right.x + 1,
            row: scroll_right.y,
            modifiers: KeyModifiers::empty(),
        })]);
    assert!(outcome.repaint);
    assert_eq!(state.tab_scroll, 1);

    let mut update = state.snapshot.as_deref().expect("snapshot").clone();
    update.focused_tab_id = Some("tab_8".into());
    for tab in &mut update.tabs {
        tab.focused = tab.tab_id == "tab_8";
    }
    state.set_snapshot(Box::new(update));
    state.compose(80, 20).expect("focused overflow tab");
    assert!(state.hits.tabs.iter().any(|(_, tab_id)| tab_id == "tab_8"));

    state.compose(300, 20).expect("tabs without overflow");
    assert_eq!(state.tab_scroll, 0);
    assert_eq!(state.hits.tabs.len(), 8);
    state.compose(80, 20).expect("focused tab after narrowing");
    assert!(state.hits.tabs.iter().any(|(_, tab_id)| tab_id == "tab_8"));
}

#[test]
fn focused_last_overflow_tab_shows_its_full_label() {
    let mut projected = snapshot();
    let labels = [
        "1",
        "Laiza Portfolio Site",
        "linkedin posts",
        "update cv",
        "nvim",
        "brother",
        "day organiser",
        "nvim test",
    ];
    projected.tabs = labels
        .iter()
        .enumerate()
        .map(|(index, label)| ClientShellTab {
            tab_id: format!("tab_{}", index + 1),
            workspace_id: "ws_1".into(),
            number: index + 1,
            label: (*label).into(),
            custom_label: index > 0,
            zoomed: false,
            focused: index == 7,
            agent_status: AgentStatus::Idle,
        })
        .collect();
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    for number in [8, 7, 8] {
        let tab_id = format!("tab_{number}");
        projected.focused_tab_id = Some(tab_id.clone());
        projected.workspaces[0].active_tab_id = tab_id.clone();
        projected.panes[0].tab_id = tab_id.clone();
        for tab in &mut projected.tabs {
            tab.focused = tab.tab_id == tab_id;
        }
        state.set_snapshot(Box::new(projected.clone()));
        state.set_pane_surface(surface());
        let frame = state
            .compose(133, 20)
            .expect("reporter's overflowing strip");
        assert_eq!(
            state.hits.new_tab.right() - state.hits.tab_scroll_left.x,
            107
        );
        let rect = state
            .hits
            .tabs
            .iter()
            .find(|(_, id)| id == &tab_id)
            .expect("focused tab")
            .0;
        let text = (rect.x..rect.right())
            .map(|x| {
                frame.cells[(rect.y * frame.width + x) as usize]
                    .symbol
                    .as_str()
            })
            .collect::<String>();
        assert!(
            text.contains(labels[number - 1]),
            "focused tab rendered as {text:?}, rect={rect:?}"
        );
    }

    // Manual scrolling must be able to reveal the rest of a partially drawn last tab.
    let end_scroll = state.tab_scroll;
    let left = state.hits.tab_scroll_left;
    state.handle_raw_events(vec![RawInputEvent::Mouse(MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: left.x + 1,
        row: left.y,
        modifiers: KeyModifiers::empty(),
    })]);
    let frame = state.compose(133, 20).expect("manual scroll left");
    assert_eq!(state.tab_scroll, end_scroll - 1);
    let right = state.hits.tab_scroll_right;
    assert_eq!(
        frame.cells[(right.y * frame.width + right.x + 1) as usize].fg,
        crate::protocol::color_to_u32(state.config.palette.overlay1),
        "right arrow stays enabled while the final tab is clipped"
    );
    state.handle_raw_events(vec![RawInputEvent::Mouse(MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: right.x + 1,
        row: right.y,
        modifiers: KeyModifiers::empty(),
    })]);
    let frame = state.compose(133, 20).expect("manual scroll right");
    assert_eq!(state.tab_scroll, end_scroll);
    assert!(frame_rows(&frame)[0].contains("nvim test"));
    assert_eq!(
        frame.cells[(right.y * frame.width + right.x + 1) as usize].fg,
        crate::protocol::color_to_u32(state.config.palette.overlay0),
        "right arrow dims at the useful scroll limit"
    );
}

#[test]
fn focused_workspace_change_reveals_new_workspace_in_full_sidebar() {
    let mut initial = snapshot();
    let template = initial.workspaces[0].clone();
    initial.workspaces = (1..=12)
        .map(|number| ClientShellWorkspace {
            workspace_id: format!("ws_{number}"),
            number,
            label: format!("space-{number}"),
            branch: None,
            focused: number == 1,
            ..template.clone()
        })
        .collect();

    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    state.set_snapshot(Box::new(initial));
    state.set_pane_surface(surface());
    state.compose(106, 20).expect("full sidebar");
    assert!(state.hits.workspace_max_scroll > 0);
    assert!(state
        .hits
        .workspaces
        .iter()
        .all(|hit| hit.workspace_id != "ws_12"));

    let mut update = state.snapshot.as_deref().expect("snapshot").clone();
    update.revision = 2;
    update.focused_workspace_id = Some("ws_12".into());
    for workspace in &mut update.workspaces {
        workspace.focused = workspace.workspace_id == "ws_12";
    }
    let mut updated_surface = surface();
    updated_surface.projection_revision = 2;
    state.set_snapshot(Box::new(update));
    state.set_pane_surface(updated_surface);
    state.compose(106, 2).expect("zero-height workspace body");
    assert!(state.reveal_focused_workspace);
    state.compose(106, 20).expect("updated full sidebar");

    assert!(state
        .hits
        .workspaces
        .iter()
        .any(|hit| hit.workspace_id == "ws_12"));
}

#[test]
fn client_owned_sidebar_dividers_resize_live() {
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    state.set_snapshot(Box::new(snapshot()));
    state.set_pane_surface(surface());
    state.compose(106, 30).expect("expanded sidebar");
    assert!(state.hits.machines.is_empty());
    let workspace_body = state.hits.workspace_body;
    let needless_scroll =
        state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
            kind: MouseEventKind::ScrollDown,
            column: workspace_body.x,
            row: workspace_body.y,
            modifiers: KeyModifiers::empty(),
        })]);
    assert_eq!(state.hits.workspace_max_scroll, 0);
    assert_eq!(state.workspace_scroll, 0);
    assert!(!needless_scroll.repaint);
    let width_divider = state.hits.sidebar_divider;
    state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: width_divider.x,
        row: width_divider.y + 2,
        modifiers: KeyModifiers::empty(),
    })]);
    let resize =
        state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
            kind: MouseEventKind::Drag(MouseButton::Left),
            column: 31,
            row: width_divider.y + 2,
            modifiers: KeyModifiers::empty(),
        })]);
    assert_eq!(state.sidebar_width, 32);
    assert!(state.sidebar_width_manual);
    assert!(resize.repaint);
    assert!(resize.resize);
    let waiting_frame = state.compose(106, 30).expect("waiting for resized surface");
    let waiting_text: String = waiting_frame
        .cells
        .iter()
        .map(|cell| cell.symbol.as_str())
        .collect();
    assert!(
        waiting_text.contains(" spaces"),
        "local sidebar must keep spaces while resizing: {waiting_text}"
    );
    assert!(!waiting_text.contains(" machines"));
    assert!(!waiting_text.contains("Select a connected machine"));
    assert!(!waiting_text.contains("LIVE"));
    assert!(waiting_frame.cursor.is_none());
    assert!(state.pane_surface.is_none());
    assert!(state.hits.panes.is_empty());
    assert!(state.hits.pane_splits.is_empty());
    assert!(state.hits.machines.is_empty());
    assert_eq!(state.hits.sidebar_divider.x, 31);
    assert_eq!(state.hits.workspaces[0].workspace_id, "ws_1");

    let next_resize =
        state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
            kind: MouseEventKind::Drag(MouseButton::Left),
            column: 32,
            row: width_divider.y + 2,
            modifiers: KeyModifiers::empty(),
        })]);
    assert!(next_resize.resize);
    state.compose(106, 30).expect("continued resize");
    assert_eq!(state.hits.sidebar_divider.x, 32);
    state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Up(MouseButton::Left),
        column: 32,
        row: width_divider.y + 2,
        modifiers: KeyModifiers::empty(),
    })]);
    assert!(state.chrome_drag.is_none());

    state.set_pane_surface(surface());
    let recovered_frame = state.compose(106, 30).expect("resized sidebar");
    let recovered_text: String = recovered_frame
        .cells
        .iter()
        .map(|cell| cell.symbol.as_str())
        .collect();
    assert!(recovered_text.contains(" spaces"));
    assert!(recovered_text.contains("LIVE"));
    assert!(!state.hits.panes.is_empty());
    let section_divider = state.hits.sidebar_section_divider;
    state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: section_divider.x + 2,
        row: section_divider.y,
        modifiers: KeyModifiers::empty(),
    })]);
    let split = state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Drag(MouseButton::Left),
        column: section_divider.x + 2,
        row: 20,
        modifiers: KeyModifiers::empty(),
    })]);
    assert!(state.sidebar_section_split > 0.6);
    assert!(split.repaint);
    assert!(!split.resize);
}

#[test]
fn context_menus_capture_stable_targets_and_route_actions() {
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    state.set_snapshot(Box::new(snapshot()));
    state.set_pane_surface(surface());
    state.compose(106, 20).expect("composed frame");

    let workspace = state.hits.workspaces[0].rect;
    let open_workspace_menu =
        state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
            kind: MouseEventKind::Down(MouseButton::Right),
            column: workspace.x + 2,
            row: workspace.y,
            modifiers: KeyModifiers::empty(),
        })]);
    assert!(open_workspace_menu.actions.is_empty());
    assert!(matches!(
        state.overlay,
        Some(ClientShellOverlay::ContextMenu(ClientContextMenuOverlay {
            target: ClientContextMenuTarget::Workspace { ref workspace_id, .. },
            ..
        })) if workspace_id == "ws_1"
    ));
    let workspace_items = match state.overlay.as_ref() {
        Some(ClientShellOverlay::ContextMenu(menu)) => menu.items(),
        _ => panic!("workspace context menu"),
    };
    assert!(workspace_items
        .iter()
        .any(|item| item.action == ClientContextMenuAction::NewWorktree));
    state.compose(106, 20).expect("workspace context menu");
    let rename = state.hits.context_menu_rows[0].0;
    state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: rename.x + 1,
        row: rename.y,
        modifiers: KeyModifiers::empty(),
    })]);
    assert!(matches!(
        state.overlay,
        Some(ClientShellOverlay::Rename(ClientRenameOverlay {
            target: ClientRenameTarget::Workspace { ref workspace_id },
            ..
        })) if workspace_id == "ws_1"
    ));

    state.overlay = None;
    state.compose(106, 20).expect("composed frame");
    let pane = state.hits.panes[0].rect;
    state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Right),
        column: pane.x + 1,
        row: pane.y,
        modifiers: KeyModifiers::empty(),
    })]);
    state.compose(106, 20).expect("pane context menu");
    let split_index = match state.overlay.as_ref() {
        Some(ClientShellOverlay::ContextMenu(menu)) => menu
            .items()
            .iter()
            .position(|item| item.action == ClientContextMenuAction::SplitRight)
            .expect("split right item"),
        _ => panic!("pane context menu"),
    };
    let split = state.hits.context_menu_rows[split_index].0;
    let outcome =
        state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
            kind: MouseEventKind::Down(MouseButton::Left),
            column: split.x + 1,
            row: split.y,
            modifiers: KeyModifiers::empty(),
        })]);
    let [ClientShellAction::Endpoint { request, .. }] = &outcome.actions[..] else {
        panic!("pane split context action should use endpoint API");
    };
    assert!(matches!(
        &request.method,
        crate::api::schema::Method::PaneSplit(params)
            if params.target_pane_id.as_deref() == Some("pane_1")
                && params.direction == crate::api::schema::SplitDirection::Right
    ));
}

#[test]
fn global_menu_opens_from_sidebar_and_routes_client_actions() {
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    state.set_snapshot(Box::new(snapshot()));
    state.set_pane_surface(surface());
    state.compose(106, 30).expect("shell frame");
    let launcher = state.hits.global_launcher;
    assert_ne!(launcher, Rect::default());

    let open = state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: launcher.x,
        row: launcher.y,
        modifiers: KeyModifiers::empty(),
    })]);
    assert!(open.repaint);
    let menu = state.compose(106, 30).expect("global menu");
    let text = menu
        .cells
        .chunks(menu.width as usize)
        .map(|row| {
            row.iter()
                .map(|cell| cell.symbol.as_str())
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n");
    assert!(text.contains("settings"));
    assert!(text.contains("keybinds"));
    assert!(text.contains("reload config"));
    assert!(text.contains("detach"));

    let keybinds = state.hits.global_menu_rows[1].0;
    let help = state.handle_raw_events(vec![RawInputEvent::Mouse(crossterm::event::MouseEvent {
        kind: MouseEventKind::Down(MouseButton::Left),
        column: keybinds.x,
        row: keybinds.y,
        modifiers: KeyModifiers::empty(),
    })]);
    assert!(help.actions.is_empty());
    assert!(matches!(state.overlay, Some(ClientShellOverlay::Help(_))));

    state.overlay = Some(ClientShellOverlay::GlobalMenu(ClientGlobalMenuOverlay {
        highlighted: 3,
    }));
    let detach = state.handle_input_bytes(b"\r");
    assert!(detach.detach);
    assert!(state.overlay.is_none());
}

#[test]
fn new_tab_suggestions_follow_display_base_and_target_workspace() {
    for (keys, index_base) in [
        ("", 1),
        ("[keys]\nswitch_tab = \"prefix+0..8\"", 0),
        ("[keys]\nswitch_tab = [\"prefix+0..8\", \"alt+1..9\"]", 1),
    ] {
        for context_menu in [false, true] {
            for tab_count in [1, 5, 6] {
                for custom_name in [false, true] {
                    let config: Config = toml::from_str(keys).expect("tab config");
                    let mut state = ClientShellState::new(ClientShellConfig::from_config(&config));
                    let mut projected = snapshot();
                    let workspace_id = if context_menu { "ws_2" } else { "ws_1" };
                    let other_workspace_id = if context_menu { "ws_1" } else { "ws_2" };
                    let mut workspace = projected.workspaces[0].clone();
                    workspace.workspace_id = "ws_2".into();
                    workspace.number = 2;
                    workspace.focused = false;
                    workspace.active_tab_id = "ws_2_tab_1".into();
                    projected.workspaces.push(workspace);
                    projected.tabs = [(workspace_id, tab_count), (other_workspace_id, 3)]
                        .into_iter()
                        .flat_map(|(workspace_id, count)| {
                            (1..=count).map(move |number| ClientShellTab {
                                tab_id: format!("{workspace_id}_tab_{number}"),
                                workspace_id: workspace_id.into(),
                                number,
                                label: number.to_string(),
                                custom_label: false,
                                zoomed: false,
                                focused: workspace_id == "ws_1" && number == 1,
                                agent_status: AgentStatus::Idle,
                            })
                        })
                        .collect();
                    projected.focused_tab_id = Some("ws_1_tab_1".into());
                    projected.workspaces[0].active_tab_id = "ws_1_tab_1".into();
                    projected.panes[0].tab_id = "ws_1_tab_1".into();
                    state.set_snapshot(Box::new(projected));
                    let mut open = ClientShellInput::default();
                    if context_menu {
                        state.open_tab_context_menu("ws_2_tab_1".into(), 0, 0);
                        state.activate_context_menu_item(0, &mut open);
                    } else {
                        state.record_binding(
                            crate::input::KeybindMatch::Action(crate::input::KeybindAction::NewTab),
                            &mut open,
                        );
                    }
                    let Some(ClientShellOverlay::Rename(rename)) = &state.overlay else {
                        panic!("new tab dialog");
                    };
                    let expected = (tab_count + index_base).to_string();
                    assert_eq!(rename.input.as_str(), expected);
                    assert!(matches!(
                        &rename.target,
                        ClientRenameTarget::NewTab { workspace_id: target, default_name }
                            if target == workspace_id && default_name == &expected
                    ));

                    if custom_name {
                        state.handle_input_bytes(b"logs");
                    }
                    let create = state.handle_input_bytes(b"\r");
                    let [ClientShellAction::Endpoint { request, .. }] = &create.actions[..] else {
                        panic!("new tab save should use endpoint API");
                    };
                    assert!(matches!(
                        &request.method,
                        Method::TabCreate(params)
                            if params.workspace_id.as_deref() == Some(workspace_id)
                                && params.label.as_deref()
                                    == if custom_name { Some("logs") } else { None }
                    ));
                    assert!(state.overlay.is_none());
                }
            }
        }
    }
}

#[test]
fn rename_tab_suggestions_follow_display_base_and_target_workspace() {
    for (keys, index_base) in [("", 1), ("[keys]\nswitch_tab = \"prefix+0..8\"", 0)] {
        for context_menu in [false, true] {
            for tab_idx in [0, 2, 12] {
                for (label, custom_label, suffix) in [
                    ("5-sai-pulse", true, Some("-sai-pulse")),
                    ("9: 链", true, Some(": 链")),
                    ("7", true, Some("")),
                    ("work", true, None),
                    ("2026-notes", true, None),
                    ("", false, None),
                ] {
                    let config: Config = toml::from_str(keys).expect("tab config");
                    let mut state = ClientShellState::new(ClientShellConfig::from_config(&config));
                    let mut projected = snapshot();
                    let workspace_id = if context_menu { "ws_2" } else { "ws_1" };
                    let mut workspace = projected.workspaces[0].clone();
                    workspace.workspace_id = "ws_2".into();
                    workspace.number = 2;
                    workspace.focused = false;
                    workspace.active_tab_id = "target".into();
                    projected.workspaces.push(workspace);
                    // Interleaved foreign tabs must not count toward the position.
                    let foreign_tab = projected.tabs[0].clone();
                    projected.tabs = (0..=tab_idx)
                        .flat_map(|index| {
                            let mut tab = foreign_tab.clone();
                            tab.workspace_id = workspace_id.into();
                            tab.tab_id = format!("target_{index}");
                            tab.number = 40 + index;
                            tab.label = (index + 1).to_string();
                            let mut foreign = foreign_tab.clone();
                            foreign.workspace_id = "other_workspace".into();
                            foreign.tab_id = format!("foreign_{index}");
                            [foreign, tab]
                        })
                        .collect();
                    let target = projected.tabs.last_mut().expect("target tab");
                    target.tab_id = "target".into();
                    target.custom_label = custom_label;
                    target.zoomed = true;
                    if custom_label {
                        target.label = label.into();
                    }
                    let original_label = target.label.clone();
                    let original_number = target.number;
                    let expected = match suffix {
                        Some(suffix) => format!("{}{suffix}", tab_idx + index_base),
                        None if !custom_label => (tab_idx + index_base).to_string(),
                        None => label.to_owned(),
                    };
                    if !context_menu {
                        projected.focused_tab_id = Some("target".into());
                    }
                    state.set_snapshot(Box::new(projected));
                    let mut open = ClientShellInput::default();
                    if context_menu {
                        state.open_tab_context_menu("target".into(), 0, 0);
                        state.activate_context_menu_item(1, &mut open);
                    } else {
                        state.record_binding(
                            crate::input::KeybindMatch::Action(
                                crate::input::KeybindAction::RenameTab,
                            ),
                            &mut open,
                        );
                    }
                    let Some(ClientShellOverlay::Rename(rename)) = &state.overlay else {
                        panic!("rename tab dialog");
                    };
                    assert_eq!(rename.input.as_str(), expected);
                    assert!(matches!(
                        &rename.target,
                        ClientRenameTarget::Tab { tab_id, original_name, .. }
                            if tab_id == "target" && original_name == &expected
                    ));
                    let saved = state.handle_input_bytes(b"\r");
                    assert!(saved.actions.is_empty(), "keep unchanged naming");
                    state.open_rename_tab_overlay_for("target");
                    state.handle_input_bytes(b"\x03");
                    state.handle_input_bytes(b"logs");
                    let edited = state.handle_input_bytes(b"\r");
                    let [ClientShellAction::Endpoint { request, .. }] = &edited.actions[..] else {
                        panic!("edited tab rename request");
                    };
                    assert!(matches!(
                        &request.method,
                        Method::TabRename(params)
                            if params.tab_id == "target" && params.label == "logs"
                    ));
                    let target = state
                        .snapshot
                        .as_deref()
                        .expect("snapshot")
                        .tabs
                        .iter()
                        .find(|tab| tab.tab_id == "target")
                        .expect("target");
                    assert_eq!(target.label, original_label);
                    assert_eq!(target.number, original_number);
                }
            }
        }
    }
}

#[test]
fn new_tab_overlay_owns_text_cursor_and_submits_public_api_request() {
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    state.set_snapshot(Box::new(snapshot()));
    state.set_pane_surface(surface());
    let mut open = ClientShellInput::default();
    state.record_binding(
        crate::input::KeybindMatch::Action(crate::input::KeybindAction::NewTab),
        &mut open,
    );
    assert!(open.actions.is_empty());
    let frame = state.compose(106, 20).expect("new tab overlay");
    let text = frame
        .cells
        .chunks(frame.width as usize)
        .map(|row| {
            row.iter()
                .map(|cell| cell.symbol.as_str())
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n");
    assert!(text.contains("new tab"));
    assert!(text.contains("save"));
    let restored = frame.to_ratatui_buffer().expect("overlay frame");
    assert!(!restored
        .cell((26, 7))
        .expect("overlay title cell")
        .modifier
        .contains(Modifier::DIM));
    assert!(frame.cursor.as_ref().is_some_and(|cursor| cursor.visible));

    assert!(state.handle_input_bytes(b"logs").actions.is_empty());
    let create = state.handle_input_bytes(b"\r");
    let [ClientShellAction::Endpoint { request, .. }] = &create.actions[..] else {
        panic!("new tab save should use endpoint API");
    };
    assert!(matches!(
        &request.method,
        crate::api::schema::Method::TabCreate(params)
            if params.workspace_id.as_deref() == Some("ws_1")
                && params.label.as_deref() == Some("logs")
    ));
    assert!(state.overlay.is_none());
}

#[test]
fn close_confirmation_error_becomes_client_owned_overlay_and_stable_workspace_close() {
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&Config::default()));
    state.set_snapshot(Box::new(snapshot()));
    state.set_pane_surface(surface());
    let mut close = ClientShellInput::default();
    // Exercise the server error fallback directly: last-pane keybindings now
    // confirm locally before issuing a request.
    state.push_endpoint_method(
        crate::api::schema::Method::PaneClose(crate::api::schema::PaneTarget {
            pane_id: "pane_1".into(),
        }),
        &mut close,
    );
    let [ClientShellAction::Endpoint { request, .. }] = &close.actions[..] else {
        panic!("pane close should use endpoint API");
    };
    let request_id = request.id.clone();
    assert!(
        state
            .handle_endpoint_result(
                "boot-1",
                &request_id,
                Err(ClientShellEndpointError {
                    code: Some("confirmation_required".into()),
                    message: "confirmation required".into(),
                }),
            )
            .0
    );
    let frame = state.compose(106, 20).expect("confirmation overlay");
    let text = frame
        .cells
        .chunks(frame.width as usize)
        .map(|row| {
            row.iter()
                .map(|cell| cell.symbol.as_str())
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n");
    assert!(text.contains("Close workspace?"));
    assert!(text.contains("1 pane"));

    let confirm = state.handle_input_bytes(b"\r");
    let [ClientShellAction::Endpoint { request, .. }] = &confirm.actions[..] else {
        panic!("confirmation should use endpoint API");
    };
    assert!(matches!(
        &request.method,
        crate::api::schema::Method::WorkspaceClose(params)
            if params.workspace_id == "ws_1" && !params.close_group
    ));
}

#[test]
fn zero_indexed_tab_labels_preserve_named_tabs_and_public_numbers() {
    let config: Config = toml::from_str("[keys]\nswitch_tab = \"prefix+0..8\"\n").unwrap();
    let shell = ClientShellConfig::from_config(&config);
    let mut tab = snapshot().tabs.remove(0);
    assert_eq!(shell.tab_display_label(&tab, 2), "0");
    assert_eq!(tab.number, 1);
    assert_eq!(tab.tab_id, "tab_1");
    tab.number = 9;
    tab.label = "9".into();
    assert_eq!(shell.tab_display_label(&tab, 2), "8");
    tab.label = "2".into();
    assert_eq!(shell.tab_display_label(&tab, 2), "1");
    assert_eq!(tab.number, 9);
    tab.custom_label = true;
    tab.label = "3-nibi-web".into();
    assert_eq!(shell.tab_display_label(&tab, 2), "2-nibi-web");
    assert_eq!(tab.number, 9);
    tab.label = "9: 链".into();
    assert_eq!(shell.tab_display_label(&tab, 2), "2: 链");
    tab.label = "3".into();
    assert_eq!(shell.tab_display_label(&tab, 2), "2");
    let default_shell = ClientShellConfig::from_config(&Config::default());
    tab.label = "3-nibi-web".into();
    assert_eq!(default_shell.tab_display_label(&tab, 2), "3-nibi-web");
    tab.label = "2026-notes".into();
    assert_eq!(shell.tab_display_label(&tab, 2), "2026-notes");
    assert_eq!(default_shell.tab_display_label(&tab, 2), "2026-notes");
    tab.label = "3-nibi-web".into();
    assert_eq!(shell.tab_display_label(&tab, 12), "12-nibi-web");
    tab.label = "work".into();
    assert_eq!(shell.tab_display_label(&tab, 2), "work");
    tab.custom_label = false;
    tab.label = "9".into();
    let default_shell = ClientShellConfig::from_config(&Config::default());
    assert_eq!(default_shell.tab_display_label(&tab, 2), "9");
}

#[test]
fn zero_indexed_client_tab_shortcut_targets_public_tab_id() {
    let config: Config = toml::from_str("[keys]\nswitch_tab = \"prefix+0..8\"\n").unwrap();
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&config));
    state.set_snapshot(Box::new(snapshot()));
    state.set_pane_surface(surface());
    state.mode = ClientShellMode::Navigate;
    let outcome = state.handle_input_bytes(b"0");
    let [ClientShellAction::Endpoint { request, .. }] = &outcome.actions[..] else {
        panic!("expected a tab focus request");
    };
    assert!(matches!(&request.method, Method::TabFocus(target) if target.tab_id == "tab_1"));
}

#[test]
fn remote_tab_bar_and_navigator_follow_the_selected_keymap() {
    let local: Config = toml::from_str("[keys]\nswitch_tab = \"prefix+0..8\"\n").unwrap();
    let mut projected = snapshot();
    projected.server_keybindings_toml =
        Some(Config::default().local_keybindings_profile_toml().unwrap());
    projected.tabs[0].custom_label = true;
    projected.tabs[0].label = "7-review".into();
    for (options, expected, label) in [
        (vec![], ClientShellKeybindingSource::Endpoint, "1-review"),
        (
            vec!["--remote-keybindings", "local"],
            ClientShellKeybindingSource::RemoteLocal,
            "0-review",
        ),
    ] {
        let mut args = vec!["herdr".into(), "--remote".into(), "example".into()];
        args.extend(options.into_iter().map(String::from));
        let (_, launch) = crate::remote::extract_remote_args(&args).unwrap();
        let source = crate::client::tests::remote_keybinding_source(&launch.unwrap());
        assert_eq!(source, expected);
        let mut state = ClientShellState::new(
            ClientShellConfig::from_config(&local).with_keybinding_source(source),
        );
        state.set_snapshot(Box::new(projected.clone()));
        state.set_pane_surface(surface());
        let frame = state.compose(120, 30).unwrap();
        cell_symbol_position(&frame, state.hits.tabs[0].0, label);
        state.open_navigator_overlay();
        let frame = state.compose(120, 30).unwrap();
        let (rect, _) = state
            .hits
            .navigator_rows
            .iter()
            .find(|(_, target)| matches!(target, ClientNavigatorTarget::Pane { .. }))
            .expect("pane row");
        cell_symbol_position(&frame, *rect, label);
    }
}

#[test]
fn prefix_digits_focus_all_nine_zero_based_tabs() {
    let config: Config = toml::from_str("[keys]\nswitch_tab = \"prefix+0..8\"\n").unwrap();
    let mut projected = snapshot();
    for number in 2..=9 {
        projected.tabs.push(ClientShellTab {
            tab_id: format!("tab_{}", number + 10),
            number: number + 10,
            label: number.to_string(),
            focused: false,
            ..projected.tabs[0].clone()
        });
    }
    for (index, tab) in projected.tabs.iter().enumerate() {
        let mut state = ClientShellState::new(ClientShellConfig::from_config(&config));
        state.set_snapshot(Box::new(projected.clone()));
        state.set_pane_surface(surface());
        let outcome = state.handle_input_bytes(&[2, b'0' + index as u8]);
        assert!(
            matches!(&outcome.actions[..], [ClientShellAction::Endpoint {request, ..}]
            if matches!(&request.method, Method::TabFocus(target) if target.tab_id == tab.tab_id)),
            "digit {index}"
        );
    }
}
