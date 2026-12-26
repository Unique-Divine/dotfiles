//! Large pane numbers for jumping by key, modeled on tmux's `display-panes`.
use super::*;
use ratatui::style::Color;

const DIGIT_WIDTH: u16 = 5;
const DIGIT_HEIGHT: u16 = 5;
const DIGIT_ADVANCE: u16 = DIGIT_WIDTH + 1;
/// `0`-`9`, then `a`-`p`. tmux continues to `z`, but `q` closes the numbers here.
const MAX_TARGETS: usize = 26;

/// tmux's `window_clock_table` digits. The high bit of each row is its left cell.
const DIGITS: [[u8; DIGIT_HEIGHT as usize]; 10] = [
    [0b11111, 0b10001, 0b10001, 0b10001, 0b11111],
    [0b00001, 0b00001, 0b00001, 0b00001, 0b00001],
    [0b11111, 0b00001, 0b11111, 0b10000, 0b11111],
    [0b11111, 0b00001, 0b11111, 0b00001, 0b11111],
    [0b10001, 0b10001, 0b11111, 0b00001, 0b00001],
    [0b11111, 0b10000, 0b11111, 0b00001, 0b11111],
    [0b11111, 0b10000, 0b11111, 0b10001, 0b11111],
    [0b11111, 0b00001, 0b00001, 0b00001, 0b00001],
    [0b11111, 0b10001, 0b11111, 0b10001, 0b11111],
    [0b11111, 0b10001, 0b11111, 0b00001, 0b11111],
];

#[derive(Debug)]
pub(super) struct ClientPaneNumbersOverlay {
    /// Pane IDs by number, fixed on open so a layout change cannot redirect a key.
    targets: Vec<String>,
}

impl ClientPaneNumbersOverlay {
    pub(super) fn has_visible_target(&self, panes: &[PaneHit]) -> bool {
        panes.iter().any(|hit| self.targets.contains(&hit.pane_id))
    }
}

fn target_index(key: char) -> Option<usize> {
    key.to_digit(36)
        .filter(|_| !key.is_ascii_uppercase())
        .map(|index| index as usize)
}

impl ClientShellState {
    pub(super) fn open_pane_numbers_overlay(&mut self) {
        let mut panes = self.hits.panes.iter().collect::<Vec<_>>();
        panes.sort_by_key(|hit| (hit.rect.y, hit.rect.x));
        let targets = panes
            .into_iter()
            .take(MAX_TARGETS)
            .map(|hit| hit.pane_id.clone())
            .collect::<Vec<_>>();
        if !targets.is_empty() {
            self.overlay = Some(ClientShellOverlay::PaneNumbers(ClientPaneNumbersOverlay {
                targets,
            }));
        }
    }

    pub(super) fn route_pane_numbers_key(
        &mut self,
        key: &crate::input::TerminalKey,
        outcome: &mut ClientShellInput,
    ) -> bool {
        let Some(ClientShellOverlay::PaneNumbers(numbers)) = self.overlay.as_ref() else {
            return false;
        };
        let (code, modifiers) = crate::config::normalize_key_combo((key.code, key.modifiers));
        let KeyCode::Char(character) = code else {
            return true;
        };
        if !modifiers.is_empty() {
            return true;
        }
        // Other keys are ignored, so `:q` closes too.
        if character == 'q' {
            self.overlay = None;
            outcome.repaint = true;
            return true;
        }
        let Some(pane_id) = target_index(character)
            .and_then(|index| numbers.targets.get(index))
            .filter(|pane_id| self.hits.panes.iter().any(|hit| hit.pane_id == **pane_id))
            .cloned()
        else {
            return true;
        };
        if self.focus_or_activate(
            self.active_endpoint_id.clone(),
            ClientEndpointFocusTarget::Pane(pane_id),
            outcome,
        ) {
            self.overlay = None;
        }
        outcome.repaint = true;
        true
    }
}

pub(super) fn render_pane_numbers(
    buffer: &mut Buffer,
    numbers: &ClientPaneNumbersOverlay,
    panes: &[PaneHit],
    focused_pane_id: Option<&str>,
    occlusion: &mut crate::kitty_graphics::surface::Occlusion,
) {
    for (index, pane_id) in numbers.targets.iter().enumerate() {
        let Some(hit) = panes.iter().find(|hit| &hit.pane_id == pane_id) else {
            continue;
        };
        let color = if focused_pane_id == Some(pane_id) {
            Color::Red
        } else {
            Color::Blue
        };
        let area = hit.inner_rect.intersection(buffer.area);
        occlusion.cover(render_number(buffer, area, index, color));
    }
}

/// Blanks a wide character whose right half is about to be drawn over. Terminals
/// would otherwise keep the character and skip the cell drawn at `x`.
fn clear_split_wide_cell(buffer: &mut Buffer, x: u16, y: u16) {
    if x > buffer.area.x && buffer[(x - 1, y)].symbol().width() > 1 {
        buffer[(x - 1, y)].set_symbol(" ");
    }
}

/// Draws one number centered in `area` and returns the cells it occupies.
fn render_number(buffer: &mut Buffer, area: Rect, index: usize, color: Color) -> Rect {
    let label = index.to_string();
    let digits = label.len() as u16;
    // Only numbers past 9 need a separate key; the digit is its own key otherwise.
    let key = (index > 9)
        .then(|| char::from_digit(index as u32, 36))
        .flatten();
    let text_style = Style::reset().fg(color).add_modifier(Modifier::BOLD);
    let center = |width: u16, height: u16| {
        Rect::new(
            area.x + (area.width - width) / 2,
            area.y + (area.height - height) / 2,
            width,
            height,
        )
    };

    if area.width < digits * DIGIT_ADVANCE || area.height < DIGIT_HEIGHT {
        let text = key.map_or_else(|| label.clone(), |key| format!("{label} {key}"));
        let text = if text.len() as u16 <= area.width {
            text
        } else {
            key.map_or(label, String::from)
        };
        let width = text.len() as u16;
        if area.width < width || area.height == 0 {
            return Rect::default();
        }
        let cells = center(width, 1);
        clear_split_wide_cell(buffer, cells.x, cells.y);
        buffer.set_string(cells.x, cells.y, text, text_style);
        return cells;
    }

    let mut cells = center(digits * DIGIT_ADVANCE - 1, DIGIT_HEIGHT);
    for (position, digit) in label.bytes().enumerate() {
        let left = cells.x + position as u16 * DIGIT_ADVANCE;
        for (row, bits) in DIGITS[usize::from(digit - b'0')].iter().enumerate() {
            for column in 0..DIGIT_WIDTH {
                if bits & (1 << (DIGIT_WIDTH - 1 - column)) != 0 {
                    let (x, y) = (left + column, cells.y + row as u16);
                    clear_split_wide_cell(buffer, x, y);
                    buffer[(x, y)]
                        .set_symbol(" ")
                        .set_style(Style::reset().bg(color));
                }
            }
        }
    }
    if let Some(key) = key.filter(|_| cells.bottom() < area.bottom()) {
        let (x, y) = (cells.right() - 1, cells.bottom());
        clear_split_wide_cell(buffer, x, y);
        buffer.set_string(x, y, key.to_string(), text_style);
        cells.height += 1;
    }
    cells
}
