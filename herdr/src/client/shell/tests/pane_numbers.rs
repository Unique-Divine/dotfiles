use super::*;
use crossterm::event::KeyEventKind;
use ratatui::style::Color;

const COLS: u16 = 120;
const ROWS: u16 = 40;

/// Panes named `pane_0`, `pane_1`, ... at the given `(x, y, width, height)`.
/// The first is focused, and every pane cell holds `x`.
fn pane_surface(rects: &[(u16, u16, u16, u16)]) -> PaneSurfaceFrame {
    let mut result = surface();
    let template = result.panes[0].clone();
    let width = rects.iter().map(|rect| rect.0 + rect.2).max().unwrap();
    let height = rects.iter().map(|rect| rect.1 + rect.3).max().unwrap();
    let row = "x".repeat(width.into());
    result.frame = FrameData::from_ratatui_buffer_with_hyperlinks(
        &Buffer::with_lines(vec![row; height.into()]),
        None,
        &[],
    );
    result.panes = rects
        .iter()
        .enumerate()
        .map(|(index, &(x, y, width, height))| {
            let rect = SurfaceRect {
                x,
                y,
                width,
                height,
            };
            PaneSurfacePane {
                pane_id: format!("pane_{index}"),
                rect,
                inner_rect: rect,
                focused: index == 0,
                ..template.clone()
            }
        })
        .collect();
    result
}

fn state_with_panes(rects: &[(u16, u16, u16, u16)]) -> ClientShellState {
    let config: Config =
        toml::from_str("[keys]\ndetach = \"prefix+d\"\ndisplay_panes = \"prefix+q\"\n").unwrap();
    let mut state = ClientShellState::new(ClientShellConfig::from_config(&config));
    let mut projected = snapshot();
    projected.focused_pane_id = Some("pane_0".into());
    state.set_snapshot(Box::new(projected));
    state.set_pane_surface(pane_surface(rects));
    state.compose(COLS, ROWS).expect("initial frame");
    state
}

fn focused_by(outcome: &ClientShellInput) -> Option<&str> {
    outcome.actions.iter().find_map(|action| match action {
        ClientShellAction::Endpoint { request, .. } => match &request.method {
            crate::api::schema::Method::PaneFocus(target) => Some(target.pane_id.as_str()),
            _ => None,
        },
        _ => None,
    })
}

fn is_open(state: &ClientShellState) -> bool {
    matches!(state.overlay, Some(ClientShellOverlay::PaneNumbers(_)))
}

fn pane_rows(state: &ClientShellState, buffer: &Buffer, pane: &str, color: Color) -> Vec<String> {
    let hit = state
        .hits
        .panes
        .iter()
        .find(|hit| hit.pane_id == pane)
        .expect("visible pane");
    let area = hit.inner_rect;
    (area.y..area.bottom())
        .map(|y| {
            (area.x..area.right())
                .map(|x| {
                    let cell = &buffer[(x, y)];
                    if cell.bg == color {
                        "#"
                    } else {
                        cell.symbol()
                    }
                })
                .collect()
        })
        .collect()
}

fn drawn(state: &mut ClientShellState) -> Buffer {
    let frame = state.compose(COLS, ROWS).expect("numbered frame");
    assert!(frame.cursor.is_none());
    frame.to_ratatui_buffer().expect("frame buffer")
}

const TWO: &[(u16, u16, u16, u16)] = &[(0, 0, 11, 7), (12, 0, 11, 7)];

#[test]
fn numbers_are_block_digits_over_live_content_in_tmux_colors() {
    let mut state = state_with_panes(TWO);
    state.handle_input_bytes(b"\x02q");
    let buffer = drawn(&mut state);
    assert_eq!(
        pane_rows(&state, &buffer, "pane_0", Color::Red),
        [
            "xxxxxxxxxxx",
            "xxx#####xxx",
            "xxx#xxx#xxx",
            "xxx#xxx#xxx",
            "xxx#xxx#xxx",
            "xxx#####xxx",
            "xxxxxxxxxxx",
        ]
    );
    let one = pane_rows(&state, &buffer, "pane_1", Color::Blue);
    assert!(one[1..6].iter().all(|row| row == "xxxxxxx#xxx"), "{one:?}");
}

#[test]
fn keys_follow_reading_order_and_work_before_the_first_draw() {
    // Bottom right, top left, bottom left: numbered 2, 0, 1.
    let rects = [(12, 8, 11, 7), (0, 0, 23, 7), (0, 8, 11, 7)];
    for (input, pane) in [
        (b"\x02q0", "pane_1"),
        (b"\x02q1", "pane_2"),
        (b"\x02q2", "pane_0"),
    ] {
        let mut state = state_with_panes(&rects);
        let outcome = state.handle_input_bytes(input);
        assert_eq!(focused_by(&outcome), Some(pane));
        assert!(state.overlay.is_none());
    }
}

#[test]
fn only_q_closes_and_nothing_reaches_a_pane() {
    let mut state = state_with_panes(TWO);
    state.handle_input_bytes(b"\x02q");
    for keys in [b"\x1b".as_slice(), b"9", b"z", b":j", b"\r", b"A", b"Q"] {
        let outcome = state.handle_input_bytes(keys);
        assert!(outcome.actions.is_empty() && outcome.requests.is_empty());
        assert!(is_open(&state), "{keys:?}");
    }
    let mut click = ClientShellInput::default();
    state.handle_mouse(
        MouseEvent {
            kind: MouseEventKind::Down(MouseButton::Left),
            column: 40,
            row: 4,
            modifiers: KeyModifiers::NONE,
        },
        &mut click,
    );
    assert!(click.actions.is_empty() && click.requests.is_empty());
    state.handle_input_bytes(b"q");
    assert!(state.overlay.is_none());
    for close in [b"q".as_slice(), b":q"] {
        state.handle_input_bytes(b"\x02q");
        assert!(is_open(&state));
        let outcome = state.handle_input_bytes(close);
        assert!(outcome.actions.is_empty() && outcome.requests.is_empty());
        assert!(state.overlay.is_none());
    }
}

#[test]
fn panes_past_nine_use_letters() {
    let rects = (0..12).map(|row| (0, row * 3, 20, 2)).collect::<Vec<_>>();
    let mut state = state_with_panes(&rects);
    state.handle_input_bytes(b"\x02q");
    let buffer = drawn(&mut state);
    let text = |pane: &str| pane_rows(&state, &buffer, pane, Color::Blue).concat();
    assert!(text("pane_9").contains("x9x"));
    assert!(text("pane_10").contains("x10 ax"));
    let outcome = state.handle_input_bytes(b"b");
    assert_eq!(focused_by(&outcome), Some("pane_11"));

    // A tall enough pane gets block digits, with its key below them.
    let mut rects = (0..10).map(|row| (0, row, 20, 1)).collect::<Vec<_>>();
    rects.push((0, 10, 20, 9));
    let mut state = state_with_panes(&rects);
    state.handle_input_bytes(b"\x02q");
    let buffer = drawn(&mut state);
    let rows = pane_rows(&state, &buffer, "pane_10", Color::Blue);
    assert_eq!(rows[2], "xxxxxxxx#x#####xxxxx");
    assert_eq!(rows[7], "xxxxxxxxxxxxxxaxxxxx");
}

#[test]
fn a_pane_without_room_for_its_letter_uses_the_plain_label() {
    let mut rects = (0..10).map(|row| (0, row, 20, 1)).collect::<Vec<_>>();
    rects.push((0, 10, 12, 5));
    let mut state = state_with_panes(&rects);
    state.handle_input_bytes(b"\x02q");
    let buffer = drawn(&mut state);
    let rows = pane_rows(&state, &buffer, "pane_10", Color::Blue);
    assert!(rows.concat().contains("10 a"), "{rows:?}");
}

#[test]
fn shifted_digits_select_on_layouts_that_need_shift() {
    let mut state = state_with_panes(TWO);
    state.handle_input_bytes(b"\x02q");
    // AZERTY: the key reports `&`, with `1` as its shifted character.
    let outcome = state.handle_input_bytes(b"\x1b[38:49;2u");
    assert_eq!(focused_by(&outcome), Some("pane_1"));
}

#[test]
fn input_held_since_before_opening_sends_only_its_release() {
    let mut state = state_with_panes(TWO);
    let mut reporting = pane_surface(TWO);
    reporting.surface_revision = 2;
    reporting.panes[0].mouse_reporting = true;
    state.set_pane_surface(reporting);
    state.compose(COLS, ROWS).expect("reporting pane");
    let area = state.hits.panes[0].inner_rect;
    let mouse = |state: &mut ClientShellState, kind, column| {
        let mut outcome = ClientShellInput::default();
        state.handle_mouse(
            MouseEvent {
                kind,
                column,
                row: area.y,
                modifiers: KeyModifiers::NONE,
            },
            &mut outcome,
        );
        outcome.requests.len()
    };
    let key = |state: &mut ClientShellState, kind| {
        let key = crate::input::TerminalKey::new(KeyCode::Char('x'), KeyModifiers::NONE);
        state
            .handle_raw_events(vec![RawInputEvent::Key(key.with_kind(kind))])
            .requests
            .len()
    };
    let left = MouseButton::Left;
    assert_eq!(mouse(&mut state, MouseEventKind::Down(left), area.x), 1);
    assert_eq!(mouse(&mut state, MouseEventKind::Drag(left), area.x + 1), 1);
    assert_eq!(key(&mut state, KeyEventKind::Press), 1);

    state.open_pane_numbers_overlay();
    assert_eq!(mouse(&mut state, MouseEventKind::Drag(left), area.x + 2), 0);
    assert_eq!(key(&mut state, KeyEventKind::Repeat), 0);
    assert_eq!(mouse(&mut state, MouseEventKind::Up(left), area.x + 2), 1);
    assert_eq!(key(&mut state, KeyEventKind::Release), 1);
}

#[test]
fn small_panes_use_plain_numbers_without_drawing_outside() {
    for (width, height) in [(1, 1), (5, 5), (20, 4)] {
        let mut state = state_with_panes(&[(0, 0, width, height), (0, height + 1, 20, 7)]);
        state.handle_input_bytes(b"\x02q");
        let buffer = drawn(&mut state);
        let rows = pane_rows(&state, &buffer, "pane_0", Color::Red);
        assert_eq!(rows.concat().matches('0').count(), 1, "{rows:?}");
        assert!(!rows.concat().contains('#'));
    }
}

#[test]
fn closed_panes_do_not_renumber_the_rest() {
    let mut state = state_with_panes(&[(0, 0, 11, 7), (12, 0, 11, 7), (24, 0, 11, 7)]);
    state.handle_input_bytes(b"\x02q");
    let mut smaller = pane_surface(&[(0, 0, 11, 7), (12, 0, 11, 7), (24, 0, 11, 7)]);
    smaller.surface_revision = 2;
    smaller.panes.remove(1);
    state.set_pane_surface(smaller);
    drawn(&mut state);
    assert_eq!(focused_by(&state.handle_input_bytes(b"1")), None);
    assert!(is_open(&state));
    assert_eq!(focused_by(&state.handle_input_bytes(b"2")), Some("pane_2"));
}

#[test]
fn numbers_close_when_none_of_their_panes_remain() {
    let mut state = state_with_panes(TWO);
    state.handle_input_bytes(b"\x02q");
    let mut other = pane_surface(&[(0, 0, 11, 7)]);
    other.surface_revision = 2;
    other.panes[0].pane_id = "other_tab_pane".into();
    state.set_pane_surface(other);
    state.compose(COLS, ROWS).expect("other tab");
    assert!(state.overlay.is_none());
}

#[test]
fn a_single_visible_pane_is_numbered_zero() {
    let mut state = state_with_panes(&[(0, 0, 23, 9)]);
    state.handle_input_bytes(b"\x02q");
    let buffer = drawn(&mut state);
    let rows = pane_rows(&state, &buffer, "pane_0", Color::Red);
    assert_eq!(rows.concat().matches('#').count(), 16);
}

#[test]
fn digits_blank_wide_characters_they_cut_in_half() {
    let mut state = state_with_panes(&[(0, 0, 11, 7)]);
    let mut wide = pane_surface(&[(0, 0, 11, 7)]);
    wide.surface_revision = 2;
    wide.frame = FrameData::from_ratatui_buffer_with_hyperlinks(
        &Buffer::with_lines(vec!["漢漢漢漢漢 "; 7]),
        None,
        &[],
    );
    state.set_pane_surface(wide);
    state.handle_input_bytes(b"\x02q");
    let buffer = drawn(&mut state);
    let area = state.hits.panes[0].inner_rect;
    // The digit starts at column 3, the right half of the second character.
    assert_eq!(buffer[(area.x, area.y + 1)].symbol(), "漢");
    assert_eq!(buffer[(area.x + 2, area.y + 1)].symbol(), " ");
    assert_eq!(buffer[(area.x + 3, area.y + 1)].bg, Color::Red);
    assert_eq!(buffer[(area.x + 2, area.y)].symbol(), "漢");
}

#[test]
fn panes_past_the_last_letter_are_not_numbered() {
    let rects = (0..27).map(|row| (0, row, 20, 1)).collect::<Vec<_>>();
    let mut state = state_with_panes(&rects);
    state.handle_input_bytes(b"\x02q");
    let buffer = drawn(&mut state);
    let text = |pane: &str| pane_rows(&state, &buffer, pane, Color::Blue).concat();
    assert!(text("pane_25").contains("25 p"));
    assert_eq!(text("pane_26"), "x".repeat(20));
    assert_eq!(focused_by(&state.handle_input_bytes(b"p")), Some("pane_25"));
}
